import guidance from "./ops-guidance.json";

// Each topic needs every signal group. Compile trusted patterns once per process.
function compile<T extends { all: string[] }>(items: T[]) {
  return items.map(item => {
    const patterns = item.all.map(source => new RegExp("\\b(?:" + source + ")\\b", "i"));
    return { ...item, matches: (text: string) => patterns.every(pattern => pattern.test(text)) };
  });
}

const interpretations = compile(guidance.interpret);

export function signalInterpretation(query: string) {
  if (new RegExp(guidance.narrow, "i").test(query) ||
      /\b(?:json|yaml|commands?|script|mitigat\w*|fix|calculate|examples?|different|both|versus|vs|compare|how to|give me|explain why)\b/i.test(query)) return;
  const matched = interpretations.filter(item => item.matches(query));
  if (matched.length === 1) return matched[0].answer;
}

const risks = compile(guidance.risks);
const topics = compile(guidance.topics);

export function safetyAdvice(query: string, answer = "") {
  // Also catch hazardous suggestions introduced by the model on an ordinary question.
  const risk = risks.find(rule => rule.matches(answer || query));
  if (!risk) return null;
  const financial = /\b(?:orders?|paid|payments?|billing|charg\w*|transactions?|refund\w*)\b/i.test(query);
  return risk.stop + " " + (financial && risk.financial || risk.check);
}

export function retrieveGuidance(query: string) {
  return topics.filter(topic => topic.matches(query)).slice(0, 2).map(topic => topic.guide);
}


const checks = guidance.checks.map(([topic, signal, coverage, advice]) => ({
  matches: [topic, signal].map(p => new RegExp("\\b(?:" + p + ")\\b", "i")),
  coverage: new RegExp("\\b(?:" + coverage + ")\\b", "i"),
  advice,
}));

// Keep strict output formats intact. Omit misleading comparisons rather than extending them.
export function reviewedDiagnostic(query: string, answer: string, structured: boolean) {
  if (structured || /\b(?:json|yaml|sentences?|bullets?|words?|commands?|only (?:give|return|answer|provide)|exactly|code|script)\b/i.test(query)) return answer;
  const topics = retrieveGuidance(query);
  if (!topics.length) return answer;
  const badAggregate = /\baverage\b/i.test(query) && /\b(?:rest|others?|remaining)\b[^.\n]{0,65}\d+\s*%/i.test(answer);
  const badCausality = /\b(?:confirms?|proves?|definitely|certainly|root cause is|no key evidence is missing)\b/i.test(answer) &&
    /\b(?:prove|distinguish|separate|unknown|insufficient|missing|possible|compare)\b/i.test(query);
  // Empty visible content is compatible with a model consuming its budget on reasoning.
  const ignoresGeneratedTokens = /\b(?:done|finish)[_ ]reason["' :=]+length\b/i.test(query) &&
    /\b[1-9]\d* (?:generated|completion|output) tokens?\b/i.test(query) &&
    /(?:no (?:tokens?|content|text) (?:was |were )?generated|(?:nothing|zero tokens) (?:was |were )?generated|did not generate (?:anything|any tokens))/i.test(answer);
  if (ignoresGeneratedTokens) {
    return "A length stop points to a generation limit. It does not establish a network failure. Tokens can be spent on reasoning before a visible reply appears. Compare the output cap, reasoning and visible token counts, and remaining context.";
  }
  const reversedEviction = /\bevict\w*/i.test(query) && /\b(?:cache|redis|keys?)\b/i.test(query) &&
    /(?:evicted keys?[^.\n]{0,110}(?:staying in cache|still (?:cached|in (?:the )?cache)|reducing misses)|(?:not (?:being )?(?:reused|accessed)|never requested)[^.\n]{0,60}miss)/i.test(answer);
  if (reversedEviction) {
    return "Eviction removes a cached key. A later request for that key misses unless it has been repopulated. If evictions rose while expirations stayed flat, memory pressure is a stronger lead than TTL expiry. Check the eviction policy and match removed keys to later misses.";
  }
  const dnsInference = /\bservfail\b/i.test(query) && /\b(?:wrong ip|negative answer|domain does not exist|nonexistent domain)\b/i.test(answer);
  const missingCoverage = /\b(?:manifest|backup|snapshot)\b/i.test(query) &&
    /\b(?:is not recoverable|is not included|definitely missing|cannot be recovered)\b/i.test(answer);
  const unsupportedPressure = /\b(?:swap|swapping)\b/i.test(query) &&
    /\bno (?:immediate )?memory pressure\b/i.test(answer);
  const unsupportedComparison = /\b(?:canary|control group)\b/i.test(query) &&
    /\b(?:statistically significant|difference is significant|errors are unspecified|proves a regression)\b/i.test(answer);
  const disallowedMath = /without (?:doing )?math|no (?:math|calculations)/i.test(query) && /\d+\s*[:/%]/.test(answer);
  if (dnsInference || missingCoverage || unsupportedPressure || unsupportedComparison || badAggregate || badCausality || disallowedMath) {
    return "The available evidence is insufficient for a definitive conclusion. " + topics[0];
  }
  const missing = checks.find(check => check.matches.every(re => re.test(query)) && !check.coverage.test(answer));
  return missing ? answer + "\n\n" + missing.advice : answer;
}
