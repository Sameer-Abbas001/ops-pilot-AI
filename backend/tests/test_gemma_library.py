import json
from pathlib import Path

from app.core import ops_library


def test_catalog_matches_all_canonical_questions():
    data = json.loads(Path(ops_library.__file__).with_name("ops-library.json").read_text("utf8"))
    answers = set()
    for topic in data["topics"]:
        for key, phrases in data["prompts"].items():
            query = f"{phrases[0]} {topic['title']}?"
            for analysis in (True, False):
                assert topic[key] in ops_library.library_answer(query, analysis)
            answers.add(topic[key])
    assert len(answers) == 1800


def test_definitions_and_aliases():
    for entry in ops_library._catalog["concepts"]:
        for term in entry["terms"]:
            assert ops_library.library_answer("What is " + term + "?") == entry["answer"]
    answer = ops_library.library_answer("What is exponential backoff?")
    assert "increases the delay" in answer
    assert ops_library.library_answer("Why are my pods stuck in CrashLoopBackOff?")
    assert ops_library.library_answer("What is exponential backoff after HTTP 429?") is None


def test_extra_evidence_falls_through():
    assert ops_library.library_answer("How to prevent Kafka consumer lag?")
    assert ops_library.library_answer("HTTP 503 and OOMKilled") is None
    assert ops_library.library_answer("No HTTP 429") is None
    assert ops_library.library_answer("Redis evictions dropped by 70%") is None


def test_expanded_library_modes_and_context():
    for query in (
        "How do I distinguish K8s readiness probe failure from liveness probe failed?",
        "How can I prevent both Kafka consumer lag and Kafka partition skew?",
        "How do I verify recovery from both Redis evictions and Redis hot key?",
        "What should I include in a handoff for Kubernetes startup probe failure?",
    ):
        quick = ops_library.library_answer(query)
        analysis = ops_library.library_answer(query, True)
        assert analysis and quick and quick != analysis
    for query in (
        "Compare Redis evictions and Redis hot key only after a failover",
        "Compare Redis evictions and Redis evictions",
        "Compare Redis evictions and Kubernetes startup probe failure",
        "What should I monitor during Kafka consumer lag above 300?",
    ):
        assert ops_library.library_answer(query, True) is None
