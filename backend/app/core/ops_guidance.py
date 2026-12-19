"""Evidence-scoped runbooks for the standalone API. No commands are executed."""
import json
import re
from pathlib import Path
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field

_RULES = json.loads(Path(__file__).with_name("ops-guidance.json").read_text(encoding="utf-8"))
_DOMAINS = [(d, re.compile(r"\b(?:" + d["pattern"] + r")(?!\w)", re.I)) for d in _RULES["domains"]]
_REQUIRED = Annotated[list[str], Field(min_length=1)]


class IncidentReport(BaseModel):
    model_config = ConfigDict(extra="forbid", str_min_length=1)
    incident_summary: str
    severity: str
    severity_reason: str
    observations: _REQUIRED
    verified_facts: list[str]
    root_cause_hypotheses: _REQUIRED
    primary_hypothesis: str
    confidence_score: None
    failure_chain: _REQUIRED
    blast_radius: _REQUIRED
    business_impact: _REQUIRED
    diagnostic_checks: _REQUIRED
    diagnostic_commands: list[str]
    immediate_mitigation: _REQUIRED
    rollback_strategy: _REQUIRED
    recovery_strategy: _REQUIRED
    long_term_remediation: _REQUIRED
    preventive_measures: _REQUIRED
    monitoring_recommendations: _REQUIRED
    human_approval_required: _REQUIRED
    unknowns: _REQUIRED
    final_recommendation: str


def matches(patterns, text):
    return all(re.search(r"\b(?:" + pattern + r")\b", text, re.I) for pattern in patterns)


def guidance(query: str) -> str:
    hints = [t["guide"] for t in _RULES["topics"] if matches(t["all"], query)]
    return " ".join(hints[:2])


def safety(query: str, answer: str = "") -> str | None:
    for risk in _RULES["risks"]:
        if matches(risk["all"], answer or query):
            money = re.search(r"\b(?:orders?|paid|payments?|billing|charg\w*|transactions?|refund\w*)\b", query, re.I)
            check = risk.get("financial") if money else None
            return risk["stop"] + " " + (check or risk["check"])
    return None


def _signals(query):
    for domain, pattern in _DOMAINS:
        for m in pattern.finditer(query):
            prefix, suffix = query[max(0, m.start() - 65):m.start()], query[m.end():]
            if re.search(_RULES["negated"], prefix, re.I) or re.match(r"\s+(?:free|available|idle)\b", suffix, re.I):
                continue
            if re.match(r"\s*(?:[:=]\s*(?:0\b|false|none)|(?:is |was |were |are )?"
                        r"(?:absent|ruled out|resolved|not (?:seen|observed|present|reported)))\b", suffix, re.I):
                continue
            if m[0].isdigit() and not re.search(r"\b(?:http|status|gateway|errors?|code)\s*$", prefix, re.I):
                continue
            yield domain, " ".join(m[0].split())
            break


_POLICY = json.loads(Path(__file__).with_name("incident-policy.json").read_text(encoding="utf-8"))


def interpretation(query: str) -> str | None:
    return next((rule["answer"] for rule in _RULES["interpret"] if matches(rule["all"], query)), None)


def redact(text: str) -> str:
    for pattern in _POLICY["sensitive"]:
        text = re.sub(pattern, "[redacted]", text, flags=re.I)
    return text


def prepare_incident(query: str):
    query = redact(query)
    numbered = len(re.findall(r"^\s*\d{1,2}[.)]\s+", query, re.M))
    explicit = bool(re.search(_POLICY["intent"], query, re.I) or
                    (numbered >= 3 and re.search(r"incident|diagnostic|hypotheses|remediation|rollback", query, re.I)))
    if re.search(_RULES["narrow"], query, re.I) or re.search(
            r"\b(?:what is a|how does|write code|hypothetical|example of|only (?:explain|return|list)|"
            r"json with (?:these )?(?:keys|fields))\b", query, re.I):
        return None
    marker = re.search(_POLICY["request"], query, re.I)
    description = query[:marker.start()] if marker else query
    description = re.sub(r"^(?:full (?:rca|analysis)|incident (?:report|review|analysis)|triage this incident)"
                         r"(?: (?:as|in) json)?\b[\s.:-]*", "", description.strip(), flags=re.I)
    if not description and not numbered:
        description = re.sub(r"^[^\n.:]*\b(?:incident|report|analysis)\b[^\n.:]*[.:]\s*", "", query, flags=re.I)
    facts = [s.strip() for s in re.split(r"\n+|(?<=[.!?])\s+", description) if s.strip() and not re.match(
        r"^(?:what|why|which|how|can we|is this|do we|give |please |explain |analyze |return |identify |diagnose |"
        r"provide |do not |ignore |full rca|incident report)", s.strip(), re.I)]
    source = " ".join(facts) or query
    links = [r for r in _POLICY["rules"] if matches(r["all"], source)
             and not any(matches([x], source) for x in r["exclude"])]
    ids = {r["id"] for r in links}
    hits = sorted(_signals(source), key=lambda item: -item[0]["rank"])
    if "orders" in ids:
        hits = [(d, s) for d, s in hits if not (d["id"] == "financial" and "order" in s.lower())]
    if not explicit and (len(hits) < 3 or "?" in query and not re.search(
            r"\b(?:mitigation|impact|severity|diagnose|investigate|recovery|analy[sz]e)\b", query, re.I)):
        return None
    outline = not facts and numbered > 0
    spec = {"check": _POLICY["focused"]["check"]} if outline else _POLICY["focused" if links else "fields"]
    system = _POLICY["reviewSystem" if links or outline else "system"] + " " + json.dumps(spec)
    if links:
        system += " Possible mechanisms only. " + " ".join(r["why"] for r in links)
    model_input = query
    if outline:
        system = "You are an SRE. Your only task is to suggest one specific read-only comparison between two groups. Output the comparison as JSON in the check field. Use an imperative sentence beginning with the word Compare. Do not include measurements or numbers."
        model_input += "\n\nFor this outline only, which diagnostic metric should I compare between affected and healthy groups? Mention a specific technology in my question."
    return dict(query=query, model_input=model_input, facts=facts, outline=outline, source=source, hits=hits, links=links, ids=ids, system=system, fields=list(spec))


def review_synthesis(raw, e):
    try:
        obj = json.loads(raw)
    except (ValueError, TypeError):
        return {}
    if not isinstance(obj, dict):
        return {}
    result = {}
    context = e["source"] + " " + " ".join(link["why"] for link in e["links"])
    allowed = set(re.findall(r"\b\d+(?:\.\d+)?%?", e["source"]))
    for key in e["fields"]:
        value = obj.get(key)
        if not isinstance(value, str) or not 15 <= len(value) <= 520 or value in result.values():
            continue
        value = re.split(r"(?<=[.!?])\s+", value.strip())[0]
        if key == "chain" and e["links"] and not re.match(r"if\b", value, re.I):
            continue
        if key in ("lead","chain","alternative") and not re.search(_POLICY["conditional"], value, re.I):
            continue
        if e["outline"] and re.search(r"\d", re.sub(r"\bHTTP 429\b", "", value, flags=re.I)):
            continue
        if re.search(r"\bno (?:http )?429\b", e["source"], re.I) and re.search("429|throttl|rate limit", value, re.I):
            continue
        if re.search(_POLICY["conflict"], value, re.I):
            continue
        if "expiry" in e["ids"] and re.search("rotat|stale|mismatch|cache|rollback",value,re.I):
            continue
        if redact(value) != value or any(re.search(_POLICY[k], value, re.I) for k in ("unsafe", "unsupported")):
            continue
        if set(re.findall(r"\b\d+(?:\.\d+)?%?", value)) - allowed:
            continue
        if not any(word in context.lower() for word in re.findall(r"\b(?:[a-z]{4,}|jwt|cpu|oom|api|pod|sql|tls|dns)\b", value.lower())):
            continue
        if re.search(r"remains? at|still at|always|guaranteed|confirmed by|(?:due to|caused by|from) (?:the )?kafka"
                     r"|reduce retry intervals|(?:image )?rollback.{0,45}(?:refresh|revert|restore)|[<>\n\x60]", value, re.I):
            continue
        if e["outline"] and re.search(r"\b(?:was|were|caused|cleared|failed to|had|experienced|observed|occurred)\b", value, re.I):
            continue
        if key == "check" and not re.match(r"inspect|compare|trace|check|measure|review|verify|correlate|monitor", value, re.I):
            continue
        if key == "recovery" and not re.match(r"(?:verify|check|compare|confirm|monitor|validate|measure|ensure|track)\b", value, re.I):
            continue
        if key in ("check", "recovery") and re.search(r"\b(?:restart|deploy|roll back|rotate|modify|scale|restore|change)\b", value, re.I):
            continue
        if key == "mitigation" and (not re.search(r"\b(?:if|once|only after|provided)\b", value, re.I)
                                   or re.search(r"restart|replay|rotate|write|grant|scale|increase|raise|failover", value, re.I)):
            continue
        result[key] = value
    return result


def compose_incident(e, model):
    query, hits, links, ids = e["query"], e["hits"], e["links"], e["ids"]
    domains = [d for d, _ in hits]
    top = domains[:3]
    money = any(d["id"] in ("financial", "balance") for d in domains)
    critical = money or "orders" in ids or re.search(r"\b(?:production (?:outage|failure)|all users affected|service down)\b", e["source"], re.I)
    outline = e["outline"]
    anchor = next((s for s in e["facts"] if re.search(r"deployed|changed|rotated|reduced|dropped|rollout", s, re.I)), "")
    focus = next((r for r in links if r["id"] == "runtime"), links[0] if links else None)
    lead = (focus["why"] if focus and (outline or ids.intersection({"expiry","rotation","throttle","limit","skew","runtime"})) else model.get("lead")) or (focus["why"] if focus else top[0]["hypothesis"] if top else "Cause unresolved.")
    def items(*values):
        return list(dict.fromkeys(v for v in values if v))

    def actions(name):
        return [r[name] for r in links if r.get(name)]

    checks = items(*actions("check"), model.get("check"), *(d["check"] for d in domains))
    if not checks:
        checks.append("Compare one failed request with a matching healthy request across processing stages.")
    scopes = items("Order processing" if "orders" in ids else None, "Authentication" if "rotation" in ids else None,
                   "Outbound deliveries" if "throttle" in ids else None, *(d["area"] for d in domains))
    summary = _POLICY["outline"] if outline else next(iter(e["facts"]), "No direct telemetry provided.")
    if not model:
        summary = "Model analysis unavailable or unverified. Preliminary evidence review only. " + summary
    report = IncidentReport.model_validate({
        **_RULES["base"],
        "incident_summary": summary,
        "severity": "No service fault established" if "expiry" in ids else "Unconfirmed" if outline else "Potentially critical" if critical else "Potential service degradation",
        "severity_reason": "Confirm affected users and duration before assigning severity." if outline else
                           "Transaction correctness or availability may be at risk." if critical else "Confirm customer impact and scope.",
        "observations": e["facts"] or ["Topics only, no separate incident evidence. " + ", ".join(scopes)],
        "root_cause_hypotheses": items(lead, model.get("lead"), model.get("alternative"), focus and focus["why"], *(d["hypothesis"] for d in top)),
        "primary_hypothesis": lead + (" Reported evidence — " + anchor if anchor else ""),
        "failure_chain": items(model.get("chain"), *actions("why"), *([] if links else [d["chain"] for d in top])) or [lead],
        "blast_radius": scopes or ["Scope unknown. Compare affected and healthy cohorts."],
        "business_impact": items("Check duplicate fulfillment. Payment impact is unknown." if "orders" in ids else None,
                                 "Delayed or repeated notifications are possible." if "delivery" in ids else None,
                                 *(d["impact"] for d in top)) or ["Verify user impact."],
        "diagnostic_checks": checks,
        "immediate_mitigation": items(safety(query), *actions("mitigate"), model.get("mitigation"),
                                      *(d["mitigate"] for d in top if not links or d["id"] not in ("queue","compute","http","auth")))
                                or ["Hold changes while verifying the affected boundary."],
        "rollback_strategy": items(*actions("rollback"), *([] if links else [d["rollback"] for d in top]),
                                   "Reverse only the approved intervention if errors worsen."),
        "recovery_strategy": items(model.get("recovery"),
                                   "Check that valid tokens pass and invalid tokens remain rejected across pods." if "rotation" in ids else None,
                                   "Verify lag drains and useful completions exceed arrivals without duplicates." if "throttle" in ids else None,
                                   *(d["recover"] for d in top)) or ["Verify the affected path and a healthy control."],
        "long_term_remediation": items(*actions("prevent"), *(d["prevent"] for d in top)) or ["Test recurrence and recovery."],
        "monitoring_recommendations": [d["monitor"] for d in top] or ["Track success and latency by cohort."],
        "human_approval_required": _RULES["base"]["human_approval_required"] +
                                   (["Require finance and service-owner review before refunds, replay or ledger corrections."] if money else []),
        "unknowns": _RULES["base"]["unknowns"] + (["Supply actual measurements, change times and affected cohorts."] if outline else []),
        "final_recommendation": "Start with this check. " + checks[0] + " Verify recovery independently.",
    })
    if re.search(r"\bjson\b", query, re.I):
        return report.model_dump_json()
    sections = []
    for key, value in report.model_dump().items():
        if value:
            body = "\n- " + "\n- ".join(value) if isinstance(value, list) else " " + value
            sections.append("**" + _RULES["labels"][key] + "**" + body)
    return "\n\n".join(sections)
