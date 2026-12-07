from __future__ import annotations

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.secrets import decrypt_secret
from app.db.models import User, UserSettings
from app.schemas.settings import (
    GitHubConfigPayload,
    LLMConfigPayload,
    TerraformConfigPayload,
    UserPreferencesPayload,
    UserPreferencesResponse,
)
from settings import settings


class SettingsService:
    def __init__(self, db: AsyncSession | None = None) -> None:
        self._db = db

    async def get_or_create_user_settings(self, user: User) -> UserSettings:
        if self._db is None:
            raise RuntimeError("Database session is required for persisted preferences.")

        result = await self._db.execute(select(UserSettings).where(UserSettings.user_id == user.id))
        row = result.scalar_one_or_none()

        if row:
            return row

        row = UserSettings(user_id=user.id)
        self._db.add(row)
        await self._db.commit()
        await self._db.refresh(row)
        return row

    async def get_preferences(self, user: User) -> UserPreferencesResponse:
        row = await self.get_or_create_user_settings(user)

        oauth_token = decrypt_secret(user.oauth_access_token_encrypted)
        github_oauth_connected = user.oauth_provider == "github" and bool(oauth_token)

        return UserPreferencesResponse(
            user_id=str(user.id),
            llm=LLMConfigPayload(
                provider=settings.LLM_PROVIDER,
                model_name=settings.LLM_MODEL,
                temperature=settings.LLM_TEMPERATURE,
                max_retries=settings.LLM_MAX_RETRIES,
            ),
            github=GitHubConfigPayload(
                github_repo=row.github_repo,
                github_use_oauth=row.github_use_oauth and github_oauth_connected,
                github_oauth_connected=github_oauth_connected,
            ),
            terraform=TerraformConfigPayload(
                terraform_workspace=row.terraform_workspace,
            ),
        )

    async def save_preferences(
        self,
        user: User,
        payload: UserPreferencesPayload,
    ) -> UserPreferencesResponse:
        if self._db is None:
            raise RuntimeError("Database session is required for persisted preferences.")

        if payload.github.github_token or payload.terraform.terraform_token:
            raise HTTPException(403, "Integration credentials are managed by the server.")

        row = await self.get_or_create_user_settings(user)
        row.github_repo = payload.github.github_repo
        row.github_use_oauth = payload.github.github_use_oauth
        row.terraform_workspace = payload.terraform.terraform_workspace

        await self._db.commit()
        return await self.get_preferences(user)
