/** @jest-environment node */

import { POST } from "../api/demo/chat/route";
import { planAnswer } from "../lib/answer-plan";
import { reasonFromEvidence } from "../lib/evidence-plans";
import { solveQuantities } from "../lib/quantities";
import { symptomText } from "../lib/retrieval";
import { reviewOutput } from "../lib/output-review";

test.each([
  ["A stable service handles 360 calls per minute. Mean latency is 500 ms and p99 is 9 seconds. Estimate concurrency.", "0.5 seconds = 3."],
  ["Steady throughput is 12.5 rps. Average time is 2 seconds. How many requests in flight?", "2 seconds = 25."],
  ["A disk has 2 GiB available. The application writes 512 MiB/hour. When will it run out?", "4 hours from now"],
  ["We have 20 GB free. Logs grow 5 GB/hour. In 6 hours a cleanup frees 10 GB. When will space run out?", "4 hours from now"],
  ["An SLO requires 99.9% success. There were 3000 requests and 4 failures. Calculate the error budget.", "1 over budget"],
  ["A request SLO is 100% success. 500 requests and 0 errors. What is our budget?", "budget is zero"],
  ["Eight pods each allow 12 database connections. The database allows 100 connections, 20 reserved. What is the excess?", "excess = 16"],
  ["For 6 user actions we have 2 retries at layer A and 4 total attempts at B. What is the maximum?", "6 × 3 × 4 = 72"],
  ["One user action calls B with 3 total attempts. What is the maximum?", "1 × 3 = 3"],
  ["We received 300 items and rejected 30. The sink has 250 items. How many are missing?", "20 unexplained"],
  ["How many events in 3 hours at 40 events per minute?", "= 7200"],
  ["At 2.5 requests per second, how many requests in 2 minutes?", "= 300"]
])("calculate %s", (query, result) => {
  const quick = solveQuantities(query, false);
  expect(quick).toContain(result);
  expect(solveQuantities(query, true)).toContain(quick);
  expect(solveQuantities(query, true)).toContain("assumptions");
});

test.each([
  "100 requests per second, p95 is 400 ms. Estimate concurrency.",
  "How many requests in 5 seconds at 4 jobs per second?",
  "Two streams at 40 events per minute and 20 events per second. How many events in 3 hours?",
  "SLO 95% success. 80 requests and 1.5 failures. What is the error budget?",
  "SLO 95% success. 80 requests and 81 failures. What is the error budget?",
  "We received 300 items, rejected 30 and filtered 20. The sink has 250 items. How many are missing?",
  "Disk has 5 GB free. It writes 2 GB/hour and frees 2 GB/hour. When does it run out?",
  "We have 15 GB free. We write -2 GB/hour. When will it fill?"
])("decline ambiguous inputs %s", query => expect(solveQuantities(query, false)).toBeUndefined());

test("use stalled progress as evidence and retain working controls in Analysis", () => {
  const query = "Kafka lag grew. The committed offset has not advanced for an hour. Writes are still successful. What would you compare?";
  const quick = reasonFromEvidence(query, false);
  const full = reasonFromEvidence(query, true);
  expect(quick).toMatch(/checkpoint/);
  expect(full).toMatch(/not advanced/);
  expect(full).toMatch(/Writes are still successful/);
  expect(full).toMatch(/How to tell/);
  expect(quick).not.toMatch(/Reported evidence/);
});

test("questions are searchable and excluded causes stay excluded", () => {
  expect(symptomText("No DNS failures. How do I investigate consumer lag?")).toMatch(/consumer lag/);
  expect(symptomText("No DNS failures. How do I investigate consumer lag?")).not.toMatch(/DNS/);
  expect(reasonFromEvidence("No liveness failures. A container restarted.", true)).toBeUndefined();
});

test("separate process exits from readiness failures", () => {
  const reply = reasonFromEvidence("Readiness failed. Liveness checks stayed green. Container restarts followed an exception. What explains both?", false);
  expect(reply).toMatch(/Readiness alone does not restart/);
  expect(reply).toMatch(/nonzero exit/);
});

test("enforce a numeric JSON contract and verify the resulting values", () => {
  const query = "Billing service processed 800 requests and 6 failed. Return only JSON with keys: service, failure_count and failure_percent.";
  const expected = '{"service":"Billing","failure_count":6,"failure_percent":0.75}';
  expect(planAnswer(query, false)?.answer).toBe(expected);
  expect(reviewOutput(query, expected)).toBeNull();
  for (const invalid of ["[]", "{}", expected.replace("0.75", "75"), expected.replace("0.75", '"0.75"'), expected + " done"]) {
    expect(reviewOutput(query, invalid)).toBeTruthy();
  }
});

test("respect the customer's word limit and avoid unsupported claims", () => {
  const query = "Some users cannot print. Reports remain available. Write a customer update in under 8 words.";
  expect(planAnswer(query, true)?.answer).toBe("Some users cannot print. Reports remain available.");
  expect(reviewOutput(query, "Some users cannot print. Reports remain available to everyone.")).toBeTruthy();
  expect(reviewOutput("No pod restarts.", "There is a restart loop.")).toBeTruthy();
  expect(reviewOutput("Calculate the total after 4 windows.", "The result is 321.")).toBeTruthy();
});

afterEach(() => jest.restoreAllMocks());

function send(query: string) {
  return POST(new Request("http://localhost/api/demo/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ query, response_mode: "analysis" }) }));
}

test("hybrid keeps supported tasks local and checks the remote answer on a miss", async () => {
  jest.replaceProperty(process, "env", { ...process.env, NEXT_PUBLIC_CHAT_ONLY: "true", CHAT_AUTH_REQUIRED: "false", LLM_PROVIDER: "hybrid", LLM_BASE_URL: "https://example.test/v1", LLM_API_KEY: "test-only", LLM_MODEL: "test-model", LLM_FAST_CHAT: "false", LLM_MODEL_ONLY: "false" });
  const fetcher = jest.spyOn(global, "fetch").mockImplementation(async () => Response.json({ choices: [{ finish_reason: "stop", message: { content: "The result is 882." } }] }));
  expect((await (await send("How many events in 3 hours at 40 events per minute?")).json()).answer).toContain("7200");
  expect(fetcher).not.toHaveBeenCalled();
  const reply = await send("Calculate the total after 4 sampling windows using the custom sampling algorithm.");
  expect(fetcher.mock.calls[0][0].toString()).toBe("https://example.test/v1/chat/completions");
  expect((await reply.json()).source).toBe("unverified");
});


test.each([
  ["A server has 2 GiB of RAM.", undefined],
  ["A 2 GiB VM uses 600 MiB and a model uses 500 MiB. Each request needs 200 MiB. Assume disjoint measurements. How much headroom for 2 and 5?", "2 concurrent = 548 MiB, 5 concurrent = -52 MiB"],
  ["A model generates 90 tokens at 15 tokens per second. Model loading is zero. What limits latency?", "6 seconds"],
  ["A counter reads 200 at 15:00 and resets to 0 at 15:06. It reads 95 at 15:08. No other samples exist. How many events?", "At least 95"],
  ["Each event can produce between 3 and 7 log lines. There are 101 log lines. What range is possible?", "15 to 33"],
  ["An outage ran from 13:00 to 13:10 and 13:05 to 13:09 and 13:30 to 13:35 in a 1 hour window. What was availability?", "75%"],
  ["A sent at 13:59:59.900 and B received at 14:00:00.200. Each clock can be 40 ms fast or slow. Find the delay range.", "220 to 380 ms"],
  ["We retain all failures and 20% of successes. Sampling gave 10 errors and 18 successes. Estimate the failure rate.", "= 10%"],
  ["Two parallel calls start together and take 100 ms and 150 ms. The service needs both results. Full time is 200 ms. How much time is unaccounted for?", "50 ms"],
  ["It retrieves 50 answers, 40 of which are correct. It generates 30 answers, 12 of which are correct. Calculate accuracy.", "52/80 = 65%"],
  ["A replica is behind by 900 MiB and can replay 20 MiB/s. Primary produces 10 MiB/s. After 30 seconds input changes to 22 MiB/s. How far behind after 60 seconds?", "660 MiB"],
  ["An outage ran from 22:00 to 01:10. What was availability in a 4 hour window?", undefined]
])("respect dimensions and bounds for %s", (query, expected) => {
  const answer = solveQuantities(query, false);
  if (expected === undefined) expect(answer).toBeUndefined();
  else expect(answer).toContain(expected);
});

test("suspected isolation failures never echo an account in a five-bullet handoff", () => {
  const answer = planAnswer("A user reported seeing another customer's cached statement for id 876543. Write a five-bullet handoff.", true)?.answer;
  expect(answer?.split("\n")).toHaveLength(5);
  expect(answer).not.toMatch(/876543|was reverted/);
  expect(answer).toMatch(/security/);
});
test("a read-only comparison must not recommend changing permissions", () => {
  expect(reviewOutput("What should we compare before changing permissions?", "Change permissions to restrict access.")).toBeTruthy();
});

test("avoid promoting a writer without proof and avoid promotion advice for ordinary reads", () => {
  const query = "Standby reachable but primary write status uncertain. The replay position is stale.";
  expect(planAnswer(query + " Can we promote the standby?", false)?.answer).toMatch(/on hold/);
  expect(reasonFromEvidence(query + " Why are reads stale?", false)).toBeUndefined();
});
test("separate cold starts from sustained generation cost", () => {
  expect(planAnswer("First reply after inactivity takes 9 seconds. Model loading took 8 seconds. Why?", false)?.answer).toMatch(/cold start/i);
  expect(planAnswer("First reply takes 9 seconds. Model loading is zero. It generates 90 tokens at 10 tokens per second.", false)?.answer).toMatch(/9 seconds/);
});

test("separate counts, rates and percent changes", () => {
  expect(planAnswer("Of 420 requests, 21 failed. What is the failure rate?", false)?.answer).toContain("= 5%");
  expect(planAnswer("Yesterday we had 3 failures and today we had 6. Has the failure rate doubled?", true)?.answer).toMatch(/eligible attempts/);
  expect(solveQuantities("We sampled 200 requests, 12 failed. Estimate the real error rate.", false)).toBeUndefined();
});
test("distinguish script observations from code requests", () => {
  const script = "A shell script succeeds manually but cron says file not found.";
  expect(planAnswer(script + " What should I inspect?", false)?.answer).toMatch(/working directories/);
  expect(planAnswer(script + " Write a script to investigate.", false)).toBeUndefined();
});

test("handoff preserves evening times for observed changes", () => {
  const q = "At 20:10 a cache configuration changed. At 21:30 a user reported seeing another customer's statement. It was reverted at 22:20. Write a five-bullet handoff.";
  const handoff = planAnswer(q, true)?.answer;
  expect(handoff).toMatch(/20:10.*21:30.*22:20/);
});

test("distinguish concentrated lag from a shortage of workers", async () => {
  jest.replaceProperty(process, "env", { ...process.env, NEXT_PUBLIC_CHAT_ONLY: "true", CHAT_AUTH_REQUIRED: "false", LLM_PROVIDER: "ollama", LLM_MODEL: "gemma3:270m", LLM_FAST_CHAT: "true", LLM_MODEL_ONLY: "false" });
  const data = await (await send("Consumer lag rises even as offsets advance. Could a hot key or insufficient workers explain this?")).json();
  expect(data.answer).toMatch(/routing key/);
  expect(data.answer).toMatch(/all workers busy/);
});
