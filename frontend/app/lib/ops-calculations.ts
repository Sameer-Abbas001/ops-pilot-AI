// Use arithmetic only for recognized, unambiguous input shapes. Do not evaluate user expressions.
const decimal = (value: number) => Number(value.toFixed(6));
const count = (s: string) => Number(({ one: 1, two: 2, three: 3, four: 4, five: 5 } as Record<string, number>)[s] ?? s);

// Only compare rates with a known time basis and a single worker population.
function queueRate(q: string) {
  if (!/\b(?:queue|backlog)\b/.test(q) || /\b(?:retries|batches|paused|idle|unavailable|down|offline|up to|not|capacity changes)\b/.test(q)) return;
  const pool = q.match(/\b(\d+) (?:active )?(?:workers|consumers|processors)\b/);
  const work = q.match(/\b(?:each|per worker) (?:can )?(?:finish|complete|process|handle|consume)(?:es|s)? (\d+(?:\.\d+)?) (jobs?|messages?|tasks?|requests?)\s*(?:per |\/)(seconds?|minutes?|hours?|sec|min|s)\b/);
  const input = q.match(/\b(?:arriv(?:es?|ing)|arrival rate|input rate|incoming(?: rate)?|inflow)(?: is| at| of|:| =)* (\d+(?:\.\d+)?) (jobs?|messages?|tasks?|requests?)\s*(?:per |\/)(seconds?|minutes?|hours?|sec|min|s)\b/);
  if (!pool || !work || !input || work[2].replace(/s$/, "") !== input[2].replace(/s$/, "")) return;
  if ((q.match(/\d+(?:\.\d+)?/g) ?? []).length !== 3) return;
  const seconds = (unit: string) => unit.startsWith("h") ? 3600 : unit.startsWith("m") ? 60 : 1;
  const capacity = +pool[1] * +work[1] / seconds(work[3]);
  const incoming = +input[1] / seconds(input[3]);
  const delta = decimal(incoming - capacity);
  const unit = input[2].replace(/s$/, "") + "s per second";
  const trend = delta > 0 ? "The backlog grows by " + delta + " " + unit :
    delta < 0 ? "An existing backlog drains by " + -delta + " " + unit + " until empty" :
    "The backlog stays level on average, with no spare capacity";
  return trend + ". At steady rates, " + pool[1] + " workers together process " + decimal(capacity) + " " + unit + " against " + decimal(incoming) + " arriving per second.";
}

function availability(q: string) {
  const total = q.match(/\b(\d+) (?:replicas|pods|instances)\b/);
  const min = q.match(/\b(?:keep|maintain|minimum of|at least|need|require)\s+(?:at least )?(\d+) (?:replicas? |pods? |instances? )?(?:ready|available|healthy|online)\b/);
  const unavailable = q.match(/\b(\d+|one|two|three|four|five) (?:replicas? |instances? |pods? )?(?:(?:is|are) )?(?:already |currently )?(?:unavailable|down|offline|unhealthy)\b/);
  const removing = q.match(/\b(?:take|remove|stop|restart|drain|evict)\s+(another|one|two|three|four|five|\d+) (?:healthy |more |additional )?(?:replica|pod|instance)s?\b/);
  if (!total || !min || !unavailable || !removing || /surge|replacements?|new pods|simultaneously with/.test(q)) return;
  const n = +total[1], floor = +min[1], down = count(unavailable[1]);
  const loss = removing[1] === "another" ? 1 : count(removing[1]);
  if (n < down || n < floor || loss > n - down) return "Check the total, unavailable count and requested removals. The supplied counts are inconsistent.";
  const left = n - down - loss;
  return (left >= floor ? "Yes, by the availability count alone. " : "No, hold the rollout. ") +
    (n - down) + " are available now. Taking " + loss + " offline leaves " + left + ", " +
    (left >= floor ? "meeting" : "below") + " the minimum of " + floor + ".";
}

function attempts(q: string) {
  const requests = q.match(/\b(\d+) (?:customer |client |incoming |original |user )?requests?\b/);
  const calls = q.match(/\b(\d+) (?:downstream |total |outbound )*attempts?\b/);
  const initial = q.match(/\b(one|two|three|\d+) (?:initial|original|first) (?:calls?|attempts?)\b/);
  if ((q.match(/\b\d+ (?:customer |client |incoming |original |user )?requests?\b/g) || []).length !== 1 || !requests || !calls || !initial || !/\bretr(?:y|ies)\b/.test(q) ||
      !/\b(?:extras?|remaining|additional|rest|others?)\b/.test(q) || /(?:some|not all|no) (?:extra|additional)|hedg|fan.out/.test(q)) return;
  const n = +requests[1], total = +calls[1], base = n * count(initial[1]);
  if (!n || total < base || !Number.isSafeInteger(base)) return "The counts do not support a per-request retry estimate. Verify the request count and initial attempts for the same interval.";
  const retries = total - base;
  return total + " − " + base + " = " + retries + " total retries. Across " + n + " requests, the averages are " +
    decimal(total / n) + " attempts per request and " + decimal(retries / n) + " retries per request.";
}

function uptime(q: string) {
  if (!/\b(?:availability|uptime|slo|error budget)\b/.test(q) || /request.based|exclu|maintenance|rolling|overlap|credits/.test(q)) return;
  const days = q.match(/\b(\d+)[ -]days?\b/);
  const target = q.match(/\b(\d+(?:\.\d+)?)\s*%/);
  const durations = [...q.matchAll(/\b(\d+(?:\.\d+)?)[ -](minutes?|mins?|hours?|hrs?|seconds?|secs?)\b/g)];
  if (!days || !target || !/\b(?:budget|downtime|remaining|remain|afford|allow(?:ed|ance)?)\b/.test(q) || /\d+\s*(?:ms|seconds? per|times|outages?|requests?)\b/.test(q) || (q.match(/\b\d+[ -]days?\b/g) || []).length !== 1 || !+days[1] || +target[1] > 100 || q.split("%").length !== 2 || durations.length > 2) return;
  const [used, next] = durations;
  if (used && !/(?:downtime|outage|unavailable|down for|consumed|spent|used)/.test(q)) return;
  if (used && /(?:another|extra|additional|afford|planned|proposed)/.test(q.slice(0,used.index))) return;
  if (next && !/(?:another|extra|additional|afford|planned|proposed)/.test(q.slice(used.index,next.index))) return;
  const minutes = (m: RegExpMatchArray) => +m[1] * (m[2].startsWith("h") ? 60 : m[2].startsWith("s") ? 1 / 60 : 1);
  const budget = decimal(+days[1] * 1440 * (100 - +target[1]) / 100);
  let result = "Allowed downtime = " + days[1] + " × 1440 × (1 − " + target[1] + "%) = " + budget + " minutes.";
  if (!used) return /\b(?:remaining|remain|left|afford)\b/.test(q) ? result + " I need the counted downtime so far to calculate the remaining budget." : result;
  const remaining = decimal(budget - minutes(used));
  result += " After " + decimal(minutes(used)) + " minutes, " + (remaining < 0 ? "the budget is exceeded by " + -remaining + " minutes." : remaining + " minutes remain.");
  if (next) {
    const after = decimal(remaining - minutes(next));
    result += after < 0 ? " No. The additional outage would put you " + -after + " minutes over budget." : " Yes. That would leave " + after + " minutes.";
  }
  return result;
}

function freeSpace(q: string) {
  const volumes = [...q.matchAll(/\b(\d+(?:\.\d+)?)\s*([kmgt]i?b)\b/g)];
  if (volumes.length !== 4 || !/\bfree\b/.test(q) || !/\b(?:when|how long|time to)\b/.test(q)) return;
  const [free, first, second, threshold] = volumes;
  const interval = [...q.matchAll(/(?:\b(?:every |each |per |an? )|\/)(hour|minute|day|second)\b/g)];
  if (!interval.length || !/free\b/.test(q.slice(0,first.index)) || !/(?:to|below|reach|at|threshold of)\s*$/.test(q.slice(0,threshold.index))) return;
  if (new Set(volumes.map(v => v[2])).size !== 1 || new Set(interval.map(v => v[1])).size !== 1) {
    return "The units differ. Convert the free space, threshold and both rates to the same storage unit and time interval before dividing the available headroom by net usage.";
  }
  function direction(text: string) {
    if (/\b(?:arriv\w*|written|added|ingest\w*|incoming|consumed|received)\b/.test(text)) return 1;
    if (/\b(?:remov\w*|deleted|reclaimed|expire\w*|freed|cleaned)\b/.test(text)) return -1;
    return 0;
  }
  const a = direction(q.slice(first.index, second.index)), b = direction(q.slice(second.index,threshold.index));
  if (!a || b !== -a) return;
  const net = decimal(a * +first[1] + b * +second[1]), gap = decimal(+free[1] - +threshold[1]);
  const unit = free[2].replace(/^./, c => c.toUpperCase()).replace(/b$/, "B"), period = interval[0][1];
  const rate = "Net consumption = " + (a > 0 ? first : second)[1] + " − " + (a > 0 ? second : first)[1] + " = " + net + " " + unit + " per " + period + ". ";
  if (gap === 0) return rate + "Free space is already at the threshold.";
  if (!net || gap / net < 0) return rate + "Free space will not reach that threshold at these constant rates.";
  return rate + "Time to threshold = (" + free[1] + " − " + threshold[1] + ") / " + net + " = " + decimal(gap / net) + " " + period + (gap === net ? "." : "s.");
}

const day = 86400;
function time(value: string) {
  const [h, m, s = 0] = value.split(":").map(Number);
  return h * 3600 + m * 60 + s;
}

function display(seconds: number, precise = false) {
  const t = (seconds % day + day) % day;
  const clock = [Math.floor(t / 3600), Math.floor(t / 60) % 60, t % 60];
  return clock.slice(0, precise ? 3 : 2).map(n => String(n).padStart(2, "0")).join(":") +
    (seconds < 0 ? " (previous day)" : seconds >= day ? " (next day)" : "");
}

function chronology(q: string) {
  if (/\b(?:am|pm|yesterday|tomorrow|midnight|next day|previous day|overnight)\b|\d{4}-\d\d-\d\d/.test(q)) return;
  const offsets = [...q.matchAll(/\butc([+-])(\d{1,2})(?::([0-5]\d))?\b/g)];
  const clocks = [...q.replace(/\butc[+-]\d{1,2}(?::\d\d)?/g, m => " ".repeat(m.length))
    .matchAll(/(?<![\d:])(?:[01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d)?(?![\d:])/g)];
  const times = clocks.map(m => time(m[0]));
  if (offsets.length && offsets.length <= 2 && clocks.length === 1 && /\d:\d\d utc\b(?![+-])/.test(q) &&
      offsets.every(m => +m[2] <= 14) && /\blocal (?:time|schedule)\b/.test(q)) {
    const local = offsets.map(m => {
      const delta = (+m[2] * 60 + Number(m[3] ?? 0)) * (m[1] === "-" ? -60 : 60);
      return m[0].toUpperCase() + " is " + display(times[0] + delta, times[0] % 60 !== 0) + " local time";
    });
    return local.join(", then ") + ". The fixed " + clocks[0][0] + " UTC schedule is unchanged.";
  }
  if (offsets.length || clocks.length < 2 || /\b(?:pst|cst|est|ist|cet|gmt|bst)\b/.test(q)) return;
  const before = (index: number) => q.slice(index ? clocks[index - 1].index! + clocks[index - 1][0].length : 0, clocks[index].index);
  const label = (pattern: RegExp) => {
    const matches = times.filter((_, i) => pattern.test(before(i)));
    return matches.length === 1 ? matches[0] : undefined;
  };
  if (clocks.length === 3 && /\b(?:rto|rpo|data loss|recovery point)\b/.test(q)) {
    const loss = q.match(/\b(\d+) (?:minutes?|mins?) (?:of )?(?:data loss|rpo)\b|\brpo (?:of |is |target )?(\d+) (?:minutes?|mins?)\b/);
    const outage = q.match(/\b(\d+) (?:minutes?|mins?) (?:of )?(?:downtime|rto)\b|\brto (?:of |is |target )?(\d+) (?:minutes?|mins?)\b/);
    const failure = label(/\b(?:failure|outage began|crashed|went down|failed)\b/);
    const data = label(/\b(?:recoverable|snapshot|backup|recovery point|restored data)\b/);
    const back = label(/\b(?:returned|back online|resumed|recovered|restoration|restored service|service restored)\b/);
    if (!loss || !outage || failure === undefined || data === undefined || back === undefined) return;
    if (data > failure || failure > back) return "Please confirm the dates and time zones. The recovery point, failure and restoration are out of order on a single day.";
    const verdict = (name: string, diff: number, limit: number) =>
      name + " " + (diff <= limit * 60 ? "passed" : "failed") + ". " + decimal(diff / 60) + " minutes against a " + limit + "-minute limit.";
    return verdict("RPO (recovery point to failure)", failure - data, Number(loss[1] ?? loss[2])) + "\n\n" +
      verdict("RTO (failure to service restoration)", back - failure, Number(outage[1] ?? outage[2]));
  }
  if (clocks.length !== 2) return;
  const skew = q.match(/\b(?:clock|server|host)\b[^.!?]{0,30}?\b(\d+) (seconds?|minutes?) (fast|slow|ahead|behind)\b/);
  if (skew && /correctly timed|accurate clock|reference (?:time|clock)|synchronized clock/.test(q) &&
      /first|before|after|difference|corrected/.test(q) && /log(?:ged|s)?|record(?:ed|s)?/.test(before(0)) &&
      /correctly timed|accurate clock|reference (?:time|clock)|synchronized clock/.test(before(1))) {
    const adjustment = +skew[1] * (skew[2].startsWith("minute") ? 60 : 1) * (/fast|ahead/.test(skew[3]) ? -1 : 1);
    if (Math.abs(adjustment) >= day) return;
    const actual = times[0] + adjustment, delta = actual - times[1];
    return "Corrected log time = " + clocks[0][0] + (adjustment < 0 ? " − " : " + ") + Math.abs(adjustment) +
      " seconds = " + display(actual, true) + ". " + (delta ? "The logged event occurred " + Math.abs(delta) +
        " seconds " + (delta < 0 ? "before " : "after ") + "the reference event at " + clocks[1][0] + "." : "Both events occurred at the same time.");
  }
  const reported = label(/\b(?:complaint|customer report|support ticket|user report)\b/);
  const alert = label(/\b(?:alert|alarm|monitor fired)\b/);
  if (reported !== undefined && alert !== undefined && reported < alert && /earliest|onset|impact start/.test(q) && /no earlier|nothing earlier|no prior/.test(q) && !/clock|skew|test alert/.test(q)) {
    return "Impact was reported by " + display(reported, reported % 60 !== 0) + ", before the " + display(alert, alert % 60 !== 0) + " alert, but the actual start time is unknown without earlier evidence.";
  }
}


function proportions(q: string) {
  if (!/\b(?:rate|percent(?:age)?|percentage points?|relative change|per minute)\b/.test(q) ||
      /compare|cause|why|should|(?:error )?budget|(?:success|pass) rate|how (?:can|do)|sample|forecast|confidence|threshold|weighted|average|ratio|slo/.test(q)) return;
  const change = q.match(/\bfrom (\d+(?:\.\d+)?)\s*% to (\d+(?:\.\d+)?)\s*%/);
  if (change && q.split("%").length === 3 && /relative|percentage points?|change/.test(q)) {
    const start = +change[1], delta = +change[2] - start;
    return "Change = " + decimal(delta) + " percentage points. Relative change = " +
      (start ? decimal(100 * delta / start) + "%" : "undefined because the baseline is zero") + ".";
  }
  const matches = [...q.matchAll(/\b(\d+) (errors?|failures?|timeouts?|failed requests?) (?:in|of|out of|\/) (\d+) (?:total )?requests?\b|\b(\d+) (?:out of|of) (\d+) requests? (failed|timed out)\b/g)];
  if (matches.length !== 1 || q.includes("%") || /[0-9]\.[0-9]/.test(q)) return;
  const m = matches[0], n = Number(m[1] ?? m[4]), total = Number(m[3] ?? m[5]);
  if (n > total || !total) return "A request percentage needs a positive total and at most one counted failure per request. Verify the counts and time window.";
  const duration = q.match(/\b(?:in|over|during) (\d+) (minutes?|mins?)\b/);
  if (/\b(?:per|each) (?:second|hour|day)|\b(?:rps|qps)\b/.test(q) || (/per minute/.test(q) && !duration)) return;
  return "Reported " + (m[2] ?? m[6]) + " as a share of requests = " + n + " / " + total + " × 100 = " +
    decimal(n / total * 100) + "%." + (duration && +duration[1] ? " Average = " + decimal(n / +duration[1]) + " per minute." : "");
}

export function calculatedAnswer(query: string) {
  if (query.length > 700 || /(?:\d+\.\d{7,}|\.\d+\s*%\s*to\s*\.)|(?:^|\s)\.\d+|[<>≈~]\s*\d|\b(?:roughly|approximately|at most|except|ignoring|varying|fluctua\w*|confidence interval|median|percentiles?|double[ds]?|halved|hypothetical|bullets?|explain why|compare with)\b/i.test(query) || /\b(?:json|yaml|commands?|hypotheses|checks?|mitigations?|rollback|root cause|diagnose|write a|no math|without (?:doing )?math)\b|(?:^|\s)[+-]\d|\d[eE][+-]?\d|\d{13}/i.test(query)) return;
  if (/\d,\d/.test(query.replace(/(?<=\d),(?=\d{3}\b)/g, ""))) return;
  const q = query.toLowerCase().replace(/(?<=\d),(?=\d{3}\b)/g, "").replace(/\s+/g, " ");
  const answers = [queueRate, availability, attempts, uptime, freeSpace, chronology, proportions].map(fn => fn(q)).filter(Boolean);
  if (answers.length === 1 && !/Infinity|NaN/.test(answers[0]!)) return answers[0];
}

