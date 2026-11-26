from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user
from app.db.models import User
from app.db.postgres import get_db
from app.schemas.settings import (
    GitHubConfigPayload,
    LLMConfigPayload,
    SettingsResponse,
    TerraformConfigPayload,
    UserPreferencesPayload,
    UserPreferencesResponse,
)
from app.services.settings_service import SettingsService
from settings import settings

router = APIRouter()


@router.post("/llm", response_model=SettingsResponse)
async def update_llm_config(payload: LLMConfigPayload) -> SettingsResponse:
    raise HTTPException(403, "Ollama configuration is managed by the server.")


def require_runtime_integration_settings() -> None:
    if not settings.ENABLE_RUNTIME_INTEGRATION_SETTINGS:
        raise HTTPException(403, "Integration settings are managed by the server.")


@router.post(
    "/github",
    response_model=SettingsResponse,
    dependencies=[Depends(require_runtime_integration_settings)],
)
async def update_github_config(payload: GitHubConfigPayload) -> SettingsResponse:
    return SettingsService().update_runtime_github(payload)


@router.post(
    "/terraform",
    response_model=SettingsResponse,
    dependencies=[Depends(require_runtime_integration_settings)],
)
async def update_terraform_config(payload: TerraformConfigPayload) -> SettingsResponse:
    return SettingsService().update_runtime_terraform(payload)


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


@router.get("/", response_model=dict)
async def get_current_settings() -> dict:
    return {
        "llm_provider": "ollama",
        "llm_model": settings.LLM_MODEL,
        "llm_temperature": settings.LLM_TEMPERATURE,
        "llm_max_retries": settings.LLM_MAX_RETRIES,
        "runtime_integration_settings": settings.ENABLE_RUNTIME_INTEGRATION_SETTINGS,
        "github_token_set": bool(settings.GITHUB_TOKEN),
        "terraform_token_set": bool(settings.TERRAFORM_CLOUD_TOKEN),
        "pii_scrubbing": settings.ENABLE_PII_SCRUBBING,
        "injection_protection": settings.ENABLE_PROMPT_INJECTION_PROTECTION,
    }
