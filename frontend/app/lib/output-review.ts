import { requestedFields, structuredCounts, wordLimit } from "./answer-plan";
import { invalidClaim } from "./diagnosis";
import { observationsFor } from "./evidence-plans";
import { retrieveCases } from "./retrieval";

export function contrastPrompt(query: string) {
  const facts = observationsFor(query);
  const controls = facts.filter(f => f.healthy || f.negative).map(f => f.text).join(" ").slice(0, 320);
  const guides = retrieveCases(query).slice(0, 2).map(t => t.check + " " + t.alternative).join(" ").slice(0, 460);
  return [
    "Answer the requested task first. Do not substitute a diagnostic checklist for a calculation, status update or format request.",
    controls && "Check possible contradictions against these reported observations: " + controls,
    guides && "Reference checks, not observations: " + guides,
    "Give a distinguishing test for competing explanations. State any missing operands or observations."
  ].filter(Boolean).join(" ");
}

function numbersIn(text: string) {
  return new Set(Array.from(text.replace(/(?<=\d),(?=\d{3}\b)/g, "").matchAll(/(?<![\w.])[+-]?\d+(?:\.\d+)?\b/g), m => Number(m[0])));
}

export function reviewOutput(query: string, answer: string) {
  const limit = wordLimit(query);
  if (!limit && query.length > 90 && /\b(?:explain|why|which|compare|distinguish|evidence|how would|what would|verify|investigate)\b/i.test(query) &&
    !/\b(?:only|json|yaml|one word|short phrase)\b/i.test(query) && answer.trim().split(/\s+/).length < 7)
    return "Include a reason and a specific observation that would distinguish explanations.";
  if (/\b(?:before changing|read.only|without changing)\b/i.test(query) && /(?:^|[.!?\n]\s*)(?:change|modify|grant|disable|delete|restart|increase|replace|remove)\b/im.test(answer))
    return "Limit this answer to read-only checks.";
  if (limit !== undefined && answer.trim().split(/\s+/).length > limit) return "Shorten the reply to the requested word limit.";
  if (/\bjson\b/i.test(query) && /\b(?:only|return|output|respond|valid)\b/i.test(query)) {
    try {
      const object = JSON.parse(answer);
      if (!object || Array.isArray(object) || typeof object !== "object") return "Return a valid JSON object.";
      const names = requestedFields(query);
      const expected = structuredCounts(query);
      if (expected && Object.entries(JSON.parse(expected)).some(([key, value]) => object[key] !== value)) return "Use the verified counts and percentage.";
      if (!expected && Object.entries(object).some(([key, value]) => /(?:count|percent|percentage|requests|failures)$/.test(key) &&
        (typeof value !== "number" || !Number.isFinite(value) || value < 0 || !numbersIn(query).has(value)))) return "The numerical fields cannot be verified.";
      if (names && (names.length !== Object.keys(object).length || names.some(n => !Object.hasOwn(object, n)))) return "Use exactly the requested fields.";
    } catch { return "Use valid JSON without prose or code fences."; }
  }
  // Verified calculations are returned before generation. A new numeric
  // result on the model-only fallback has no independent calculation.
  if (/\b(?:calculate|compute|how many|how much|arithmetic|estimate the (?:mean|average))\b/i.test(query) && /\d/.test(query) && !/\bjson\b/i.test(query)) {
    const input = numbersIn(query);
    const output = numbersIn(answer.replace(/^\s*\d+[.)]\s+/gm, ""));
    if ([...output].some(n => !input.has(n))) return "Avoid unverifiable results. Explain the formula and the missing information.";
  }
  if (invalidClaim(query, answer)) return "Remove unreported measurements or claims of certainty.";
  const conflicts = [
    [/\b(?:dns|name resolution) (?:is working|succeed\w*|works?|resolves correctly)\b/i, /\b(?:dns is failing|dns resolution failed|cannot resolve the name)\b/i],
    [/\b(?:available|can still|still|remain\w*)\b.{0,20}\bdownload\w*/i, /\bdownload\w* (?:are |remain\w* |is )?(?:unavailable|broken|failing)\b/i],
    [/\b(?:no|zero|0) (?:pod )?restarts?\b/i, /\b(?:restart loop|crashloopbackoff|repeated restarts)\b/i],
    [/\b(?:tls|handshake)\b.{0,30}\b(?:succeed\w*|complete\w*)\b/i, /\b(?:handshake failed|tls failure caused|certificate is invalid)\b/i]
  ];
  if (conflicts.some(([known, claim]) => known.test(query) && claim.test(answer))) return "Respect the observations that were reported as working.";
  if (/\b(?:calculator|calculate|how many|how much|maximum|compute|arithmetic)\b/i.test(query) && /\d/.test(query) &&
    !/\d/.test(answer) && !/\b(?:unknown|missing|insufficient|cannot|need|undetermined)\b/i.test(answer))
    return "Supply a supported result or identify the missing inputs.";
  return null;
}
