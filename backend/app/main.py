"""
FastAPI application factory.

Mounts the single aggregated router from app/api/__init__.py.
All business logic lives in services; routes are thin.
"""

from __future__ import annotations

import logging
import uuid
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.api import build_api_router
from app.core.guardrails import scrub_pii
from logger import logger
from settings import settings


class _AccessLogPathsOnly(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        # Uvicorn's access record includes the raw target as its third argument.
        if isinstance(record.args, tuple) and len(record.args) == 5 and isinstance(record.args[2], str):
            client, method, target, protocol, status = record.args
            record.args = (client, method, target.split("?", 1)[0], protocol, status)
        return True


logging.getLogger("uvicorn.access").addFilter(_AccessLogPathsOnly())


@asynccontextmanager
async def lifespan(app: FastAPI):
    if settings.fast_chat_enabled or settings.LLM_MODEL_ONLY:
        scrub_pii("Ops-Pilot startup check.")
    yield


def create_app() -> FastAPI:
    app = FastAPI(
        lifespan=lifespan,
        title="Ops-Pilot",
        description=(
            "AI-powered multi-agent DevOps incident response platform. "
            "5 agents → Neo4j graph traversal → root cause → remediation."
        ),
        version="0.1.0",
        docs_url="/docs",
        redoc_url="/redoc",
        contact={
            "name": "Sameer Abbas",
            "email": "sanagsa2028@gmail.com",
        },
        license_info={
            "name": "Apache 2.0",
            "url": "https://www.apache.org/licenses/LICENSE-2.0.html",
        },
    )

    # CORS
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.allowed_origins_list,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    # Request tracing
    @app.middleware("http")
    async def request_tracing(request: Request, call_next):
        trace_id = str(uuid.uuid4())
        request.state.trace_id = trace_id
        logger.info(f"[{trace_id}] {request.method} {request.url.path}")
        response = await call_next(request)
        response.headers["X-Trace-ID"] = trace_id
        if request.url.path.startswith("/api/v1/"):
            response.headers["Cache-Control"] = "no-store"
        return response

    @app.exception_handler(RequestValidationError)
    async def request_validation_handler(request: Request, exc: RequestValidationError):
        issues = [{"loc": error["loc"], "msg": error["msg"], "type": error["type"]} for error in exc.errors()]
        return JSONResponse(
            status_code=422,
            content={"detail": "Invalid request. Check field formats and length limits.", "issues": issues},
            headers={"Cache-Control": "no-store"},
        )

    # Global exception handler
    @app.exception_handler(Exception)
    async def global_exception_handler(request: Request, exc: Exception):
        trace_id = getattr(request.state, "trace_id", "unknown")
        logger.error(f"[{trace_id}] Unhandled {type(exc).__name__} on {request.url.path}")
        return JSONResponse(
            status_code=500,
            content={
                "detail": "Internal server error",
                "trace_id": trace_id,
                "path": str(request.url.path),
            },
        )

    # Routers
    app.include_router(build_api_router(stateless_chat=settings.STATELESS_CHAT))

    return app


app = create_app()
