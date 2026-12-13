import pytest

from app.api.routes.settings import get_current_settings
from settings import Settings, settings


@pytest.mark.parametrize(
    ("provider", "endpoint", "expected"),
    [
        ("ollama", "", "http://legacy-ollama:11434/v1"),
        ("llama.cpp", "", "http://127.0.0.1:18081/v1"),
        ("llama.cpp", "http://bonsai:18081/", "http://bonsai:18081/v1"),
        ("llama.cpp", "http://bonsai:18081/v1/", "http://bonsai:18081/v1"),
    ],
)
def test_chat_url_uses_the_selected_provider(provider, endpoint, expected):
    configured = Settings(
        _env_file=None,
        LLM_PROVIDER=provider,
        LLM_BASE_URL=endpoint,
        OLLAMA_BASE_URL="http://legacy-ollama:11434",
    )

    assert configured.llm_chat_url == expected


@pytest.mark.asyncio
async def test_current_settings_show_the_bonsai_runtime(monkeypatch):
    monkeypatch.setattr(settings, "LLM_PROVIDER", "llama.cpp")
    monkeypatch.setattr(settings, "LLM_MODEL", "bonsai-2.5-27b")

    current = await get_current_settings()

    assert current["llm_provider"] == "llama.cpp"
    assert current["llm_model"] == "bonsai-2.5-27b"


def test_model_key_uses_the_configured_private_api_key():
    default = Settings(_env_file=None, LLM_PROVIDER="llama.cpp")
    configured = Settings(_env_file=None, LLM_PROVIDER="llama.cpp", LLM_API_KEY="example-test-key")
    assert default.llm_client_key == "llama.cpp"
    assert configured.llm_client_key == "example-test-key"
    assert "example-test-key" not in repr(configured)
