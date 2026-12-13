from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from app.services import quick_reply
from app.services.quick_triage import matching_triage_replies


@pytest.mark.parametrize(
    ("query", "needed"),
    [
        (
            "The email queue grew from 200 to 8,000 jobs after worker concurrency dropped from 12 to 4. "
            "Incoming volume and processing time stayed steady. Give checks and a mitigation.",
            ("active concurrency", "completions and arrivals per minute", "spare capacity", "toward 12"),
        ),
        (
            "We cut consumer concurrency from 20 to 8. Queue depth climbed steadily. "
            "Give a hypothesis, read-only checks, and a conditional mitigation.",
            ("completions and arrivals", "toward 20"),
        ),
        (
            "One server's disk reached 98% after log rotation stopped. Jobs report no space left. "
            "Other servers are healthy. Give checks and a safe mitigation.",
            ("largest files", "last rotation", "closed logs", "retention allows"),
        ),
        (
            "Log rotation failed overnight. The filesystem hit 100% and jobs cannot write. "
            "Give read-only checks and a mitigation.",
            ("largest files", "restore rotation"),
        ),
        (
            "API errors rose after a deployment, but old and new pods are equally affected. "
            "Traffic doubled at the same time. Give two causes and a read-only check.",
            ("shared config or dependency", "matched request rates", "favor saturation"),
        ),
        (
            "After a rollout both revisions see errors. Request rate increased. "
            "Give possible causes and checks.",
            ("matched request rates", "shared change"),
        ),
    ],
)
def test_triage_playbooks_use_checks_that_distinguish_causes(query, needed):
    replies = matching_triage_replies(query)
    assert len(replies) == 1
    for detail in needed:
        assert detail in replies[0]


@pytest.mark.parametrize(
    "query",
    [
        "Worker concurrency dropped from 12 to 4, but queue size stayed level. Give checks.",
        "Consumer concurrency fell from 4 to 12 and the queue grew. Give checks.",
        "Disk reached 98%. Log rotation is healthy. Give checks.",
        "API errors rose after a deployment. Only new pods are affected. Traffic doubled. Give checks.",
        "How does log rotation work when the disk is healthy?",
    ],
)
def test_triage_playbooks_require_their_evidence(query):
    assert matching_triage_replies(query) == []


@pytest.mark.asyncio
async def test_quick_incident_uses_grounded_reply_without_waiting_for_a_model(monkeypatch):
    query = "Worker concurrency dropped from 9 to 3. The backlog grew. Give checks and a mitigation."
    model = AsyncMock()
    monkeypatch.setattr(quick_reply, "get_llm", model)

    reply = await quick_reply.get_quick_reply(query, [])

    assert "toward 9" in reply
    model.assert_not_called()


def test_checks_only_request_does_not_add_a_change():
    query = "Worker concurrency dropped from 12 to 4 and the queue grew. Give two read-only checks."
    [reply] = matching_triage_replies(query)
    assert "completions and arrivals" in reply
    assert "Mitigation" not in reply


@pytest.mark.asyncio
async def test_competing_playbook_matches_use_one_model_call(monkeypatch):
    query = (
        "Worker concurrency dropped from 9 to 3 and the backlog grew. "
        "Log rotation stopped and jobs report no space left. Give checks."
    )
    reply = "Check the storage failure and compare worker completions with incoming jobs."
    call = AsyncMock(return_value=SimpleNamespace(content=reply))
    model = SimpleNamespace(bind=lambda **options: SimpleNamespace(ainvoke=call))
    monkeypatch.setattr(quick_reply, "get_llm", lambda **options: model)

    assert await quick_reply.get_quick_reply(query, []) == reply
    call.assert_awaited_once()



@pytest.mark.parametrize(
    ("query", "expected", "unexpected"),
    [
        (
            "Checkout errors rose after today's update. Only the new pods are affected. "
            "What are two checks?",
            ("leading suspect", "readiness and restart counts", "startup logs", "request errors"),
            "missing dependencies",
        ),
        (
            "We rolled out v2. Only new pods are affected. They show ImagePullBackOff. Give two checks.",
            ("image pull failure", "pod events", "pull secret references"),
            "runtime regression",
        ),
        (
            "After checkout-api v1.8 rolled out, HTTP 5xx rose from 1% to 20%. Only new pods are affected. "
            "Logs show timeouts to payment-service, and database metrics are steady. "
            "Give the leading hypothesis, three read-only checks, and a rollback condition.",
            ("disrupted payment-service calls", "connectivity from both versions", "3. Diff endpoint", "isolated to the rollout"),
            "increase the timeout",
        ),
        (
            "After yesterday's update, only new pods are affected. New pods are Ready, "
            "but checkout requests time out. Give two checks.",
            ("runtime regression", "downstream connectivity"),
            "missing dependencies",
        ),
        (
            "Jobs fail with No space left on device. Disk space is 68% used, inode usage is 100%. "
            "Give two checks and a safe mitigation.",
            ("Inode exhaustion", "Count files by directory", "stale and unused"),
            "stop the service",
        ),
    ],
)
def test_quick_triage_uses_observed_failure_signals(query, expected, unexpected):
    [reply] = matching_triage_replies(query)
    for detail in expected:
        assert detail in reply
    assert unexpected not in reply
    assert "\n\n1. " in reply
    assert "\n2. " in reply


@pytest.mark.asyncio
async def test_new_pod_triage_does_not_start_model_inference(monkeypatch):
    model = AsyncMock()
    monkeypatch.setattr(quick_reply, "get_llm", model)
    reply = await quick_reply.get_quick_reply(
        "Only new pods are affected after the update. Give a hypothesis and two checks.", []
    )
    assert "readiness and restart counts" in reply
    model.assert_not_called()


def test_model_triage_formats_inline_labels_as_separate_blocks():
    from app.services.quick_triage import format_triage_reply

    draft = "**Hypothesis:** A startup issue. Check 1: Review logs. Check 2: Compare readiness."
    reply = format_triage_reply(draft, "Give me a hypothesis and two checks.")
    assert reply == (
        "**Hypothesis**\n\nA startup issue.\n\n"
        "**Check 1**\n\nReview logs.\n\n**Check 2**\n\nCompare readiness."
    )


def test_formatting_leaves_an_exact_reply_and_a_code_block_intact():
    from app.services.quick_triage import format_triage_reply

    draft = "Hypothesis: A greeting. Checks: None."
    assert format_triage_reply(draft, "Reply with the exact text supplied.") == draft
    fenced = "Hypothesis: Startup failure. Checks: Run logs.\n```sh\nkubectl logs example\n```"
    assert format_triage_reply(fenced, "Give checks.") == fenced


@pytest.mark.parametrize(
    ("query", "expected"),
    [
        (
            "After a deployment, checkout pods began restarting with OOMKilled. "
            "The new version lowered the memory limit from 512 MiB to 256 MiB. "
            "Old pods still use about 340 MiB and are healthy. In 45 words or fewer, give the leading "
            "hypothesis, two read-only checks, and one mitigation if the checks confirm it.",
            ("256 MiB limit", "effective limit and last termination reason", "before restarts", "restore 512 MiB"),
        ),
        (
            "After a rollout, only the new checkout pods restart with `OOMKilled`. "
            "We lowered the container memory limit from 1 GiB to 512 MiB. The old pods are healthy. "
            "In 45 words or fewer, give the likely cause, two read-only checks, and one mitigation if confirmed.",
            ("512 MiB limit", "effective limit and last termination reason", "before restarts", "restore 1 GiB"),
        ),
        (
            "Some customers get a certificate has expired error. It only happens through one of our two load "
            "balancers. The TLS certificate was renewed yesterday, and the application hasn’t changed. "
            "In 45 words or fewer, give the most likely cause, two read-only checks, and one fix if confirmed.",
            ("still serves the expired certificate", "same hostname", "certificate binding", "attach the renewed certificate"),
        ),
    ],
)
@pytest.mark.asyncio
async def test_observed_signals_get_short_checks_and_conditional_fixes_without_inference(monkeypatch, query, expected):
    model = AsyncMock()
    monkeypatch.setattr(quick_reply, "get_llm", model)

    reply = await quick_reply.get_quick_reply(query, [])

    assert all(detail in reply for detail in expected)
    assert "\n\n1. " in reply and "\n2. " in reply
    assert "**Mitigation** If confirmed" in reply
    assert len(reply.split()) <= 45
    model.assert_not_called()


def test_specific_memory_evidence_takes_priority_over_generic_rollout_checks():
    query = (
        "After a deployment, only the new pods are affected. Containers report OOMKilled. "
        "The container's memory limit was lowered from 1 Gi to 768 Mi. Give two read-only checks."
    )
    [reply] = matching_triage_replies(query)
    assert "768 Mi limit" in reply
    assert "last termination reason" in reply
    assert "Mitigation" not in reply


@pytest.mark.parametrize(
    "query",
    [
        "Containers are OOMKilled. The memory limit changed from 512 MiB to 1 GiB. Give two checks.",
        "Containers are OOMKilled. The memory limit changed from 1 GiB to 1024 MiB. Give two checks.",
        "Pods report CrashLoopBackOff. The memory limit dropped from 1Gi to 768Mi. Give two checks.",
        "Both load balancers return 'certificate has expired'. The TLS certificate was renewed. Give two checks.",
        "Clients only see 'certificate has expired' through one load balancer. Give two checks.",
        "Clients only see 'certificate has expired' through more than one load balancer. "
        "The TLS certificate was renewed. Give two checks.",
    ],
)
def test_specific_fixes_require_matching_incident_evidence(query):
    assert matching_triage_replies(query) == []


def test_rollout_503_reply_uses_reported_scope_and_requested_sections():
    query = (
        "After a rollout, only the new `inventory-api` pods return HTTP 503. The old pods are healthy. "
        "Give the leading hypothesis, two read-only checks, and when to consider rollback."
    )
    [reply] = matching_triage_replies(query)
    assert "rollout likely introduced a regression" in reply
    assert "readiness, pod events, and HTTP errors" in reply
    assert "endpoint membership and configuration" in reply
    assert "previous revision is healthy and safe to restore" in reply
    assert "probe timeout" not in reply
    assert reply.count("\n1. ") == 1 and reply.count("\n2. ") == 1 and "\n3. " not in reply
    assert matching_triage_replies(query.replace("two read-only checks", "four read-only checks")) == []


def test_rollout_503_reply_requires_isolation():
    query = (
        "After rollout, old and new inventory-api pods return HTTP 503 at the same rate. "
        "Give two read-only checks and a rollback condition."
    )
    assert matching_triage_replies(query) == []


@pytest.mark.parametrize("reported", ["logged", "reported", "recorded"])
def test_storage_playbook_requires_reported_io_errors_and_checks_the_same_mount(reported):
    query = (
        "At 11:05, report-worker started logging Read-only file system errors. "
        f"Only pods on one node are affected, and that node {reported} disk I/O errors just before the failures. "
        "Pods on other nodes are healthy. Give the leading hypothesis, two read-only checks, and one "
        "mitigation to use only if the checks confirm the cause."
    )
    [reply] = matching_triage_replies(query)
    assert "may have forced" in reply
    assert "failing path shows `ro`" in reply
    assert "around the failure to that device" in reply
    assert "If confirmed, cordon" in reply
    assert "rescheduling capacity, disruption budgets, and volume mobility" in reply
    assert "saturation" not in reply and "immediately" not in reply
    assert matching_triage_replies(query.replace(f"{reported} disk", f"{reported} no disk")) == []


def test_quick_model_draft_keeps_changes_out_of_read_only_checks():
    from app.services.quick_triage import format_triage_reply

    draft = (
        "**Hypothesis** A rollout regression.\n\n"
        "**Read-only checks**\n- Compare readiness and restart counts.\n- Restart the workload.\n"
        "- Compare readiness and restart counts.\n- Inspect errors by revision.\n"
        "**Mitigation (if confirmed)** Drain the node immediately."
    )
    reply = format_triage_reply(draft, "Give two read-only checks and one mitigation if confirmed.")
    checks, mitigation = reply.split("**Mitigation**")

    assert "Restart the workload" not in checks
    assert checks.count("Compare readiness and restart counts") == 1
    assert "2. Inspect errors by revision." in checks
    assert "only after verifying rescheduling capacity, disruption budgets, and volume mobility" in mitigation
    assert "immediately" not in reply


def test_quick_model_draft_asks_for_evidence_instead_of_filling_missing_checks():
    from app.services.quick_triage import format_triage_reply

    reply = format_triage_reply(
        "Hypothesis: A network problem. Checks: Restart the gateway.",
        "Give three read-only checks.",
    )
    assert "Share the exact error, affected resource, and timing" in reply
    assert "Restart the gateway" not in reply


def test_read_only_review_keeps_a_drain_caution_and_respects_no_mitigation_request():
    from app.core.incident_advice import is_read_only_request, qualify_mitigations, wants_mitigation

    caution = "Do not drain the node while the volume is pinned."
    assert qualify_mitigations([caution]) == [caution]
    assert not wants_mitigation("Give two read-only checks, no mitigation.")
    assert not is_read_only_request("The filesystem is read-only. Give me a mitigation.")


def test_gateway_playbook_localizes_the_failure_to_the_path_that_differs():
    query = (
        "The checkout gateway returns HTTP 502, but direct requests to both application instances succeed. "
        "There was no app deployment. Give a hypothesis, two read-only checks, and one mitigation only if confirmed."
    )
    [reply] = matching_triage_replies(query)
    assert "gateway-to-backend path" in reply
    assert "gateway logs" in reply
    assert "targets, ports, and protocol" in reply
    assert "If a gateway setting is wrong" in reply
    assert "saturation" not in reply
    assert matching_triage_replies(query.replace("instances succeed", "instances fail")) == []


def test_timeout_mitigation_requires_a_confirmed_timeout_and_latency_evidence():
    from app.core.incident_advice import qualify_mitigations

    [mitigation] = qualify_mitigations(["Increase the gateway timeout."])
    assert "logs confirm timeouts" in mitigation
    assert "measured response times justify it" in mitigation
    assert "latency budget" in mitigation


@pytest.mark.parametrize(
    ("query", "required", "excluded"),
    [
        (
            "After the rollout, only the new pods are affected. They show ImagePullBackOff and the old "
            "pods still serve traffic. Give the likely cause and two read-only checks. No mitigation.",
            ("image pull failure", "image and pull secret references"),
            ("Rollback", "Mitigation"),
        ),
        (
            "API errors rose after a deployment. Old and new pods are equally affected. Traffic doubled "
            "at the same time. Give two plausible causes and one read-only comparison that distinguishes them.",
            ("old-version errors before versus after", "old versus new during rollout"),
            ("roll back",),
        ),
        (
            "Pods in one namespace time out when resolving internal service names. They can reach those "
            "services by IP. Pods in another namespace resolve the same names. Give two read-only checks "
            "and say what evidence would support changing DNS access.",
            ("identical DNS queries from both namespaces", "UDP/TCP 53", "blocked by its policy"),
            ("immediately",),
        ),
        (
            "The billing API got slower at noon. You have no deployment timeline, traffic data, or "
            "dependency metrics. Give two plausible hypotheses, one read-only check that could distinguish "
            "them, and the evidence needed before recommending a change.",
            ("Load saturation or a slow dependency", "healthy baseline", "Evidence needed"),
            ("due to high load",),
        ),
    ],
)
def test_extended_question_list_preserves_required_content_and_scope(query, required, excluded):
    [reply] = matching_triage_replies(query)
    assert all(detail in reply for detail in required)
    assert all(detail not in reply for detail in excluded)


def test_model_checks_keep_each_requested_comparison_and_its_result():
    from app.services.quick_triage import format_triage_reply

    draft = (
        "## Read-only checks\n\n"
        "1. Compare the same order on the primary and replica. "
        "If only the replica shows Pending, that supports replication lag.\n"
        "2. Inspect what the dashboard served from cache for the order. "
        "If the cached response shows Pending while the replica shows Completed, that supports stale cache.\n"
        "## Mitigation\n\nRestart the dashboard."
    )
    response = format_triage_reply(
        draft, "How would you tell replica lag from stale cache? Give one read-only check for each."
    )
    assert "1. Compare the same order on the primary and replica." in response
    assert "If only the replica shows Pending" in response
    assert "2. Inspect what the dashboard served from cache" in response
    assert "If the cached response shows Pending" in response
    assert "Restart the dashboard" not in response
