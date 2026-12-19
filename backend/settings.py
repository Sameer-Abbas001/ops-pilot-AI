from __future__ import annotations

from typing import Literal

from pydantic import Field, SecretStr, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    APP_ENV: Literal["development", "test", "production"] = "development"
    # Self-hosted OpenAI-compatible chat server
    LLM_PROVIDER: Literal["ollama", "llama.cpp"] = "ollama"
    LLM_BASE_URL: str = ""
    LLM_API_KEY: SecretStr = SecretStr("")
    OLLAMA_BASE_URL: str = "http://127.0.0.1:11434"
    LLM_MODEL: str = "qwen2.5:7b"
    LLM_TEMPERATURE: float = 0.0
    LLM_STREAMING: bool = True
    LLM_MAX_RETRIES: int = 3
    LLM_TIMEOUT_SECONDS: float = 600
    LLM_MAX_TOKENS: int | None = Field(default=None, gt=0)
    LLM_ANALYSIS_TIMEOUT_SECONDS: float = Field(default=90, gt=0)
    LLM_QUICK_MODEL: str = ""
    LLM_QUICK_MAX_TOKENS: int = Field(default=96, gt=0, le=256)
    LLM_QUICK_TEMPERATURE: float = Field(default=0.0, ge=0, le=2)
    LLM_QUICK_TIMEOUT_SECONDS: float = Field(default=8.0, gt=0)
    LLM_FAST_CHAT: bool = False
    LLM_MODEL_ONLY: bool = False
    SHARED_GEMMA: bool = False
    SHARED_QWEN: bool = False

    @property
    def shared_ollama(self) -> bool:
        return self.SHARED_GEMMA or self.SHARED_QWEN

    # OAuth clients
    GOOGLE_OAUTH_CLIENT_ID: str = ""
    GOOGLE_OAUTH_CLIENT_SECRET: str = ""
    GITHUB_OAUTH_CLIENT_ID: str = ""
    GITHUB_OAUTH_CLIENT_SECRET: str = ""

    # Contact form delivery
    CONTACT_SMTP_HOST: str = ""
    CONTACT_SMTP_PORT: int = Field(default=587, ge=1, le=65535)
    CONTACT_SMTP_SECURITY: Literal["starttls", "ssl", "none"] = "starttls"
    CONTACT_SMTP_USERNAME: str = ""
    CONTACT_SMTP_PASSWORD: SecretStr = SecretStr("")
    CONTACT_EMAIL_FROM: str = ""
    CONTACT_EMAIL_TO: str = ""

    # Logging
    LOG_DIR: str = "logs"
    LOG_TO_FILE: bool = True

    # Neo4j
    NEO4J_URI: str = "bolt://neo4j:7687"
    NEO4J_USERNAME: str = "neo4j"
    NEO4J_PASSWORD: str = "password"

    # PostgreSQL
    POSTGRES_URL: str = "postgresql+asyncpg://postgres:password@postgres:5432/opspilot"

    # Redis / Celery
    REDIS_URL: str = "redis://redis:6379/0"
    CELERY_BROKER_URL: str = "redis://redis:6379/0"
    CELERY_RESULT_BACKEND: str = "redis://redis:6379/1"

    # Auth / JWT
    SECRET_KEY: str = "change-me-in-production-use-openssl-rand-hex-32"
    ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 60
    REFRESH_TOKEN_EXPIRE_DAYS: int = 7

    # CORS
    ALLOWED_ORIGINS: str = "http://localhost:3000"

    # Security / Guardrails
    ENABLE_PII_SCRUBBING: bool = True
    ENABLE_PROMPT_INJECTION_PROTECTION: bool = True
    ALLOW_GUEST_ANALYSIS: bool = False
    STATELESS_CHAT: bool = False
    MAX_DOCUMENT_CONTEXT_LENGTH: int = Field(default=24000, gt=0, le=100000)
    MAX_DOCUMENT_QUESTIONS: int = Field(default=30, gt=0, le=100)
    NEO4J_LIVE_EVIDENCE: bool = False
    LIVE_EVIDENCE_USER_IDS: str = ""
    MAX_QUERY_LENGTH: int = 4000

    # GitHub MCP
    # Create a Personal Access Token at https://github.com/settings/tokens
    # Required scopes: repo, read:org, read:user
    GITHUB_TOKEN: str = ""

    # Terraform MCP / Terraform Cloud
    TERRAFORM_CLOUD_TOKEN: str = ""
    TERRAFORM_WORKSPACE: str = ""

    model_config = SettingsConfigDict(
        env_file=".env", env_file_encoding="utf-8", case_sensitive=False, extra="ignore", hide_input_in_errors=True
    )

    @model_validator(mode="after")
    def validate_production_security(self) -> "Settings":
        if self.SHARED_QWEN and (
            self.LLM_PROVIDER != "ollama" or self.LLM_MODEL != "qwen3:1.7b"
            or self.LLM_QUICK_MODEL not in ("", self.LLM_MODEL)
            or self.llm_chat_url != "http://ollama:11434/v1"
        ):
            raise ValueError("Shared Qwen requires private Ollama and qwen3:1.7b for both modes.")
        if self.SHARED_GEMMA and (
            self.LLM_PROVIDER != "ollama" or self.LLM_MODEL != "gemma3:270m"
            or self.LLM_QUICK_MODEL not in ("", self.LLM_MODEL)
        ):
            raise ValueError("Shared Gemma requires Ollama gemma3:270m for both response modes.")
        if self.APP_ENV == "production":
            if not self.STATELESS_CHAT and (
                len(self.SECRET_KEY) < 32 or self.SECRET_KEY.lower().startswith("change-me")
            ):
                raise ValueError("Set a unique production SECRET_KEY of at least 32 characters.")
            if self.ALLOW_GUEST_ANALYSIS:
                raise ValueError("Guest analysis is available only in development or test.")
        return self

    def can_use_live_evidence(self, user_id: str) -> bool:
        return user_id in {value.strip().lower() for value in self.LIVE_EVIDENCE_USER_IDS.split(",")}

    @property
    def fast_chat_enabled(self) -> bool:
        return self.LLM_FAST_CHAT and not self.LLM_MODEL_ONLY

    @property
    def llm_client_key(self) -> str:
        return self.LLM_API_KEY.get_secret_value() or self.LLM_PROVIDER

    @property
    def llm_chat_url(self) -> str:
        default_url = (
            self.OLLAMA_BASE_URL if self.LLM_PROVIDER == "ollama" else "http://127.0.0.1:18081"
        )
        base_url = (self.LLM_BASE_URL.strip() or default_url).rstrip("/")
        return base_url if base_url.endswith("/v1") else f"{base_url}/v1"

    @property
    def allowed_origins_list(self) -> list[str]:
        return [o.strip() for o in self.ALLOWED_ORIGINS.split(",")]


settings = Settings()
