import { groundedIncidentAnswer } from "../lib/grounded-incidents";

test("selectively slow recommendations get two distinct hypotheses and actionable comparisons", () => {
  const query = "Search-api released v2.4 and traffic rose 40%. Searches with recommendations are slow on both versions. Searches without recommendations are normal. No traces yet. Give two plausible causes, two checks, and a conditional mitigation.";
  const answer = groundedIncidentAnswer(query, "analysis");
  expect(answer).toContain("queueing");
  expect(answer).toContain("dependency");
  expect(answer).toContain("application processing");
  expect(answer).toContain("downstream call duration");
  expect(answer).toContain("If app queueing is confirmed");
  expect(answer).not.toMatch(/index refresh|fragmentation/i);
});

test("a lowered deadline is tied to retries without inventing evidence or a fix", () => {
  const query = "We lowered the timeout for inventory-api calls from 2 seconds to 300 ms. Inventory-api p95 latency stayed at 450 ms. Retries tripled. Give two read-only checks. No mitigation.";
  const answer = groundedIncidentAnswer(query, "analysis");
  expect(answer).toContain("calls that take longer than 300 ms");
  expect(answer).toContain("retries follow client deadline expiry");
  expect(answer).not.toContain("Conditional mitigation");
});

test.each(["quick", "analysis"] as const)("separates queue time from execution in %s", (mode) => {
  const query = "Exports take longer. Give two plausible causes and one read-only check for each. How do we distinguish waiting for a worker from actually running on one?";
  const answer = groundedIncidentAnswer(query, mode);
  expect(answer).toContain("queued-to-started");
  expect(answer).toContain("started-to-finished");
  expect(groundedIncidentAnswer("Exports take longer. Give two plausible causes and two read-only checks.", mode)).toBeNull();
});

test("other questions are sent to the model", () => {
  expect(groundedIncidentAnswer("Why are recommendations sometimes slow?", "analysis")).toBeNull();
  expect(groundedIncidentAnswer("Traffic rose and recommendations are slow. Searches without recommendations are not normal either.", "analysis")).toBeNull();
  expect(groundedIncidentAnswer("We raised the timeout from 200 ms to 2 seconds. P95 stayed at 450 ms and retries tripled.", "quick")).toBeNull();
});

test.each([
  ["Only jobs on a single node fail with read-only filesystem errors. The node reported storage I/O errors just beforehand. Give a hypothesis, two read-only checks, and a mitigation.", /forced.*read-only mode/i, /cordon/],
  ["Gateway reports 502. Direct probes to the backend replicas pass. Give two read-only checks and one fix if confirmed.", /gateway's targets, ports, and protocol/i, /restore the verified working gateway/],
  ["We renewed our SSL certificate. The certificate has expired message appears only via one of our two load balancers. Give two checks and a fix.", /same hostname and SNI/, /attach the renewed certificate/],
  ["The memory limit was reduced from 2 GiB to 768 MiB. The new containers show OOMKilled. Give a hypothesis, two checks and mitigation.", /768 MiB/, /restore 2 GiB/],
  ["Only the updated replicas are affected after deployment. Pods show ErrImagePull. Give the likely cause and two checks. No mitigation.", /exact image pull error/, /pull secret reference/],
  ["The cache time-to-live was lowered from 20 minutes to 45 seconds. Cache misses increased. Provide two checks and a mitigation.", /45 seconds/, /previous TTL of 20 minutes/],
  ["The queue backlog increased after consumer concurrency fell from 24 to 6. Give a hypothesis, two checks and a mitigation.", /arrivals with completions/, /gradually toward 24/],
  ["The Postgres connection pool is saturated as an export job began. Give two checks and a mitigation.", /pending borrowers/, /throttle or pause/],
  ["Jobs report no space left on device. Block usage is 69%, inode usage is 100%, and temp files piled up. Give two checks and a mitigation.", /filesystem that contains the failing/, /stale and unused/],
  ["Log rotation failed and filesystem usage is at 99%. Give two checks and a mitigation.", /last rotation result/, /retention permits/],
  ["API errors rose after deployment. Old and new versions fail at the same rate. Request volume tripled. Give two plausible causes and one read-only comparison.", /shared configuration or dependency/, /matched request rates/],
  ["New rollout and only updated instances fail with timeouts calling inventory-api. Give a hypothesis, three checks, and a rollback condition.", /new revision to inventory-api/, /previous revision is healthy and safe/],
  ["Workloads in one namespace cannot resolve internal names, but can access the same services by IP. Pods in another namespace can resolve the same names. Give two checks and say what evidence would support changing DNS access.", /queries from both namespaces/, /flow evidence/],
  ["The search API got slower but we have no release timeline, traffic metrics or dependency data. Give two possible causes, one comparison, and the evidence needed before recommending a change.", /slow and healthy request traces/, /which part of the request got slower/],
] as const)("returns evidence-grounded analysis for %s", (query, check, next) => {
  const answer = groundedIncidentAnswer(query, "analysis");
  expect(answer).toMatch(check);
  expect(answer).toMatch(next);
  if (query.includes("No mitigation")) expect(answer).not.toMatch(/mitigation|rollback/i);
});

test("the playbooks yield to Bonsai when the evidence or requested shape differs", () => {
  expect(groundedIncidentAnswer("A gateway returns 502. Direct requests to the backend do not work either. Give two checks.", "analysis")).toBeNull();
  expect(groundedIncidentAnswer("Only jobs on one node fail with read-only filesystem errors. There were no disk I/O errors. Give two checks.", "analysis")).toBeNull();
  expect(groundedIncidentAnswer("The pod memory limit changed from 512 MiB to 1 GiB and OOMKilled continued. Give two checks.", "analysis")).toBeNull();
  expect(groundedIncidentAnswer("ImagePullBackOff after rollout, only new pods are affected. Give four checks.", "analysis")).toBeNull();
  expect(groundedIncidentAnswer("Only the new pods fail after rollout with timeouts to payment-service. Give exact kubectl commands for two checks.", "analysis")).toBeNull();
});

test("distinguishes 503s on healthy old and affected new replicas without asserting a readiness failure", () => {
  const query = "A deployment only affects the replacement pods that return HTTP 503. Previous pods stay healthy. Give a hypothesis, two checks, and a rollback condition.";
  const answer = groundedIncidentAnswer(query, "analysis");
  expect(answer).toMatch(/readiness and Service endpoint membership/);
  expect(answer).toMatch(/identify which component returns them/);
  expect(answer).toMatch(/previous revision is healthy and safe/);
});
