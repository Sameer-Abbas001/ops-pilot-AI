/** @jest-environment node */
import { readFileSync, existsSync } from "node:fs";
import { calculatedAnswer } from "../lib/ops-calculations";
import { incidentReport } from "../lib/incident-report";
import { reviewedDiagnostic, safetyAdvice, signalInterpretation } from "../lib/ops-guidance";
import rules from "../lib/ops-guidance.json";

test("the two standalone app builds use identical runbooks when checked out together", () => {
  const path = "../backend/app/core/ops-guidance.json";
  if (existsSync(path)) expect(JSON.parse(readFileSync(path, "utf8"))).toEqual(rules);
});

test.each([
  ["Keep 4 available across 7 pods. Two are down. Can we drain one healthy pod?", "meeting the minimum of 4"],
  ["6 replicas must keep 5 available. One is already down. Can we take another replica offline?", "below the minimum of 5"],
  ["Over 7 days, our uptime target is 99%. Already used 100 minutes. Can we afford another 30 seconds?", "0.3 minutes"],
  ["28-day uptime target 100%. One outage used 2 minutes. What budget remains?", "exceeded by 2"],
  ["A job runs at 22:30 UTC. What local time is it at UTC+5:30?", "04:00 (next day)"],
  ["Server clock is 75 seconds slow. It logs at 13:00:00. Correctly timed job at 13:01:00. Which first?", "15 seconds after"],
  ["8 user requests produced 24 attempts with two initial calls each. All extras are retries.", "8 total retries"],
  ["0 customer requests produced 12 attempts with one initial call each. All extras are retries.", "Verify the request count"],
  ["Disk has 15 GiB free. Every day 6 GiB arrive and 6 GiB are removed. When will it fall to 2 GiB?", "will not reach"],
  ["Disk has 85 GiB free. Every day 5 GiB are removed and 15 GiB arrive. When will it fall to 5 GiB?", "8 days"],
  ["Disk has 65 GB free. Every hour 5 GiB arrive and 1 GiB is removed. When will it fall to 1 GB?", "units differ"],
  ["Failure at 13:00. Snapshot at 12:57. Service returned at 13:31. RPO 4 minutes RTO 30 minutes.", "restoration) failed"],
  ["Failure at 00:00. Snapshot at 23:57. Service returned at 00:31. RPO 4 minutes RTO 30 minutes.", "confirm the dates"],
  ["What percentage? 72 errors in 1,200 requests over 6 minutes.", "6%. Average = 12 per minute"],
  ["What is the relative change from 0% to 5%?", "undefined"],
  ["What percentage? 2 failures in 0 requests.", "positive total"],
])("changes in units, counts or direction: %s", (question, expected) => {
  expect(calculatedAnswer(question)).toContain(expected);
});

test.each([
  "What time was it at UTC+1 yesterday?",
  "Latency fell from 99% to 97%. Why?",
  "Return JSON only. 3 errors of 50 requests. What rate?",
  "I need two checks for 30 days of downtime. 99% uptime.",
  "There were 6 requests and 20 attempts, how many retries?",
  "How much is 100 GB free if cleanup and consumption fluctuate?",
])("does not guess arithmetic for unsupported shapes: %s", q => {
  expect(calculatedAnswer(q)).toBeUndefined();
});

test("observation provenance, ranking and safety for a mixed incident", () => {
  const query = "Incident report. Incorrect balances, replication lag 10 s, deadlocks. No duplicate payments. CPU 30%.";
  const out = incidentReport(query, true)!;
  expect(Object.keys(out.report!).sort()).toEqual(Object.keys(rules.labels).sort());
  expect(out.report!.observations.every(s => query.includes(s))).toBe(true);
  expect(out.report!.observations.join(" ")).toBe("Incorrect balances, replication lag 10 s, deadlocks. No duplicate payments. CPU 30%.");
  expect(out.report!.blast_radius).not.toContain("Payment processing");
  expect(out.report!.verified_facts).toEqual([]);
  expect(out.report!.confidence_score).toBeNull();
  expect(out.report!.primary_hypothesis).toMatch(/balance/i);
  expect(out.answer).toMatch(/ledger/);
  expect(out.answer).toMatch(/approval/);
  expect(out.answer).toMatch(/Rollback/);
});

test("risk and scope checks", () => {
  expect(incidentReport("Incident report. HTTP 503, CPU 98%, OOMKilled. Give two checks.", false)).toBeUndefined();
  expect(incidentReport("Incident report. No logs or data.", true)?.answer).toContain("unknown");
  expect(safetyAdvice("Can I purge the queue of paid orders?")).toMatch(/fulfillment/);
  expect(safetyAdvice("What happened?", "Clear the entire backlog now.")).toMatch(/Preserve/);
  expect(safetyAdvice("How do I measure queue delay?")).toBeNull();
  expect(safetyAdvice("Can I paste private keys here?")).toMatch(/private/);
  expect(reviewedDiagnostic("Is this backup recoverable?", "Check logs.", false)).toMatch(/isolated/);
});

test("JSON report has no model confidence or fabricated commands", () => {
  const report = JSON.parse(incidentReport("Full RCA as JSON. Memory 99%, FailedScheduling, HTTP 502.", true)!.answer);
  expect(report.observations.join(" ")).toContain("Memory 99%");
  expect(report.primary_hypothesis).toMatch(/memory/i);
  expect(report.diagnostic_commands).toEqual([]);
});


test("conflicting mechanism claims do not survive output review", () => {
  expect(reviewedDiagnostic("Cache keys are evicted. Misses rose.",
    "Evicted keys are still cached.", false)).toMatch(/Eviction removes/);
  expect(reviewedDiagnostic("Inference stopped, finish_reason=length, 87 generated tokens.",
    "An empty answer means no tokens were generated.", false)).toMatch(/reasoning/);
  expect(reviewedDiagnostic("Cache keys are evicted. Return JSON only.", "{}", false)).toBe("{}");
});

test("backoff, storage and grouped HTTP errors retain the relevant evidence", () => {
  expect(signalInterpretation("Should HTTP 429 with Retry-After increase traffic?")).toContain("Honor Retry-After");
  expect(signalInterpretation("ENOSPC with free space")).toContain("inodes");
  expect(incidentReport("Incident report. Deadlocks and HTTP 504s.", true)?.report?.observations.join(" ")).toContain("HTTP 504s");
});

test("cache evidence works in either direction without treating a miss as a hit", () => {
  const reply = signalInterpretation("Cache misses rose. Expirations rose and evictions stayed flat.");
  expect(reply).toContain("flat evictions favor TTL expiry");
  expect(reply).toContain("flat expirations favor memory pressure");
  expect(signalInterpretation("Cache misses rose. Give two checks for evictions versus TTL.")).toBeUndefined();
});
