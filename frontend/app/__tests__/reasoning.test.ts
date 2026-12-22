/** @jest-environment node */
import { investigationAnswer } from "../lib/investigation";
import { POST } from "../api/demo/chat/route";
import { assess, invalidClaim } from "../lib/diagnosis";
import { incidentReport } from "../lib/incident-report";
import { measuredAnswer } from "../lib/ops-math";
import { retrieveCases } from "../lib/retrieval";

const queue = "A queue has 600 jobs waiting. Incoming producers add 120 jobs per minute. Four workers each finish 1 job per second.";
test("normalize rate units before estimating drain time and worker loss", () => {
  const a = measuredAnswer(queue + " What if three workers stop?")!;
  expect(a).toContain("5 minutes to empty");
  expect(a).toContain("grows by 60 jobs per minute");
  expect(measuredAnswer(queue.replace("Four", "Two"))).toContain("no spare capacity");
});
test.each(["1 message", "up to 1 job", "1 batch", "1e2 jobs"])("do not guess ambiguous capacity (%s)", value => {
  expect(measuredAnswer(queue.replace("1 job", value))).toBeUndefined();
});
test("weighted distribution and percentile boundary", () => {
  const q = "80 calls at 20 ms, 15 calls at 0.3 s, 5 calls at 1 s. Nearest-rank p95 and p96?";
  const a = measuredAnswer(q);
  expect(a).toContain("p95 is 300 ms");
  expect(a).toContain("p96 is 1000 ms");
  expect(a).toContain("111 ms");
  expect(measuredAnswer("Of 101 calls, " + q)).toBeUndefined();
});
test("aggregate unlike denominators", () => {
  const q = "Zone A: 1 error in 10 requests. Zone B: 9 errors in 990 requests. Overall error rate?";
  expect(measuredAnswer(q)).toContain("= 1%");
  expect(measuredAnswer(q.replace("1 error", "11 errors"))).toBeUndefined();
});
test("zero baseline cache misses never produce a ratio", () => {
  const q = "Cache gets 500 lookups per minute. Hit rate changed from 100% to 90%. Each miss triggers 2 origin requests.";
  expect(measuredAnswer(q)).toContain("+100 reads per minute");
  expect(measuredAnswer(q)).not.toMatch(/Infinity|original rate/);
  expect(measuredAnswer(q.replace("100%", "130%"))).toBeUndefined();
});
test("clock correction reverses with the sign", () => {
  const q = "API event 11:11:11. Worker event 11:11:12. Worker clock is 3 seconds ahead.";
  expect(measuredAnswer(q)).toContain("2 seconds before");
  expect(measuredAnswer(q.replace("ahead", "behind"))).toContain("4 seconds after");
});
test("recovery point is the data timestamp", () => {
  const q = "Backup completed at 09:59 with data through 09:40. Outage at 10:00. Service restored at 11:02. RPO is 30 minutes. RTO is 1 hour.";
  expect(measuredAnswer(q)).toContain("RPO met by 10 min");
  expect(measuredAnswer(q)).toContain("RTO missed by 2 min");
});
test("rank by measured latency and compare other explanations in analysis", () => {
  const q = "Pool wait was 2 seconds and query took 50 ms. How do I investigate?";
  expect(assess(q, false)?.answer).toMatch(/^Connection acquisition dominated/);
  expect(assess(q.replace("2 seconds", "8 ms"), false)?.answer).toMatch(/^SQL execution dominated/);
  expect(assess(q, true)?.answer).toContain("If arrivals are flat");
  expect(assess(q, false)?.answer).not.toContain("If arrivals are flat");
});
test("respect successful transport, contradictory evidence and application level failure", () => {
  const q = "After a firewall change the TCP handshake succeeded. API logs each request waiting 9 seconds on the database.";
  expect(assess(q, true)?.answer).toMatch(/^Start inside the API/);
  expect(assess(q + " Another flow had no SYN-ACK.", true)?.answer).toContain("conflicts");
});
test("separate workload selection from version effects", () => {
  expect(assess("Canary handles different tenants. Errors are higher. Is it the release?", true)?.answer).toMatch(/reweight/);
});
test("mount namespace matters for ENOSPC", () => {
  expect(assess("Only one pod returns ENOSPC on /tmp. Host root is fine.", true)?.answer).toMatch(/mount namespace/);
});
test("retrieve paraphrases without crossing systems or negated evidence", () => {
  const titles = (q: string) => retrieveCases(q).map(t => t.title);
  expect(titles("K8s cannot pull the container image")).toContain("Kubernetes ImagePullBackOff");
  expect(titles("Kafka consumers are falling behind")).toContain("Kafka consumer lag");
  expect(titles("No Redis evictions, but Kafka consumers are falling behind")).not.toContain("Redis evictions");
  expect(titles("MySQL pool is saturated")).not.toContain("PostgreSQL connection pool exhausted");
});
test("unsupported observations and question echoes fail validation", () => {
  const q = "API latency rose with no pod restarts.";
  expect(invalidClaim(q, "Latency rose by 33%")).toBe(true);
  expect(invalidClaim(q, "The pods are restarting.")).toBe(true);
  expect(invalidClaim(q, q)).toBe(true);
  expect(invalidClaim(q, "Compare upstream and pool spans before changing capacity.")).toBe(false);
});
test("separate instructions from observed signals and measure residual impact", () => {
  const r = incidentReport("Analyze this incident. After release v5 HTTP 500s rose from 0.5% to 9%. A rollback reduced errors to 3%. Rank hypotheses and verify recovery.", true)?.report;
  expect(r?.observations.join(" ")).not.toContain("Rank hypotheses");
  expect(r?.recovery_strategy.join(" ")).toContain("6× baseline");
});
test.each(["gemma3:270m", "liquidai-dev/lfm2.5-350m:q4_k_m"])("local chat calculations bypass %s", async model => {
  jest.replaceProperty(process, "env", {
    ...process.env, NEXT_PUBLIC_CHAT_ONLY: "true", CHAT_AUTH_REQUIRED: "false",
    LLM_PROVIDER: "ollama", LLM_MODEL: model, LLM_PRIVATE_HTTP: "true", LLM_BASE_URL: "http://ollama:11434", LLM_MODEL_ONLY: "false"
  });
  const upstream = jest.spyOn(global, "fetch").mockRejectedValue(new Error("unexpected model call"));
  try {
    const response = await POST(new Request("http://localhost/api/demo/chat", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query: queue, response_mode: "analysis" })
    }));
    expect(await response.json()).toMatchObject({ source: "calculation", answer: expect.stringContaining("5 minutes") });
    expect(upstream).not.toHaveBeenCalled();
  } finally { jest.restoreAllMocks(); }
});

test("reject made-up IDs, swapped units and fabricated conclusions", () => {
  expect(invalidClaim("HTTP 202", "Invoice ID 12345 was marked as delivered.")).toBe(true);
  expect(invalidClaim("Waiting 2 ms", "Waiting 2 seconds is normal.")).toBe(true);
  expect(invalidClaim("How to verify?", "The check reveals the cursor has expired.")).toBe(true);
});

test("do not manufacture a global percentile or average instance quantiles", () => {
  expect(measuredAnswer("Can I average p95 across pods?")).toContain("histogram");
});
test("partition ownership caps parallelism only for a single group", () => {
  const query = "Kafka with 12 consumers in the same group on 7 partitions. Is this expected?";
  expect(measuredAnswer(query)).toContain("At least 5");
  expect(measuredAnswer(query.replace("same group", "share group"))).toBeUndefined();
});
test("do not invent a date or a revision", () => {
  expect(invalidClaim("Did the rollout help?", "The error appeared in revision 7")).toBe(true);
  expect(invalidClaim("What does this mean?", "It was seen on 2025-01-02T12:30:00.")).toBe(true);
});

test("a direct HTTP status should still inform a proposed fix", () => {
  const q = "The gateway returns HTTP 413. Can raising CPU fix this?";
  expect(investigationAnswer(q, true, true)).toContain("body size limit");
});
