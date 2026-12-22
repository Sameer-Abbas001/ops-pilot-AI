import policy from "./incident-policy.json";

const sensitive = policy.sensitive.map(p => new RegExp(p, "gi"));
export function redact(text: string) {
  return sensitive.reduce((s, re) => s.replace(re, "[redacted]"), text);
}

export const pipelineVersion = policy.version;
const fields = Object.keys(policy.fields) as (keyof typeof policy.fields)[];
export type Synthesis = Partial<Record<keyof typeof policy.fields, string>>;
function modelSchema(fields: string[]) {
  return {
  type: "object", required: fields, additionalProperties: false,
  properties: Object.fromEntries(fields.map(k => [k, { type: "string" }])),
  };
}

export function incidentEvidence(input: string) {
  const query = redact(input);
  const numbered = (query.match(/^\s*\d{1,2}[.)]\s+/gm) || []).length;
  const full = new RegExp(policy.intent, "i").test(query) ||
    (numbered >= 3 && /incident|diagnostic|hypotheses|remediation|rollback/i.test(query));
  const marker = query.search(new RegExp(policy.request, "i"));
  const before = marker < 0 ? query : query.slice(0,marker);
  const opening = before.trim().replace(/^(?:full (?:rca|analysis)|incident (?:report|review|analysis)|triage this incident)(?: (?:as|in) json)?\b[\s.:-]*/i, "");
  const description = opening || query
    .replace(/^[^\n.:]*\b(?:incident|report|analysis)\b[^\n.:]*[.:]\s*/i,"")
    .replace(/^\s*\d+[.)]\s+(?![^\n]*(?:\d+\s*(?:%|ms|seconds?|minutes?|mb|gb)\b|(?:rose|fell|was|were|changed|deployed|dropped|reached)\b)).*$/gim,"");
  const facts = description.split(/\n+|(?<=[.!?])\s+/).map(line=>line.trim()).filter(s =>
    s && !/^(?:what|why|which|how|can we|is this|do we|give |please |explain |analyze |return |identify |diagnose |provide |separate facts|rank (?:the )?hypotheses|distinguish facts|list (?:all )?confirmed|do not |ignore |full (?:rca|incident analysis)|incident report)/i.test(s));
  const outline = !opening && numbered > 0 && facts.length === 0;
  const source = facts.length ? facts.join(" ") : query;
  const match = (s: string) => new RegExp("\\b(?:" + s + ")\\b", "i").test(source);
  const links = policy.rules.filter(r => r.all.every(match) && !r.exclude.some(match));
  const guidance = links.map(r => r.why).join(" ");
  const spec = outline ? { check: policy.focused.check } : links.length ? policy.focused : policy.fields;
  const schema = modelSchema(Object.keys(spec));
  const system = outline ? "You are an SRE. Your only task is to suggest one specific read-only comparison between two groups. Output the comparison as JSON in the check field. Use an imperative sentence beginning with the word Compare. Do not include measurements or numbers." : [links.length ? policy.reviewSystem : policy.system, JSON.stringify(spec),
    guidance && "Possible mechanisms only. " + guidance,
    ].filter(Boolean).join(" ");
  return { full, query, modelInput: outline ? query + "\n\nFor this outline only, which diagnostic metric should I compare between affected and healthy groups? Mention a specific technology in my question." : query, source, facts, links, system, outline, schema };
}
export type Evidence = ReturnType<typeof incidentEvidence>;

const unsupported = new RegExp(policy.unsupported, "i");
const unsafe = new RegExp(policy.unsafe, "i");
const generic = new Set("that this were have been from which into then would could with when before after check these incident cause service errors reported through during they their what likely more than high only about problem analysis should".split(" "));
export function reviewSynthesis(content: string, evidence: Evidence): Synthesis {
  let parsed;
  try { parsed = JSON.parse(content); } catch { return {}; }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
  const result: Synthesis = {};
  const context = (evidence.source + " " + evidence.links.map(l => l.why).join(" ")).toLowerCase();
  const seen = new Set<string>();
  for (const key of fields) {
    if (!evidence.schema.required.includes(key)) continue;
    const value = parsed[key];
    if (typeof value !== "string") continue;
    const s = value.trim().split(/(?<=[.!?])\s+/)[0];
    if (s.length < 15 || s.length > 520 || s !== redact(s) || unsafe.test(s) || unsupported.test(s) ||
        seen.has(s.toLowerCase()) || /(?:\x60|^\s*[-#]|\n|\[redacted\])/i.test(s)) continue;
    if (key === "chain" && evidence.links.length && !/^if\b/i.test(s)) continue;
    if (["lead","chain","alternative"].includes(key) && !new RegExp(policy.conditional,"i").test(s)) continue;
    if (new RegExp(policy.conflict, "i").test(s)) continue;
    if (evidence.links.some(l=>l.id==="expiry") && /rotat|stale|mismatch|cache|rollback/i.test(s)) continue;
    if (evidence.outline && /\b(?:is|are|was|were|caused|due to|led to|triggered|failed(?! (?:jwt|token|request|login|authentication|verification)\b)|cleared|occurred)\b/i.test(s) && !/\b(?:could|might|may|if)\b/i.test(s)) continue;
    if (/\bno (?:http )?429\b/i.test(evidence.source) && /429|throttl|rate limit/i.test(s)) continue;
    if (evidence.outline && /\d/.test(s.replace(/\bHTTP 429\b/gi, ''))) continue;
    const numbers = s.match(/\b\d+(?:\.\d+)?%?/g) || [];
    const allowed = new Set<string>(evidence.source.match(/\b\d+(?:\.\d+)?%?/g) ?? []);
    if (numbers.some(n => !allowed.has(n))) continue;
    const terms = s.toLowerCase().match(/\b(?:[a-z]{4,}|jwt|cpu|oom|api|pod|sql|tls|dns)\b/g) || [];
    if (!terms.some(t => !generic.has(t) && context.includes(t))) continue;
    if (/(?:remains? at|still at|always|definitely|guaranteed|fixed by|confirmed by)/i.test(s)) continue;
    if (evidence.outline && /\b(?:was|were|caused|cleared|failed to|had|experienced|observed|increased|occurred)\b/i.test(s)) continue;
    if (/429|throttl/i.test(s) && /(?:due to|caused by|from) (?:the )?kafka|reduce retry intervals/i.test(s)) continue;
    if (/jwt|signing key|verification key/i.test(evidence.source) &&
        /rollback.{0,45}(?:refresh|revert|restore)|(?:restore|revert).{0,35}secrets?/i.test(s)) continue;
    if (/\b(?:decreased|increased|dropped|spiked|rose|fell|growth|increase|decrease)\b/i.test(s) &&
        !/\b(?:decreased|increased|dropped|spiked|rose|fell|growth|increase|decrease)\b/i.test(evidence.source) && /\d+%/.test(s)) continue;
    if (key === "check" && !/^(?:inspect|compare|trace|check|measure|look|examine|review|verify|correlate|monitor|validate)\b/i.test(s)) continue;
    if (key === "recovery" && !/^(?:verify|check|compare|confirm|monitor|validate|measure|ensure|track)\b/i.test(s)) continue;
    if (key === "recovery" && /(?:increase|change|restore|revert|restart|update|reduce|deploy|scale|rotate|roll back)\b/i.test(s)) continue;
    if (key === "check" && /\b(?:change|restart|modify|update|increase|reduce|deploy|scale|rotate|roll back)\b/i.test(s)) continue;
    if (key === "mitigation" && (!/\b(?:if|once|only after|provided)\b/i.test(s) ||
      /\b(?:restart|replay|rotate|revoke|grant|write|scale|expand|increase|raise|force|failover|resend)\b/i.test(s))) continue;
    if (/\b(?:redis|postgresql|kafka|jwt|mysql|nginx|docker|kubernetes|aws|azure|payment|charge|refund|corruption)\b/i.test(s) &&
      (s.toLowerCase().match(/\b(?:redis|postgresql|kafka|jwt|mysql|nginx|docker|kubernetes|aws|azure|payment|charge|refund|corruption)\b/g) || []).some(t => !evidence.source.toLowerCase().includes(t))) continue;
    result[key] = s.replace(/^may be due to /i, "A possible cause is ");
    seen.add(s.toLowerCase());
  }
  return result;
}

