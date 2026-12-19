"""Resolve public exports lazily so graph jobs do not import the AI stack."""

from importlib import import_module

_exports = {
    "WebSearcherAgent": ".agent",
    "SearchResult": ".models",
    "WebSearchInput": ".models",
    "WebSearchOutput": ".models",
    "search_to_text": ".utils",
    "web_search": ".utils",
}
__all__ = list(_exports)


def __getattr__(name: str):
    if name not in _exports:
        raise AttributeError(name)
    value = getattr(import_module(_exports[name], __name__), name)
    globals()[name] = value
    return value
