import json
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from app.agents.graph_analyzer.agent import GraphAnalyzerAgent, GraphAnalyzerQueryInput
from mcp_servers.servers.ops_inspector import check_service_health
from settings import settings


_QUERY = GraphAnalyzerQueryInput(service="checkout-service", incident_type="latency")


@pytest.mark.asyncio
async def test_graph_disabled_does_not_query_data(monkeypatch):
    monkeypatch.setattr(settings, "NEO4J_LIVE_EVIDENCE", False)
    agent = GraphAnalyzerAgent()
    query = AsyncMock()
    monkeypatch.setattr(agent, "_query_neo4j", query)
    result = await agent.run(_QUERY)
    query.assert_not_called()
    assert result.evidence_source == "unavailable"


@pytest.mark.asyncio
async def test_graph_outage_returns_no_substitute_evidence(monkeypatch):
    monkeypatch.setattr(settings, "NEO4J_LIVE_EVIDENCE", True)
    with patch("app.agents.graph_analyzer.agent.neo4j_driver") as driver:
        driver.session.side_effect = ConnectionError
        result = await GraphAnalyzerAgent().run(_QUERY)
    assert result.evidence_source == "unavailable"
    assert not result.affected_services
    assert not result.recent_deployments


@pytest.mark.asyncio
async def test_graph_returns_only_records_from_neo4j(monkeypatch):
    monkeypatch.setattr(settings, "NEO4J_LIVE_EVIDENCE", True)
    agent = GraphAnalyzerAgent()
    monkeypatch.setattr(agent, "_query_neo4j", AsyncMock(return_value={
        "dependencies": [{"name": "postgres", "relation": "DEPENDS_ON"}],
        "upstream": [],
        "blast_radius": [],
        "deployments": [],
        "incidents": [],
        "entity_incidents": [],
        "config_changes": [],
        "runbooks": [{"id": "runbook-1"}],
        "ownership": [{"team": "checkout-team"}],
    }))
    result = await agent.run(_QUERY)
    assert result.evidence_source == "neo4j"
    assert [service.name for service in result.affected_services] == ["postgres"]
    assert result.affected_services[0].status == "unknown"
    assert result.runbooks == [{"id": "runbook-1"}]
    assert result.ownership == [{"team": "checkout-team"}]


@pytest.mark.asyncio
async def test_health_without_live_provider_reports_unavailable():
    result = json.loads(await check_service_health("payment-service"))
    assert result["status"] == "unavailable"
    assert result["evidence_source"] == "unavailable"
    assert "latency_ms" not in result


@pytest.mark.asyncio
async def test_demo_graph_is_rejected_before_fetching_topology(monkeypatch):
    monkeypatch.setattr(settings, "NEO4J_LIVE_EVIDENCE", True)
    with patch("app.agents.graph_analyzer.agent.neo4j_driver") as driver:
        session = driver.session.return_value.__aenter__.return_value
        marker = MagicMock(single=AsyncMock(return_value={"demo": True}))
        session.run = AsyncMock(return_value=marker)
        result = await GraphAnalyzerAgent().run(_QUERY)
    assert result.evidence_source == "unavailable"
    assert not result.affected_services
    session.run.assert_awaited_once()
