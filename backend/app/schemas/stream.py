from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field


class StreamEvent(BaseModel):
    event: str = Field(..., description="step | graph | reasoning | result | error")
    agent: str | None = None
    step: str | None = None
    data: dict | str | None = None
    status: str | None = None


class IncidentStreamRequest(BaseModel):
    query: str = Field(default="", max_length=100000)
    session_id: UUID | None = None
    document_context: str = Field(default="", max_length=100000)
    document_filenames: list[str] = Field(default_factory=list, max_length=5)
    enabled_agents: list[str] | None = Field(default=None, max_length=20)
    response_mode: Literal["quick", "analysis"] = "analysis"
    full_analysis: bool = False
