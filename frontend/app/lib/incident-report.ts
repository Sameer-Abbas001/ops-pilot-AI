import policy from "./incident-policy.json";
import { incidentEvidence, type Synthesis } from "./incident-evidence";
import { z } from "zod";
import rules from "./ops-guidance.json";
import { safetyAdvice } from "./ops-guidance";

const text = z.string().trim().min(1);
const list = z.array(text).min(1);
const reportSchema = z.object({
  incident_summary: text, severity: text, severity_reason: text, observations: list,
  verified_facts: z.array(text), root_cause_hypotheses: list, primary_hypothesis: text,
  confidence_score: z.null(), failure_chain: list, blast_radius: list, business_impact: list,
  diagnostic_checks: list, diagnostic_commands: z.array(text), immediate_mitigation: list,
  rollback_strategy: list, recovery_strategy: list, long_term_remediation: list,
  preventive_measures: list, monitoring_recommendations: list, human_approval_required: list,
  unknowns: list, final_recommendation: text,
}).strict();

type Report = z.infer<typeof reportSchema>;
const narrow = new RegExp(rules.narrow, "i");
const explicit = new RegExp(rules.explicit, "i");
const negative = new RegExp(rules.negated, "i");
const context = new RegExp("\\b(?:" + rules.context + ")(?!\\w)", "gi");
const domains = rules.domains.map(domain => ({ ...domain, matcher: new RegExp("\\b(?:" + domain.pattern + ")(?!\\w)", "gi") }));

export function observations(query: string) {
  const signals = [];
  for (const domain of domains) {
    for (const match of query.matchAll(domain.matcher)) {
      const start = match.index!;
      const prefix = query.slice(Math.max(0, start - 65), start);
      const suffix = query.slice(start + match[0].length);
      if (negative.test(prefix) || /^(?:\s+)(?:free|available|idle)\b/i.test(suffix) || /^\s*(?:[:=]\s*(?:0\b|false|none)|(?:is |was |were |are )?(?:absent|ruled out|resolved|not (?:seen|observed|present|reported)))\b/i.test(suffix)) continue;
      if (/^\d{3}(?: errors?)?$/i.test(match[0]) && !/ errors?$/i.test(match[0]) && !/\b(?:http|status|gateway|errors?|code)\s*$/i.test(prefix)) continue;
      signals.push({ domain, evidence: match[0].replace(/\s+/g, " ") });
      break; // Keep the first positive signal per failure domain.
    }
  }
  return signals.sort((a,b) => b.domain.rank - a.domain.rank);
}

function render(report: Report, detailed: boolean) {
  const compact = new Set(["incident_summary", "severity", "severity_reason", "observations",
    "primary_hypothesis", "business_impact", "diagnostic_checks", "immediate_mitigation",
    "rollback_strategy", "recovery_strategy", "human_approval_required", "unknowns"]);
  return (Object.keys(report) as (keyof Report)[]).flatMap(key => {
    const value = report[key];
    if (detailed && key === "primary_hypothesis") return [];
    if (value === null || (!detailed && !compact.has(key)) || (Array.isArray(value) && !value.length)) return [];
    const body = Array.isArray(value) ? "\n" + value.map(item => key === "root_cause_hypotheses" ? (item.startsWith("1. ") ? "1. " + report.primary_hypothesis : item) : "- " + item).join("\n") : " " + value;
    return ["**" + rules.labels[key] + "**" + body];
  }).join("\n\n");
}

// Build an evidence record first. The live Gemma route revises this draft after inference.
export function incidentReport(input: string, analysis: boolean, model: Synthesis = {}, preferredCheck?: string) {
  const e = incidentEvidence(input);
  const { query, source, links, outline } = e;
  const full = e.full || explicit.test(query);
  if (narrow.test(query) && !outline || /\b(?:what is a|how does|write code|hypothetical|example of|only (?:explain|return|list)|json with (?:these )?(?:keys|fields))\b/i.test(query)) return;
  const orders = links.some(r=>r.id === "orders");
  const hits = observations(source).filter(x=>!(orders && x.domain.id === "financial" && /orders?/i.test(x.evidence)));
  if (!hits.length && !links.length && full && /\b(?:no (?:logs|metrics|data|evidence)|no details)\b/i.test(query)) {
    return { answer: "Severity and cause are unknown. Share the affected operation, exact redacted error, first and last affected times, impact and a healthy comparison. Hold changes until the failure is localized." };
  }
  if (!full && (hits.length < 3 || /\?/.test(query) && !/\b(?:mitigation|impact|severity|diagnose|investigate|recovery|analy[zs]e)\b/i.test(query))) return;
  const has = (id: string) => links.some(l => l.id === id);
  const money = hits.some(h => ["financial","balance"].includes(h.domain.id));
  const critical = money || orders || /\b(?:production (?:outage|failure)|all users affected|service (?:is )?down|total outage)\b/i.test(source);
  const top = hits.slice(0,3).map(h=>h.domain);
  const warning = safetyAdvice(query);
  const observed = hits.map(h=>h.evidence);
  for (const [span] of source.matchAll(context)) {
    if (observed.length >= 20) break;
    if (!observed.some(item => item.toLowerCase().includes(span.toLowerCase()))) observed.push(span);
  }
  const unique = (items: (string|null|undefined|false)[]) => [...new Set(items.filter((s): s is string=>!!s))];
  const focus = links.find(l=>l.id==="runtime") ?? links[0];
  const factLines = e.facts.length ? e.facts : observed;
  const scope = unique([orders && "Order creation and fulfillment", has("rotation") && "Authenticated requests across verifier replicas",
    has("throttle") && "Rate-limited outbound requests", has("delivery") && "Notification recipients",
    ...hits.map(h=>h.domain.area)]);
  const anchor = factLines.find(s=>/\b(?:deployed|changed|rotated|rollout|release)\b/i.test(s)) || factLines.find(s=>/\b(?:deployed|changed|rotated|reduced|increased|dropped|rollout|reached|after|since)\b/i.test(s)) || factLines[0];
  const basis = outline ? "Conditional assessment only. No incident metrics or timestamped events were supplied." :
    anchor ? "Reported evidence — " + anchor : "Request a timestamped example before assigning cause.";
  const lead = (has("expiry") || has("rotation") || has("throttle") || has("limit") || has("skew") || has("runtime") || focus?.alternative || outline ? focus?.why : model.lead) || focus?.why || top[0]?.hypothesis || "Cause unresolved. Identify the first failing boundary in a single affected request.";
  const hypotheses = unique([lead, focus?.why, ...links.map(l=>l.alternative), model.lead, model.alternative, ...top.map(d=>d.hypothesis)]);
  const pool = /\b(?:database|postgres\w*|sql|db)\b/i.test(source) && /\bpool (?:acquisition )?timeouts?\b/i.test(source);
  const queue = /\b(?:queue|backlog)\b/i.test(source);
  const checks = hits.map(h => h.domain.check);
  if (pool) checks.unshift("Compare connection acquisition waits and hold times by revision. Inspect transaction age, owners and blockers before and after rollback." +
    (queue ? " Compare arrivals, completions and oldest queued age." : ""));
  if (analysis && !outline && /\b(?:revision|release|rollout|deploy\w*|v\d+)\b/i.test(source)) {
    checks.push("Compare unchanged and changed instances with the same load. A simultaneous failure on both weakens a revision-only explanation. Check shared dependencies and work that survived rollback.");
  }
  if (analysis && !outline && has("rotation")) {
    checks.push("Compare authenticated requests with the public health probe. A probe that skips token verification can stay green. Measure affected users by request and identity, since the fraction of failing pods is not the fraction of users affected.");
  }
  const errors = source.match(/\b(?:errors?|5\d\d[s]?) (?:rate )?(?:rose|increased|jumped|went) from (\d+(?:\.\d+)?)% to (\d+(?:\.\d+)?)%[^!?]{0,200}?\b(?:reduced|lowered|cut) (?:the )?errors? to (\d+(?:\.\d+)?)%/i);
  const ratio = errors && +errors[1] > 0 && +errors[3] > +errors[1] && +errors[2] > +errors[3] && +errors[2] <= 100
    ? "Residual errors are " + errors[3] + "% versus " + errors[1] + "% before the change (" + Number((+errors[3]/+errors[1]).toPrecision(4)) + "× baseline). Recovery is incomplete." : null;
  if (pool && /rollback|rolled back/i.test(source)) {
    hypotheses.splice(1, 0, "Long-running transactions or shared contention may keep connections busy after rollback." +
      (queue ? " Queued work may continue adding load. Verify onset before attributing either to the new version." : ""));
  }
  const diagnostics = unique([
    ...links.map(l => l.check),
    ...(critical ? [...checks, model.check] : [model.check, ...checks]),
  ]);
  const counter = has("rotation") ? "Separate verifier drift from token expiry or issuer mismatch. Compare one accepted and one rejected request with the same token cohort." :
    has("throttle") ? "Compare a provider quota change against client retry amplification. Check which changed first." :
    has("runtime") ? "Peak demand or cache degradation may have preceded the OOM events. Compare the timelines by revision." : null;
  if (counter && !hypotheses.includes(counter)) hypotheses.splice(1,0,counter);
  const linked = links.length > 0;
  const area = scope.length ? scope.join(", ") : "the affected operation";
  // Never displace the first safety-critical check or drop another diagnostic.
  if (preferredCheck && diagnostics.indexOf(preferredCheck) > 0) {
    diagnostics.splice(diagnostics.indexOf(preferredCheck), 1);
    diagnostics.splice(critical ? 1 : 0, 0, preferredCheck);
  }
  const check = diagnostics[0] || "Trace one failing request and one healthy control across the same boundaries.";
  const report = reportSchema.parse({
    ...rules.base,
    incident_summary: outline ? policy.outline : (factLines[0] ?? "No observations supplied.") + " The initiating cause is unconfirmed.",
    severity: has("expiry") ? "No service fault established" : outline ? "Unconfirmed. Escalate if the affected path is blocking customers." : critical ? "Potentially critical" : "Potential service degradation",
    severity_reason: outline ? "Request success rate, affected population and duration before assigning priority." :
      money ? "Financial correctness may be affected. Escalate for reconciliation." :
      orders ? "Duplicate orders risk repeated fulfillment and customer disruption. Payment status is unknown." :
      critical ? "A production outage is reported. Confirm the affected population immediately." : "Confirm customer impact and scope against your severity policy.",
    observations: outline ? ["Topics named in the request, without independent telemetry — " + (observed.join(", ") || area)] :
      factLines.length ? factLines : [basis],
    root_cause_hypotheses: hypotheses.map((s,i)=>String(i+1) + ". " + s),
    primary_hypothesis: lead + " " + basis,
    failure_chain: unique([model.chain,...links.map(l=>l.why),...(!linked ? top.map(d=>d.chain) : []),!linked && !top.length && lead]),
    blast_radius: scope.length ? [...scope,"Compare affected and healthy regions, routes and revisions. Total customer exposure is unknown."] : ["Scope unknown. Compare affected and healthy requests by service, region and revision."],
    business_impact: unique([orders && "Possible duplicate fulfillment. Reconcile orders before assuming any payment impact.",
      has("delivery") && "Notifications may arrive late or more than once. Actual delivery needs confirmation.",
      has("rotation") && "Legitimate users may be unable to access protected routes.",
      ...top.map(d=>d.impact),!top.length && "Customer impact requires request and support evidence."]),
    diagnostic_checks: diagnostics.length ? diagnostics : [check],
    immediate_mitigation: unique([warning, ...links.map(l=>l.mitigate), model.mitigation && "Subject to approval — " + model.mitigation,
      ...top.filter(d=>!(linked && ["queue","compute","auth","http"].includes(d.id))).map(d=>d.mitigate),
      !links.some(l=>l.mitigate) && !top.length && "Preserve evidence and hold production changes until the affected boundary is confirmed."]),
    rollback_strategy: unique([...links.map(l=>l.rollback), ...(!linked ? top.map(d=>d.rollback) : []),
      "Record the previous state. Reverse only the approved change if errors worsen or the affected cohort expands."]),
    recovery_strategy: unique([...links.map(l=>l.recover), ratio, pool && ("Verify pool waits and errors return to baseline at comparable load." +
      (queue ? " Confirm completions exceed arrivals until the backlog drains." : "")), model.recovery, has("rotation") && "Confirm valid tokens succeed and invalid tokens remain rejected on old and new replicas. Check per-pod authentication error rates.",
      has("throttle") && "Verify throttling falls, unique completions exceed arrivals, lag drains and group membership stabilizes. Check for duplicate side effects.",
      orders && "Verify cache hit rate, pool waits, latency and HTTP errors return to baseline under comparable load. Reconcile affected orders.",
      ...top.map(d=>d.recover), !top.length && "Verify the failed operation and healthy controls at matched load."]),
    long_term_remediation: unique([...links.map(l=>l.prevent), ...top.map(d=>d.prevent),!top.length && "Add a regression test for the failing operation and its healthy control."]),
    monitoring_recommendations: unique([...top.map(d=>d.monitor),!top.length && "Monitor errors and latency by affected operation."]),
    human_approval_required: [...rules.base.human_approval_required,...(money ? ["Require finance and service-owner review before refunds, replay or ledger corrections."] : [])],
    unknowns: unique([outline && "No separate incident narrative was provided. Supply timestamped observations, recent changes and affected versus healthy groups.",
      has("rotation") && "Missing evidence to confirm — active key IDs, refresh times, per-pod validation failures and probe coverage.",
      has("throttle") && "Verify effective retry intervals, provider quota, poll gaps, partition count and successful throughput.",
      ...rules.base.unknowns]),
    final_recommendation: "Start with this read-only check. " + check + " Require approval and verify recovery independently.",
  });
  const followUp = !outline && hits.length === 1 && diagnostics.length === 1 ? hits[0].domain.followUp : undefined;
  return { report, followUp, answer: /\bjson\b/i.test(query) ? JSON.stringify(report) : render(report,analysis || full), evidence:e };
}
