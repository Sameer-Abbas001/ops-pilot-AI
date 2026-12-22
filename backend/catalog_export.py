"""Export the compact catalog as JSON Lines without needing a running model.

Run python catalog_export.py [bank.jsonl.gz] from the backend directory.
Without a path this checks the catalog and prints counts only.
"""
import argparse
import gzip
import json
import runpy
from itertools import combinations
from pathlib import Path

# Avoid importing the backend server and its optional AI packages.
CORE = Path(__file__).resolve().parent / "app" / "core"
library_answer = runpy.run_path(str(CORE / "ops_library.py"))["library_answer"]


def questions(data):
    for item in data["topics"]:
        for intent, labels in data["prompts"].items():
            yield intent, f"{labels[0].capitalize()} {item['title']}?"
        for task in data["singleTasks"]:
            yield task["intent"], f"{task['prefixes'][0].capitalize()} {item['title']}?"
    seen = set()
    for group in data["groups"]:
        for a, b in combinations(group["members"], 2):
            key = tuple(sorted([a, b]))
            if key in seen:
                continue
            seen.add(key)
            for task in data["pairTasks"]:
                yield task["intent"], f"{task['prefixes'][0].capitalize()} {a}{task['join']}{b}?"


def export_catalog(path):
    data = json.loads((CORE / "ops-library.json").read_text("utf8"))
    questions_seen, answers_seen = set(), set()
    counts = {}
    output = gzip.open(path, "xt", encoding="utf8") if path else None
    try:
        for intent, question in questions(data):
            quick = library_answer(question)
            analysis = library_answer(question, True)
            if not quick or not analysis or question.casefold() in questions_seen:
                raise ValueError(f"Missing or repeated question: {question}")
            questions_seen.add(question.casefold())
            answers_seen.add(quick)
            counts[intent] = counts.get(intent, 0) + 1
            if output:
                row = dict(intent=intent, question=question, quick=quick, analysis=analysis)
                output.write(json.dumps(row, ensure_ascii=False) + "\n")
    finally:
        if output:
            output.close()
    print(json.dumps(dict(questions=len(questions_seen), distinct_quick_answers=len(answers_seen), by_intent=counts)))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("path", nargs="?")
    export_catalog(parser.parse_args().path)

