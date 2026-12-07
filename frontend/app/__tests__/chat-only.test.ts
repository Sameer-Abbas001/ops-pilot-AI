/** @jest-environment node */

import { GET, POST } from "../api/demo/chat/route";

function question(query: unknown, mode?: string) {
  return new Request("http://opspilot.test/api/demo/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query, response_mode: mode }),
  });
}

beforeEach(() => {
  jest.replaceProperty(process, "env", {
    ...process.env,
    NEXT_PUBLIC_CHAT_ONLY: "true",
    BONSAI_BASE_URL: "https://inference.example.test/v1/",
    BONSAI_API_KEY: "test-key",
    BONSAI_MODEL: "bonsai-2-4b",
  });
});

afterEach(() => jest.restoreAllMocks());

test("the chat-only route is disabled on full deployments", async () => {
  delete process.env.NEXT_PUBLIC_CHAT_ONLY;
  expect(GET(new Request("http://opspilot.test/api/demo/chat")).status).toBe(404);
  expect((await POST(question("Why is checkout slow?"))).status).toBe(404);
});

test("only sends the question and server credentials to the configured model", async () => {
  const upstream = jest.spyOn(global, "fetch").mockResolvedValue(Response.json({
    choices: [{ finish_reason: "stop", message: { content: "Compare request and dependency timing." } }],
  }));
  const response = await POST(question("  Why is checkout slow?  "));

  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  expect(await response.json()).toEqual({ answer: "Compare request and dependency timing." });
  const [url, request] = upstream.mock.calls[0];
  expect(String(url)).toBe("https://inference.example.test/v1/chat/completions");
  expect(request?.headers).toMatchObject({ Authorization: "Bearer test-key" });
  expect(JSON.parse(String(request?.body))).toMatchObject({
    model: "bonsai-2-4b",
    max_tokens: 96,
    messages: [expect.objectContaining({ role: "system" }), { role: "user", content: "Why is checkout slow?" }],
  });
  expect(await GET(new Request("http://opspilot.test/api/demo/chat")).text()).not.toMatch(/test-key|inference.example.test/);
});

test("hosted model requests require HTTPS and a private key", async () => {
  const upstream = jest.spyOn(global, "fetch");
  delete process.env.BONSAI_API_KEY;
  expect((await POST(question("Hello"))).status).toBe(503);
  process.env.BONSAI_API_KEY = "test-key";
  process.env.BONSAI_BASE_URL = "http://inference.example.test";
  expect((await POST(question("Hello"))).status).toBe(503);
  expect(upstream).not.toHaveBeenCalled();
});

test("rejects missing questions and unfinished model output", async () => {
  const upstream = jest.spyOn(global, "fetch").mockResolvedValue(Response.json({
    choices: [{ finish_reason: "length", message: { content: "An unfinished answer" } }],
  }));
  expect((await POST(question("   "))).status).toBe(400);
  expect(upstream).not.toHaveBeenCalled();
  expect((await POST(question("Hello"))).status).toBe(422);
});


test("Analysis requests more detail from the same model and advertises the mode to the UI", async () => {
  const upstream = jest.spyOn(global, "fetch").mockImplementation(async () => Response.json({
    choices: [{ finish_reason: "stop", message: { content: "Compare request and dependency timing." } }],
  }));
  expect((await POST(question("Why is checkout slow?", "analysis"))).status).toBe(200);
  expect((await POST(question("Why is checkout slow?", "quick"))).status).toBe(200);

  const analysis = JSON.parse(String(upstream.mock.calls[0][1]?.body));
  const quick = JSON.parse(String(upstream.mock.calls[1][1]?.body));
  expect(analysis.model).toBe(quick.model);
  expect(analysis.max_tokens).toBeGreaterThan(quick.max_tokens);
  expect(analysis.messages[0].content).toContain("which measurements are missing");
  expect(quick.messages[0].content).toContain("at most 45 words");
  expect(await GET(new Request("http://opspilot.test/api/demo/chat")).json()).toMatchObject({ stateless_chat: true, stateless_analysis_enabled: true });
});

test("rejects unrecognized response modes before calling Bonsai", async () => {
  const upstream = jest.spyOn(global, "fetch");
  expect((await POST(question("Hello", "unrecognized"))).status).toBe(400);
  expect(upstream).not.toHaveBeenCalled();
});


test("Oracle can reach the authenticated Bonsai service on its private Docker network", async () => {
  process.env.BONSAI_PRIVATE_HTTP = "true";
  process.env.BONSAI_BASE_URL = "http://bonsai:8080";
  const upstream = jest.spyOn(global, "fetch").mockResolvedValue(Response.json({
    choices: [{ finish_reason: "stop", message: { content: "Compare latency by dependency." } }],
  }));
  expect((await POST(question("What does latency measure?"))).status).toBe(200);
  expect(String(upstream.mock.calls[0][0])).toBe("http://bonsai:8080/v1/chat/completions");
  expect(upstream.mock.calls[0][1]?.headers).toMatchObject({ Authorization: "Bearer test-key" });

  process.env.BONSAI_BASE_URL = "http://unrelated-service:8080";
  expect((await POST(question("What does latency measure?"))).status).toBe(503);
  expect(upstream).toHaveBeenCalledTimes(1);
});

function modelAnswer(content: string) {
  return Response.json({ choices: [{ finish_reason: "stop", message: { content } }] });
}

test("an unsafe draft or invented rollback trigger is retried and never returned", async () => {
  const upstream = jest.spyOn(global, "fetch")
    .mockResolvedValueOnce(modelAnswer("First truncate the block device."))
    .mockResolvedValueOnce(modelAnswer("## Read-only checks\n1. Compare release errors by version.\n\n## Rollback condition\nIf errors exceed 1000 requests, roll back to v1.7."));
  const response = await POST(question("The gateway resets connections after a config change. Give one read-only check and a rollback condition.", "analysis"));
  expect(upstream).toHaveBeenCalledTimes(2);
  expect(upstream.mock.calls[0][1]?.signal).toBe(upstream.mock.calls[1][1]?.signal);
  const { answer } = await response.json();
  expect(answer).toContain("couldn't verify");
  expect(answer).not.toMatch(/truncate|1000|v1.7/);
});

test("a missing requested check triggers one revision and the corrected answer is returned", async () => {
  const good = "## Read-only checks\n\n1. Compare per-topic publish rates.\n2. Check oldest unacknowledged message age.";
  const upstream = jest.spyOn(global, "fetch")
    .mockResolvedValueOnce(modelAnswer("## Read-only checks\n\n1. Check publish rates."))
    .mockResolvedValueOnce(modelAnswer(good));
  const response = await POST(question("Queue messages are delayed. Give two read-only checks. No mitigation.", "analysis"));
  expect(await response.json()).toEqual({ answer: good });
  expect(JSON.parse(String(upstream.mock.calls[1][1]?.body)).messages[0].content).toContain("exact Read-only checks");
});

test("requested read-only checks reject a change even when the checks are present", async () => {
  const upstream = jest.spyOn(global, "fetch").mockImplementation(async () => modelAnswer(
    "## Read-only checks\n1. Check request volume.\n\n## Conditional mitigation\nIf volume is high, restart the service."
  ));
  const response = await POST(question("The API slowed after noon. Give one read-only check. No mitigation.", "quick"));
  expect(upstream).toHaveBeenCalledTimes(2);
  expect((await response.json()).answer).not.toContain("restart the service");
});

test("a rollout answer cannot add a numeric trigger that the scenario never specified", async () => {
  const upstream = jest.spyOn(global, "fetch").mockImplementation(async () => modelAnswer(
    "## Rollback condition\nIf errors exceed 1000 requests, consider restoring the previous healthy revision."
  ));
  const response = await POST(question("A rollout may have increased retries. Give one rollback condition.", "analysis"));
  expect(upstream).toHaveBeenCalledTimes(2);
  expect((await response.json()).answer).not.toContain("1000 requests");
});

test("an illustrative numeric threshold in a production recommendation cannot bypass the reviewer", async () => {
  const upstream = jest.spyOn(global, "fetch").mockImplementation(async () => modelAnswer(
    "## Conditional mitigation\nIf compression overhead is confirmed, limit compression to payloads exceeding a selected threshold (e.g., 1MB)."
  ));
  const response = await POST(question("CPU rose after enabling compression. Give one mitigation if confirmed.", "analysis"));
  expect(upstream).toHaveBeenCalledTimes(2);
  expect((await response.json()).answer).not.toContain("1MB");
});
