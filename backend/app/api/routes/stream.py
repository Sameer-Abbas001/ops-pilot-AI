from __future__ import annotations

import asyncio
import json
from contextlib import aclosing
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException
from openai import APIError
from sqlalchemy.ext.asyncio import AsyncSession
from sse_starlette.sse import EventSourceResponse

from app.agents.orchestrator.graph import IncidentOrchestrator
from app.api.deps import get_optional_user
from app.api.uris import StreamURIs
from app.core.guardrails import GuardrailViolation, apply_all as apply_guardrails
from app.db.models import User
from app.db.postgres import get_db
from app.schemas.chat import ChatCreate, MessageCreate
from app.schemas.stream import IncidentStreamRequest, StreamEvent
from app.services.chat_service import ChatService
from app.services.quick_reply import answer_document_questions, get_quick_reply, select_document_questions
from logger import logger
from settings import settings

router = APIRouter()
_stateless_analysis = asyncio.Lock()


def _stream_event(event: str, data: dict) -> dict[str, str]:
    return {"event": event, "data": json.dumps(data)}


@router.post(
    StreamURIs.INCIDENT,
    summary="Stream incident analysis via Server-Sent Events",
    response_class=EventSourceResponse,
)
async def stream_incident(
    payload: IncidentStreamRequest,
    db: AsyncSession | None = Depends(get_db),
    current_user: User | None = Depends(get_optional_user),
) -> EventSourceResponse:
    stateless = settings.STATELESS_CHAT
    if stateless:
        if payload.session_id or payload.document_context or payload.document_filenames:
            raise HTTPException(400, "This demo accepts typed questions without saved sessions or attachments.")
        current_user = None
    elif current_user is None and (not settings.ALLOW_GUEST_ANALYSIS or payload.session_id):
        raise HTTPException(401, "Sign in to analyze incidents or continue a saved chat.")

    try:
        safe_query = apply_guardrails(payload.query, length_limit=settings.MAX_QUERY_LENGTH)
        safe_document_context = apply_guardrails(
            payload.document_context, length_limit=settings.MAX_DOCUMENT_CONTEXT_LENGTH
        )
    except GuardrailViolation as exc:
        raise HTTPException(422, str(exc)) from exc

    if not safe_query and not safe_document_context:
        raise HTTPException(422, "Enter a question or attach a document.")

    chat_svc = ChatService(db) if current_user and db is not None else None
    session_id = str(payload.session_id) if payload.session_id else str(uuid4())
    quick = stateless or payload.response_mode == "quick"
    history_dicts = []
    if chat_svc and current_user:
        if payload.session_id:
            await chat_svc.get_chat(session_id, user_id=current_user.id)
            prior = await chat_svc.get_messages(session_id, limit=2 if quick else 20)
            history_dicts = [{"role": message.role, "content": message.content} for message in prior]
        else:
            chat = await chat_svc.create_chat(
                ChatCreate(title=safe_query[:80] or "Uploaded document"), user_id=current_user.id
            )
            session_id = str(chat.id)

        content = safe_query
        if safe_document_context:
            content = f"{safe_query}\n\n=== Uploaded Document Context ===\n{safe_document_context}"
        await chat_svc.add_message(session_id, MessageCreate(role="user", content=content))

    questions, notice = select_document_questions(safe_query, safe_document_context) if safe_document_context else ([], "")

    async def generator():
        yield _stream_event("session", {"session_id": session_id})
        result_data: dict = {}
        try:
            if questions or notice:
                if questions:
                    progress = StreamEvent(
                        event="step", agent="orchestrator", step="document_questions", status="running",
                        data={"message": f"Answering {len(questions)} questions independently."},
                    )
                    yield {"event": progress.event, "data": progress.model_dump_json()}
                    reply, answers = await answer_document_questions(questions, payload.response_mode)
                else:
                    reply, answers = notice, []
                result_data = {
                    "natural_response": reply,
                    "response_mode": payload.response_mode,
                    "analysis_scope": "document_questions",
                    "question_results": answers,
                    "is_incident_relevant": False,
                }
            elif quick:
                reply = await get_quick_reply(
                    safe_query or "Summarize the uploaded document.", history_dicts,
                    document_context=safe_document_context, require_complete=True,
                )
                result_data = {"natural_response": reply, "response_mode": "quick"}
            else:
                enabled = set(payload.enabled_agents) if payload.enabled_agents is not None else None
                if safe_document_context and enabled is not None:
                    enabled.add("document_processor")
                orchestrator = IncidentOrchestrator()
                async with aclosing(orchestrator.run_with_stream(
                    safe_query or "Analyze uploaded document context.",
                    session_id,
                    document_context=safe_document_context,
                    document_filenames=payload.document_filenames,
                    enabled_agents=enabled,
                    chat_history=history_dicts,
                    allow_live_evidence=(
                        current_user is not None and settings.can_use_live_evidence(str(current_user.id))
                    ),
                )) as events:
                    async for event in events:
                        if event.event == "result":
                            result_data = event.data if isinstance(event.data, dict) else {}
                        else:
                            yield {"event": event.event, "data": event.model_dump_json()}
                        if chat_svc:
                            await chat_svc.record_execution(
                                session_id, event.step or "unknown", event.status or "running",
                                json.dumps(event.data) if event.data else None,
                            )
            if not result_data:
                raise ValueError("Analysis returned no result.")
            if chat_svc:
                assistant_content = json.dumps({
                    "natural_response": result_data.get("natural_response", ""),
                    "conversation_summary": result_data.get("conversation_summary", ""),
                    "is_incident_relevant": result_data.get("is_incident_relevant", True),
                    "response_mode": result_data.get("response_mode", "analysis"),
                })
                await chat_svc.add_message(session_id, MessageCreate(role="assistant", content=assistant_content))
        except TimeoutError:
            yield _stream_event("error_event", {
                "detail": "Analysis timed out. Try a shorter question or try again.",
                "code": "ANALYSIS_TIMEOUT",
            })
            return
        except (APIError, ValueError) as exc:
            logger.warning(f"[Stream] Analysis failed ({type(exc).__name__})")
            yield _stream_event("error_event", {
                "detail": "Analysis could not complete. Try a shorter question or check the model server.",
                "code": "ANALYSIS_FAILED",
            })
            return
        except Exception as exc:
            logger.error(f"[Stream] Unexpected analysis error ({type(exc).__name__})")
            yield _stream_event("error_event", {
                "detail": "Analysis could not complete. Try again.",
                "code": "STREAM_FAILED",
            })
            return

        result = StreamEvent(event="result", data=result_data)
        yield {"event": result.event, "data": result.model_dump_json()}
        yield _stream_event("done", {"session_id": session_id})

    async def run_stateless_turn():
        if _stateless_analysis.locked():
            yield _stream_event("error_event", {
                "detail": "The demo is answering another question. Try again in a moment.",
                "code": "DEMO_BUSY",
            })
            return
        async with _stateless_analysis, aclosing(generator()) as events:
            async for event in events:
                yield event

    events = run_stateless_turn() if stateless else generator()
    return EventSourceResponse(events, headers={"Cache-Control": "no-store"}, send_timeout=20)
