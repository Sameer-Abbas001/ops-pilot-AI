"""Separate observations from changes for read-only incident requests."""

import re

_READ_ONLY_REQUEST = re.compile(
    r"\bread[- ]only (?:checks?|observations?|comparisons?|diagnostics?|troubleshooting)\b"
    r"|\bchecks?\s+(?:(?:must|should) be |\()read[- ]only\b",
    re.IGNORECASE,
)
_CHECK_COUNT = re.compile(
    r"\b([1-9]\d{0,2}|one|two|three|four|five|six|seven|eight|nine|ten) "
    r"(?:read[- ]only )?(?:checks?|observations?|comparisons?)\b",
    re.IGNORECASE,
)
_NUMBER_WORDS = {
    word: number
    for number, word in enumerate(("one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"), 1)
}
_CAUSE_COUNT = re.compile(
    r"\b([1-9]\d?|one|two|three|four|five|six|seven|eight|nine|ten)\s+"
    r"(?:(?:plausible|possible|likely|distinct)\s+)?(?:causes?|hypothes[ie]s|explanations?|mechanisms?)\b",
    re.IGNORECASE,
)
_PER_CAUSE = re.compile(r"\s+(?:(?:for )?each\b|per (?:cause|hypothesis|explanation|mechanism)\b)", re.I)
_MITIGATION_REQUEST = re.compile(
    r"\b(?:mitigations?|mitigate|next steps|what should we do)\b"
    r"|\b(?:give|include|provide|suggest|recommend)\b[^.!?\n]*\b(?:fix|remediation)\b",
    re.IGNORECASE,
)
_MITIGATION_EXCLUDED = re.compile(
    r"\b(?:no|without|skip|omit) (?:any |a )?(?:mitigations?|changes|fix(?:es)?|remediation)\b",
    re.IGNORECASE,
)
_ITEM_MARKER = re.compile(r"^(?:\d+[.):]\s+|[-*]\s+)")
_CHECK_LABEL = re.compile(r"^\*\*[^*\n]+\*\*[ \t]*[:–—-][ \t]*")
_CHECK = re.compile(
    r"^(?:check|verify|review|inspect|compare|confirm|measure|look|read|list|identify|trace|count|"
    r"query|examine|monitor|find|validate|correlate|observe|test|collect|"
    r"findmnt|df|lsblk|dmesg|journalctl|kubectl\s+(?:get|describe|logs|events|top))\b",
    re.IGNORECASE,
)
_CHANGE = re.compile(
    r"(?:^|[.;]\s*|\b(?:then|and(?:\s+then)?)\s+)[`*]*(?:(?:immediately|manually)\s+)?"
    r"(?:drain|evict|restart|reboot|delete|remove|disable|pause|scale|kill|truncate|apply|"
    r"cordon|uncordon|unmount|remount|roll\s*back|revert|rotate|increase|decrease|edit|patch|update|stop)\b"
    r"(?!\s+(?:counts?|logs?|events?|history|attempts?|rates?|duration|settings|policy|policies|records?)\b)"
    r"|\b(?:kubectl\s+(?:drain|delete|apply|scale|patch|cordon|uncordon|rollout\s+restart)|"
    r"systemctl\s+(?:restart|stop|disable)|rm\s+-\w+)\b",
    re.IGNORECASE,
)
_DRAIN = re.compile(r"\b(?:drain|evict)(?:ing)?\b", re.IGNORECASE)
_EXTEND_TIMEOUT = re.compile(r"\b(?:increase|raise|extend)\b[^.\n]{0,80}\btimeouts?\b", re.IGNORECASE)
_URGENT = re.compile(r"\b(?:immediately|right away|at once)\s*", re.IGNORECASE)
_CONDITIONAL = re.compile(r"^(?:if|only if|once|after)\b", re.IGNORECASE)
_CAUTION = re.compile(r"^(?:do not|don't|never|avoid|hold off)\b", re.IGNORECASE)


def is_read_only_request(query: str) -> bool:
    return bool(_READ_ONLY_REQUEST.search(query))


def requested_cause_count(query: str) -> int | None:
    match = _CAUSE_COUNT.search(query)
    if not match:
        return None
    value = match[1].lower()
    return int(value) if value.isdigit() else _NUMBER_WORDS[value]


def requested_check_count(query: str) -> int | None:
    match = _CHECK_COUNT.search(query)
    if not match:
        match = re.search(r"\b(what|which|a) read[- ]only (?:check|observation|comparison)\b", query, re.I)
        if not match:
            return None
    value = match[1].lower()
    count = int(value) if value.isdigit() else _NUMBER_WORDS.get(value, 1)
    causes = requested_cause_count(query)
    if _PER_CAUSE.match(query, match.end()):
        return count * causes if causes else None
    return count


def wants_mitigation(query: str) -> bool:
    return bool(_MITIGATION_REQUEST.search(query) and not _MITIGATION_EXCLUDED.search(query))


def _clean(item: str) -> str:
    return _ITEM_MARKER.sub("", item.strip()).strip()


def review_read_only_checks(query: str, checks: list[str]) -> list[str]:
    accepted = []
    seen = set()
    for item in checks:
        check = _clean(item)
        identity = check.rstrip(".").casefold()
        action = _CHECK_LABEL.sub("", check).lstrip("*`")
        starts_with_check = _CHECK.search(check.lstrip("*`")) or _CHECK.search(action)
        if identity not in seen and starts_with_check and not _CHANGE.search(check):
            accepted.append(check)
            seen.add(identity)
    count = requested_check_count(query)
    return accepted[:count]


def qualify_mitigations(actions: list[str]) -> list[str]:
    reviewed = []
    for item in actions:
        action = " ".join(_URGENT.sub("", _clean(item)).split())
        if not action:
            continue
        caution = _CAUTION.search(action)
        if not caution and _DRAIN.search(action):
            action = (
                "If the checks confirm a node-local failure, cordon the affected node. "
                "Drain only after verifying rescheduling capacity, disruption budgets, and volume mobility."
            )
        elif not caution and _EXTEND_TIMEOUT.search(action):
            action = (
                "Consider a bounded timeout increase only if logs confirm timeouts, measured response "
                "times justify it, and the extra wait fits the request's latency budget."
            )
        elif not (caution or _CONDITIONAL.search(action)):
            action = f"If the checks confirm the cause and the change is safe, {action[0].lower() + action[1:]}"
        if action not in reviewed:
            reviewed.append(action)
    return reviewed
