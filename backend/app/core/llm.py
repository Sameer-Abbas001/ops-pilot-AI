"""Create chat clients for the configured self-hosted model server."""

from __future__ import annotations

from langchain_openai import ChatOpenAI

from settings import settings


def get_llm(
    model_name: str | None = None,
    temperature: float | None = None,
    streaming: bool | None = None,
    max_retries: int | None = None,
) -> ChatOpenAI:
    return ChatOpenAI(
        model=model_name or settings.LLM_MODEL,
        api_key=settings.llm_client_key,
        base_url=settings.llm_chat_url,
        temperature=settings.LLM_TEMPERATURE if temperature is None else temperature,
        streaming=settings.LLM_STREAMING if streaming is None else streaming,
        max_retries=settings.LLM_MAX_RETRIES if max_retries is None else max_retries,
        timeout=settings.LLM_TIMEOUT_SECONDS,
        max_tokens=settings.LLM_MAX_TOKENS,
        **({"reasoning_effort": "none"} if settings.SHARED_QWEN else {}),
        stream_usage=False,
        use_responses_api=False,
    )


llm = get_llm()
