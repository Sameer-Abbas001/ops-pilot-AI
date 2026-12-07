from neo4j import AsyncGraphDatabase, AsyncDriver
from settings import settings


neo4j_driver: AsyncDriver | None = None if settings.STATELESS_CHAT else AsyncGraphDatabase.driver(
    settings.NEO4J_URI,
    auth=(settings.NEO4J_USERNAME, settings.NEO4J_PASSWORD),
)


async def get_neo4j_session():
    if neo4j_driver is None:
        raise RuntimeError("Graph storage is disabled in stateless chat.")
    async with neo4j_driver.session() as session:
        yield session
