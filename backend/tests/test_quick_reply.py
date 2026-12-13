import asyncio
import json
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from app.api.routes import stream
from app.schemas.stream import IncidentStreamRequest
from app.services import quick_reply


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("failure", "expected_event"),
    [(None, "result"), (TimeoutError(), "error_event")],
)
async def test_quick_stream_uses_one_reply_and_never_starts_full_analysis(
    monkeypatch, failure, expected_event
):
    chat = SimpleNamespace(
        create_chat=AsyncMock(return_value=SimpleNamespace(id="quick-test")),
        add_message=AsyncMock(),
        get_messages=AsyncMock(return_value=[SimpleNamespace(role="user", content="Hello")]),
    )
    answer = AsyncMock(return_value="Hello!", side_effect=failure)
    monkeypatch.setattr(stream, "ChatService", lambda db: chat)
    monkeypatch.setattr(stream, "apply_guardrails", lambda value, **kwargs: value)
    monkeypatch.setattr(stream, "get_quick_reply", answer)

    def unexpected_analysis():
        pytest.fail("Quick replies should not start the incident pipeline")

    monkeypatch.setattr(stream, "IncidentOrchestrator", unexpected_analysis)
    response = await stream.stream_incident(
        IncidentStreamRequest(query="Hello", response_mode="quick"),
        db=object(),
        current_user=SimpleNamespace(id="owner"),
    )
    events = [event async for event in response.body_iterator]

    answer.assert_awaited_once_with(
        "Hello", [], document_context="", require_complete=True, retry_truncated=True, analysis=False
    )
    chat.get_messages.assert_not_called()
    assert events[1]["event"] == expected_event
    if failure:
        assert json.loads(events[1]["data"])["code"] == "ANALYSIS_TIMEOUT"
        assert chat.add_message.await_count == 1
    else:
        result = json.loads(events[1]["data"])["data"]
        assert result == {"natural_response": "Hello!", "response_mode": "quick"}
        assert events[-1]["event"] == "done"
        assert chat.add_message.await_count == 2


@pytest.mark.asyncio
@pytest.mark.parametrize("mode", ["quick", "analysis"])
@pytest.mark.parametrize(
    ("query", "expected", "answer_count"),
    [
        ("", "**Question 1**\n\n**Hypothesis** One load balancer", 2),
        ("Answer all questions from the uploaded file.", "**Question 1**\n\n**Hypothesis** One load balancer", 2),
        ("Answer question 2 from the uploaded file.", "**Question 2**\n\n**Hypothesis** The 512 MiB limit", 1),
        ("99", "I couldn't find question 99 in the upload.", 0),
    ],
)
async def test_quick_upload_answers_grounded_questions_without_model_or_orchestration(
    monkeypatch, query, expected, answer_count, mode
):
    chat = SimpleNamespace(
        create_chat=AsyncMock(return_value=SimpleNamespace(id="quick-upload")),
        add_message=AsyncMock(),
        get_messages=AsyncMock(return_value=[]),
    )
    monkeypatch.setattr(stream, "ChatService", lambda db: chat)
    monkeypatch.setattr(stream, "apply_guardrails", lambda value, **kwargs: value)

    def unexpected_call(*args, **kwargs):
        pytest.fail("Numbered question should use its playbook without a model or orchestration")

    monkeypatch.setattr(stream, "IncidentOrchestrator", unexpected_call)
    monkeypatch.setattr(quick_reply, "get_llm", unexpected_call)
    response = await stream.stream_incident(
        IncidentStreamRequest(
            query=query,
            document_context=(
                "# Uploaded document: incident-test.txt\n\nIncident test questions\n\n"
                "1. TLS certificate\nCertificate has expired only through one load balancer. "
                "We renewed the TLS certificate yesterday. Give two checks and one fix.\n\n"
                "2. Pod memory\nPods report OOMKilled. We lowered the container memory limit from 1 GiB to 512 MiB. "
                "Give two checks and one mitigation."
            ),
            document_filenames=["incident-test.txt"],
            response_mode=mode,
        ),
        db=object(),
        current_user=SimpleNamespace(id="owner"),
    )
    events = [event async for event in response.body_iterator]

    assert events[0]["event"] == "session"
    assert events[-1]["event"] == "done"
    result = json.loads(next(event["data"] for event in events if event["event"] == "result"))["data"]
    assert result["response_mode"] == mode
    assert len(result["question_results"]) == answer_count
    assert all(item["status"] == "answered" for item in result["question_results"])
    assert result["natural_response"].startswith(expected)
    assert result["natural_response"].count("**Question ") == answer_count


@pytest.mark.asyncio
async def test_quick_question_list_uses_one_model_call_for_all_unmatched_questions(monkeypatch):
    invoke = AsyncMock(return_value=SimpleNamespace(content="1. Blue. [done]\n3. Pacific. [done]"))
    model = SimpleNamespace(bind=lambda **kwargs: SimpleNamespace(ainvoke=invoke))
    monkeypatch.setattr(quick_reply, "get_llm", lambda **kwargs: model)
    reply = await quick_reply.get_quick_document_reply(
        "",
        "Practice questions\n\n"
        "3. What color is a clear sky?\n\n"
        "4. Pods report OOMKilled. The memory limit dropped from 1 Gi to 512 Mi. Give two checks.\n\n"
        "8. What is the largest ocean?",
        [],
    )

    answers = reply.split("\n\n---\n\n")
    assert answers[0] == "**Question 3**\n\nBlue."
    assert answers[1].startswith("**Question 4**\n\n**Hypothesis** The 512 Mi limit")
    assert answers[2] == "**Question 8**\n\nPacific."
    invoke.assert_awaited_once()


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("content", "questions"),
    [
        ("Hypothesis: A delayed worker. Check:", "1. Why is the worker slow?"),
        ("1. Blue. [done]\n2. The largest ocean is", "1. What color is the sky?\n\n2. What's the largest ocean?"),
    ],
)
async def test_quick_question_list_does_not_render_cut_off_text(monkeypatch, content, questions):
    invoke = AsyncMock(return_value=SimpleNamespace(content=content, response_metadata={"finish_reason": "length"}))
    model = SimpleNamespace(bind=lambda **kwargs: SimpleNamespace(ainvoke=invoke))
    monkeypatch.setattr(quick_reply, "get_llm", lambda **kwargs: model)

    reply = await quick_reply.get_quick_document_reply("", "Practice questions\n\n" + questions, [])

    assert "A complete answer wasn't available" in reply
    assert "Check:" not in reply
    assert "The largest ocean is" not in reply
    if "Blue." in content:
        assert "**Question 1**\n\nBlue." in reply
    invoke.assert_awaited_once()


@pytest.mark.asyncio
async def test_quick_document_context_goes_to_one_bounded_model_call(monkeypatch):
    invoke = AsyncMock(return_value=SimpleNamespace(content="The service restarted at 10:00."))
    model = SimpleNamespace(bind=lambda **kwargs: SimpleNamespace(ainvoke=invoke))
    monkeypatch.setattr(quick_reply, "get_llm", lambda **kwargs: model)
    reply = await quick_reply.get_quick_document_reply(
        "When did the service restart?", "The service restarted at 10:00.", []
    )

    assert reply == "The service restarted at 10:00."
    invoke.assert_awaited_once()
    role, content = invoke.await_args.args[0][-1]
    assert role == "user"
    assert json.loads(content) == {
        "request": "When did the service restart?", "uploaded_text": "The service restarted at 10:00."
    }


@pytest.mark.asyncio
@pytest.mark.parametrize("mode", ["quick", "analysis"])
async def test_stream_answers_queue_time_vs_execution_without_inference(monkeypatch, mode):
    query = (
        "After a release, large CSV exports are taking five minutes instead of 30 seconds. "
        "Small exports are still fast, and database query times haven't changed. "
        "Give two plausible causes and one read-only check for each. How would you tell whether large "
        "exports spend extra time waiting for a worker or actually running on one?"
    )
    monkeypatch.setattr(stream.settings, "ALLOW_GUEST_ANALYSIS", True)
    monkeypatch.setattr(stream, "apply_guardrails", lambda value, **kwargs: value)

    def unexpected(*args, **kwargs):
        pytest.fail("An explicit queue-versus-execution question needs no model call")

    monkeypatch.setattr(quick_reply, "get_llm", unexpected)
    monkeypatch.setattr(stream, "IncidentOrchestrator", unexpected)
    response = await stream.stream_incident(
        IncidentStreamRequest(query=query, response_mode=mode), db=None, current_user=None
    )
    events = [event async for event in response.body_iterator]

    assert [event["event"] for event in events] == ["session", "result", "done"]
    result = json.loads(events[1]["data"])["data"]
    assert result["response_mode"] == mode
    assert "queued-to-started" in result["natural_response"]
    assert "started-to-finished" in result["natural_response"]


@pytest.mark.asyncio
async def test_lfm3_retries_a_truncated_quick_reply_once(monkeypatch):
    invoke = AsyncMock(side_effect=[
        SimpleNamespace(content="The difference is", response_metadata={"finish_reason": "length"}),
        SimpleNamespace(content="Latency measures the time a request takes."),
    ])
    model = SimpleNamespace(bind=lambda **options: SimpleNamespace(ainvoke=invoke))
    monkeypatch.setattr(quick_reply, "get_llm", lambda **kwargs: model)
    monkeypatch.setattr(quick_reply.settings, "LLM_QUICK_MODEL", "lfm3:1.7b-q4_K_M")

    reply = await quick_reply.get_quick_reply("What is latency?", [], require_complete=True, retry_truncated=True)

    assert reply == "Latency measures the time a request takes."
    assert invoke.await_count == 2
    assert "at most 60 words" in invoke.await_args.args[0][0][1]


@pytest.mark.asyncio
async def test_quick_reply_cancels_inference_at_its_deadline(monkeypatch):
    async def wait_for_cancellation(_):
        await asyncio.Event().wait()

    invocation = AsyncMock(side_effect=wait_for_cancellation)
    runner = SimpleNamespace(bind=lambda **kwargs: SimpleNamespace(ainvoke=invocation))
    monkeypatch.setattr(quick_reply, "get_llm", lambda **kwargs: runner)
    monkeypatch.setattr(quick_reply.settings, "LLM_QUICK_TIMEOUT_SECONDS", 0.01)

    with pytest.raises(TimeoutError):
        await quick_reply.get_quick_reply("Hello", [])

    invocation.assert_awaited_once()


@pytest.mark.parametrize(
    ("query", "draft", "expected"),
    [
        (
            "Only v1.8 pods are slow. When should we roll back?",
            "Check pod logs. Rollback if 5xx persists >15 mins.",
            "Check pod logs. Consider rollback if the failure is isolated to the change and your policy allows it.",
        ),
        (
            "We roll back if HTTP errors persist over 20 percent.",
            "Rollback if 5xx exceeds 20%.",
            "Rollback if 5xx exceeds 20%.",
        ),
        (
            "Only new pods are affected.",
            "Roll back if failures remain isolated to the new pods.",
            "Roll back if failures remain isolated to the new pods.",
        ),
        (
            "Only the v1.8 pods fail.",
            "Roll back if v1.8 exceeds 2.5% errors.",
            "Consider rollback if the failure is isolated to the change and your policy allows it.",
        ),
    ],
)
def test_quick_rollback_does_not_invent_a_threshold(query, draft, expected):
    assert quick_reply._ground_rollback(draft, query) == expected


@pytest.mark.parametrize(
    ("draft", "expected"),
    [
        (
            "Mitigation: Pause the export job immediately.",
            "Mitigation: If checks confirm the cause and the change is safe, pause the export job.",
        ),
        (
            "**Mitigation:** Immediately restart checkout-api.",
            "**Mitigation:** If checks confirm the cause and the change is safe, restart checkout-api.",
        ),
        (
            "Mitigation: If the export holds most connections and can be safely paused, throttle it.",
            "Mitigation: If the export holds most connections and can be safely paused, throttle it.",
        ),
        (
            "Checks: Check whether the export was paused. Mitigation: Review the export schedule.",
            "Checks: Check whether the export was paused. Mitigation: Review the export schedule.",
        ),
    ],
)
def test_quick_reply_qualifies_imperative_mitigation(draft, expected):
    assert quick_reply._qualify_mitigation(draft) == expected


@pytest.mark.asyncio
async def test_quick_reply_qualifies_the_model_response(monkeypatch):
    draft = SimpleNamespace(content="Mitigation: Pause the export job immediately.")
    invoke = AsyncMock(return_value=draft)
    runner = SimpleNamespace(bind=lambda **kwargs: SimpleNamespace(ainvoke=invoke))
    monkeypatch.setattr(quick_reply, "get_llm", lambda **kwargs: runner)

    reply = await quick_reply.get_quick_reply("What should we do about DB pool exhaustion?", [])

    assert reply == (
        "Mitigation: If checks confirm the cause and the change is safe, pause the export job."
    )
    invoke.assert_awaited_once()



def test_quick_reply_checks_who_is_using_a_saturated_pool():
    query = "An export started at noon and the database connection pool is now full."
    draft = "Hypothesis: Export load. Checks: Verify the pool is full. Mitigation: Throttle the export."
    assert quick_reply._focus_incident_checks(draft, query) == (
        "Hypothesis: Export load. "
        "Checks: Check API connection wait time and count active connections by workload. "
        "Mitigation: Throttle the export."
    )


def test_quick_reply_preserves_checks_without_pool_saturation():
    query = "The database connection pool is not full. New pods have payment timeouts."
    draft = "Checks: Compare route settings across the two versions."
    assert quick_reply._focus_incident_checks(draft, query) == draft


def test_quick_rollback_drops_an_unsupplied_version_and_unitless_limit():
    answer = "Rollback: Revert v1.8 to v1.7 if pool size drops below 50."
    assert quick_reply._ground_rollback(answer, "Only v1.8 pods fail.") == (
        "Rollback: Consider rollback if the failure is isolated to the change and your policy allows it."
    )



def test_quick_reply_uses_a_version_specific_failure_to_prioritize_the_rollout():
    query = "We deployed checkout-api v1.8 at 10:00. Only new pods are affected."
    draft = "Hypothesis: A network glitch. Checks: Inspect logs. Mitigation: Compare the pods."
    assert quick_reply._focus_incident_checks(draft, query) == (
        "Hypothesis: The latest deployment is the leading suspect because only the updated instances fail. "
        "Checks: Compare errors by version, test dependencies from both versions, and diff their settings. "
        "Mitigation: Compare the pods."
    )


def test_quick_reply_removes_unsupplied_time_from_rollback_trigger():
    query = "Five minutes after the rollout, HTTP errors increased."
    draft = "Rollback Trigger: Roll back if errors continue for 5 minutes."
    assert quick_reply._ground_rollback(draft, query) == (
        "Rollback Trigger: Consider rollback if the failure is isolated to the change and your policy allows it."
    )



def test_quick_reply_fills_a_requested_rollback_when_the_model_omits_it():
    query = "We deployed v2. Only new pods are affected. Give a rollback trigger."
    draft = "Hypothesis:Network. Checks:Pod status."
    assert quick_reply._focus_incident_checks(draft, query) == (
        "Hypothesis: The latest deployment is the leading suspect because only the updated instances fail. "
        "Checks: Compare errors by version, test dependencies from both versions, and diff their settings."
        + chr(10)
        + "Rollback: Consider rollback if the failure is isolated to the change and your policy allows it."
    )



def test_quick_reply_replaces_a_rollback_trigger_that_ignores_rollout_evidence():
    query = "We deployed v2. Only new pods are affected. Give a rollback trigger."
    draft = "Rollback Trigger: If pods restart successfully."
    assert quick_reply._focus_incident_checks(draft, query) == (
        "Rollback Trigger: Consider rollback if the failure is isolated to the change and your policy allows it."
    )



@pytest.mark.asyncio
async def test_quick_cache_triage_checks_expiry_and_uses_the_provided_restore_value(monkeypatch):
    query = (
        "We shortened the product-api cache TTL from 10 minutes to 30 seconds. "
        "The cache hit rate dropped from 92% to 28%. "
        "Give a hypothesis, two read-only checks, and a mitigation only if confirmed."
    )

    def unexpected_model_call(**kwargs):
        pytest.fail("There is enough supplied evidence for the cache triage response")

    monkeypatch.setattr(quick_reply, "get_llm", unexpected_model_call)
    reply = await quick_reply.get_quick_reply(query, [])

    assert "expire after 30 seconds" in reply
    assert "database calls" in reply
    assert "If expirations explain the misses and freshness allows, restore the previous TTL of 10 minutes" in reply
    assert len(reply.split()) <= 40


@pytest.mark.parametrize(
    "description",
    [
        "We changed the cache TTL from 30 seconds to 10 minutes. The cache hit rate dropped.",
        "We changed the cache TTL from 10 minutes to 30 seconds. The cache hit rate improved.",
    ],
)
def test_quick_cache_triage_requires_a_shorter_ttl_and_a_miss_signal(description):
    assert quick_reply._cache_ttl_triage(
        f"{description} Give checks and a conditional mitigation."
    ) is None


@pytest.mark.asyncio
async def test_full_question_reply_keeps_the_requested_number_of_observations(monkeypatch):
    response = SimpleNamespace(content=(
        "Checks:\n1. Compare the job's timer reading just before and after suspend.\n"
        "2. Review host logs."
    ))
    invoke = AsyncMock(return_value=response)
    monkeypatch.setattr(quick_reply, "get_llm", lambda **kwargs: SimpleNamespace(
        bind=lambda **options: SimpleNamespace(ainvoke=invoke),
    ))
    reply, results = await quick_reply.answer_document_questions([
        ("1", "A job's timer jumps after suspend. What read-only observation would help?")
    ], mode="analysis")
    assert "Compare the job's timer reading" in reply
    assert "Review host logs" not in reply
    assert results[0]["status"] == "answered"


@pytest.mark.asyncio
async def test_batch_keeps_incomplete_checks_marked_for_follow_up(monkeypatch):
    invoke = AsyncMock(return_value=SimpleNamespace(content="Checks:"))
    runner = SimpleNamespace(bind=lambda **kwargs: SimpleNamespace(ainvoke=invoke))
    monkeypatch.setattr(quick_reply, "get_llm", lambda **kwargs: runner)
    _, results = await quick_reply.answer_document_questions([
        ("1", "What read-only observation would identify the queue delay?")
    ], mode="analysis")
    assert results[0]["status"] == "needs_follow_up"
    assert invoke.await_count == 2


@pytest.mark.asyncio
@pytest.mark.parametrize("mode", ["quick", "analysis"])
async def test_fast_chat_answers_supported_pattern_and_requests_evidence_for_unknown(monkeypatch, mode):
    monkeypatch.setattr(stream.settings, "ALLOW_GUEST_ANALYSIS", True)
    monkeypatch.setattr(stream.settings, "LLM_FAST_CHAT", True)
    monkeypatch.setattr(stream, "apply_guardrails", lambda value, **kwargs: value)

    def unexpected(*args, **kwargs):
        pytest.fail("Fast chat should use a checked answer or request evidence without model inference")

    monkeypatch.setattr(stream, "get_quick_reply", unexpected)
    monkeypatch.setattr(stream, "IncidentOrchestrator", unexpected)
    for query, expected in [
        (
            "After an API gateway update, one customer starts getting HTTP 429 errors. "
            "Their request rate stayed flat, and other customers are unaffected. "
            "Give two plausible causes and one read-only check for each. How would you tell whether "
            "their rate limit was lowered or their requests are being counted together with another customer's?",
            ("customer-specific limit", "effective limit, window, and policy", "same key"),
        ),
        ("The new release is acting oddly. Tell me what broke.", ("don’t have a verified answer",)),
    ]:
        response = await stream.stream_incident(
            IncidentStreamRequest(query=query, response_mode=mode), db=None, current_user=None
        )
        events = [event async for event in response.body_iterator]
        assert [event["event"] for event in events] == ["session", "result", "done"]
        result = json.loads(events[1]["data"])["data"]
        assert result["response_mode"] == mode
        assert all(fragment in result["natural_response"] for fragment in expected)


@pytest.mark.asyncio
@pytest.mark.parametrize("mode", ["quick", "analysis"])
@pytest.mark.parametrize("known_incident", [False, True])
async def test_model_only_stream_uses_the_model_in_both_modes(monkeypatch, mode, known_incident):
    query = (
        "Pods report OOMKilled. The memory limit dropped from 1 Gi to 512 Mi. Give two checks."
        if known_incident else
        "I'd sharpen the second check by comparing expired cache misses with database calls for the same requests."
    )
    monkeypatch.setattr(stream.settings, "LLM_MODEL_ONLY", False)
    assert bool(quick_reply.get_grounded_quick_reply(query)) == known_incident
    monkeypatch.setattr(stream.settings, "LLM_MODEL_ONLY", True)
    monkeypatch.setattr(stream.settings, "LLM_FAST_CHAT", True)
    monkeypatch.setattr(stream.settings, "ALLOW_GUEST_ANALYSIS", True)
    monkeypatch.setattr(stream, "apply_guardrails", lambda value, **kwargs: value)
    expected = (
        "Compare peak memory and termination events for the same container."
        if known_incident else
        "This check links expired entries to database calls at request level."
    )
    runner = AsyncMock(return_value=SimpleNamespace(content=expected))
    monkeypatch.setattr(
        quick_reply, "get_llm",
        lambda **kwargs: SimpleNamespace(bind=lambda **options: SimpleNamespace(ainvoke=runner)),
    )

    def unexpected_orchestration():
        pytest.fail("Model-only Analysis should use the direct reply path")

    monkeypatch.setattr(stream, "IncidentOrchestrator", unexpected_orchestration)
    response = await stream.stream_incident(
        IncidentStreamRequest(query=query, response_mode=mode), db=None, current_user=None
    )
    events = [event async for event in response.body_iterator]
    assert events[-1]["event"] == "done"
    result = json.loads(events[1]["data"])["data"]
    assert result["natural_response"] == expected
    assert result["response_mode"] == mode
    runner.assert_awaited_once()
    assert runner.await_args.args[0][-1] == ("user", query)


@pytest.mark.asyncio
async def test_model_only_retries_incomplete_checks_using_the_same_question(monkeypatch):
    monkeypatch.setattr(quick_reply.settings, "LLM_MODEL_ONLY", True)
    query = "Jobs finish late. Give two read-only checks."
    answer = (
        "**Read-only checks**\n\n"
        "1. Compare job enqueue and start times. A longer gap supports queueing.\n"
        "2. Compare start and finish times. A longer gap supports slower execution."
    )
    invoke = AsyncMock(side_effect=[
        SimpleNamespace(content="**Read-only checks**\n1. Compare job enqueue and start times."),
        SimpleNamespace(content=answer),
    ])
    monkeypatch.setattr(
        quick_reply, "get_llm",
        lambda **kwargs: SimpleNamespace(bind=lambda **options: SimpleNamespace(ainvoke=invoke)),
    )
    assert await quick_reply.get_quick_reply(query, [], require_complete=True) == answer
    assert invoke.await_count == 2
    assert all(call.args[0][-1] == ("user", query) for call in invoke.await_args_list)


@pytest.mark.asyncio
async def test_explicit_full_analysis_runs_agents_in_model_only_mode(monkeypatch):
    monkeypatch.setattr(stream.settings, "LLM_MODEL_ONLY", True)
    monkeypatch.setattr(stream.settings, "ALLOW_GUEST_ANALYSIS", True)
    monkeypatch.setattr(stream, "apply_guardrails", lambda text, **kwargs: text)
    selected = {}

    class Orchestrator:
        async def run_with_stream(self, query, session_id, **kwargs):
            selected.update(kwargs)
            yield stream.StreamEvent(
                event="result", agent="orchestrator", status="complete",
                data={"natural_response": "Agent report."},
            )

    monkeypatch.setattr(stream, "IncidentOrchestrator", Orchestrator)
    reply = AsyncMock(side_effect=AssertionError("Full mode must use the agents"))
    monkeypatch.setattr(stream, "get_quick_reply", reply)
    request = IncidentStreamRequest(
        query="Explain the incident in the attached report.",
        document_context="Questions\n\n1. Why did checkout fail?\n\n2. When did it start?",
        document_filenames=["report.txt"],
        enabled_agents=["ops_analyst"],
        response_mode="analysis",
        full_analysis=True,
    )
    response = await stream.stream_incident(request, db=None, current_user=None)
    events = [event async for event in response.body_iterator]
    assert events[-1]["event"] == "done"
    result = json.loads(events[1]["data"])
    assert result["data"]["natural_response"] == "Agent report."
    assert result["agent"] == "orchestrator" and result["status"] == "complete"
    assert selected["document_context"] == request.document_context
    assert selected["enabled_agents"] == {"document_processor", "ops_analyst"}
    assert not selected["use_playbooks"]
    reply.assert_not_called()


@pytest.mark.asyncio
async def test_exact_bullet_format_gets_a_bounded_retry(monkeypatch):
    monkeypatch.setattr(quick_reply.settings, "LLM_MODEL_ONLY", True)
    good = "- Latency is time per operation.\n- Throughput is operations per second."
    runner = AsyncMock(side_effect=[
        SimpleNamespace(content=good + "\n\nLet me know if you have questions."),
        SimpleNamespace(content=good),
    ])
    monkeypatch.setattr(
        quick_reply, "get_llm",
        lambda **kwargs: SimpleNamespace(bind=lambda **options: SimpleNamespace(ainvoke=runner)),
    )
    result = await quick_reply.get_quick_reply("Give exactly two short bullets about latency and throughput.", [])
    assert result == good
    assert runner.await_count == 2
