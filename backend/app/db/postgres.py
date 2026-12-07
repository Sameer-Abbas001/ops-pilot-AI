from collections.abc import AsyncGenerator
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.orm import DeclarativeBase
from settings import settings

engine = None if settings.STATELESS_CHAT else create_async_engine(
    settings.POSTGRES_URL, echo=False, pool_pre_ping=True
)
async_session_factory = async_sessionmaker(engine, expire_on_commit=False)


class Base(DeclarativeBase):
    pass


async def get_db() -> AsyncGenerator[AsyncSession | None, None]:
    if settings.STATELESS_CHAT:
        yield None
        return
    async with async_session_factory() as session:
        yield session
