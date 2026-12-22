import { incidentEvidence } from "./incident-evidence";
import { measuredAnswer } from "./ops-math";
import { calculatedAnswer } from "./ops-calculations";
import { failureData, normalizeNumbers, solveQuantities } from "./quantities";
import { reasonFromEvidence } from "./evidence-plans";

export function requestedFields(query: string) {
  const match = query.match(/\b(?:keys|fields)\s*[:=-]?\s*([a-z_]+(?:\s*,\s*(?:and )?[a-z_]+)+(?:\s+and\s+[a-z_]+)?)/i);
  return match?.[1].split(/\s*,\s*(?:and )?|\s+and\s+/i);
}
export function structuredCounts(query: string) {
  const q = normalizeNumbers(query);
  const data = failureData(q);
  const service = query.match(/\b(?:the )?([a-z][\w.-]*) service (?:received|handled|processed|saw)\b/i)?.[1];
  const fields = requestedFields(query);
  if (!data || !service || /^(?:the|a|our|this|my|one|each)$/i.test(service) || /\b(?:strings?|fraction|decimal ratio|0 to 1|nested|array)\b/i.test(query) || !fields || new Set(fields).size !== fields.length || !/\bjson\b/i.test(query)) return;
  const allowed = new Map<string, string | number>([
    ["service", service], ["requests", data.total], ["total_requests", data.total],
    ["failure_count", data.n], ["failures", data.n], ["failed_requests", data.n],
    ["failure_percent", data.pct], ["failure_percentage", data.pct], ["success_count", data.total - data.n]
  ]);
  if (!fields.every(f => allowed.has(f))) return;
  return JSON.stringify(Object.fromEntries(fields.map(f => [f, allowed.get(f)])));
}

export function wordLimit(query: string) {
  const n = query.match(/\b(?:up to|at most|under|within|maximum of|no more than|fewer than|limit of|in) (\d+) words?\b|\b(\d+) words? or (?:less|fewer)\b/i);
  if (!n) return;
  return Number(n[1] ?? n[2]) - (/^(under|fewer)/i.test(n[0]) ? 1 : 0);
}
function statusUpdate(query: string) {
  // Use supplied customer-facing clauses. Do not invent causes or an ETA.
  const facts = query.split(/(?<=[.!?])\s+|\n+/).map(s => s.replace(/^At \d\d?:\d\d(?: UTC)?[,:]?\s+/i, "").trim());
  const impacted = facts.filter(s => /^(?:(?:some|all|affected|many|a subset of) )?(?:customers|users|clients)\b/i.test(s) && /\b(?:cannot|can't|unable|experienc\w+|delays?|slower)\b/i.test(s));
  const available = facts.filter(s => /\b(?:still|remain\w*|unaffected|continue\w* to)\b/i.test(s) && /\b(?:available|downloadable|working|accessible|unaffected|use|access|download)\b/i.test(s));
  if (/\b(?:because|caused by|probably|suspect\w*|likely|possibly|might|expected by|eta is|due to)\b/i.test([...impacted, ...available].join(" "))) return;
  if (impacted.length !== 1 || available.length > 1 || /\b(?:email|credential|password|secret|tokens?|employee|account id|ip address|internal|private|redacted|https?)\b|@/i.test(query)) return;
  const sentences = [...new Set([...impacted, ...available])].map(text => text[0].toUpperCase() + text.slice(1));
  const result = sentences.join(" ");
  if (result.split(/\s+/).length > (wordLimit(query) ?? 50) || /^(?:write|draft|tell|give|include)\b/im.test(sentences.join("\n"))) return;
  return result;
}

function requestEvidence(query: string) {
  if (!/\b(?:evidence|details|information|facts|pieces)\b/i.test(query) || !/\b(?:request|ask|collect|need)\b/i.test(query)
    || !/\b(?:missing|without|no|unknown)\b/i.test(query) || !/\b(?:timestamp|error message|request id|details|logs)\b/i.test(query)) return;
  const n = Number(normalizeNumbers(query).match(/\b(\d+) (?:pieces|details|facts|items|things|examples)\b/)?.[1]);
  if (!n || n > 3) return;
  return [
    "The approximate time of a failed attempt, with timezone, to locate the right log window.",
    "One redacted error message or request ID from that attempt to trace the failure.",
    "The affected scope, including whether a comparable operation works for the same user or for others."
  ].slice(0, n).map((line, i) => (i + 1) + ". " + line).join("\n");
}

// Resolve the task before retrieving troubleshooting text. An explicit
// output contract must not accidentally become a free-form playbook.
export function planAnswer(query: string, analysis: boolean) {
  if (/\b(?:handoff|handover)\b/i.test(query) && /\b(?:five|5)[ -]bullets?\b/i.test(query) &&
    /\b(?:another|other|different) (?:customer|tenant|user)|cross.tenant\b/i.test(query) && /\bcach\w+\b/i.test(query) && !/\b(?:json|yaml)\b/i.test(query) && wordLimit(query) === undefined) {
    const reverted = /\b(?:was |has been )reverted\b/i.test(query) && !/\b(?:not|never) reverted\b/i.test(query);
    const events = [...query.matchAll(/\b(?:at )?((?:[01]?\d|2[0-3]):[0-5]\d)\b([^.!?\n]*)/gi)];
    const chronology = events.flatMap(event => {
      const [, time, detail] = event;
      const prefix = query.slice(0, event.index);
      if (reverted && /\breverted (?:at )?$/i.test(prefix)) return [time + " change reverted"];
      if (/\b(?:reported|reports? of)\b/i.test(detail) && !/\bno\b/i.test(detail)) return [time + " visibility concern reported"];
      if (reverted && /\breverted\b/i.test(detail)) return [time + " change reverted"];
      if (/\bcache\b.*\bchanged\b/i.test(detail)) return [time + " cache configuration changed"];
      return [];
    });
    return {
      source: "incident-handoff", answer: [
        "- **Reported facts** Possible cross-account visibility was reported. " + (chronology.length ? chronology.join(", ") + ". " : reverted ? "A cache change was reverted. " : "") + "The cause and scope are unconfirmed.",
        "- **Severity** Treat as a potential high-severity confidentiality incident. Escalate immediately to security and the incident owner.",
        "- **Containment** Preserve evidence. With owner approval isolate the affected cache path, bypass shared caching for private responses and enforce authorization on each request.",
        "- **Evidence** Review redacted request and cache traces, tenant key isolation, access decisions, change history and gaps in log coverage. Establish affected records and the exposure window.",
        "- **Closure** Verify isolation on cold and warm cache hits with approved test identities, reconcile impact, complete security review and monitor recurrence. Silence alone cannot establish recovery."
      ].join("\n")
    };
  }
  if (/\bjson\b/i.test(query)) {
    const answer = structuredCounts(query);
    return answer ? { answer, source: "structured-calculation" } : undefined;
  }
  if (/\b(?:customer|public|user|status)[- ](?:facing )?(?:update|message|announcement|notice)\b/i.test(query)) {
    const answer = statusUpdate(query);
    return answer ? { answer, source: "status-summary" } : undefined;
  }
  if (/\b(?:yaml|(?<!scheduled )commands?|(?:give|write|only|generate|provide|include) (?:a )?(?:(?:shell|bash|python) )?scripts?|code only|bullets?|one sentence|words? or (?:less|fewer))\b/i.test(query) || wordLimit(query) !== undefined) return;
  if (incidentEvidence(query).full) return;
  const request = requestEvidence(query);
  if (request) return { answer: request, source: "clarification" };
  if (/\b\d+\.\d+\s+(?:replicas?|instances?|pods?|workers?|attempts?|retries|connections?|failures?|errors?|failed)\b/i.test(query) && !/\b(?:rate|mean|average|per)\b/i.test(query)) return;
  const result = solveQuantities(query, analysis) ?? measuredAnswer(query, analysis) ?? calculatedAnswer(query);
  if (result) return { answer: result, source: "calculation" };
  const evidence = reasonFromEvidence(query, analysis);
  if (evidence) return { answer: evidence, source: "evidence-plan" };
}

export function isConstrained(query: string) {
  return /\b(?:json|yaml|customer update|status update|code only|one sentence|calculate|arithmetic|how many|how much|estimate the (?:mean|average))\b/i.test(query) || wordLimit(query) !== undefined;
}
