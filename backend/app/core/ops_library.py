"""Conservative, whole-question lookup shared with the standalone chat."""
import json
import re
from pathlib import Path

_catalog = json.loads(Path(__file__).with_name("ops-library.json").read_text("utf8"))


def _normalize(text: str) -> str:
    text = re.sub(r"[?.!]+$", "", text.strip().lower())
    text = re.sub(r"\bk8s\b", "kubernetes", text)
    text = re.sub(r"\bpostgres\b", "postgresql", text)
    return re.sub(r"[-_\s]+", " ", text).removeprefix("please ").strip()


_definitions = {
    _normalize(term): item["answer"]
    for item in _catalog["concepts"]
    for term in item["terms"]
}


def _definition(text: str) -> str | None:
    term = re.sub(
        r"^(?:what is the difference between|what is the purpose of|what is|what are|"
        r"explain the role of|explain|define|describe|compare|what does) ",
        "",
        text,
    )
    term = re.sub(r"^(?:a|an|the) ", "", term).removesuffix(" in one sentence")
    answer = _definitions.get(re.sub(r" (?:do|measure|mean)$", "", term))
    if answer and text.endswith(" in one sentence") and ". " in answer:
        return answer.split(". ", 1)[0] + "."
    return answer


_index = {}
for topic in _catalog["topics"]:
    for label in (topic["title"], *topic["aliases"]):
        if _index.setdefault(_normalize(label), topic) is not topic:
            raise ValueError("Ambiguous topic: " + label)
_prefixes = sorted(
    ((p + " ", key) for key, values in _catalog["prompts"].items() for p in values),
    key=lambda pair: -len(pair[0]),
)


# Keep the small per-topic membership lists, never the expanded question bank.
_groups = {}
for _group in _catalog["groups"]:
    for _member in _group["members"]:
        _groups.setdefault(_index[_normalize(_member)]["title"], []).append(_group)


def _task_prefixes(tasks):
    return sorted(
        ((prefix + " ", task) for task in tasks for prefix in task["prefixes"]),
        key=lambda pair: -len(pair[0]),
    )


_single_tasks = _task_prefixes(_catalog["singleTasks"])
_pair_tasks = _task_prefixes(_catalog["pairTasks"])


def _topic_for(part):
    return _index.get(re.sub(r"^(?:a|an|the) ", "", part))


def _render(topic, fields):
    return " ".join(topic[key] for key in dict.fromkeys(fields))


def _scenario_answer(text: str, analysis: bool) -> str | None:
    for prefix, task in _single_tasks:
        if text.startswith(prefix):
            item = _topic_for(text[len(prefix):])
            if not item:
                return None
            fields = task["fields"] + (["alternative", "check", "prevention"] if analysis else [])
            return _render(item, fields) + " " + task["note"]

    for prefix, task in _pair_tasks:
        if not text.startswith(prefix):
            continue
        separator = r" (?:from|and|vs\.?|versus|or) " if task["intent"] == "compare" else " and "
        parts = re.split(separator, text[len(prefix):])
        if len(parts) != 2:
            return None
        left, right = map(_topic_for, parts)
        if not left or not right or left is right:
            return None
        for group in _groups.get(left["title"], ()):
            if right["title"] in group["members"]:
                selected = task["fields"] + ([task["extra"]] if analysis else [])
                answer = [t["title"] + " — " + _render(t, selected) for t in (left, right)]
                return "\n\n".join([*answer, group[task["context"]]])
        return None
    return None



def library_answer(query: str, analysis: bool = False) -> str | None:
    if len(query) > 180:
        return None
    text = _normalize(query)
    if concept := _definition(text):
        return concept
    if scenario := _scenario_answer(text, analysis):
        return scenario
    prefix, intent = next((pair for pair in _prefixes if text.startswith(pair[0])), ("", "cause"))
    name = re.sub(r"^(?:a|an|the) ", "", text[len(prefix):])
    record = _index.get(name)
    if not record:
        return None
    fields = ["cause", "check", intent, "recovery"] if intent == "mitigation" else [intent]
    if intent in ("cause", "alternative") or analysis:
        fields.append("check")
    if analysis or intent == "check":
        fields.append("alternative")
    return " ".join(record[key] for key in dict.fromkeys(fields))
