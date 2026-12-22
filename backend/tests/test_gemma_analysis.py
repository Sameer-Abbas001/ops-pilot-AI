from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock

import pytest

from app.services import quick_reply
from settings import Settings, settings


def test_shared_gemma_restricts_model_and_endpoint():
    config = dict(_env_file=None, SHARED_GEMMA=True, LLM_MODEL="gemma3:4b",
                  LLM_PROVIDER="ollama", LLM_BASE_URL="http://ollama:11434")
    assert Settings(**config).shared_ollama
    with pytest.raises(ValueError, match="Shared Gemma"):
        Settings(**config, LLM_QUICK_MODEL="other")
    with pytest.raises(ValueError, match="Shared Gemma"):
        Settings(**{**config, "LLM_BASE_URL": "https://untrusted.example"})


@pytest.fixture
def gemma(monkeypatch):
    for key, value in {
        "SHARED_GEMMA": True, "LLM_PROVIDER": "ollama",
        "LLM_MODEL_ONLY": True, "LLM_MODEL": "gemma3:4b", "LLM_QUICK_MODEL": "gemma3:4b",
        "LLM_QUICK_MAX_TOKENS": 240,
    }.items():
        monkeypatch.setattr(settings, key, value)
    model = Mock()
    monkeypatch.setattr(quick_reply, "get_llm", lambda **kwargs: model)
    model.bind.return_value.ainvoke = AsyncMock(return_value=SimpleNamespace(
        content="Inspect the effective policy.", response_metadata={"finish_reason": "stop"}
    ))
    return model


async def test_gemma_quick_and_identity(gemma):
    assert "gemma3:4b" in await quick_reply.get_quick_reply("What model do you use?", [])
    gemma.bind.assert_not_called()
    await quick_reply.get_quick_reply("Why is this namespace unreachable?", [])
    gemma.bind.assert_called_once_with(max_tokens=240)


async def test_gemma_retries_truncated_analysis_once(gemma):
    gemma.bind.return_value.ainvoke.side_effect = [
        SimpleNamespace(content="Partial", response_metadata={"finish_reason": "length"}),
        SimpleNamespace(content="Compare listener addresses.", response_metadata={"finish_reason": "stop"}),
    ]
    answer = await quick_reply.get_quick_reply("What causes refused connections?", [], analysis=True)
    assert answer == "Compare listener addresses."
    assert [call.kwargs["max_tokens"] for call in gemma.bind.call_args_list] == [768, 768]


async def test_gemma_never_returns_incomplete_text(gemma):
    gemma.bind.return_value.ainvoke.return_value = SimpleNamespace(
        content="Incomplete", response_metadata={"finish_reason": "length"}
    )
    with pytest.raises(ValueError, match="finish"):
        await quick_reply.get_quick_reply("What is a failed readiness probe?", [])
    assert gemma.bind.call_count == 2



async def test_gemma_reports_financial_risk_and_evidence(gemma):
    import json

    answer = await quick_reply.get_quick_reply(
        "Incident report in JSON. Incorrect balances, deadlocks, CPU 96%, replication lag 7 s. No duplicate payments.",
        [], analysis=True,
    )
    result = json.loads(answer)
    assert len(result) == 22
    assert " ".join(result["observations"]) == "Incorrect balances, deadlocks, CPU 96%, replication lag 7 s. No duplicate payments."
    assert result["verified_facts"] == [] and result["confidence_score"] is None
    assert "ledger" in str(result["diagnostic_checks"])
    assert "finance" in str(result["human_approval_required"])
    assert gemma.bind.call_count == 2  # Mock returns invalid JSON, then an explicit evidence-only report.
    assert "unverified" in result["incident_summary"]


async def test_gemma_does_not_purge_orders(gemma):
    answer = await quick_reply.get_quick_reply("Should I purge queued orders that are already paid?", [])
    assert "fulfillment" in answer
    gemma.bind.assert_not_called()


async def test_gemma_rejects_unsafe_model_suggestions(gemma):
    gemma.bind.return_value.ainvoke.return_value = SimpleNamespace(
        content="Purge the queue.", response_metadata={"finish_reason": "stop"}
    )
    answer = await quick_reply.get_quick_reply("How should we handle delayed jobs?", [])
    assert "Preserve the queue" in answer


async def test_gemma_retrieves_diagnostics(gemma):
    await quick_reply.get_quick_reply("Does low RAM prove swapping?", [])
    prompt = gemma.bind.return_value.ainvoke.call_args.args[0][0][1]
    assert "swap-in" in prompt


async def test_incident_redacts_secrets_and_rejects_unsupported_causes(gemma):
    import json

    gemma.bind.return_value.ainvoke.return_value = SimpleNamespace(
        content=json.dumps({
            "lead": "Secret rotation caused token expiration.",
            "check": "Compare JWT rejection rates across old and new replicas.",
            "alternative": "Redis may fail in 83% of calls.",
        }),
        response_metadata={"finish_reason": "stop"},
    )
    answer = await quick_reply.get_quick_reply(
        "Incident report in JSON. JWT verification failed with HTTP 401 after signing key rotation. "
        "Older pods reject 31% of calls. New pods accept the same tokens. token=private-example",
        [], analysis=True,
    )
    report = json.loads(answer)
    assert gemma.bind.call_count == 1
    assert "private-example" not in str(gemma.bind.return_value.ainvoke.call_args)
    assert "private-example" not in answer and "83%" not in answer and "31%" in answer
    assert "caused token expiration" not in answer
    assert "Compare JWT rejection rates" in str(report["diagnostic_checks"])
