"""Read-only Quick reply playbooks for explicit incident evidence."""

import re
from dataclasses import dataclass
from decimal import Decimal

from app.core.incident_advice import (
    is_read_only_request,
    qualify_mitigations,
    requested_cause_count,
    requested_check_count,
    review_read_only_checks,
    wants_mitigation,
)

INCOMPLETE_CHECKS = "Share the exact error, affected resource, and timing to narrow the diagnosis and identify more checks."

_TRIAGE_REQUEST = re.compile(r"\b(?:checks?|triage|read[- ]only (?:observations?|comparisons?))\b", re.IGNORECASE)
_QUEUE_GROWTH = re.compile(
    r"\b(?:queue(?: depth| size| backlog)?|backlog|pending jobs)"
    r" (?:grew|rose|increased|climbed|jumped|spiked|built up)\b",
    re.IGNORECASE,
)
_CONCURRENCY_REDUCTION = re.compile(
    r"\b(?:(?:worker|consumer) concurrency (?:was )?(?:dropped|fell|decreased|reduced|lowered|cut)"
    r"|(?:cut|reduced|lowered) (?:the )?(?:worker|consumer) concurrency)\b",
    re.IGNORECASE,
)
_CONCURRENCY_CHANGE = re.compile(r"\s+from\s+([1-9]\d*)\s+to\s+([1-9]\d*)\b", re.IGNORECASE)

_ROTATION_FAILED = re.compile(
    r"\blog rotation (?:has )?(?:stopped|failed|broke|was disabled|did not run)\b"
    r"|\b(?:failed|broken|disabled) log rotation\b",
    re.IGNORECASE,
)
_DISK_PRESSURE = re.compile(
    r"\b(?:no space left(?: on device)?|out of disk space|disk (?:is |was )?full)"
    r"\b|\b(?:disk|filesystem|volume)(?: usage)? (?:reached|hit|is at|sat at) "
    r"(?:9[5-9]|100)\s*%",
    re.IGNORECASE,
)

_DEPLOYMENT = re.compile(r"\b(?:deploy(?:ed|ment)?|rollout|rolled out)\b", re.IGNORECASE)
_HIGHER_LOAD = re.compile(
    r"\b(?:traffic|load|request rate|requests per second) "
    r"(?:doubled|tripled|rose|surged|spiked|increased|jumped)\b",
    re.IGNORECASE,
)
_BOTH_VERSIONS_FAILING = re.compile(
    r"\b(?:old and new (?:pods|versions|revisions)|both (?:pods|versions|revisions)) "
    r"(?:are equally affected|fail at the same rate|show similar errors|see errors|have equal error rates)\b",
    re.IGNORECASE,
)
_DNS_NAMESPACE_TIMEOUT = re.compile(
    r"\b(?:pods|workloads) in one namespace (?:time out when resolving|cannot resolve)\b",
    re.IGNORECASE,
)
_SERVICE_IP_WORKS = re.compile(
    r"\b(?:can reach|can access|connect to) (?:those |the same )?services by ip\b",
    re.IGNORECASE,
)
_DNS_OTHER_NAMESPACE_OK = re.compile(
    r"\bin another namespace (?:can )?resolve the same names\b",
    re.IGNORECASE,
)
_SLOWDOWN = re.compile(r"\b(?:got slower|slowed down|latency (?:rose|increased))\b", re.IGNORECASE)
_MISSING_TIMELINE_AND_METRICS = re.compile(
    r"\bno (?:deployment|release) timeline,\s*traffic (?:data|metrics),?\s*"
    r"(?:or|and) dependency (?:data|metrics)\b",
    re.IGNORECASE,
)
_INODES_FULL = re.compile(
    r"\b(?:inode(?: usage| use)? (?:is|at|is at|reached|hit) 100\s*%|no free inodes\b)",
    re.IGNORECASE,
)
_READ_ONLY_FILESYSTEM = re.compile(r"\bread[- ]only file\s*system\b", re.IGNORECASE)
_ONE_NODE_AFFECTED = re.compile(
    r"\b(?:only (?:pods|jobs|workloads) on (?:one|a single) node (?:are affected|fail)|"
    r"(?:isolated|limited) to (?:one|a single) node)\b",
    re.IGNORECASE,
)
_REPORTED_DISK_ERRORS = re.compile(
    r"\b(?:logged|reported|recorded|showed) (?:disk|storage|block device) (?:i/o|io) errors?\b",
    re.IGNORECASE,
)
_GATEWAY_502 = re.compile(
    r"\b(?:gateway|reverse proxy|load balancer) (?:returns?|reports?|responds with) (?:http )?502\b"
    r"|\b(?:http )?502 (?:at|through|via) (?:the )?(?:gateway|reverse proxy|load balancer)\b",
    re.IGNORECASE,
)
_DIRECT_BACKEND_OK = re.compile(
    r"\bdirect (?:requests?|calls?|probes?) to (?:both |the )?(?:(?:application|app|backend|upstream) )?"
    r"(?:instances|pods|replicas|backends|services) (?:succeed|work|pass|return (?:http )?2\d\d)\b",
    re.IGNORECASE,
)
_POD_ROLLOUT = re.compile(r"\b(?:deploy(?:ed|ment)?|rollout|rolled out|updates?|updated)\b", re.IGNORECASE)
_NEW_PODS_AFFECTED = re.compile(
    r"\bonly (?:the )?(?:new|updated|replacement) pods "
    r"(?:are affected|fail(?:ed)?|are failing|are (?:not ready|unready)|(?:have|show) (?:startup )?errors)\b",
    re.IGNORECASE,
)
_NEW_POD_HTTP_ERRORS = re.compile(
    r"\bonly (?:the )?(?:new|updated|replacement) (?:[`a-z0-9][`a-z0-9_.-]* )?pods "
    r"(?:return|report|serve|respond with) (?:http )?(?:5[0-9]{2}|5xx)\b",
    re.IGNORECASE,
)
_NEW_PODS_READY = re.compile(r"\b(?:new|updated|replacement) pods (?:are|report) ready\b", re.IGNORECASE)
_IMAGE_PULL_FAILURE = re.compile(r"\b(?:imagepullbackoff|errimagepull)\b", re.IGNORECASE)
_STARTUP_FAILURE = re.compile(
    r"\b(?:createcontainerconfigerror|init:crashloopbackoff|"
    r"failed to (?:initialize|start)|startup (?:errors|failure))\b",
    re.IGNORECASE,
)
_DEPENDENCY_TIMEOUT = re.compile(r"\btimeouts? (?:to|calling) ([a-z][\da-z]*(?:[-.][\da-z]+)+)\b", re.IGNORECASE)
_ASK_ROLLBACK = re.compile(
    r"\b(?:rollback (?:trigger|condition|criteria)|"
    r"(?:when|whether|should (?:i|we))\b[^.!?\n]*?\b(?:roll\s*back|revert)|"
    r"(?:give|include|provide|suggest|recommend)\b[^.!?\n]*?\b(?:roll\s*back|revert))\b",
    re.IGNORECASE,
)
_OOM_KILLED = re.compile(r"\boomkilled\b", re.IGNORECASE)
_CONTAINER = re.compile(r"\b(?:pods?|containers?)\b", re.IGNORECASE)
_MEMORY_UNIT_BYTES = {
    "ki": 1024, "mi": 1024**2, "gi": 1024**3, "ti": 1024**4,
    "kb": 1000, "mb": 1000**2, "gb": 1000**3, "tb": 1000**4,
}
_MEMORY_QUANTITY = r"(\d+(?:\.\d+)?|\.\d+)\s*([kmgt](?:ib?|b))\b"
_MEMORY_LIMIT = r"(?:container(?:['’]s)?\s+)?memory limits?"
_MEMORY_LIMIT_CHANGE = re.compile(
    rf"\b(?:(?:cut|reduced|lowered|changed) (?:the )?{_MEMORY_LIMIT}"
    rf"|{_MEMORY_LIMIT} (?:was |were )?(?:cut|dropped|reduced|lowered|changed))"
    rf"\s+from\s+{_MEMORY_QUANTITY}\s+to\s+{_MEMORY_QUANTITY}",
    re.IGNORECASE,
)
_EXPIRED_CERTIFICATE = re.compile(
    r"\b(?:cert(?:ificate)? (?:has )?expired|expired (?:tls |ssl )?cert(?:ificate)?)\b",
    re.IGNORECASE,
)
_RENEWED_CERTIFICATE = re.compile(
    r"\b(?:cert(?:ificate)? (?:was |has been )?renewed"
    r"|(?:we|they) renewed (?:the )?(?:tls |ssl )?cert(?:ificate)?)\b",
    re.IGNORECASE,
)
_ONE_LOAD_BALANCER = re.compile(
    r"\b(?:only\b[^.!?\n]*\b(?:through|via|on|at)|isolated to|limited to|only)"
    r" +one(?: of (?:(?:our|the) )?(?:two|three|\d+))? load balancers?\b",
    re.IGNORECASE,
)
_TRIAGE_LABEL = (
    r"(?:leading |likely )?hypothesis|(?:plausible |possible |likely )?causes?|evidence|(?:read[- ]only )?checks?(?: [1-9][0-9]*)?"
    r"|mitigation(?: \([^*\n()]{1,55}\))?|rollback(?: (?:trigger|condition|criteria))?"
)
_TRIAGE_SECTION = re.compile(
    rf"(?<![\w*])(?:\*\*(?P<bold>{_TRIAGE_LABEL}):?\*\*:?"
    rf"|(?P<plain>{_TRIAGE_LABEL})[ \t]*:"
    rf"|^[ \t]*#{{1,6}}[ \t]+(?P<markdown>{_TRIAGE_LABEL})[ \t]*:?(?=\r?$))[ \t]*",
    re.IGNORECASE | re.MULTILINE,
)
_CHECK_LIST_ITEM = re.compile(r"(?m)^[ \t]*(?:\d+[.)]|[-*])[ \t]+")
_NUMBERED_CHECK_ITEM = re.compile(r"(?m)^[ \t]*\d+[.)][ \t]+")


def _queue_reply(query: str) -> str | None:
    reduction = _CONCURRENCY_REDUCTION.search(query)
    if not reduction or not _QUEUE_GROWTH.search(query):
        return None

    change = _CONCURRENCY_CHANGE.match(query, reduction.end())
    target = ""
    if change:
        previous, current = map(int, change.groups())
        if previous <= current:
            return None
        target = f" toward {previous}"

    reply = (
        "**Hypothesis** Lower worker concurrency likely reduced throughput.\n\n"
        "**Checks** Verify active concurrency. Compare completions and arrivals per minute."
    )
    if wants_mitigation(query):
        reply += (
            "\n\n**Mitigation** If reduced concurrency explains the backlog and downstream services have spare capacity, "
            f"raise concurrency gradually{target}."
        )
    return reply


def _disk_reply(query: str) -> str | None:
    if _INODES_FULL.search(query) and _DISK_PRESSURE.search(query):
        reply = (
            "**Hypothesis** Inode exhaustion is blocking file creation.\n\n"
            "**Checks**\n\n"
            "1. Confirm the failing writes target that filesystem.\n"
            "2. Count files by directory to find the main inode consumer."
        )
        if wants_mitigation(query):
            reply += (
                "\n\n**Mitigation** Use approved cleanup for files verified to be stale and unused."
            )
        return reply

    if not (_ROTATION_FAILED.search(query) and _DISK_PRESSURE.search(query)):
        return None
    reply = (
        "**Hypothesis** Failed rotation likely let logs fill the disk.\n\n"
        "**Checks** Identify the largest files. Review the last rotation result and its errors."
    )
    if wants_mitigation(query):
        reply += (
            "\n\n**Mitigation** If closed logs dominate and retention allows, move them to a separate approved filesystem "
            "and restore rotation."
        )
    return reply


def _deployment_or_load_reply(query: str) -> str | None:
    if not (
        _DEPLOYMENT.search(query) and _HIGHER_LOAD.search(query) and _BOTH_VERSIONS_FAILING.search(query)
    ):
        return None
    return (
        "**Causes** Load saturation or a rollout-related shared config or dependency change.\n\n"
        "**Check** Compare old-version errors before versus after at matched request rates, mix, and capacity, "
        "then old versus new during rollout. Load-linked errors favor saturation. A matched-load jump favors shared change."
    )


@dataclass(frozen=True)
class IncidentPlan:
    hypothesis: str
    checks: tuple[str, ...]
    rollback_condition: str | None = None
    mitigation: str | None = None

    def reply(self) -> str:
        numbered = "\n".join(f"{index}. {check}" for index, check in enumerate(self.checks, 1))
        reply = f"**Hypothesis** {self.hypothesis}\n\n**Checks**\n\n{numbered}"
        if self.mitigation:
            reply += f"\n\n**Mitigation** {self.mitigation}"
        if self.rollback_condition:
            reply += f"\n\n**Rollback condition** {self.rollback_condition}"
        return reply


def requested_rollback_condition(query: str) -> str | None:
    if not _ASK_ROLLBACK.search(query):
        return None
    return "Consider rollback if checks isolate failures to the change and the previous state is healthy and safe to restore."


def get_rollout_plan(query: str) -> IncidentPlan | None:
    http_failures = _NEW_POD_HTTP_ERRORS.search(query)
    if _HIGHER_LOAD.search(query) or not (
        _POD_ROLLOUT.search(query) and (_NEW_PODS_AFFECTED.search(query) or http_failures)
    ):
        return None
    if not _TRIAGE_REQUEST.search(query) or _BOTH_VERSIONS_FAILING.search(query):
        return None

    requested_checks = requested_check_count(query) or 2
    if requested_checks > 3:
        return None

    dependency_timeout = _DEPENDENCY_TIMEOUT.search(query)
    if _IMAGE_PULL_FAILURE.search(query):
        hypothesis = "An image pull failure is blocking the new pods from starting."
        checks = (
            "Read the image pull error in pod events.",
            "Compare image and pull secret references with the previous version.",
            "Verify registry access from the affected nodes.",
        )
    elif dependency_timeout:
        service = dependency_timeout[1]
        hypothesis = f"The rollout likely disrupted {service} calls."
        checks = (
            "Compare request errors by version.",
            f"Compare {service} connectivity from both versions.",
            "Diff endpoint and timeout settings.",
        )
    elif _NEW_PODS_READY.search(query):
        hypothesis = "The update may have introduced a runtime regression in the ready pods."
        checks = (
            "Compare request errors by version.",
            "Test downstream connectivity from old and new pods.",
            "Compare their effective configuration.",
        )
    elif _STARTUP_FAILURE.search(query):
        hypothesis = "The rollout likely introduced a startup or configuration problem."
        checks = (
            "Compare readiness and restart counts by version.",
            "Review startup logs and pod events for the exact failure.",
            "Compare the previous and current startup settings.",
        )
    elif http_failures:
        hypothesis = "The rollout likely introduced a regression in the new pods."
        checks = (
            "Compare readiness, pod events, and HTTP errors by revision.",
            "Compare Service endpoint membership and configuration by revision.",
            "Compare dependency errors by revision.",
        )
    else:
        hypothesis = "The rollout is the leading suspect."
        checks = (
            "Compare readiness and restart counts for old and new pods.",
            "Inspect startup logs for unready pods or request errors for ready pods.",
            "Compare rollout settings between both versions.",
        )

    rollback = None
    if requested_rollback_condition(query) or wants_mitigation(query):
        rollback = "Consider rollback if failures are isolated to the rollout and the previous revision is healthy and safe to restore."
    return IncidentPlan(hypothesis, checks[:requested_checks], rollback)


def get_storage_plan(query: str) -> IncidentPlan | None:
    if not (
        _TRIAGE_REQUEST.search(query)
        and _READ_ONLY_FILESYSTEM.search(query)
        and _ONE_NODE_AFFECTED.search(query)
        and _REPORTED_DISK_ERRORS.search(query)
    ):
        return None
    count = requested_check_count(query) or 2
    if count > 3:
        return None
    checks = (
        "Verify the mount for the failing path shows `ro`.",
        "Match kernel or storage errors around the failure to that device.",
        "Compare the affected mount's volume configuration with a healthy node.",
    )
    mitigation = None
    if wants_mitigation(query):
        mitigation = (
            "If confirmed, cordon the node. Drain only after verifying "
            "rescheduling capacity, disruption budgets, and volume mobility."
        )
    return IncidentPlan(
        "I/O errors may have forced the affected filesystem into read-only mode.",
        checks[:count],
        rollback_condition=requested_rollback_condition(query),
        mitigation=mitigation,
    )


def get_gateway_plan(query: str) -> IncidentPlan | None:
    if not (_TRIAGE_REQUEST.search(query) and _GATEWAY_502.search(query) and _DIRECT_BACKEND_OK.search(query)):
        return None
    count = requested_check_count(query) or 2
    if count > 3:
        return None
    checks = (
        "Inspect gateway logs for the failure contacting its upstream.",
        "Compare gateway targets, ports, and protocol with the successful direct requests.",
        "Compare the failing request's host and path with a successful direct probe.",
    )
    mitigation = None
    if wants_mitigation(query):
        mitigation = "If a gateway setting is wrong, restore the verified healthy upstream configuration."
    return IncidentPlan(
        "The failure likely lies on the gateway-to-backend path.",
        checks[:count],
        rollback_condition=requested_rollback_condition(query),
        mitigation=mitigation,
    )


def _memory_limit_reply(query: str) -> str | None:
    if not (_OOM_KILLED.search(query) and _CONTAINER.search(query)):
        return None
    changes = _MEMORY_LIMIT_CHANGE.findall(query)
    if len(changes) != 1:
        return None

    old_value, old_unit, new_value, new_unit = changes[0]
    old_bytes = Decimal(old_value) * _MEMORY_UNIT_BYTES[old_unit.lower().replace("ib", "i")]
    new_bytes = Decimal(new_value) * _MEMORY_UNIT_BYTES[new_unit.lower().replace("ib", "i")]
    if not 0 < new_bytes < old_bytes:
        return None

    reply = (
        f"**Hypothesis** The {new_value} {new_unit} limit likely caused the OOM kills.\n\n"
        "**Checks**\n\n"
        "1. Verify the container's effective limit and last termination reason.\n"
        "2. Check memory peaks before restarts."
    )
    if wants_mitigation(query):
        reply += f"\n\n**Mitigation** If confirmed and nodes have capacity, restore {old_value} {old_unit}."
    return reply


def _tls_certificate_reply(query: str) -> str | None:
    if not (
        _EXPIRED_CERTIFICATE.search(query)
        and _RENEWED_CERTIFICATE.search(query)
        and _ONE_LOAD_BALANCER.search(query)
    ):
        return None

    reply = (
        "**Hypothesis** One load balancer likely still serves the expired certificate.\n\n"
        "**Checks**\n\n"
        "1. Compare certificate expirations on both endpoints for the same hostname.\n"
        "2. Inspect the affected HTTPS listener's certificate binding."
    )
    if wants_mitigation(query):
        reply += "\n\n**Mitigation** If confirmed, attach the renewed certificate to that listener."
    return reply


def _namespace_dns_reply(query: str) -> str | None:
    if not (
        _DNS_NAMESPACE_TIMEOUT.search(query)
        and _SERVICE_IP_WORKS.search(query)
        and _DNS_OTHER_NAMESPACE_OK.search(query)
    ):
        return None
    return (
        "**Read-only checks**\n\n"
        "1. Compare resolver settings and identical DNS queries from both namespaces.\n"
        "2. Inspect policies and flow logs for UDP/TCP 53 to the configured resolver.\n\n"
        "**Evidence for change** Confirm the affected namespace's DNS traffic is blocked by its policy."
    )


def _missing_metrics_reply(query: str) -> str | None:
    if not (_SLOWDOWN.search(query) and _MISSING_TIMELINE_AND_METRICS.search(query)):
        return None
    return (
        "**Possible causes** Load saturation or a slow dependency.\n\n"
        "**Check** Compare request rate, latency, and dependency timing against a healthy baseline.\n\n"
        "**Evidence needed** Gather deployment history and those measurements before recommending a change."
    )


def _asks_for_two_read_only_checks(query: str) -> bool:
    return (
        is_read_only_request(query)
        and requested_cause_count(query) == 2
        and requested_check_count(query) == 2
        and not wants_mitigation(query)
        and not _ASK_ROLLBACK.search(query)
        and not re.search(r"\b(?:commands?|translate|what evidence|evidence needed)\b", query, re.I)
    )


def get_job_timing_reply(query: str) -> str | None:
    if (
        not _asks_for_two_read_only_checks(query)
        or not re.search(r"\b(?:jobs?|exports?|tasks?)\b", query, re.I)
        or not re.search(r"\b(?:queue time|queue wait|time in (?:the )?queue|wait(?:ing)? for (?:a |the )?worker)\b", query, re.I)
        or not re.search(r"\b(?:execution time|processing time|runtime|running on (?:a |the )?(?:worker|one))\b", query, re.I)
    ):
        return None
    return (
        "**Plausible causes**\n\n"
        "1. Jobs wait longer for a free worker.\n"
        "2. Jobs take longer to process once a worker starts them.\n\n"
        "**Read-only checks**\n\n"
        "1. Compare queued-to-started times for similarly sized jobs using job IDs in existing logs or traces. "
        "A longer interval points to queueing.\n"
        "2. Compare started-to-finished times for those same jobs. A longer interval points to slower execution. "
        "Both delays can contribute."
    )


_COMPARISON_PLANS = (
    (
        (
            r"\b429\b",
            r"\b(?:gateway|proxy|rate limit)\b",
            r"\b(?:limit|quota)\b",
            r"\b(?:counter|bucket)s?\b|\bcount\w* [^.!?]{0,48}\btogether\b",
        ),
        (
            "A lower customer-specific limit or a different rate-limit window now applies.",
            "Requests from multiple customers increment the same counter.",
        ),
        (
            "Compare the effective limit, window, and policy for the affected customer before and after the update. "
            "A lower allowance at the same traffic explains earlier throttling.",
            "Match gateway request IDs to the rate-limit counter key using existing logs or traces. "
            "Requests from distinct customers incrementing the same key support a shared counter.",
        ),
    ),
    (
        (
            r"\b503\b", r"\b(?:rolling|rollout|deploy\w*)\b",
            r"\b(?:terminat\w*|shut(?:ting)? down|drain\w*)\b",
            r"\b(?:not ready|unready|readiness|weren[’']t ready)\b",
        ),
        (
            "Traffic could still be reaching old pods during shutdown.",
            "Traffic could be reaching new pods before they are ready.",
        ),
        (
            "Match each 503 to its upstream pod in ingress logs and compare the request time with old-pod termination events.",
            "Match 503s routed to new pods with their first Ready event. Requests that arrived earlier support premature routing.",
        ),
    ),
    (
        (
            r"\bduplicat\w*\b", r"\b(?:emails?|messages?)\b",
            r"\bredeliver\w*\b", r"\bpublish\w*\b",
        ),
        (
            "The broker may have redelivered a message after the first email was sent.",
            "The producer may have published more than once for the same order or event.",
        ),
        (
            "Match the order or event ID to one successful publish and repeated deliveries of the same message ID. "
            "Compare the first email send time with its acknowledgment.",
            "Group successful producer publishes by order or event ID. Two publishes that led to emails support "
            "double-publishing, even if the message IDs differ.",
        ),
    ),
)


def _comparison_replies(query: str) -> list[str]:
    if not _asks_for_two_read_only_checks(query):
        return []
    replies = []
    for signals, causes, checks in _COMPARISON_PLANS:
        if all(re.search(signal, query, re.I) for signal in signals):
            replies.append(
                f"**Plausible causes**\n\n1. {causes[0]}\n2. {causes[1]}\n\n"
                f"**Read-only checks**\n\n1. {checks[0]}\n2. {checks[1]}"
            )
    return replies


def matching_triage_replies(query: str) -> list[str]:
    if not _TRIAGE_REQUEST.search(query):
        return []

    rollout = get_rollout_plan(query)
    storage = get_storage_plan(query)
    gateway = get_gateway_plan(query)
    candidates = (
        get_job_timing_reply(query),
        _queue_reply(query),
        _disk_reply(query),
        storage.reply() if storage else None,
        gateway.reply() if gateway else None,
        _deployment_or_load_reply(query),
        _memory_limit_reply(query) or (rollout.reply() if rollout else None),
        _tls_certificate_reply(query),
        _namespace_dns_reply(query),
        _missing_metrics_reply(query),
    )
    return [reply for reply in candidates if reply is not None] + _comparison_replies(query)


def _check_list_items(body: str) -> list[str]:
    items = list(_NUMBERED_CHECK_ITEM.finditer(body)) or list(_CHECK_LIST_ITEM.finditer(body))
    if not items:
        return re.split(r"\n+|(?<=[.!?])[ \t]+", body)
    return [
        " ".join(body[item.end():items[index + 1].start() if index + 1 < len(items) else len(body)].split())
        for index, item in enumerate(items)
    ]


def _review_model_checks(reply: str, query: str, sections: list[re.Match[str]], labels: list[str]) -> str:
    hypothesis = ""
    hypothesis_heading = "Hypothesis"
    checks: list[str] = []
    mitigations: list[str] = []
    for index, (section, label) in enumerate(zip(sections, labels)):
        end = sections[index + 1].start() if index + 1 < len(sections) else len(reply)
        body = reply[section.end():end].strip()
        if "hypothesis" in label or "cause" in label:
            hypothesis = body
            if "cause" in label and (requested_cause_count(query) or 0) > 1:
                hypothesis_heading = "Plausible causes"
        elif re.search(r"\bchecks?\b", label):
            checks.extend(_check_list_items(body))
        elif label.startswith("mitigation"):
            mitigations.append(body)

    if not checks and _NUMBERED_CHECK_ITEM.match(reply):
        checks = _check_list_items(reply[:sections[0].start()] if sections else reply)

    accepted = review_read_only_checks(query, checks)
    result = []
    if hypothesis:
        separator = "\n\n" if hypothesis_heading == "Plausible causes" else " "
        result.append(f"**{hypothesis_heading}**{separator}{hypothesis}")
    if accepted:
        numbered = "\n".join(f"{index}. {check}" for index, check in enumerate(accepted, 1))
        result.append(f"**Read-only checks**\n\n{numbered}")
    if len(accepted) < (requested_check_count(query) or 1):
        result.append(INCOMPLETE_CHECKS)
    if wants_mitigation(query):
        reviewed = qualify_mitigations(mitigations)
        if reviewed:
            result.append(f"**Mitigation** {reviewed[0]}")
        else:
            result.append("**Mitigation** Wait for the checks to confirm the cause before changing the system.")
    rollback = requested_rollback_condition(query)
    if rollback:
        result.append(f"**Rollback condition** {rollback}")
    return "\n\n".join(result)


def format_triage_reply(reply: str, query: str) -> str:
    if not _TRIAGE_REQUEST.search(query):
        return reply

    sections = list(_TRIAGE_SECTION.finditer(reply))
    labels = [(section["bold"] or section["plain"] or section["markdown"]).lower() for section in sections]
    if is_read_only_request(query):
        return _review_model_checks(reply, query, sections, labels)
    if "```" in reply:
        return reply
    if not sections or sections[0].start() != 0:
        return reply
    if labels[0] not in {"hypothesis", "possible causes", "cause", "causes", "evidence"}:
        return reply
    if not any(re.match(r"(?:read-only )?checks?\b", label) for label in labels):
        return reply

    formatted = []
    for index, (section, label) in enumerate(zip(sections, labels)):
        end = sections[index + 1].start() if index + 1 < len(sections) else len(reply)
        body = reply[section.end():end].strip()
        if not body:
            return reply
        formatted.append(f"**{label.capitalize()}**\n\n{body}")
    return "\n\n".join(formatted)
