"""Ground answers in the request and derive simple measurements from source data."""
from __future__ import annotations

import re
from decimal import Decimal

ANSWER_GUIDANCE = (
    "Answer every part of the latest request before giving background. Use the supplied facts and label "
    "inferences as hypotheses. A guide or planned change is not evidence it was executed. A missing tool "
    "result means the evidence is unavailable. When asked to calculate, show the inputs, result, and units. "
    "For comparisons, match the same item and time or use equivalent cases. Say what observed result "
    "would distinguish the causes. Propose a change or rollback only when requested. Before returning, "
    "check that names, numbers, and conclusions agree with the source."
)

_DOCUMENT_QUESTION = re.compile(
    r"\b(?:summari[sz]e|review|extract|translate|what does|what (?:is|'s) in)\b[^.!?\n]{0,90}"
    r"\b(?:guide|document|manual|file|instructions?|procedure|checklist)\b",
    re.I,
)
_DIAGNOSIS_REQUEST = re.compile(
    r"\b(?:diagnos\w+|root cause|mitigat\w*|analy[sz]e\s+(?:this|the)\s+incident)\b", re.I
)
_BULLET_REQUEST = re.compile(
    r"\bexactly\s+(one|two|three|four|five|six|[1-9]\d?)\s+(?:short\s+)?bullet(?:s| points?)?\b", re.I
)
_BULLET_LINE = re.compile(r"^[ \t]*[-*+][ \t]+\S")
_TIME_INTENT = re.compile(
    r"\b(?:how long|elapsed|duration|wait(?:ed|ing)? time|run[ -]?time|time (?:spent|between)|"
    r"calculate|compute|how much longer|which (?:part|step|stage) (?:got|was))\b", re.I
)
_TIME_FIELD = re.compile(
    r"^[ \t]*(?:[-*][ \t]+)?(?P<label>[a-z][a-z /_-]{0,45}):[ \t]+"
    r"(?P<hour>[01]\d|2[0-3]):(?P<minute>[0-5]\d):(?P<second>[0-5]\d)(?:[ \t]+UTC)?[ \t]*$",
    re.I,
)
_RATE_INTENT = re.compile(r"\b(?:rate|ratio|percentage|percent|calculate|compute)\b|%", re.I)
_REQUEST_RATE = re.compile(
    r"\b(?P<count>\d{1,3}(?:,\d{3}){1,3}|\d{1,12})\s+(?P<metric>errors?|failures?|timeouts?|failed requests?)"
    r"\s+(?:of|in|out of|/)\s+(?P<total>\d{1,3}(?:,\d{3}){1,3}|\d{1,12})\s+(?:total\s+)?requests\b",
    re.I,
)
_PERCENT_CHANGE = re.compile(
    r"\bfrom\s+(\d{1,6}(?:\.\d{1,6})?)\s*%\s+to\s+(\d{1,6}(?:\.\d{1,6})?)\s*%",
    re.I,
)
_ACTION_ITEM = re.compile(
    r"^[ \t]*(?:[-*]|\d+[.)])[ \t]+(?:\*\*)?(?:mitigate by |consider |try |immediately )?"
    r"(?:roll(?:ing)? back|restart(?:ing)?|delet(?:e|ing)|drain(?:ing)?|scal(?:e|ing)|"
    r"disabl(?:e|ing)|deploy(?:ing)?|reschedul(?:e|ing))\b[^\n]*(?:\n|$)",
    re.I | re.M,
)
_ACTION_HEADING = re.compile(
    r"^[ \t]*(?:#{1,6}[ \t]+)?(?:\*\*)?(?P<name>"
    r"(?:recommended |conditional |immediate )?(?:mitigations?|rollback(?: steps?| condition)?|"
    r"fix(?:es)?|remediation(?: steps?)?|actions? to take|recommend(?:ed actions|ations))"
    r")(?=\s*[:*\r\n]|[ \t]*$)(?:[ \t]*[:*]+)?",
    re.I | re.M,
)
_MARKDOWN_HEADING = re.compile(r"^(?:#{1,6}[ \t]+|\*\*[^*\n]+\*\*)", re.M)


def is_document_review(query: str, document: str) -> bool:
    return bool(document and _DOCUMENT_QUESTION.search(query) and not _DIAGNOSIS_REQUEST.search(query))


def requested_bullets(query: str) -> int | None:
    if not (match := _BULLET_REQUEST.search(query)):
        return None
    value = match[1].lower()
    words = ("one", "two", "three", "four", "five", "six")
    return int(value) if value.isdigit() else words.index(value) + 1


def bullet_only(reply: str, count: int) -> bool:
    lines = [line for line in reply.splitlines() if line.strip()]
    return len(lines) == count and all(_BULLET_LINE.match(line) for line in lines)


def _duration(seconds: int) -> str:
    minutes, remaining = divmod(seconds, 60)
    parts = []
    if minutes:
        parts.append(f"{minutes} minute" + ("s" if minutes != 1 else ""))
    if remaining or not parts:
        parts.append(f"{remaining} second" + ("s" if remaining != 1 else ""))
    return " ".join(parts)


def _clock_intervals(source: str) -> list[str]:
    """Use labeled clock times within each record. Require a same-day, ordered sequence."""
    results: list[str] = []
    records: list[tuple[str, dict[str, int]]] = []
    for block in re.split(r"\r?\n[ \t]*\r?\n", source.strip()):
        lines = block.splitlines()
        if len(lines) < 3 or not (heading := lines[0].strip("#* \t")) or len(heading) > 100:
            continue
        matches = [_TIME_FIELD.fullmatch(line) for line in lines[1:]]
        if not all(matches):
            continue
        marks = [(m["label"], int(m["hour"]) * 3600 + int(m["minute"]) * 60 + int(m["second"]))
                 for m in matches if m]
        intervals = {f"{left} to {right}": end - start
                     for (left, start), (right, end) in zip(marks, marks[1:])}
        if len(intervals) != len(marks) - 1 or any(seconds < 0 for seconds in intervals.values()):
            continue
        records.append((heading, intervals))
        results.append(f"{heading}: " + ", ".join(f"{label} = {_duration(s)}" for label, s in intervals.items()))
        if len(results) == 8:
            break

    if len(records) == 2 and records[0][1].keys() == records[1][1].keys():
        (first, earlier), (last, later) = records
        comparison = []
        for label, seconds in later.items():
            delta = seconds - earlier[label]
            if delta:
                comparison.append(f"{label}: {_duration(abs(delta))} {'longer' if delta > 0 else 'shorter'}")
            else:
                comparison.append(f"{label}: unchanged")
        results.append(f"{first} compared with {last} (second minus first): " + ", ".join(comparison))
    return results


def _decimal(value: Decimal) -> str:
    return format(value.quantize(Decimal("0.01")), "f").rstrip("0").rstrip(".")


def verified_calculations(query: str, document: str = "") -> str:
    """Calculate supported measurements from the current request and source text."""
    source = f"{query}\n\n{document}"
    lines = _clock_intervals(source) if _TIME_INTENT.search(query) else []
    if _RATE_INTENT.search(query):
        seen = set()
        for match in _REQUEST_RATE.finditer(source):
            count, total = (int(match[key].replace(",", "")) for key in ("count", "total"))
            if not total or count > total or (count, total) in seen:
                continue
            seen.add((count, total))
            result = _decimal(Decimal(count) * 100 / Decimal(total))
            lines.append(f"{count:,} {match['metric']} out of {total:,} requests = {result}%.")
            if len(seen) == 8:
                break

        for first, second in dict.fromkeys(_PERCENT_CHANGE.findall(source[:12000])):
            old, new = Decimal(first), Decimal(second)
            delta = new - old
            relative = f". Relative change {_decimal(delta / old * 100)}%" if old else ""
            lines.append(f"{first}% to {second}%: change of {_decimal(delta)} percentage points{relative}.")
            if len(lines) >= 16:
                break
    return "\n".join(f"- {line}" for line in lines)


_REDACTED_SNIPPET = re.compile(
    r"(?<!`)`[^`\n]*<(?:PERSON|IP(?:_ADDRESS)?|EMAIL(?:_ADDRESS)?|PHONE_NUMBER|CREDIT_CARD)>[^`\n]*`(?!`)",
    re.I,
)


def final_answer(
    reply: str, calculations: str = "", *, keep_actions: bool = True, document_review: bool = False
) -> str:
    if document_review:
        reply = _REDACTED_SNIPPET.sub("the value or command in the original file", reply)
    if not keep_actions:
        # Diagnostic-only requests can include suggestions for checks, but action-plan sections are out of scope.
        chunks = []
        cursor = 0
        for heading in _ACTION_HEADING.finditer(reply):
            if heading.start() < cursor:
                continue
            chunks.append(reply[cursor:heading.start()])
            next_heading = _MARKDOWN_HEADING.search(reply, heading.end())
            cursor = next_heading.start() if next_heading else len(reply)
        chunks.append(reply[cursor:])
        reply = _ACTION_ITEM.sub("", "".join(chunks)).strip()
    if calculations:
        return f"**Calculated from the supplied data**\n\n{calculations}\n\n{reply}".strip()
    return reply

