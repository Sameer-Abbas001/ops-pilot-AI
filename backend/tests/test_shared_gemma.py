from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock

import pytest

from app.services import quick_reply
from settings import Settings, settings


@pytest.fixture
def shared(monkeypatch):
    for key, value in {
        "SHARED_GEMMA": True,
        "LLM_PROVIDER": "ollama",
        "LLM_MODEL_ONLY": True,
        "LLM_MODEL": "gemma3:270m",
        "LLM_QUICK_MODEL": "gemma3:270m",
        "LLM_QUICK_MAX_TOKENS": 112,
    }.items():
        monkeypatch.setattr(settings, key, value)
    model = Mock()
    model.bind.return_value.ainvoke = AsyncMock(
        return_value=SimpleNamespace(content="Latency measures elapsed time.")
    )
    monkeypatch.setattr(quick_reply, "get_llm", model)
    model.return_value = model
    return model


def test_shared_rejects_second_model():
    with pytest.raises(ValueError, match="Shared Gemma"):
        Settings(_env_file=None, SHARED_GEMMA=True, LLM_MODEL="gemma3:270m", LLM_QUICK_MODEL="other")


async def test_shared_playbooks_and_identity_skip_generation(shared):
    query = ("We renewed the TLS certificate yesterday. Clients see certificate has expired "
             "only through one of the two load balancers. Give a hypothesis, two read-only checks, "
             "and one fix if confirmed.")
    assert "load balancer" in await quick_reply.get_quick_reply(query, [], analysis=True)
    assert "gemma3:270m" in await quick_reply.get_quick_reply("What model do you use?", [])
    shared.assert_not_called()


@pytest.mark.parametrize("analysis,limit", [(False, 112), (True, 160)])
async def test_unmatched_request_uses_one_bounded_model_call(shared, analysis, limit):
    answer = await quick_reply.get_quick_reply("What does latency mean?", [], analysis=analysis)
    assert "elapsed" in answer
    shared.bind.assert_called_once_with(max_tokens=limit)
    shared.bind.return_value.ainvoke.assert_awaited_once()
    assert shared.call_args.kwargs["max_retries"] == 0


async def test_inspector_uses_only_reported_measurements(shared):
    from app.agents.shared_evidence import local_diagnostics

    reply, tools = await local_diagnostics(
        "general", "total_requests=10000, error_count=1200, window_minutes=5", "checkout"
    )
    assert tools == ["calculate_error_rate"]
    assert "12.0" in reply and "240.0" in reply and "recommendation" not in reply
    unavailable, _ = await local_diagnostics("check_service_health", "", "checkout")
    assert "unavailable" in unavailable
    shared.assert_not_called()


async def test_shared_connectors_require_scoped_read_operations(shared):
    from app.agents.shared_evidence import summarize_reads

    tool = SimpleNamespace(name="list_commits", args={"owner": {}, "repo": {}}, ainvoke=AsyncMock(return_value="ok"))
    shared.ainvoke = AsyncMock(return_value=SimpleNamespace(content="Observed a commit."))
    requests = [("list_commits", {"owner": "test", "repo": "sample", "per_page": 3})]
    summary, used = await summarize_reads(shared, [tool], requests)
    assert summary == "Observed a commit." and used == ["list_commits"]
    tool.ainvoke.assert_awaited_once_with({"owner": "test", "repo": "sample"})
    tool.args = {}
    _, used = await summarize_reads(shared, [tool], requests)
    assert not used
    assert tool.ainvoke.await_count == 1
