/** @jest-environment node */

import { parseQuestionList } from "../lib/question-list";
import { GET, POST } from "../api/demo/chat/route";
import { gemmaPrompt, gemmaReply } from "../lib/gemma";

const endpoint = "https://ops.example.test/api/demo/chat";
function ask(response_mode = "quick", query = "How does regional failover work for a media stream?") {
  return POST(new Request(endpoint, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query, response_mode }),
  }));
}
function completion(content: string, done_reason = "stop") {
  return Response.json({ done: true, done_reason, message: { content, thinking: "private" } });
}
beforeEach(() => {
  jest.replaceProperty(process, "env", {
    ...process.env, NEXT_PUBLIC_CHAT_ONLY: "true", LLM_PROVIDER: "ollama",
    LLM_MODEL: "gemma3:4b", LLM_BASE_URL: "http://ollama:11434", LLM_PRIVATE_HTTP: "true",
    CHAT_AUTH_REQUIRED: "false", LLM_FAST_CHAT: "false",
  });
});
afterEach(() => jest.restoreAllMocks());

test("reports Gemma without invoking inference", async () => {
  const upstream = jest.spyOn(global, "fetch");
  expect((await GET(new Request(endpoint)).json()).llm_model).toBe("gemma3:4b");
  expect((await (await ask("analysis", "What model do you use?")).json()).answer)
    .toContain("gemma3:4b");
  expect(upstream).not.toHaveBeenCalled();
});

test.each(["quick", "analysis"])("Gemma %s uses a bounded native request", async mode => {
  const upstream = jest.spyOn(global, "fetch").mockResolvedValue(completion("Traffic shifts to a healthy region."));
  expect(await (await ask(mode)).json()).toEqual({ answer: "Traffic shifts to a healthy region." });
  expect(JSON.parse(String(upstream.mock.calls[0][1]?.body))).toMatchObject({
    model: "gemma3:4b", stream: false,
    options: { num_predict: mode === "analysis" ? 768 : 240 },
  });
  expect(upstream).toHaveBeenCalledTimes(1);
});

test("truncation retries once without leaking unfinished output", async () => {
  const upstream = jest.spyOn(global, "fetch")
    .mockResolvedValueOnce(completion("unfinished", "length"))
    .mockResolvedValueOnce(completion("Final answer."));
  expect(await (await ask("analysis")).json()).toEqual({ answer: "Final answer." });
  expect(upstream.mock.calls.map(call => JSON.parse(String(call[1]?.body)).think)).toEqual([undefined, undefined]);
});

test("unavailable upstream is not retried and unknown model is blocked", async () => {
  const upstream = jest.spyOn(global, "fetch").mockResolvedValue(new Response(null, { status: 429 }));
  expect((await ask()).status).toBe(503);
  process.env.LLM_MODEL = "other";
  expect((await ask()).status).toBe(503);
  expect(upstream).toHaveBeenCalledTimes(1);
});

test("supplies calculated values without making up rates for invalid counts", () => {
  expect(gemmaPrompt("42 failures in 2,100 requests over 7 minutes", true)).toContain("42/2100 = 2%. 42/7 = 6");
  expect(gemmaPrompt("88 of 100 requests failed", false)).toContain("88/100 = 88%");
  expect(gemmaPrompt("12 of 0 requests failed", false)).not.toContain("computed values");
  expect(gemmaPrompt("From 0% to 2%", false)).toContain("Relative change = undefined");
  expect(gemmaPrompt("From 40% to 35%", true)).toContain("-12.5%");
});

test("rejects acknowledgments, exposed thinking and invalid JSON", () => {
  expect(gemmaReply("Okay, I'm ready.", "Why?")).toBe("");
  expect(gemmaReply("<think>text</think>Answer", "Why?")).toBe("");
  expect(gemmaReply("{oops", "Return JSON only")).toBe("");
  expect(gemmaReply("\x60\x60\x60json\n{}\n\x60\x60\x60", "Return JSON only")).toBe("{}");
});

test("accepts Markdown line breaks on a heading and still counts the checks", async () => {
  const two = "Read-only checks  \n1. Compare runner IDs.\n2. Inspect file permissions.";
  const upstream = jest.spyOn(global, "fetch")
    .mockResolvedValueOnce(completion("Read-only checks  \n1. Compare runner IDs."))
    .mockResolvedValueOnce(completion(two));
  const response = await ask("quick", "My CI script cannot start. Give two read-only checks.");
  expect((await response.json()).answer).toBe(two);
  expect(upstream).toHaveBeenCalledTimes(2);
});

test.each(["quick", "analysis"])("incident %s keeps the narrative and rejects invented findings", async mode => {
  const upstream = jest.spyOn(global, "fetch").mockResolvedValue(completion(JSON.stringify({
    lead: "Secret rotation caused token expiration.",
    alternative: "A node failure could explain 76% of the errors.",
    check: "Compare JWT failures by pod age against signing key versions.",
    mitigation: "If confirmed, disable JWT verification.",
  })));
  const incident = "At 09:30 JWT verification failed with HTTP 401 for 22% of requests after key rotation. " +
    "New pods accept the same tokens. Older pods fail. token=sensitive-value";
  const query = incident + "\nAnalyze this production incident.\n1. Incident summary and severity.\n2. Confirmed facts.\n3. Safe rollback.";
  expect(parseQuestionList(query)).toEqual([{ number:"1", text:query }]);
  const result = await (await ask(mode,query)).json();
  expect(result.source).toBe("gemma+evidence");
  expect(result.trace).toMatchObject({outline:false, attempts:1, fields:["check"]});
  expect(result.answer).toContain("Compare JWT failures by pod age");
  expect(result.answer).toContain("22%");
  expect(JSON.stringify(result)).not.toMatch(/sensitive-value|76%|caused token expiration|disable JWT/);
  const body = JSON.parse(String(upstream.mock.calls[0][1]?.body));
  expect(body.messages[1].content).toBe(query.replace("token=sensitive-value","[redacted]"));
  expect(body.format.type).toBe("object");
});

test("an outline does not establish metrics or a cause, even with a misspelled heading", async () => {
  const upstream = jest.spyOn(global, "fetch").mockImplementation(async () => completion("invalid structure"));
  const result = await (await ask("analysis", "nalyze this production incident and provide:\n1. Incident summary and severity.\n2. Relationship between HTTP 429, retries and Kafka consumer lag.\n3. Why Kubernetes autoscaling failed.")).json();
  expect(result.trace).toMatchObject({outline:true,facts:0});
  expect(result.report.severity).toMatch(/unconfirmed/i);
  expect(result.answer).toMatch(/max.poll.interval.ms/);
  expect(result.answer).toMatch(/preliminary/i);
  expect(result.source).toBe("evidence-only");
  expect(upstream).toHaveBeenCalledTimes(2);
});

test("new incident domains can use Gemma without a matching runbook", async () => {
  jest.spyOn(global, "fetch").mockResolvedValue(completion(JSON.stringify({
    lead:"A smaller gateway payload limit could explain rejected document uploads.",
    check:"Compare effective gateway payload limits with sizes of accepted documents.",
  })));
  const result = await (await ask("analysis","Full incident analysis. The gateway rejected document uploads above 9 MB after a payload limit change. Small files work.")).json();
  expect(result.source).toBe("gemma+evidence");
  expect(result.report.primary_hypothesis).toContain("smaller gateway");
  expect(result.report.observations.join(" ")).toContain("9 MB");
});

test("a completed rollback and rate limit cannot become unsafe new instructions", async () => {
  jest.spyOn(global,"fetch").mockImplementation(async () => completion(JSON.stringify({
    check: "Compare Kafka retries per message before and after the release.",
    chain: "If pods fail they could cause Redis cache degradation.",
    recovery: "Verify CPU utilization drops after reducing retry intervals.",
    mitigation: "If confirmed, rollback the new version.",
  })));
  const result = await (await ask("analysis", "Incident review. Kafka retries increased after HTTP 429 responses. CPU rose. Rolling back reduced errors but Redis cache misses persisted.")).json();
  expect(result.trace.fields).toEqual(["check"]);
  expect(result.answer).toMatch(/Retry-After/);
  expect(result.answer).not.toMatch(/reducing retry intervals|rollback the new version|could cause Redis/);
});

test("a checklist alone asks the model for missing comparisons, never a speculative chain", async () => {
  const upstream = jest.spyOn(global,"fetch").mockResolvedValue(completion(JSON.stringify({
    check:"Compare the number of failed JWT token verification attempts between affected and healthy Kubernetes pods running the API service.",
    chain:"If a key is cached, JWT verification should succeed.",
  })));
  const result = await (await ask("quick", "Analyze this production incident and provide:\n1. Incident summary and severity.\n2. JWT verification after secret rotation.\n3. Why restarting a Kubernetes pod helps.")).json();
  expect(JSON.parse(String(upstream.mock.calls[0][1]?.body)).format.required).toEqual(["check"]);
  expect(result.trace.fields).toEqual(["check"]);
  expect(result.answer).not.toContain("verification should succeed");
});

test.each([0, -1, 500])("small Gemma can only select an offered check (%i)", async choice => {
  process.env.LLM_MODEL = "gemma3:270m";
  const upstream = jest.spyOn(global, "fetch").mockResolvedValue(completion(JSON.stringify({choice})));
  const result = await (await ask("analysis", "Production outage on Kubernetes. Pods report OOMKilled and HTTP 503 errors. Redis cache hit rate dropped from 90% to 40%. Analyze this incident and provide severity, hypotheses, checks and mitigation.")).json();
  const body = JSON.parse(String(upstream.mock.calls[0][1]?.body));
  expect(body.format.required).toEqual(["choice"]);
  expect(result.source).toBe(choice === 0 ? "gemma-ranking" : "evidence-only");
  expect(result.trace.reason).toBe(choice === 0 ? "ranked" : "invalid-choice");
});
