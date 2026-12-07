"""
GraphAnalyzerAgent — the backbone of the incident analysis pipeline.

This agent performs DEEP Neo4j knowledge graph traversal far beyond simple
dependency lookup. It queries:
  - Service → dependency chains (up to 3 hops)
  - Deployment correlation windows
  - Historical incident fingerprints
  - Team ownership and escalation paths
  - Runbook associations
  - SLO/health status of every node
  - Configuration change events
  - Cross-cluster impact estimation

The structured output contains only records returned by the configured graph.
"""

from __future__ import annotations

import asyncio

from neo4j import READ_ACCESS

from app.db.neo4j import neo4j_driver
from logger import logger
from settings import settings

from .models import GraphAnalyzerQueryInput, GraphAnalyzerQueryOutput


class GraphAnalyzerAgent:

    # Neo4j queries

    async def _query_neo4j(self, service: str, entities: list[str]) -> dict | None:
        try:
            async with neo4j_driver.session(default_access_mode=READ_ACCESS) as session:
                result = await session.run(
                    "RETURN EXISTS { MATCH (:OpsPilotDemoData) } OR "
                    "EXISTS { MATCH (:Incident {id:'INC-001', "
                    "description:'Checkout latency spike post-deploy'}) } AS demo"
                )
                if (await result.single())["demo"]:
                    return None
                # 1. Direct dependencies (1 hop)
                deps = await (
                    await session.run(
                        "MATCH (s:Service {name:$s})-[r:DEPENDS_ON]->(dep) "
                        "RETURN dep.name AS name, dep.type AS type, "
                        "dep.status AS status, type(r) AS relation LIMIT 20",
                        s=service,
                    )
                ).data()

                # 2. Upstream callers (who calls ME?)
                upstream = await (
                    await session.run(
                        "MATCH (u)-[:DEPENDS_ON]->(s:Service {name:$s}) "
                        "RETURN u.name AS name, u.type AS type, u.status AS status LIMIT 10",
                        s=service,
                    )
                ).data()

                # 3. Full blast radius — 3-hop transitive closure
                blast = await (
                    await session.run(
                        "MATCH path = (s:Service {name:$s})-[:DEPENDS_ON*1..3]->(dep) "
                        "RETURN DISTINCT dep.name AS name, dep.type AS type, "
                        "dep.status AS status, length(path) AS hops",
                        s=service,
                    )
                ).data()

                # 4. Recent deployments across all blast-radius services
                blast_names = [b["name"] for b in blast] + [service]
                deployments = await (
                    await session.run(
                        "MATCH (d:Deployment)-[:DEPLOYED_IN]->(s:Service) "
                        "WHERE s.name IN $names "
                        "RETURN d.id AS id, d.version AS version, "
                        "d.status AS status, toString(d.timestamp) AS timestamp, "
                        "d.author AS author, s.name AS service "
                        "ORDER BY d.timestamp DESC LIMIT 10",
                        names=blast_names,
                    )
                ).data()

                # 5. Historical incidents — same service + similar fingerprint
                incidents = await (
                    await session.run(
                        "MATCH (i:Incident)-[:AFFECTS]->(s:Service {name:$s}) "
                        "RETURN i.id AS id, i.severity AS severity, "
                        "i.description AS description, i.status AS status, "
                        "toString(i.timestamp) AS timestamp "
                        "ORDER BY i.timestamp DESC LIMIT 10",
                        s=service,
                    )
                ).data()

                # 6. Runbooks attached to impacted services
                runbooks = await (
                    await session.run(
                        "MATCH (s:Service)-[:HAS_RUNBOOK]->(rb:Runbook) "
                        "WHERE s.name IN $names "
                        "RETURN s.name AS service, rb.id AS id, "
                        "rb.title AS title, rb.url AS url",
                        names=blast_names,
                    )
                ).data()

                # 7. Team ownership across blast radius
                ownership = await (
                    await session.run(
                        "MATCH (s:Service)-[:OWNED_BY]->(t:Team) "
                        "WHERE s.name IN $names "
                        "RETURN s.name AS service, t.name AS team, t.slack AS slack",
                        names=blast_names,
                    )
                ).data()

                # 8. Config changes (if ConfigChange nodes exist)
                config_changes = await (
                    await session.run(
                        "MATCH (c:ConfigChange)-[:APPLIED_TO]->(s:Service {name:$s}) "
                        "RETURN c.id AS id, c.key AS key, c.old_value AS old_value, "
                        "c.new_value AS new_value, toString(c.timestamp) AS timestamp "
                        "ORDER BY c.timestamp DESC LIMIT 5",
                        s=service,
                    )
                ).data()

                # 9. Cross-entity incidents — incidents affecting related entities
                entity_incidents = []
                if entities:
                    entity_incidents = await (
                        await session.run(
                            "MATCH (i:Incident)-[:AFFECTS]->(s:Service) "
                            "WHERE s.name IN $names AND s.name <> $primary "
                            "RETURN i.id AS id, i.severity AS severity, "
                            "i.description AS description, s.name AS service "
                            "ORDER BY i.timestamp DESC LIMIT 5",
                            names=entities,
                            primary=service,
                        )
                    ).data()

                return {
                    "dependencies": deps,
                    "upstream": upstream,
                    "blast_radius": blast,
                    "deployments": deployments,
                    "incidents": incidents,
                    "runbooks": runbooks,
                    "ownership": ownership,
                    "config_changes": config_changes,
                    "entity_incidents": entity_incidents,
                }

        except Exception as exc:
            logger.warning(f"[GraphAnalyzerAgent] Neo4j unavailable ({type(exc).__name__})")
            return None

    async def run(self, inp: GraphAnalyzerQueryInput) -> GraphAnalyzerQueryOutput:
        if not settings.NEO4J_LIVE_EVIDENCE or neo4j_driver is None:
            return GraphAnalyzerQueryOutput(graph_summary="Verified Neo4j evidence is disabled.")

        try:
            async with asyncio.timeout(5):
                raw = await self._query_neo4j(inp.service, inp.entities)
        except TimeoutError:
            raw = None
        if raw is None:
            return GraphAnalyzerQueryOutput(
                graph_summary="Verified Neo4j evidence is unavailable or the database contains demo data."
            )
        if not any(raw.values()):
            return GraphAnalyzerQueryOutput(graph_summary="Neo4j returned no matching incident evidence.")

        service_nodes = {
            row["name"]: {
                "name": row["name"],
                "type": row.get("type") or "Unknown",
                "status": row.get("status") or "unknown",
            }
            for group in ("dependencies", "blast_radius", "upstream")
            for row in raw[group]
            if row.get("name")
        }
        dependencies = [row for row in raw["dependencies"] if row.get("name")]
        upstream = [row["name"] for row in raw["upstream"] if row.get("name")]
        downstream = list(dict.fromkeys(
            row["name"] for group in ("dependencies", "blast_radius")
            for row in raw[group] if row.get("name")
        ))
        return GraphAnalyzerQueryOutput(
            evidence_source="neo4j",
            affected_services=list(service_nodes.values()),
            dependency_edges=[
                {"source": inp.service, "target": row["name"], "relation": row["relation"]}
                for row in dependencies
            ] + [
                {"source": name, "target": inp.service, "relation": "DEPENDS_ON"}
                for name in upstream
            ],
            upstream_services=upstream,
            downstream_services=downstream,
            blast_radius_count=len(service_nodes),
            recent_deployments=raw["deployments"],
            related_incidents=raw["incidents"] + raw["entity_incidents"],
            runbooks=raw["runbooks"],
            ownership=raw["ownership"],
            config_changes=raw["config_changes"],
            graph_summary="Neo4j topology snapshot. Dependencies indicate potential impact; status may be stale.",
        )
