"""Resolve public exports lazily so graph jobs do not import the AI stack."""

from importlib import import_module

_exports = {
    "AuthService": ".auth_service",
    "ChatService": ".chat_service",
    "IncidentService": ".incident_service",
    "Neo4jService": ".neo4j_service",
    "SettingsService": ".settings_service",
}
__all__ = list(_exports)


def __getattr__(name: str):
    if name not in _exports:
        raise AttributeError(name)
    value = getattr(import_module(_exports[name], __name__), name)
    globals()[name] = value
    return value
