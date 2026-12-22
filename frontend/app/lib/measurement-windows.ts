// Compare measurements only within the same scope. When observations have
// gaps, return an interval or lower bound instead of a fabricated point value.
const round = (n: number) => Number(n.toFixed(5));
const time = /\b([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d)(?:\.(\d{1,3}))?)?\b/g;
function timestamps(q: string) {
  return [...q.matchAll(time)].map(m => ({
    ms: ((+m[1] * 60 + +m[2]) * 60 + Number(m[3] ?? 0)) * 1000 + Number((m[4] ?? "").padEnd(3, "0")),
    text: m[0]
  }));
}

function elapsed(q: string) {
  if (/\b(?:timezone|zones?|yesterday|midnight|tomorrow|overnight|am|pm)\b|\d{4}-\d\d-\d\d/.test(q)) return;
  const points = timestamps(q);
  if (points.length === 2 && /(?:each|both) clocks?/.test(q) && /delay|transit|one.way/.test(q) && /independent|fast or slow/.test(q)) {
    const error = [...q.matchAll(/(\d+(?:\.\d+)?)\s*(ms|milliseconds?|seconds?)\b/g)];
    if (error.length !== 1 || !/sent|send/.test(q.split(points[0].text)[0]) || !/receiv|arriv/.test(q)) return;
    const spread = 2 * Number(error[0][1]) * (error[0][2].startsWith("s") ? 1000 : 1);
    const delay = points[1].ms - points[0].ms;
    if (delay + spread < 0) return;
    return ["Recorded difference = " + delay + " ms. The two clock errors can add to ±" + spread + " ms, so the possible delay is " + round(Math.max(0, delay - spread)) + " to " + round(delay + spread) + " ms.",
      "Send and receive timestamps can err in opposite directions. Receipt cannot precede the send. Verify clock offsets and match both times to the same attempt."];
  }
  if (!/downtime|unavailab\w*|outage/.test(q) || !/availability|unique|overlap/.test(q) || /different (?:regions|users|services)|partial|weighted|excluded/.test(q)) return;
  const duration = [...q.matchAll(/(\d+)[ -](minutes?|hours?)\b/g)];
  const ranges = [...q.matchAll(/(\d\d:\d\d(?::\d\d)?)\s*(?:to|until|through|[-–])\s*(\d\d:\d\d(?::\d\d)?)/g)];
  if (duration.length !== 1 || !ranges.length || points.length !== 2 * ranges.length || ranges.some((r, i) => r[1] !== points[2 * i].text || r[2] !== points[2 * i + 1].text)) return;
  const minutes = +duration[0][1] * (duration[0][2].startsWith("h") ? 60 : 1);
  const pairs = ranges.map((_, i) => [points[2 * i].ms, points[2 * i + 1].ms]).sort((a, b) => a[0] - b[0]);
  let end = -1, total = 0;
  for (const [a, b] of pairs) {
    if (b < a) return;
    total += Math.max(0, b - Math.max(a, end));
    end = Math.max(end, b);
  }
  if (!minutes || end - pairs[0][0] > minutes * 60000) return;
  return ["Unique downtime = " + round(total / 60000) + " minutes. Availability = (1 − " + round(total / 60000) + " / " + minutes + ") × 100 = " + round(100 * (1 - total / (minutes * 60000))) + "%.",
    "Merge overlapping intervals before summing. This assumes a single service population, a common clock and all downtime inside the specified window."];
}

function countBounds(q: string) {
  if (/counter/.test(q) && /reset\w* to 0/.test(q) && /no other samples|missing samples|sample gap|only 2 samples/.test(q)) {
    const samples = [...q.matchAll(/\b(?:reads?|shows?|sampled at|reported|value (?:is|was)) (\d+) at (\d\d:\d\d)\b/g)];
    const times = timestamps(q);
    if (samples.length !== 2 || times.length < 3 || times[0].ms >= times[1].ms || times[1].ms >= times[2].ms || times[0].text !== samples[0][2] || times[2].text !== samples[1][2] || !/reset/.test(q.slice(samples[0].index, samples[1].index))) return;
    return ["At least " + samples[1][1] + " increments occurred after the reset. The total over both segments has no finite upper bound from these samples. The reading of " + samples[0][1] + " was already present at the start.",
      "The last value before reset is missing. Recover it from a pre-restart sample or reconcile independent event records over the gap."];
  }
  if (/range|minimum|maximum|bounds/.test(q) && /(?:lines?|entries|logs?|events?|messages?)\b/.test(q)) {

    const per = q.match(/(?:each|every) (?:failed |successful )?(\w+)\b[^.?!\d]{0,45}?(?:between |from )?(\d+) (?:and|to) (\d+) (?:log )?(lines|entries|messages|events)\b/);
    if (!per) return;
    const counts = [...q.replace(per[0], "").matchAll(/\b(\d+) (?:error )?(?:log )?(lines|entries|messages|events)\b/g)];
    if (counts.length !== 1) return;
    const total = counts[0];
    if (per[4] !== total[2] || !+per[2] || +per[2] > +per[3] || /sampled|lost|missing lines/.test(q)) return;
    const low = Math.ceil(+total[1] / +per[3]), high = Math.floor(+total[1] / +per[2]);
    if (low > high) return;
    return ["Possible " + per[1] + " count = " + low + " to " + high + ". Divide " + total[1] + " by " + per[3] + " and round up for the minimum, then divide by " + per[2] + " and round down for the maximum. Distinct customers cannot be inferred.",
      "This assumes complete capture and that each line belongs to one operation. Group by stable operation IDs and then count distinct account IDs separately."];
  }
}

function memory(q: string) {
  if (!/headroom|remaining memory|memory budget|memory left/.test(q) || !/non.overlapping|do not overlap|disjoint/.test(q)) return;
  const measurements = [...q.matchAll(/(\d+(?:\.\d+)?)\s*(gib|mib)\b/g)];
  if (measurements.length < 3 || /peak|swap|variable|\d+\s*(?:gb|mb)\b/.test(q)) return;
  const values = measurements.map(m => +m[1] * (m[2] === "gib" ? 1024 : 1));
  const [capacity] = values;
  const last = measurements[measurements.length - 1];
  if (!/^\s*(?:of )?(?:ram|memory|host|server|machine|vm|instance|container)\b/.test(q.slice(measurements[0].index! + measurements[0][0].length)) ||
    !/\b(?:each|per)\b[^.?!]*?(?:adds|uses|needs|requires|costs)\s*$/.test(q.slice(0, last.index))) return;
  const counts = [...q.slice(last.index! + last[0].length).matchAll(/\b(?:for|with|and|vs|versus|at) (\d+)\b/g)].map(m => +m[1]);
  if (!counts.length || counts.some(n => n > 100000)) return;
  const base = values.slice(1, -1).reduce((s, n) => s + n, 0), marginal = values[values.length - 1];
  if (!capacity || !marginal) return;
  const room = counts.map(n => n + " concurrent = " + round(capacity - base - n * marginal) + " MiB").join(", ");
  return ["Fixed use = " + round(base) + " MiB of " + capacity + " MiB. Each additional request needs " + marginal + " MiB. Remaining headroom for " + room + ". " + (capacity - base > marginal ? "Test a single active request first and queue excess work." : "Even one request leaves no positive margin. Reduce fixed use before testing."),
    "Negative headroom indicates a shortfall. Count shared memory once and measure peak resident memory, reclaim and swap under load. A small positive margin does not guarantee stability."];
}

function groupAccuracy(q: string) {
  if (!/accuracy|success rates?/.test(q) || !/correct/.test(q)) return;
  const groups = [...q.matchAll(/\b(retriev\w*|generat\w*|classifi\w*|predict\w*|process\w*) (\d+) (?:\w+ ){0,2}(?:answers|items|cases|examples|requests),?\s+(\d+) (?:of which )?(?:are |were )?correct\b/g)];
  if (groups.length < 2 || groups.some(m => !+m[2] || +m[3] > +m[2]) || /overlap|excluded|sampled/.test(q)) return;
  const total = groups.reduce((s, m) => s + Number(m[2]), 0), correct = groups.reduce((s, m) => s + Number(m[3]), 0);
  const explicit = q.match(/\b(\d+) (?:test |total )?(?:questions|examples|cases|items)\b/);
  if (explicit && Number(explicit[1]) !== total) return;
  const pct = (a: number, b: number) => a + "/" + b + " = " + round(100 * a / b) + "%";
  return ["Overall accuracy = " + pct(correct, total) + ". " + groups.map(m => m[1].replace(/^retriev\w*$/, "Retrieval").replace(/^generat\w*$/, "Generation") + " = " + pct(+m[3], +m[2])).join(". ") + ". This test cannot establish accuracy on new questions.",
    "Weight each group by its size and count each case once. Use an independent representative test with a fixed rubric, and report the fallback success rate separately."];
}

function sampling(q: string) {
  if (!/sampling|sampled|retains?/.test(q) || !/all (?:failed requests|failures|errors)/.test(q)) return;
  const rates = [...q.matchAll(/(\d+(?:\.\d+)?)%\s+of (?:successful requests|successes)/g)];
  const counts = [...q.matchAll(/(\d+) (?:failures|errors) and (\d+) successes/g)];
  if (rates.length !== 1 || counts.length !== 1 || !+rates[0][1] || +rates[0][1] > 100 || /unknown|biased within|drops|incomplete/.test(q)) return;
  const failures = +counts[0][1], success = +counts[0][2] * 100 / +rates[0][1];
  if (!failures && !success) return;
  return ["Estimated successes = " + counts[0][2] + " ÷ " + round(+rates[0][1] / 100) + " = " + round(success) + ". Estimated failure rate = " + failures + " / " + round(success + failures) + " × 100 = " + round(failures * 100 / (success + failures)) + "%. The retained sample overrepresents failures.",
    "Weight each group by the inverse of its inclusion probability. This assumes stable sampling within each group and complete failure capture."];
}

function criticalPath(q: string) {
  if (!/parallel|simultaneous/.test(q) || !/\b(?:needs?|requires?|waits for) (?:both|all)\b/.test(q) || !/unaccounted|missing time|unexplained/.test(q)) return;
  const durations = [...q.matchAll(/(\d+(?:\.\d+)?)\s*(ms|milliseconds?|seconds?|s)\b/g)];
  if (durations.length < 3 || !/\b(?:total|full|end.to.end)\b/.test(q.slice(durations.at(-2)!.index, durations.at(-1)!.index))) return;
  const start = q.search(/parallel|simultaneous/), join = q.search(/\b(?:needs?|requires?|waits for) (?:both|all)\b/);
  if (start > join || !/together|simultaneous|begin immediately|same time|start in parallel/.test(q)) return;
  const ms = (m: RegExpMatchArray) => +m[1] * (m[2].startsWith("s") ? 1000 : 1);
  const branches = durations.filter(m => m.index! > start && m.index! < join).map(ms);
  if (branches.length < 2) return;
  const serial = durations.slice(0, -1).filter(m => m.index! < start || m.index! > join).map(ms);
  const total = ms(durations.at(-1)!), longest = Math.max(...branches), accounted = serial.reduce((a, b) => a + b, longest);
  if (accounted > total) return;
  return ["The parallel stage takes max(" + branches.join(", ") + ") = " + longest + " ms. Accounted time = " + round(accounted) + " ms. Unaccounted time = " + total + " − " + round(accounted) + " = " + round(total - accounted) + " ms. Inspect gaps between spans for queueing, scheduling, network or instrumentation delays.",
    "Overlapping child spans contribute their longest duration when starts coincide and all results are required. Align the parent and child boundaries before attributing a gap."];
}

function inference(q: string) {
  if (!/model|inference|llm/.test(q) || !/(?:load|loading) (?:time )?(?:is |was )?0\b/.test(q)) return;
  const costs = [...q.matchAll(/\b(\d+) (?:output )?tokens at (\d+(?:\.\d+)?) tokens? (?:per second|\/s)/g)];
  if (costs.length !== 1 || !+costs[0][2]) return;
  return ["Generation alone takes " + costs[0][1] + " ÷ " + costs[0][2] + " = " + round(+costs[0][1] / +costs[0][2]) + " seconds. Longer keep-alive saves no material time when loading is already zero. Test shorter outputs or higher decode throughput and recheck answer quality.",
    "Compare time to first token, prompt and output token counts, decode throughput, queue time and memory pressure on identical warm requests."];
}

function changeInCounts(q: string) {
  if (!/rate/.test(q) || !/yesterday/.test(q) || !/today/.test(q)) return;
  const m = q.match(/yesterday\b[^.!?\d]{0,45}(\d+) (complaints|reports|tickets|failures|errors)\b[. ,]+(?:(?:and|but|versus) )?today\b[^.!?\d]{0,45}(\d+)\b/);
  if (!m || !+m[1] || /\b\d+ (?:requests|users|transactions|attempts)|out of \d+/.test(q)) return;
  return ["The count of " + m[2] + " changed by " + round((+m[3] - +m[1]) * 100 / +m[1]) + "% (" + m[1] + " to " + m[3] + "). To compare failure rates, divide distinct failed operations by all eligible attempts for each comparable window.",
    "Reports can be repeated or delayed, and many failures are never reported. Check request mix, reporting coverage and deduplication."];
}

function changingBacklog(q: string) {
  if (!/behind|backlog|lag/.test(q) || !/after/.test(q)) return;
  const parts = [...q.matchAll(/(\d+(?:\.\d+)?)\s*(mib|gib|mb|gb|jobs|messages|records)(?:\/s| per second)?\b/g)];
  const times = [...q.matchAll(/after (?:exactly )?(\d+) (seconds?|minutes?|hours?)\b/g)];
  if (parts.length !== 4 || times.length !== 2 || parts.some(m => m[2] !== parts[0][2]) || parts.slice(1).some(m => !/(?:\/s|per second)$/.test(m[0]))) return;
  const before = (i: number) => q.slice(i ? parts[i - 1].index : 0, parts[i].index);
  if (!/behind|lag|backlog/.test(before(0)) || !/replay|consum|process|drain/.test(before(1)) ||
    !/produc|incoming|arriv/.test(before(2)) || !/primary|produc|arrival|input/.test(before(3)) || !/to\s*$/.test(before(3))) return;
  const [start, capacity, initial, final] = parts.map(m => +m[1]);
  const [change, end] = times.map(m => +m[1] * (m[2].startsWith("h") ? 3600 : m[2].startsWith("m") ? 60 : 1));
  if (end <= change || times[0].index! > parts[3].index! || times[1].index! < parts[3].index!) return;
  const remaining = Math.max(0, start + (initial - capacity) * change);
  const result = Math.max(0, remaining + (final - capacity) * (end - change));
  const unit = parts[0][2];
  const label = /b$/.test(unit) ? unit[0].toUpperCase() + unit.slice(1, -1) + "B" : unit;
  return ["After " + change + " seconds the backlog is " + round(remaining) + " " + label + ". At " + end + " seconds it is " + round(result) + " " + label + ". " + (final > capacity ? "It grows by " + round(final - capacity) + " " + label + "/s and cannot catch up." : final === capacity ? "There is no spare capacity to drain a backlog." : "Spare capacity is " + round(capacity - final) + " " + label + "/s."),
    "For each phase add (input rate − processing rate) × elapsed seconds to the previous backlog, with a floor of zero. Verify sustained throughput and actual arrivals."];
}

function cacheMix(q: string) {
  if (!/cache/.test(q) || !/example|coexist|both/.test(q)) return;
  const rate = q.match(/\b(\d+(?:\.\d+)?)% (?:cache )?hits?\b/);
  const share = q.match(/\b(\d+(?:\.\d+)?)% of (?:lookups|requests|traffic)\b/);
  if (!rate || !share || +share[1] <= 0 || +rate[1] < 0 || +rate[1] > 100 || +share[1] > 100 || q.split("%").length !== 3) return;
  const miss = round(100 - +rate[1]);
  const bound = round(Math.min(+share[1], miss));
  return ["For example, per 100 lookups the expected miss count is " + miss + ". The smaller group receives " + share[1] + "% of traffic and its miss count could be as high as " + bound + " (" + round(bound * 100 / +share[1]) + "% of its own traffic). Compare hit rates, request volume and database work per miss by route.",
    "A global hit rate is weighted by traffic. Confirm cache key cardinality and the cost of origin queries before attributing database saturation to the small group."];
}

export function windowAnswer(q: string, analysis: boolean) {
  const results = [elapsed, countBounds, memory, groupAccuracy, sampling, criticalPath, inference, changeInCounts, changingBacklog, cacheMix].map(f => f(q)).filter(r => r !== undefined);
  if (results.length !== 1 || /NaN|Infinity|undefined/.test(results[0][0])) return;
  return results[0][0] + (analysis ? "\n\n**What the numbers mean** " + results[0][1] : "");
}
