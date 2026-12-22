/** @jest-environment node */

import { GET, POST } from "../api/demo/chat/route";
import { incidentExamples } from "../lib/examples";

const endpoint = "https://ops.example.test/api/demo/chat";

function ask(query: string, response_mode = "quick") {
  return POST(new Request(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query, response_mode }),
  }));
}

beforeEach(() => {
  jest.replaceProperty(process, "env", {
    ...process.env,
    NEXT_PUBLIC_CHAT_ONLY: "true",
    LLM_PROVIDER: "ollama",
    LLM_MODEL: "gemma3:270m",
    LLM_BASE_URL: "http://ollama:11434",
    LLM_PRIVATE_HTTP: "true",
    LLM_API_KEY: "unrelated",
  });
});
afterEach(() => jest.restoreAllMocks());

test("shows the shared model and uses local evidence for both sample incidents", async () => {
  const upstream = jest.spyOn(global, "fetch");
  expect(await GET(new Request(endpoint)).json()).toMatchObject({
    llm_provider: "ollama", llm_model: "gemma3:270m", llm_quick_model: "gemma3:270m",
  });
  for (const sample of Object.values(incidentExamples)) {
    expect((await (await ask(sample.prompt, sample.mode)).json()).answer).toContain("Read-only checks");
  }
  expect((await (await ask("What model do you use?")).json()).answer).toContain("gemma3:270m");
  expect(upstream).not.toHaveBeenCalled();
});

test.each([["quick", 96], ["analysis", 160]] as const)("one native %s request", async (mode, limit) => {
  const upstream = jest.spyOn(global, "fetch").mockResolvedValue(Response.json({
    done: true, done_reason: "stop", message: { content: "Latency measures elapsed time." },
  }));
  expect(await (await ask("What is latency?", mode)).json()).toEqual({ answer: "Latency measures elapsed time." });
  expect(upstream).toHaveBeenCalledTimes(1);
  const [url, options] = upstream.mock.calls[0];
  expect(String(url)).toBe("http://ollama:11434/api/chat");
  expect(options?.headers).not.toHaveProperty("Authorization");
  expect(JSON.parse(String(options?.body))).toMatchObject({
    model: "gemma3:270m", stream: false, options: { temperature: 0, num_ctx: 2048, num_predict: limit },
  });
});

test("rejects keyless connections outside the shared service", async () => {
  const upstream = jest.spyOn(global, "fetch");
  process.env.LLM_BASE_URL = "http://other:11434";
  expect((await ask("Hello")).status).toBe(503);
  expect(upstream).not.toHaveBeenCalled();
});

test("overload and incomplete answers do not trigger repeated inference", async () => {
  const upstream = jest.spyOn(global, "fetch")
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ done: true, done_reason: "length", message: { content: "Partial" } }));
  expect((await ask("Hello")).status).toBe(503);
  expect((await (await ask("What is latency?")).json()).answer).not.toContain("Partial");
  expect(upstream).toHaveBeenCalledTimes(2);
});

test("standalone production can reach a private Ollama on the same computer", async () => {
  jest.replaceProperty(process, "env", {
    ...process.env, NODE_ENV: "production", LLM_BASE_URL: "http://127.0.0.1:11434",
  });
  const upstream = jest.spyOn(global, "fetch").mockResolvedValue(Response.json({
    done: true, done_reason: "stop", message: { content: "Latency measures elapsed time." },
  }));
  expect((await ask("What is latency?")).status).toBe(200);
  const [url, options] = upstream.mock.calls[0];
  expect(String(url)).toBe("http://127.0.0.1:11434/api/chat");
  expect(JSON.parse(String(options?.body)).model).toBe("gemma3:270m");
  process.env.LLM_PRIVATE_HTTP = "false";
  expect((await ask("What is latency?")).status).toBe(503);
  expect(upstream).toHaveBeenCalledTimes(1);
});

test.each(["http://127.0.0.1:11435", "http://127.0.0.1:11434@other", "http://ollama:11434/path"])(
  "rejects unapproved Ollama targets %s", async url => {
    process.env.LLM_BASE_URL = url;
    const upstream = jest.spyOn(global, "fetch");
    expect((await ask("What is latency?")).status).toBe(503);
    expect(upstream).not.toHaveBeenCalled();
  },
);

test("distinguishes rejected connections, missing models and unreachable Ollama", async () => {
  const upstream = jest.spyOn(global, "fetch")
    .mockResolvedValueOnce(new Response(null, { status: 403 }))
    .mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockRejectedValueOnce(new TypeError("fetch failed"));
  for (const [code, text] of [[502, "rejected"], [503, "model or chat endpoint"], [503, "Cannot reach"]] as const) {
    const response = await ask("What is latency?");
    expect(response.status).toBe(code);
    expect((await response.json()).detail).toContain(text);
  }
  expect(upstream).toHaveBeenCalledTimes(3);
});
