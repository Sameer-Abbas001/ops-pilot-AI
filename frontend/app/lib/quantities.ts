import { windowAnswer } from "./measurement-windows";

// Project explicitly measured quantities into a small set of operations.
// A missing operand, conflicting observations or an unknown unit is not zero.
const digitNames = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
const tens = "zero ten twenty thirty forty fifty sixty seventy eighty ninety".split(" ");
const fmt = (x: number) => Number(x.toFixed(6));
export function normalizeNumbers(text: string) {
  return text.toLowerCase().replace(/(?<=\d),(?=\d{3}\b)/g, "")
    .replace(/\b(twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?:[- ](one|two|three|four|five|six|seven|eight|nine))?\b/g,
      (_, a, b) => String(10 * tens.indexOf(a) + (b ? digitNames.indexOf(b) : 0)))
    .replace(/\b[a-z]+\b/g, w => digitNames.includes(w) ? String(digitNames.indexOf(w)) : w)
    .replace(/\s+/g, " ");
}
// Exclude fractional counts and signed values even when a regex could
// otherwise match just the digits after a decimal point.
const invalidCount = /(?:\d+\.\d+|[+-]\d+)\s+(?:(?:total|eligible|user|original|additional|database|api|new|source|input|of them|were|incoming|app|committed) )*(?:actions?|jobs?|requests?|operations?|calls?|attempts?|retries|retry|failures?|failed|errors?|unsuccessful|rows?|items?|records?|replicas?|instances?|pods?|connections?|reserved)\b/;
function value(q: string, pattern: RegExp) {
  const hits = Array.from(q.matchAll(new RegExp(pattern.source, "g")), m => Number(m[1]));
  if (hits.length !== 1 || !Number.isFinite(hits[0])) return;
  return hits[0];
}
const show = (answer: string, review: string) => ({ answer, review });
const second = (unit: string) => unit.startsWith("h") ? 3600 : unit.startsWith("m") ? 60 : 1;

export function failureData(q: string) {
  if (invalidCount.test(q) || /\d{13}|[<>~≈]\s*\d|\d[eE][+-]?\d|\d,\d/.test(q)) return;
  const total = value(q, /\b(\d+) (?:eligible |total |incoming |user )?requests?\b/);
  const n = value(q, /\b(\d+) (?:of (?:which|them) )?(?:were )?(?:errors?|failures?|failed|unsuccessful)\b/);
  if (!total || n === undefined || n > total) return;
  return { total, n, pct: fmt(n * 100 / total) };
}

function requestRate(q: string) {
  if (!/\b(?:(?:failure|error|success) (?:rate|percent(?:age)?)|(?:percent(?:age)?|fraction) of (?:failed |successful )?requests)\b/.test(q) ||
    /%|ratio|fraction|sampled|retries|unique|weighted|combined|slo|budget|target|before|after|change|compare|increase|decrease|double|(?:per|each) (?:second|minute|hour)|why|diagnos|how would/.test(q)) return;
  const data = failureData(q);
  if (!data || q.match(/\b\d+(?:\.\d+)?\b/g)?.length !== 2) return;
  const { n, total } = data;
  const count = /success/.test(q) ? total - n : n;
  const pct = count * 100 / total;
  const label = pct > 0 && !fmt(pct) ? "<0.000001" : String(fmt(pct));
  return show((/success/.test(q) ? "Success" : "Failure") + " rate = " + count + " / " + total + " × 100 = " + label + "%.",
    "Use the same measurement window for both counts. Verify each request is counted once and distinguish requests from unique users.");
}

function budget(q: string) {
  if (!/\b(?:slo|budget|objective|target)\b/.test(q) || !/\b(?:failures?|errors?)\b/.test(q)) return;
  const data = failureData(q);
  const target = value(q, /\b(\d+(?:\.\d+)?)\s*%/);
  if (!data || target === undefined || target > 100 || !/\b(?:success\w*|availability|slo)\b/.test(q) || /\b(?:minutes?|hours?|downtime|burn rate|errors? (?:below|under))\b/.test(q)) return;
  const { total, n } = data;
  // Work in integer decimal units so an exact threshold isn't rounded down.
  const digits = q.match(/(\d+(?:\.(\d+))?)\s*%/)?.[2]?.length ?? 0;
  const scale = 10 ** digits;
  const numerator = total * (100 * scale - Math.round(target * scale));
  if (!Number.isSafeInteger(numerator)) return;
  const allowance = numerator / (100 * scale);
  const limit = Math.floor(allowance);
  const used = allowance ? fmt(100 * n / allowance) + "%" : "undefined because the budget is zero";
  return show("Allowed failures = floor(" + total + " × (1 − " + target + "/100)) = " + limit + ". With " + n + " failures, the service is " +
    (n === limit ? "at the limit" : Math.abs(n - limit) + (n > limit ? " over budget" : " below budget")) + ". Budget consumed = " + used + ".",
    "Success rate = " + fmt(100 * (total - n) / total) + "%. Count only eligible requests in the same window. The percentage uses the unrounded error allowance.");
}

function concurrency(q: string) {
  if (!/\b(?:in[- ]flight|concurrent|concurrency|pending requests)\b/.test(q)) return;
  const rates = [...q.matchAll(/\b(\d+(?:\.\d+)?)\s*(?:rps\b|(?:requests?|calls?|jobs?)\s*(?:per |\/)(seconds?|minutes?|hours?|s)\b)/g)];
  const mean = [...q.matchAll(/\b(?:average|mean|avg)\b[^.!?,\d%]{0,40}(\d+(?:\.\d+)?)\s*(ms|milliseconds?|s|seconds?|minutes?)\b/g)];
  if (rates.length !== 1 || mean.length !== 1 || /unstable|backlog (?:grows|is growing)|not (?:in )?steady/.test(q)) return;
  const rate = Number(rates[0][1]) / second(rates[0][2] ?? "s");
  const t = Number(mean[0][1]) * (/^(ms|millisecond)/.test(mean[0][2]) ? 0.001 : second(mean[0][2]));
  return show("Average in flight ≈ " + fmt(rate) + " per second × " + fmt(t) + " seconds = " + fmt(rate * t) + ". Little's law uses mean time in the system. A tail percentile describes a rank and cannot replace the mean.",
    "Check that throughput and latency cover the same request population and boundaries in a stable interval, including time spent waiting.");
}

function pools(q: string) {
  if (!/\b(?:database|db|postgres\w*|mysql)\b/.test(q) || !/\bconnections?\b/.test(q)) return;
  const total = value(q, /(?:database|db|postgres\w*|mysql)(?: connection)?\s+(?:limit(?: is|:)?|allows|supports|permits|accepts|can handle|has (?:a )?limit of) (?:up to )?(\d+)(?: (?:total )?connections?|\b)/);
  const hold = value(q, /\b(\d+) (?:connections? )?(?:(?:must |will |should )?(?:remain |are |be |is )?)?(?:reserved|set aside|held back)\b/);
  const per = value(q, /(?:each|per (?:replica|instance|pod))\s+(?:\D{0,25} )?(\d+) (?:database |db )?connections?/);
  const cap = per ?? value(q, /\b(\d+) (?:database |db )?connections? (?:per (?:replica|pod|instance)|each)\b/);
  const counts = [...q.matchAll(/\b(\d+) (?:api |app |application |concurrent |active )?(?:replicas?|pods?|instances?)\b/g)].map(m => +m[1]);
  if (!total || hold === undefined || hold > total || cap === undefined || !counts.length || /\b(?:additional|extra|per host|per node|more replicas|surge of)\b/.test(q)) return;
  const max = Math.max(...counts), available = total - hold, excess = max * cap - available;
  if (!max) return;
  const safe = Math.floor(available / max);
  return show("Application budget = " + total + " − " + hold + " = " + available + " connections. Peak = " + max + " × " + cap + " = " + max * cap +
    ". " + (excess > 0 ? "Worst-case excess = " + excess : "Spare connections at peak = " + -excess) + ". Equal cap = floor(" + available + " ÷ " + max + ") = " + safe + " per replica.",
    "This is a ceiling, not observed usage. It leaves " + (available - safe * max) + " unassigned application slots. Verify peak simultaneous processes and independent pools before choosing a lower operating cap.");
}

function retries(q: string) {
  if (!/\b(?:retry|retries|attempts?)\b/.test(q) || !/\b(?:maximum|worst.case|at most|upper bound)\b/.test(q)) return;
  const workload = q.replace(/^1 (?:user |original )?(?:action|request|operation|job) (?:calls|invokes|triggers|makes|sends)\b(?=.*\b\d+ (?:user |original )?(?:actions|requests|operations|jobs)\b)/, "");
  const actions = value(workload, /\b(\d+) (?:user |original |incoming |initial )?(?:actions?|requests?|operations?|jobs?)\b/);
  if (/\b(?:initial (?:call|attempt)|of (?:those|these)|up from|increased from|decreased from|instead of|attempts? (?:in total|overall|across)|attempts? (?:including|plus)|(?:call|attempt)s? (?:were|failed))\b/.test(q)) return;
  const factors = [...q.matchAll(/\b(\d+) (total |additional )?(attempts?|calls?|retries|retry)\b/g)];
  if (!actions || !factors.length || factors.length > 6 || /\b(?:jittered probability|success rate|shared budget|circuit opens|deadline cuts|total retries)\b/.test(q)) return;
  const limits = factors.map(m => Number(m[1]) + (/^retr/.test(m[3]) || m[2] === "additional " ? 1 : 0));
  if (limits.some(x => x < 1)) return;
  if (limits.length > 1 && !/\b(?:for (?:every|each)|per (?:call|attempt)|layer|nested|each (?:attempt|layer|call))\b/.test(q)) return;
  const maximum = limits.reduce((n, k) => n * k, actions);
  if (!Number.isSafeInteger(maximum)) return;
  return show("Maximum downstream calls = " + [actions, ...limits].join(" × ") + " = " + maximum +
    ", assuming each attempt reaches the next layer and exhausts its allowance. Limit retries to one layer or enforce a shared attempt budget.",
    "A total attempt limit includes the first call. Additional retries come after it. Backoff can spread the calls over time without reducing their maximum count.");
}

function reconciliation(q: string) {
  if (!/\b(?:rows?|records?|items?)\b/.test(q) || !/\b(?:unexplained|unaccounted|discrepancy|missing|reconcile)\b/.test(q)) return;
  const source = value(q, /\b(?:read|ingested|received|extracted|source (?:has|contains)) (\d+) (?:source |input )?(?:rows?|records?|items?)\b/);
  const sink = value(q, /\b(?:destination|sink|target|output)\b[^.!?,\d]{0,22}(\d+) (?:new |committed )?(?:rows?|records?|items?)\b/);
  const excluded = [...q.matchAll(/\b(?:filtered(?: out)?|rejected|excluded|discarded|skipped) (\d+)\b/g)].map(m => +m[1]);
  if (source === undefined || sink === undefined || !excluded.length) return;
  if (excluded.length > 1 && !/\b(?:disjoint|do not overlap|non.overlapping|mutually exclusive|no overlap|separate sets)\b/.test(q)) return;
  const expected = source - excluded.reduce((s, x) => s + x, 0);
  if (expected < 0) return;
  const gap = expected - sink;
  return show("Expected = " + [source, ...excluded].join(" − ") + " = " + expected + ". Observed = " + sink + ". " + Math.abs(gap) + (gap < 0 ? " excess" : " unexplained") +
    " rows. Compare source and destination IDs at the same cutoff, then reconcile batch commits, rejection records and deduplication logs.",
    "Assumes one output per retained input. A difference can reflect delayed commits, updates to existing records or repeated IDs. It does not prove permanent loss.");
}

function storage(q: string) {
  if (!/\b(?:free|remaining|available)\b/.test(q) || !/\b(?:run out|exhaust\w*|until full|fill\w*|time to full)\b/.test(q)) return;
  const units = [...q.matchAll(/\b(\d+(?:\.\d+)?)\s*([kmgt]i?b)\b(?:\s*(?:\/|per )\s*(hours?|minutes?|seconds?|days?|s)\b)?/g)];
  if (units.length < 2 || /\b(?:every|periodic|recurring|hourly|daily|compression|up to)\b/.test(q)) return;
  const bytes = (u: string) => (u.includes("i") ? 1024 : 1000) ** ("kmgt".indexOf(u[0]) + 1);
  const base = units.find(m => !m[3])?.[2];
  if (!base) return;
  let free: number | undefined, drain = 0;
  const events: { at: number, delta: number }[] = [];
  const hours = (s: string) => s.startsWith("day") ? 24 : second(s) / 3600;
  for (const [i, m] of units.entries()) {
    const lead = q.slice(i ? units[i - 1].index! + units[i - 1][0].length : 0, m.index);
    const tail = q.slice(m.index! + m[0].length);
    const minus = /\b(?:free[sd]|reclaim\w*|remov\w*|delet\w*|purge\w*)\b/.test(lead);
    const plus = /\b(?:writ\w*|grow\w*|incur\w*|consum\w*|adds?|uses?|ingest\w*|fills?)\b/.test(lead);
    const amount = Number(m[1]) * bytes(m[2]) / bytes(base);
    if (m[3]) {
      if (minus === plus) return;
      drain += (minus ? -1 : 1) * amount / hours(m[3]);
    } else if (/^\s*(?:of )?(?:free|remaining|available)\b/.test(tail) || /free space(?: is|:)?\s*$/.test(lead)) {
      if (free !== undefined) return;
      free = amount;
    } else {
      const when = lead.match(/\b(?:in|after) (?:exactly )?(\d+(?:\.\d+)?) (hours?|minutes?|days?)\b/);
      if (!when || minus === plus) return;
      events.push({ at: +when[1] * hours(when[2]), delta: (minus ? -1 : 1) * amount });
    }
  }
  if (free === undefined || drain <= 0 || !fmt(drain)) return;
  const unit = base.replace(/^(.)/, s => s.toUpperCase()).replace(/b$/, "B");
  let at = 0;
  const steps = ["Net consumption = " + fmt(drain) + " " + unit + "/hour."];
  for (const e of events.sort((a, b) => a.at - b.at)) {
    if (free <= drain * (e.at - at)) break;
    free -= drain * (e.at - at);
    const before = fmt(free);
    free -= e.delta;
    at = e.at;
    steps.push("At hour " + fmt(at) + " the scheduled change takes free space from " + before + " to " + fmt(Math.max(free, 0)) + " " + unit + ".");
    if (free <= 0) break;
  }
  return show(steps.join(" ") + " Estimated time to full = " + fmt(at + Math.max(free, 0) / drain) + " hours from now.",
    "Only count space actually returned to this volume. Verify write rate and scheduled usage against available space before relying on the estimate.");
}

// Solve a single measured flow over a fixed interval. Require the same
// event type on both sides and avoid extrapolating a changing workload.
function volume(q: string) {
  const request = q.match(/\b(?:how many|total (?:number of )?|calculate (?:the )?total )\s*(requests|events|jobs|records|messages|calls)\b/);
  if (!request || /\b(?:per (?:worker|process|pod|replica)|workers|replicas|pods|retries|peak|backlog|fail\w*|loss|drops?|each|changes?|increase\w*|decrease\w*|bytes|concurrent)\b|%/.test(q)) return;
  const rates = [...q.matchAll(/\b(\d+(?:\.\d+)?)\s*(?:rps\b|(requests|events|jobs|records|messages|calls)\s*(?:per |\/)\s*(seconds?|minutes?|hours?|s)\b)/g)];
  const times = [...q.matchAll(/\b(?:over|for|in|during)\s+(\d+(?:\.\d+)?)\s*(seconds?|minutes?|hours?|s)\b/g)];
  if (rates.length !== 1 || times.length !== 1 || (rates[0][2] ?? "requests") !== request[1] || q.match(/\b\d+(?:\.\d+)?\b/g)?.length !== 2) return;
  const interval = Number(times[0][1]) * second(times[0][2]);
  const periods = interval / second(rates[0][3] ?? "s");
  const count = periods * Number(rates[0][1]);
  if (!Number.isFinite(count) || count > Number.MAX_SAFE_INTEGER || (count > 0 && !fmt(count))) return;
  return show("Estimated " + request[1] + " = " + rates[0][1] + " × " + fmt(periods) + " rate intervals = " + fmt(count) + ".",
    "The window spans " + fmt(interval) + " seconds. This assumes a sustained rate over the full window. Compare the counter increase over that interval with the estimate.");
}

function severity(q: string) {
  if (!/\b(?:prioriti[sz]\w*|severity|triage)\b/.test(q)) return;
  const groups = [...q.matchAll(/\b(\d+(?:\.\d+)?)%\s*(?:failure|error)s?(?: rate)? (?:across|of|over|among|out of|on|in) ([\d]+) requests?\b/g)];
  const single = /100% (?:failure|error)\w*[^.!?%]{0,60} (?:after|from|on) 1 failed request/.test(q);
  if (groups.length + Number(single) !== 2 || groups.some(m => +m[1] > 100 || !+m[2])) return;
  const terms = groups.map(m => m[1] + "% of " + m[2] + " ≈ " + fmt(+m[1] * +m[2] / 100));
  if (single) terms.unshift("1 of 1 = 1");
  return show(terms.join(" versus ") + " failed requests. Investigate the larger impact first if criticality is comparable. Check business importance, affected users, duration, retries and available workarounds before assigning severity.",
    "A single request has little statistical weight, but a rare critical path can still deserve immediate escalation. Failed requests are not distinct users.");
}

function median(q: string) {
  if (!/\bmedians?\b/.test(q) || !/\b(?:across|regional|combined|global|worldwide|average of)\b/.test(q) || !/\b(?:regions?|groups?|instances?|hosts?|shards?|medians)\b/.test(q)) return;
  return show("The combined median is undetermined from group medians alone, even with equal counts. Pool the individual samples or sum compatible histogram bucket counts over the same interval and estimate the combined median.",
    "Group medians hide the ordering of observations across groups. The midpoint of the medians need not be the midpoint of the combined data.");
}

export function solveQuantities(query: string, analysis: boolean) {
  if (/\b(?:json|yaml|commands?|no math|no calculations|one sentence|code only)\b|(?:^|\s)[+~-]\d|\d{13}|\d[eE][+-]?\d|\d+\.\d{8,}|(?:^|\s)\.\d/i.test(query)) return;
  const q = normalizeNumbers(query);
  if (/\d,\d|[<>≈~]\s*\d|\b(?:without calculations|no arithmetic|do not calculate|root cause|ranked hypotheses|rollback|diagnose|incident report)\b/.test(q)) return;

  const window = windowAnswer(q, analysis);
  if (window) return window;
  const answers = [concurrency, volume, storage, median, ...(invalidCount.test(q) ? [] : [requestRate, budget, pools, retries, reconciliation, severity])].map(fn => fn(q)).filter(Boolean);
  if (answers.length !== 1 || !answers[0] || /NaN|Infinity|undefined (?!because)/.test(answers[0].answer)) return;
  return answers[0].answer + (analysis ? "\n\n**Check the assumptions** " + answers[0].review : "");
}
