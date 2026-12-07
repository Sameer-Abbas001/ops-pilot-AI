"""Build the API surface for the selected deployment mode."""

from fastapi import APIRouter

from .auth import router as auth_router
from .chat import router as chat_router
from .contact import router as contact_router
from .documents import router as documents_router
from .health import router as health_router
from .incident import router as incident_router
from .stream import router as stream_router
from .settings import router as settings_router, runtime_router

def build_api_router(*, stateless_chat: bool) -> APIRouter:
    router = APIRouter()
    router.include_router(health_router)

    v1 = APIRouter(prefix="/api/v1")
    v1.include_router(stream_router, prefix="/stream", tags=["stream"])
    v1.include_router(runtime_router, prefix="/settings", tags=["settings"])
    if not stateless_chat:
        v1.include_router(auth_router, prefix="/auth", tags=["auth"])
        v1.include_router(incident_router, prefix="/incident", tags=["incident"])
        v1.include_router(chat_router, prefix="/chat", tags=["chat"])
        v1.include_router(contact_router, prefix="/contact", tags=["contact"])
        v1.include_router(documents_router, prefix="/documents", tags=["documents"])
        v1.include_router(settings_router, prefix="/settings", tags=["settings"])
    router.include_router(v1)
    return router
