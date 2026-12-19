"""Resolve public exports lazily so graph jobs do not import the AI stack."""

from importlib import import_module

_exports = {
    "ClassificationInput": "app.agents.classifier",
    "ClassificationOutput": "app.agents.classifier",
    "ClassifierAgent": "app.agents.classifier",
    "DependencyEdge": "app.agents.graph_analyzer",
    "GraphAnalyzerAgent": "app.agents.graph_analyzer",
    "GraphAnalyzerQueryInput": "app.agents.graph_analyzer",
    "GraphAnalyzerQueryOutput": "app.agents.graph_analyzer",
    "ServiceNode": "app.agents.graph_analyzer",
    "EscalationPath": "app.agents.remediator",
    "RemediationStep": "app.agents.remediator",
    "RemediatorAgent": "app.agents.remediator",
    "RemediatorInput": "app.agents.remediator",
    "RemediatorOutput": "app.agents.remediator",
    "CausalFactor": "app.agents.root_cause_finder",
    "RootCauseFinderAgent": "app.agents.root_cause_finder",
    "RootCauseFinderInput": "app.agents.root_cause_finder",
    "RootCauseFinderOutput": "app.agents.root_cause_finder",
    "EntityExtraction": "app.agents.entity_extractor",
    "EntityExtractorAgent": "app.agents.entity_extractor",
    "EntityExtractorInput": "app.agents.entity_extractor",
    "EntityExtractorOutput": "app.agents.entity_extractor",
    "WebSearcherAgent": "app.agents.web_searcher",
    "WebSearchInput": "app.agents.web_searcher",
    "WebSearchOutput": "app.agents.web_searcher",
    "SearchResult": "app.agents.web_searcher",
    "web_search": "app.agents.web_searcher",
    "search_to_text": "app.agents.web_searcher",
    "IncidentAnalysisCrew": "app.agents.crew",
    "WebSearchTool": "app.agents.crew",
    "RepoScoutAgent": "app.agents.repo_scouter",
    "RepoScoutInput": "app.agents.repo_scouter",
    "RepoScoutOutput": "app.agents.repo_scouter",
    "OpsAnalystAgent": "app.agents.ops_analyst",
    "OpsAnalystInput": "app.agents.ops_analyst",
    "OpsAnalystOutput": "app.agents.ops_analyst",
    "AnalysisTask": "app.agents.ops_analyst",
    "DocumentProcessorAgent": "app.agents.document_processor",
    "DocumentProcessorInput": "app.agents.document_processor",
    "DocumentProcessorOutput": "app.agents.document_processor",
    "ConversationalistAgent": "app.agents.conversationalist",
    "ConversationalistInput": "app.agents.conversationalist",
    "ConversationalistOutput": "app.agents.conversationalist",
}
__all__ = list(_exports)


def __getattr__(name: str):
    if name not in _exports:
        raise AttributeError(name)
    value = getattr(import_module(_exports[name], __name__), name)
    globals()[name] = value
    return value
