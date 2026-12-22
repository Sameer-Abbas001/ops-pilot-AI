// No expression evaluation. Parse measurements with their units and require a
// single unambiguous interpretation before publishing a numerical result.
const digits: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8,
  nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15,
  sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30,
  forty: 40, fifty: 50, sixty: 60, ninety: 90,
};
const fmt = (n: number) => Number(n.toFixed(6));
const seconds = (u: string) => u.startsWith("h") ? 3600 : u.startsWith("m") ? 60 : 1;
const result = (answer: string, reasoning: string) => ({ answer, reasoning });

const clockRx = /\b([01]?\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?\b/g;
function timeEvidence(q: string) {
  if (/\b(?:am|pm|utc|gmt|yesterday|tomorrow|zone|overnight|midnight)\b|\d{4}-\d\d-\d\d/.test(q)) return;
  const times = [...q.matchAll(clockRx)].map((m, i, all) => ({
    at: +m[1] * 3600 + +m[2] * 60 + Number(m[3] ?? 0), text: m[0],
    prefix: q.slice(i ? all[i - 1].index! + all[i - 1][0].length : 0, m.index),
  }));
  if (times.length === 2) {
    const skew = q.match(/\b(downstream|upstream|database|client|server|api|worker|gateway)(?: host)? clock (?:is |was |runs |ran )?(?:exactly )?(\d+) (seconds?|minutes?) (ahead|behind|fast|slow)\b/);
    if (!skew || +skew[2] > 86400) return;
    const found = times.filter(t => new RegExp("\\b" + skew[1] + "\\b").test(t.prefix));
    if (found.length !== 1) return;
    const target = found[0], ref = times.find(t => t !== target)!;
    const correction = +skew[2] * (skew[3].startsWith("m") ? 60 : 1) * (/ahead|fast/.test(skew[4]) ? -1 : 1);
    const fixed = target.at + correction, diff = fixed - ref.at;
    if (Math.abs(diff) > 43200) return result("Confirm the dates and clock reference before ordering these events.", "The timestamps may span midnight.");
    const corrected = new Date(fixed * 1000).toISOString().slice(11, 19);
    const order = diff === 0 ? "simultaneous with" : Math.abs(diff) + " seconds " + (diff > 0 ? "after" : "before");
    return result("Corrected " + skew[1] + " time = " + target.text + (correction < 0 ? " − " : " + ") + Math.abs(correction) + " seconds = " + corrected +
      ". This is " + order + " the event at " + ref.text + "." +
      (/\bretr(?:y|ies)\b/.test(q) ? " This ordering alone cannot prove a retry or a duplicate commit. Check attempt IDs, acknowledgments and committed outcomes for the same operation." : ""),
      "A clock behind the reference requires adding the offset. Subtract it for a clock ahead. Verify synchronization and timestamp precision before attributing causality.");
  }
  if (times.length < 3 || !/\brpo\b/.test(q) || !/\brto\b/.test(q)) return;
  const duration = (name: string) => {
    const m = q.match(new RegExp("\\b" + name + "(?: target)?(?: is| of|:| =)? (\\d+(?:\\.\\d+)?) (minutes?|hours?|mins?|seconds?)\\b"));
    return m ? +m[1] * seconds(m[2]) : undefined;
  };
  const one = (pattern: RegExp) => {
    const matches = times.filter(t => pattern.test(t.prefix));
    return matches.length === 1 ? matches[0] : undefined;
  };
  const data = one(/(?:data|records|writes|transactions|updates)[^.!?]{0,40}(?:through|until|as of|up to)|recovery point (?:is |at )?$/);
  const start = one(/\b(?:outage|failure|disruption|went down|failed)\b/);
  const end = one(/\b(?:validated|resumed|recovered|restored|back online|returned)\b/);
  const rpo = duration("rpo"), rto = duration("rto");
  if (!data || !start || !end || data === start || start === end || rpo === undefined || rto === undefined) return;
  if (data.at > start.at || start.at > end.at) return result("Confirm dates before comparing recovery objectives.", "The supplied events are out of order on one day.");
  const verdict = (key: string, a: typeof start, b: typeof start, limit: number) => {
    const d = b.at - a.at;
    return key + (d <= limit ? " met" : " missed") + " by " + fmt(Math.abs(limit - d) / 60) + " min. " + b.text + " − " + a.text + " = " + fmt(d / 60) + " min against a " + fmt(limit / 60) + " min target.";
  };
  return result(verdict("RPO", data, start, rpo) + " " + verdict("RTO", start, end, rto) + " Use the recoverable data timestamp, not when the backup finished.",
    "The first interval measures the gap in recoverable data. The second measures the interruption until verified service recovery. This assumes a common time basis.");
}

function capacity(q: string) {
  if (!/\b(?:backlog|queue|capacity|shortfall|keep up|workers?|drain)\b/.test(q)) return;
  const workers = [...q.matchAll(/\b(\d+) (?:active |identical )?(workers|consumers|processors|nodes|servers|replicas)\b/g)];
  if (!workers.length || workers.length > 2 || /up to|at most|paus|unless|increase by|batch size|not all/.test(q)) return;
  const rates = [...q.matchAll(/\b(\d+(?:\.\d+)?)\s+(jobs?|requests?|tasks?|messages?|events?)\s*(?:per\s+|\/\s*)(seconds?|minutes?|hours?|secs?|mins?|hrs?|s)\b/g)];
  if (rates.length !== 2 || rates[0][2].replace(/s$/, "") !== rates[1][2].replace(/s$/, "")) return;
  const perWorker = rates.filter(m => /\beach\b[^,.;!?]{0,40}$/.test(q.slice(0, m.index)) ||
    /^\s*(?:each|per (?:worker|node|consumer|server|replica))\b/.test(q.slice(m.index! + m[0].length)));
  if (perWorker.length !== 1) return;
  const [work] = perWorker;
  const input = rates.find(x => x !== work)!;
  if (!/arriv|incoming|inflow|input|producers?|enqueue|demand/.test(q)) return;
  const unit = seconds(input[3]);
  const basis = unit === 1 ? "second" : unit === 60 ? "minute" : "hour";
  const per = +work[1] * unit / seconds(work[3]);
  const arrivals = +input[1], count = +workers[0][1];
  const waiting = q.match(/\b(\d+) (?:queued |pending |waiting )?(jobs?|requests?|tasks?|messages?|events?) (?:are )?(waiting|queued|pending|in (?:the )?(?:queue|backlog))\b/) ??
    q.match(/\b(?:queue|backlog)(?: size)?(?: has| contains| of| is| starts with| holds|:| at)+ (\d+) (jobs?|requests?|tasks?|messages?|events?)\b/);
  if (waiting && waiting[2].replace(/s$/, "") !== work[2].replace(/s$/, "")) return;
  const loss = q.match(/\b(\d+) (?:workers?|consumers?|processors?|nodes?|servers?|replicas?) (?:is |are |go |goes |went )?(?:down|offline|stops?|fails?|lost|unavailable)\b/);
  if ((workers.length > 1 && !loss) || (loss && loss.index === workers[0].index) || !count || (loss && +loss[1] > count) || /\b(?:retries|redeliveries)\b/.test(q.replace(/\b(?:no|without|zero|0) (?:retries|redeliveries)\b/g, ""))) return;
  if (!Number.isSafeInteger(count) || (waiting && !Number.isSafeInteger(+waiting[1]))) return;
  const label = work[2].replace(/s$/, "") + "s per " + basis;
  const scenario = (n: number) => {
    const total = per * n, delta = fmt(total - arrivals);
    const base = n + " × " + fmt(per) + " = " + fmt(total) + " " + label + " of capacity. ";
    if (delta < 0) return base + "The backlog grows by " + -delta + " " + label + " (" + arrivals + " − " + fmt(total) + "). It cannot drain at that rate.";
    if (!delta) return base + "Arrivals equal capacity. There is no spare capacity to drain an existing backlog.";
    return base + "An existing backlog drains by " + delta + " " + label + " until empty." +
      (waiting ? " " + waiting[1] + " ÷ " + delta + " = " + fmt(+waiting[1] / delta) + " " + basis + "s to empty." : "");
  };
  const conditional = loss && /\b(?:what if|if|suppose|assuming|instead)\b/.test(q.slice(0, loss.index!).split(/[.?!]/).pop()!);
  const current = loss && !conditional ? count - Number(loss[1]) : count;
  const alternative = conditional ? "\n\n**After losing " + loss[1] + "** " + scenario(count - Number(loss[1])) : "";
  return result(scenario(current) + alternative,
    "Net drain is completions minus arrivals in the same time unit. This assumes steady independent workers, enough ready work and no additional retries or downtime.");
}

function pooledRate(q: string) {
  if (!/\b(?:combined|weighted|overall|aggregate|fleet.wide)\b/.test(q) ||
    !/\b(?:error|failure) rate\b/.test(q) || /\b(?:estimate|sampled|overlap|approximate|excluding)\b/.test(q)) return;
  const groups = [...q.matchAll(/\b(\d+) (?:errors?|failures?|failed requests?) (?:out of|of|in|among) (\d+) (?:total )?requests?\b/g)];
  if (groups.length < 2 || groups.some(m => +m[1] > +m[2] || !+m[2]) ||
    (q.match(/\b\d+(?:\.\d+)?\b/g) ?? []).length !== groups.length * 2) return;
  const failed = groups.reduce((sum, m) => sum + Number(m[1]), 0);
  const total = groups.reduce((sum, m) => sum + Number(m[2]), 0);
  return result("Overall error rate = " + failed + " ÷ " + total + " × 100 = " + fmt(failed * 100 / total) + "%.",
    "Sum failures and requests separately. A simple mean of percentages gives different-sized groups equal weight. Confirm that the groups do not overlap and count failures consistently.");
}

function partitionLimit(q: string) {
  // Standard Kafka assignment, one subscribed topic. A share group or a
  // second subscription does not have the same concurrency limit.
  if (!/\bkafka\b/.test(q) || !/\b(?:same|single|1) (?:consumer )?group\b/.test(q) ||
    /\b(?:share groups?|topics|groups|manual|assign\(|partitions (?:were|are) (?:added|removed))\b/.test(q)) return;
  const counts = (key: string) => [...q.matchAll(new RegExp("\\b(\\d+) " + key + "s?\\b", "g"))];
  const partitions = counts("partition"), consumers = counts("consumer(?! group)");
  if (partitions.length !== 1 || consumers.length !== 1) return;
  const p = Number(partitions[0][1]), c = Number(consumers[0][1]);
  if (!p || !c) return;
  return result("With standard Kafka consumer groups and one subscribed topic, at most " + Math.min(p, c) +
    " of " + c + " consumers can own partitions. " +
    (c > p ? "At least " + (c - p) + " will be idle (" + c + " − " + p + "). That is expected." :
      "The partition count alone does not require any consumer to be idle.") +
    " Check group assignments, subscriptions and per-partition lag.",
    "A partition is assigned to one group member at a time. Extra consumers cannot split a hot partition. Check assignment skew, rebalance frequency and processing time before changing capacity.");
}

function percentileAggregation(q: string) {
  if (!/\b(?:averag\w*|mean|aggregate|pooling|combining)\b/.test(q) ||
    !/\b(?:p\d{1,2}(?:\.\d+)?|percentiles?|quantiles?)\b/.test(q) ||
    !/\b(?:fleet|global|instances?|replicas?|regions?|shards?|hosts?|pods?|across)\b/.test(q) ||
    /\bnearest[- ]rank\b/.test(q)) return;
  return result("Averaging per-group percentiles cannot reliably give the global percentile. The individual ranks discard the distribution of requests. Even weighting those percentiles by traffic cannot recover the missing observations. Merge the raw latency samples or compatible histogram bucket counts over the same time window, then compute the requested quantile.",
    "For histograms, align units and bucket boundaries, account for counter resets and combine counts before estimating the quantile. With only per-instance percentiles, the exact global value is unknown.");
}

function distribution(q: string) {
  if (!/nearest[- ]rank/.test(q) || !/\bp\d+/.test(q)) return;
  const groups = [...q.matchAll(/\b(\d+) (?:(?:requests?|calls?|samples?|observations?) )?(?:at|took|lasted|completed in|of|were) (\d+(?:\.\d+)?)\s*(milliseconds?|ms|seconds?|secs?|s)\b/g)]
    .map(m => ({ n: +m[1], ms: +m[2] * (m[3].startsWith("m") ? 1 : 1000) })).sort((a, b) => a.ms - b.ms);
  if (groups.length < 2 || groups.some(g => !g.n) || /\b(?:others|rest|remaining|more than|at least|under|above|below)\b/.test(q)) return;
  const total = groups.reduce((s, g) => s + g.n, 0);
  const stated = q.match(/\b(?:of|among|across|total of) (\d+) (?:requests?|calls?|samples?|observations?)\b/);
  if (stated && +stated[1] !== total) return;
  const sum = groups.reduce((s, g) => s + g.n * g.ms, 0);
  const parts = [];
  for (const [, p] of q.matchAll(/\bp(\d+(?:\.\d+)?)\b/g)) {
    if (+p <= 0 || +p > 100) return;
    const scaled = +p * total / 100;
    const rank = Math.max(1, Math.ceil(scaled - Number.EPSILON * scaled));
    let seen = 0;
    const bucket = groups.find(g => (seen += g.n) >= rank)!;
    parts.push("p" + p + " is " + fmt(bucket.ms) + " ms (rank " + rank + " of " + total + ").");
  }
  const max = groups[groups.length - 1].ms;
  return result([...new Set(parts)].join(" ") + " Maximum = " + fmt(max) + " ms (" + fmt(max / 1000) +
    " s). Mean = " + fmt(sum) + " ÷ " + total + " = " + fmt(sum / total) + " ms. A slow group above the chosen rank can disappear from that percentile.",
    "Order the samples by latency and round each percentile rank up. The mean weights every group by its count. Track the slowest group separately with a higher percentile or threshold count.");
}

function cacheLoad(q: string) {
  const rate = q.match(/\b(\d+(?:\.\d+)?)\s*(?:reads?|requests?|lookups?)\s*(?:per |\/)(seconds?|minutes?|s)\b/);
  const hits = q.match(/\bhit (?:rate|ratio)\b[^%!?]{0,40}?(\d+(?:\.\d+)?)\s*%\s*(?:to|→|->)\s*(\d+(?:\.\d+)?)\s*%/);
  const cost = q.match(/\b(?:each|every|1|a) (?:cache )?miss\b[^.!?]{0,32}?\b(\d+) (?:database|db|origin|backend) (?:reads?|queries|requests?|calls?)\b/);
  if ((q.match(/\b\d+(?:\.\d+)?\s*(?:reads?|requests?|lookups?)\s*(?:per |\/)\w+/g) ?? []).length !== 1) return;
  if (!rate || !hits || !cost || !/cache/.test(q) || Math.max(+hits[1], +hits[2]) > 100 || q.split("%").length !== 3) return;
  const reads = (pct: string) => fmt(+rate[1] * (100 - Number(pct)) / 100 * Number(cost[1]));
  const a = reads(hits[1]), b = reads(hits[2]);
  const unit = rate[2].startsWith("m") ? "minute" : "second";
  const changes = /\b(?:expir\w*|keys?|differentiate|distinguish|why)\b/.test(q)
    ? " Compare TTLs and expiry spikes with key prefixes and distinct key counts by version. Expirations rising on unchanged keys favor expiry. A new prefix with cold misses favors a key-format change." : "";
  return result("Origin reads per " + unit + " = " + rate[1] + " × miss fraction × " + cost[1] +
    ". At " + hits[1] + "% hits this gives " + a + ", versus " + b + " at " + hits[2] +
    "% hits. Change = " + (b > a ? "+" : "") + fmt(b - a) + " reads per " + unit + (a ? " (" + fmt(b / a) + "× the original rate)." : ".") + changes,
    "A hit-rate change acts on the miss fraction. Compare observed origin traffic at the same request rate and check for additional reads, coalescing or retries.");
}

export function measuredAnswer(query: string, analysis = false) {
  if (/\b(?:json|yaml|code only|commands?|no math|without calculations|one sentence|incident report)\b|(?:^|\s)[+-]\d|\d{13}/i.test(query)) return;
  if (/\b(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)[ -](?:one|two|three|four|five|six|seven|eight|nine)\b|\d[eE][+-]?\d|[<>≈~]\s*\d|(?:^|\s)\.\d+|\d+\.\d{7,}/i.test(query)) return;
  const q = query.toLowerCase().replace(/(?<=\d),(?=\d{3}\b)/g, "").replace(/\s+/g, " ")
    .replace(/\b[a-z]+\b/g, word => Object.hasOwn(digits, word) ? String(digits[word]) : word);
  if (/\d,\d/.test(q)) return;
  const matches = [capacity, distribution, cacheLoad, timeEvidence, pooledRate, partitionLimit, percentileAggregation].map(fn => fn(q)).filter(Boolean);
  if (matches.length !== 1 || !matches[0] || /NaN|Infinity|undefined/.test(matches[0].answer)) return;
  return matches[0].answer + (analysis ? "\n\n**Assumptions and verification** " + matches[0].reasoning : "");
}
