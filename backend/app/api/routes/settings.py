from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user
from app.db.models import User
from app.db.postgres import get_db
from app.schemas.settings import (
    LLMConfigPayload,
    SettingsResponse,
    UserPreferencesPayload,
    UserPreferencesResponse,
)
from app.services.settings_service import SettingsService
from settings import settings

router = APIRouter()
runtime_router = APIRouter()


@router.post("/llm", response_model=SettingsResponse)
async def update_llm_config(payload: LLMConfigPayload) -> SettingsResponse:
    raise HTTPException(403, "Model configuration is managed by the server.")


@router.post("/github", include_in_schema=False)
@router.post("/terraform", include_in_schema=False)
async def reject_runtime_integration_update() -> None:
    raise HTTPException(403, "Integration credentials are managed by the server.")


@router.get("/preferences", response_model=UserPreferencesResponse)
async def get_user_preferences(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> UserPreferencesResponse:
    return await SettingsService(db).get_preferences(current_user)


@router.put("/preferences", response_model=UserPreferencesResponse)
async def save_user_preferences(
    payload: UserPreferencesPayload,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> UserPreferencesResponse:
    return await SettingsService(db).save_preferences(current_user, payload)


@runtime_router.get("/", response_model=dict)
async def get_current_settings() -> dict:
    return {
        "llm_provider": settings.LLM_PROVIDER,
        "llm_model": settings.LLM_MODEL,
        "llm_quick_model": settings.LLM_QUICK_MODEL or settings.LLM_MODEL,
        "llm_temperature": settings.LLM_TEMPERATURE,
        "llm_max_retries": settings.LLM_MAX_RETRIES,
        "runtime_integration_settings": False,
        "guest_analysis_enabled": settings.ALLOW_GUEST_ANALYSIS or settings.STATELESS_CHAT,
        "stateless_chat": settings.STATELESS_CHAT,
        "fast_chat": settings.fast_chat_enabled,
        "model_only": settings.LLM_MODEL_ONLY,
        "analysis_timeout_seconds": settings.LLM_ANALYSIS_TIMEOUT_SECONDS,
        "github_token_set": not settings.STATELESS_CHAT and bool(settings.GITHUB_TOKEN),
        "terraform_token_set": not settings.STATELESS_CHAT and bool(settings.TERRAFORM_CLOUD_TOKEN),
        "pii_scrubbing": settings.ENABLE_PII_SCRUBBING,
        "injection_protection": settings.ENABLE_PROMPT_INJECTION_PROTECTION,
    }
