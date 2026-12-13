import asyncio
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import pytest

from app.agents.orchestrator.graph import IncidentOrchestrator
from settings import settings


@pytest.mark.asyncio
async def test_orchestrator_streams_all_steps(
    mock_classification,
    mock_search_output,
    mock_graph_output,
    mock_root_cause,
    mock_remediation,
):
    o = IncidentOrchestrator()
    with (
        patch.object(
            o._classifier, "run", new_callable=AsyncMock, return_value=mock_classification
        ),
        patch.object(o._extractor, "run", new_callable=AsyncMock, return_value=mock_search_output),
        patch.object(o._graph, "run", new_callable=AsyncMock, return_value=mock_graph_output),
        patch.object(
            o._web_searcher,
            "run",
            new_callable=AsyncMock,
            return_value=SimpleNamespace(combined_context="ctx", results=[], queries_used=[]),
        ),
        patch.object(o._repo_scout, "run", new_callable=AsyncMock,
                     return_value=SimpleNamespace(summary="No recent deploy.", tools_used=[])),
        patch.object(o._terraform_scout, "run", new_callable=AsyncMock,
                     return_value=SimpleNamespace(summary="No drift.", tools_used=[])),
        patch.object(o._ops_analyst, "run", new_callable=AsyncMock,
                     return_value=SimpleNamespace(result="High checkout latency.", tools_used=[], timed_out=False)),
        patch.object(o._crew, "run", new_callable=AsyncMock, return_value="crew report"),
        patch.object(o._root_cause, "run", new_callable=AsyncMock, return_value=mock_root_cause),
        patch.object(o._remediator, "run", new_callable=AsyncMock, return_value=mock_remediation),
        patch.object(o._conversationalist, "run", new_callable=AsyncMock,
                     return_value=SimpleNamespace(
                         natural_response="Check checkout latency.",
                         is_incident_relevant=True,
                         summary_for_history="Checkout latency incident.",
                     )),
    ):
        events = [e async for e in o.run_with_stream("Checkout slow", "test-session")]

    assert any(e.event == "result" for e in events)
    result = next(e for e in events if e.event == "result")
    assert "root_cause" in result.data
    assert "remediation_steps" in result.data
    assert "graph_context" in result.data
    assert result.data["natural_response"] == "Check checkout latency."
    assert not any(e.status == "error" for e in events)


@pytest.mark.asyncio
async def test_orchestrator_handles_agent_errors(mock_classification):
    o = IncidentOrchestrator()
    with (
        patch.object(
            o._classifier, "run", new_callable=AsyncMock, return_value=mock_classification
        ),
        patch.object(o._extractor, "run", new_callable=AsyncMock, side_effect=Exception("boom")),
        patch.object(o._graph, "run", new_callable=AsyncMock, side_effect=Exception("boom")),
        patch.object(o._web_searcher, "run", new_callable=AsyncMock, side_effect=Exception("boom")),
        patch.object(o._crew, "run", new_callable=AsyncMock, side_effect=Exception("boom")),
        patch.object(o._root_cause, "run", new_callable=AsyncMock, side_effect=Exception("boom")),
        patch.object(o._remediator, "run", new_callable=AsyncMock, side_effect=Exception("boom")),
        patch.object(o._conversationalist, "run", new_callable=AsyncMock, side_effect=Exception("boom")),
    ):
        events = [
            e async for e in o.run_with_stream(
                "Test", "test-session", enabled_agents={"orchestrator", "web_searcher", "crew"}
            )
        ]

    assert sum(1 for e in events if e.event == "result") == 1
    assert any(e.status == "error" for e in events)


@pytest.mark.asyncio
async def test_orchestrator_deadline_cancels_slow_agent_and_returns_available_findings(monkeypatch):
    orchestrator = IncidentOrchestrator()
    cancelled = asyncio.Event()

    async def stalled_classification(_):
        try:
            await asyncio.Event().wait()
        finally:
            cancelled.set()

    monkeypatch.setattr(settings, "LLM_ANALYSIS_TIMEOUT_SECONDS", 0.02)
    monkeypatch.setattr(orchestrator._classifier, "run", stalled_classification)
    query = "After a rollout, only new pods are affected. Give the likely cause and two checks."
    events = [event async for event in orchestrator.run_with_stream(query, "timeout-session")]

    assert cancelled.is_set()
    assert events[-2].step == "classify"
    assert events[-2].status == "error"
    assert events[-1].event == "result"
    assert events[-1].data["analysis_timed_out"] is True
    assert "rollout is the leading suspect" in events[-1].data["natural_response"]


@pytest.mark.asyncio
async def test_full_analysis_grounded_rollout_keeps_its_checks_and_condition(
    monkeypatch, mock_classification, mock_search_output, mock_graph_output,
):
    orchestrator = IncidentOrchestrator()
    monkeypatch.setattr(orchestrator._classifier, "run", AsyncMock(return_value=mock_classification))
    monkeypatch.setattr(orchestrator._extractor, "run", AsyncMock(return_value=mock_search_output))
    monkeypatch.setattr(orchestrator._graph, "run", AsyncMock(return_value=mock_graph_output))
    for agent in (orchestrator._root_cause, orchestrator._remediator, orchestrator._conversationalist):
        monkeypatch.setattr(agent, "run", AsyncMock(side_effect=AssertionError("Grounded rollout uses its playbook.")))
    query = (
        "After a rollout, only the new `inventory-api` pods return HTTP 503. The old pods are healthy. "
        "Give the leading hypothesis, two read-only checks, and when to consider rollback."
    )

    events = [e async for e in orchestrator.run_with_stream(query, "qa-rollout", enabled_agents={"orchestrator"})]
    response = events[-1].data

    assert response["root_cause"] == "The rollout likely introduced a regression in the new pods."
    assert len(response["remediation_steps"]) == 2
    assert response["rollback_condition"] in response["natural_response"]
    assert "probe timeout" not in response["natural_response"]
    assert not response["errors"]


@pytest.mark.asyncio
async def test_summary_failure_returns_findings_mitigation_and_requested_rollback(
    monkeypatch, mock_classification, mock_search_output, mock_graph_output, mock_root_cause, mock_remediation,
):
    orchestrator = IncidentOrchestrator()
    for agent, fixture in (
        (orchestrator._classifier, mock_classification),
        (orchestrator._extractor, mock_search_output),
        (orchestrator._graph, mock_graph_output),
        (orchestrator._root_cause, mock_root_cause),
    ):
        monkeypatch.setattr(agent, "run", AsyncMock(return_value=fixture))
    remediation = mock_remediation.model_copy(
        update={"rollback_steps": [], "mitigation_steps": mock_remediation.immediate_actions}
    )
    monkeypatch.setattr(orchestrator._remediator, "run", AsyncMock(return_value=remediation))
    monkeypatch.setattr(orchestrator._conversationalist, "run", AsyncMock(side_effect=ValueError("Incomplete JSON")))
    query = "Checkout latency rose after a config update. Give two checks and a rollback trigger."

    events = [e async for e in orchestrator.run_with_stream(query, "qa-summary", enabled_agents={"orchestrator"})]
    response = events[-1].data
    answer = response["natural_response"]

    assert response["root_cause"] in answer
    assert response["remediation_steps"][0] in answer
    assert response["mitigation_steps"][0] in answer
    assert response["rollback_condition"] in answer
    assert not response["rollback_steps"]
    assert any(e.step == "natural_response" and e.status == "error" for e in events)


@pytest.mark.asyncio
async def test_full_read_only_review_filters_changes_and_conditions_mitigation(
    monkeypatch, mock_classification, mock_search_output, mock_graph_output, mock_root_cause, mock_remediation,
):
    orchestrator = IncidentOrchestrator()
    for agent, fixture in (
        (orchestrator._classifier, mock_classification),
        (orchestrator._extractor, mock_search_output),
        (orchestrator._graph, mock_graph_output),
        (orchestrator._root_cause, mock_root_cause),
    ):
        monkeypatch.setattr(agent, "run", AsyncMock(return_value=fixture))
    step = mock_remediation.immediate_actions[0]
    known_good = step.model_copy(update={"action": "Compare error rates by instance."})
    duplicate = step.model_copy(update={"action": "Compare error rates by instance"})
    compare = step.model_copy(update={"action": "Inspect dependency logs for timeouts."})
    mutating = step.model_copy(update={"action": "Drain the affected node immediately."})
    mixed = step.model_copy(update={"action": "Inspect logs and restart the worker."})
    remediation = mock_remediation.model_copy(update={
        "immediate_actions": [known_good, duplicate, mutating, mixed, compare],
        "mitigation_steps": [mutating, mutating],
    })
    monkeypatch.setattr(orchestrator._remediator, "run", AsyncMock(return_value=remediation))
    writer = AsyncMock(side_effect=AssertionError("Reviewed checks are rendered directly."))
    monkeypatch.setattr(orchestrator._conversationalist, "run", writer)
    query = "Checkout latency rose. Give two read-only checks and one mitigation if confirmed."

    events = [e async for e in orchestrator.run_with_stream(query, "qa-review", enabled_agents={"orchestrator"})]
    reply = events[-1].data

    assert reply["remediation_steps"] == [known_good.action, compare.action]
    assert len(reply["mitigation_steps"]) == 1
    assert "disruption budgets, and volume mobility" in reply["mitigation_steps"][0]
    assert "immediately" not in reply["natural_response"]
    assert "Drain the affected node immediately." not in str(events)
    writer.assert_not_called()


@pytest.mark.asyncio
async def test_full_document_review_uses_source_without_inventing_an_incident(monkeypatch):
    orchestrator = IncidentOrchestrator()
    classifier = AsyncMock(side_effect=AssertionError("Guide review is not an incident"))
    writer = AsyncMock(return_value=SimpleNamespace(
        natural_response="This is a procedure. The source gives no deployment status.",
        summary_for_history="Reviewed the guide.",
    ))
    monkeypatch.setattr(orchestrator._classifier, "run", classifier)
    monkeypatch.setattr(orchestrator._conversationalist, "run", writer)
    guide = "Start the application. Check its health endpoint after deployment."
    events = [event async for event in orchestrator.run_with_stream(
        "Summarize the deployment guide.", "source-review", document_context=guide,
        enabled_agents={"document_processor"}, use_playbooks=False, allow_live_evidence=False,
    )]
    classifier.assert_not_called()
    assert writer.await_args.args[0].document_evidence == guide
    assert events[-1].data["is_incident_relevant"] is False
    assert "no deployment status" in events[-1].data["natural_response"]
