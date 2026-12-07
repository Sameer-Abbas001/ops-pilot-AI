"""
FastAPI dependency providers — single place for all reusable Depends().
"""

from __future__ import annotations

from fastapi import Depends, Header, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import User
from app.db.postgres import get_db
from app.services.auth_service import AuthService
from settings import settings

__all__ = ["get_current_user", "get_optional_user"]

_bearer = HTTPBearer(auto_error=False)


async def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer),
    db: AsyncSession | None = Depends(get_db),
) -> User:
    """Require a valid JWT Bearer token; return the authenticated User."""
    if db is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Accounts are disabled.")
    if not credentials:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Not authenticated.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return await AuthService(db).get_current_user(credentials.credentials)


async def get_optional_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer),
    db: AsyncSession | None = Depends(get_db),
    authorization: str | None = Header(default=None),
) -> User | None:
    """Allow guest requests only when there is no Authorization header."""
    if settings.STATELESS_CHAT or authorization is None:
        return None
    return await get_current_user(credentials, db)
