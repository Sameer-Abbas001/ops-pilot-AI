/** @jest-environment node */
import { calculatedAnswer } from "../lib/ops-calculations";
import { POST } from "../api/demo/chat/route";
import { investigationAnswer, needsBetterChecks } from "../lib/investigation";
import { relatedChecks } from "../lib/ops-library";

const examples = [
  "How would you determine whether the cause is query load, connection saturation, or a resource limit?",
  "After a firewall rule update, one service can no longer connect to an internal API. The service itself is healthy, DNS resolves correctly, and requests fail with connection timeouts. Other services can still reach the API.\n\nWhat would you check to isolate the problem, and what information would you need before rolling back the change?",
  "After a deployment to a Kubernetes service, users report intermittent errors. HTTP 500s rise to 30%, latency increases from 200 ms to 5 seconds, and some pods restart repeatedly. CPU and memory are below their limits. The previous deployment worked normally.\n\nWhat would you investigate first, and what are your leading hypotheses?",
  "Our Postgres calls slow down at lunchtime. How do I distinguish expensive queries from an exhausted connection pool and disk throttling?",
  "Only the payments worker times out connecting to inventory after a security group change. Name resolution works and other callers succeed. What evidence would justify reverting it?",
  "Following a k8s rollout, pods keep crashing and p95 went from 85ms to 900ms. 12% HTTP 502 errors. What should I check first?",
  "Kafka consumer lag grew after adding workers. How can I tell partition skew from rebalancing or slow downstream processing?",
  "Redis hit rate fell. How would you separate eviction from TTL expiry and a change in traffic?",
  "Yesterday our build agents started failing intermittently. How would you isolate the cause?"
];
const expected = [
  [/acquisition/i, /per second/i, /execution time/i, /quota/i, /pending borrowers/i],
  [/resolution works/i, /after NAT/i, /ingress and egress/i, /matching deny/i, /approval/i, /remain blocked/i],
  [/30%/, /200 ms to 5 seconds/, /previous container logs/i, /exit code/i, /liveness/i, /revision/i, /below limits/i],
  [/disk queue/i, /pool/i, /acquisition/i],
  [/working caller/i, /approval/i, /last working rule/i],
  [/85ms to 900ms/, /termination reason/i, /revision/i],
  [/partition/i, /rebalancing/i, /downstream/i],
  [/TTL/, /eviction/i, /key prefixes/i],
  [/same commit/i, /runner/i, /dependency/i],
];

beforeEach(() => {
  jest.replaceProperty(process, "env", {
    ...process.env, NEXT_PUBLIC_CHAT_ONLY:"true", CHAT_AUTH_REQUIRED:"false",
    LLM_PROVIDER:"ollama", LLM_MODEL:"gemma3:270m", LLM_PRIVATE_HTTP:"true",
    LLM_BASE_URL:"http://ollama:11434", LLM_MODEL_ONLY:"false", LLM_FAST_CHAT:"false",
  });
});
afterEach(() => jest.restoreAllMocks());

async function ask(query: string, response_mode: string) {
  const response = await POST(new Request("http://localhost/api/demo/chat", {
    method: "POST", headers: {"Content-Type":"application/json"},
    body: JSON.stringify({query,response_mode}),
  }));
  expect(response.status).toBe(200);
  return response.json();
}

test.each(["quick","analysis"])("unstructured %s answers distinguish the competing explanations", async mode => {
  const upstream = jest.spyOn(global, "fetch").mockRejectedValue(new Error("unexpected model call"));
  for (const [i, query] of examples.entries()) {
    const result = await ask(query,mode);
    expect(result.source).toBe("diagnostic-guide");
    for (const pattern of expected[i]) expect(result.answer).toMatch(pattern);
    if (mode === "analysis") expect(result.answer).toContain("How to interpret");
  }
  expect(upstream).not.toHaveBeenCalled();
});

test("do not reintroduce a ruled-out explanation or recommend unrequested rollback", () => {
  const answer = investigationAnswer("After a k8s rollout HTTP 502 errors rose. No pod restarts. What should I investigate?", true);
  const stable = investigationAnswer("After a k8s rollout readiness is flapping. Pod restart counts are zero. HTTP 503 errors. Where should I investigate?", false);
  expect(stable).toMatch(/readiness path/);
  expect(stable).not.toMatch(/restart time|previous container logs/);
  expect(answer).not.toMatch(/previous container logs|rollback decision/i);
  expect(investigationAnswer("Firewall timeouts. DNS does not resolve. What should I check?", false)).not.toMatch(/resolution works/i);
  expect(relatedChecks("No Redis evictions.")).toEqual([]);
  expect(relatedChecks("Redis evictions on the primary.")).not.toHaveLength(0);
});

test("respect the requested scope", () => {
  for (const suffix of ["Give exactly two checks.", "Write a full RCA.", "Return JSON.", "Give only commands."]) {
    expect(investigationAnswer(examples[1] + " " + suffix, false)).toBeUndefined();
  }
  expect(investigationAnswer(examples[1] + " No rollback.", false)).not.toContain("Rollback decision");
});

test.each([
  "Investigate the cause of the intermittent errors.",
  "Check the status and investigate the issue.",
  "The problem must be a failure of the service.",
])("a generic model reply is replaced with a read-only investigation: %s", async content => {
  const model = jest.spyOn(global, "fetch").mockResolvedValue(Response.json({done:true,message:{content}}));
  const response = await ask("Our file import fails intermittently. Where should I investigate first?", "analysis");
  expect(response.source).toBe("diagnostic-fallback");
  expect(response.answer).not.toContain(content);
  expect(response.answer).toMatch(/first difference/i);
  expect(model).toHaveBeenCalledTimes(1);
});

test("review keeps comparisons and rejects a contradicted DNS guess", () => {
  expect(needsBetterChecks(examples[1],"Check DNS records against earlier logs.")).toBe(true);
  expect(needsBetterChecks(examples[2],"Compare failed request traces against healthy requests by pod.")).toBe(false);
});


// Additional examples exercise symptom matching independently of a full RCA.
const otherQuestions = [
  "Some workers started failing TLS handshakes after the certificate was renewed. Browsers still work. How would you isolate the cause?",
  "We have disk space free but writes fail with ENOSPC. What should I compare?",
  "A new release slowed all API calls, yet only one tenant is affected. How can we find the bottleneck?",
  "Our batch job produced duplicate rows after retries. What evidence would separate concurrent runs from a timeout after commit?",
  "One DNS resolver returns NXDOMAIN and another returns the expected address for the same name. Why and what would you check?",
  "Our Postgres replica is lagging but the primary is healthy. How would you identify whether transmission or replay is slow?",
  "Multiple pods are Pending even though node CPU usage looks low. What do I investigate?",
  "Clients get intermittent 502 responses but upstream logs show 200s. Where should I investigate first?",
  "Our scheduled reports arrive late. How do I separate scheduling delay, queue wait and execution time?",
  "After rotating a signing key we see intermittent JWT signature verification failures. What should I compare?"
];
test("read-only investigations use the relevant evidence without fabricated numbers", async () => {
  const markers = [/trust stores/i, /inode/i, /tenant/i, /commit/i, /authoritative/i, /replay/i,
    /allocatable/i, /upstream/i, /enqueue/i, /key ID/i];
  const fetchSpy = jest.spyOn(global, "fetch").mockRejectedValue(new Error("unexpected model call"));
  for (const [i, query] of otherQuestions.entries()) {
    const result = await ask(query, "quick");
    expect(result.answer).toMatch(markers[i]);
    expect(result.answer).not.toMatch(/NXOMO|Time spent: 10 minutes/);
  }
  expect(fetchSpy).not.toHaveBeenCalled();
});

test("unreported numbers are not accepted as observations", () => {
  expect(needsBetterChecks("Why are imports failing?", "Compare logs against the baseline. Processing took 10 minutes.")).toBe(true);
});

test("fixed-rate queue math uses compatible units and avoids guessing", async () => {

  expect(calculatedAnswer("30 workers each finish 2 jobs per second. New work arrives at 70 jobs per second. Is the queue shrinking or growing and by how much?")).toContain("grows by 10 jobs per second");
  expect(calculatedAnswer("4 workers each process 60 jobs per minute. Input rate is 2 jobs per second. Backlog?")).toContain("drains by 2 jobs per second");
  expect(calculatedAnswer("3 workers each process 60 jobs per minute. Input rate is 2 messages per second. Backlog?")).toBeUndefined();
});

test("payment conclusions require committed outcomes", async () => {
  const result = await ask("Two confirmation emails for the same payment. Does this prove I was charged twice?", "quick");
  expect(result.answer).toMatch(/cannot establish a duplicate charge/);
  expect(result.answer).toMatch(/ledger/);
  expect(result.answer).toMatch(/Do not replay/);
});

test.each([
  ["Consumers are falling behind on Kafka, but only partition 4 is hot. Why didn't more consumers fix it?", /cannot split a single partition/],
  ["Why are Kafka consumers falling behind on a hot partition?", /cannot split a single partition/],
  ["Where should I investigate an HTTP 413 error?", /body size/],
  ["Different DNS answers on two networks. How should I investigate?", /authoritative/],
  ["PostgreSQL UPDATE is blocked. What should I check?", /blocking chain/],
])("the diagnostic check fits %s", async (query, marker) => {
  const result = await ask(String(query),"analysis");
  expect(result.answer).toMatch(marker);
});

