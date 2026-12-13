/** @jest-environment node */
import { streamIncident, ApiException } from "../lib/apis";
import Cookies from "js-cookie";

jest.mock("js-cookie", () => ({ get: jest.fn() }));
const mockFetch = jest.fn();

beforeEach(() => {
  jest.clearAllMocks();
  global.fetch = mockFetch;
  (Cookies.get as jest.Mock).mockReturnValue(undefined);
});

function responseWithChunks(...chunks: string[]) {
  const encoder = new TextEncoder();
  return new Response(new ReadableStream({
    start(controller) {
      chunks.forEach((chunk) => controller.enqueue(encoder.encode(chunk)));
      controller.close();
    },
  }), { headers: { "Content-Type": "text/event-stream; charset=utf-8" } });
}

test("sends incident text and uploads only in the body and authentication only in the header", async () => {
  (Cookies.get as jest.Mock).mockReturnValue("test-token");
  mockFetch.mockResolvedValue(responseWithChunks(
    ": ping\r\n\r\nevent: session\r\ndata: {\"session_id\":\"saved\"}\r",
    "\n\r\nevent: result\ndata: {\"data\":{\"natural_response\":\"done\"}}\n\n",
    "event: done\ndata: {\"session_id\":\"saved\"}\n\n",
  ));
  const onEvent = jest.fn();
  const onError = jest.fn();
  const completed = new Promise<string>((resolve) => {
    streamIncident("private incident", "saved", "uploaded text", ["orchestrator"],
      onEvent, resolve, onError, ["a,b.txt"], "quick");
  });

  expect(await completed).toBe("saved");
  const [url, request] = mockFetch.mock.calls[0];
  expect(new URL(url).search).toBe("");
  expect(request.method).toBe("POST");
  expect(request.headers.Authorization).toBe("Bearer test-token");
  expect(JSON.parse(request.body)).toEqual({
    query: "private incident",
    session_id: "saved",
    document_context: "uploaded text",
    document_filenames: ["a,b.txt"],
    enabled_agents: ["orchestrator"],
    response_mode: "quick",
  });
  expect(onEvent.mock.calls).toEqual([
    [{ event: "session", session_id: "saved", data: { session_id: "saved" } }],
    [{ event: "result", data: { natural_response: "done" } }],
  ]);
  expect(onError).not.toHaveBeenCalled();
});

test("reports an HTTP or stream failure instead of reconnecting", async () => {
  mockFetch.mockResolvedValueOnce(new Response(JSON.stringify({ detail: "Sign in" }), {
    status: 401, headers: { "Content-Type": "application/json" },
  })).mockResolvedValueOnce(responseWithChunks(
    "event: error_event\ndata: {\"detail\":\"timed out\",\"code\":\"ANALYSIS_TIMEOUT\"}\n\n",
  ));
  const run = () => new Promise<Error>((resolve) => {
    streamIncident("question", null, "", [], jest.fn(), jest.fn(), resolve);
  });
  await expect(run()).resolves.toMatchObject({ status: 401, message: "Sign in" });
  const streamError = await run();
  expect(streamError).toBeInstanceOf(ApiException);
  expect(streamError).toMatchObject({ body: { code: "ANALYSIS_TIMEOUT" } });
  expect(mockFetch).toHaveBeenCalledTimes(2);
});

test("treats a disconnected stream as incomplete", async () => {
  mockFetch.mockResolvedValue(responseWithChunks(": ping\n\n"));
  const error = await new Promise<Error>((resolve) => {
    streamIncident("question", null, "", [], jest.fn(), jest.fn(), resolve);
  });
  expect(error.message).toMatch(/closed before completion/);
});

test("cancel aborts the request without reporting an analysis error", async () => {
  const error = jest.fn();
  const done = jest.fn();
  mockFetch.mockImplementation((_url: string, { signal }: RequestInit) => (
    new Promise((_resolve, reject) => {
      signal?.addEventListener("abort", () => reject(signal.reason));
    })
  ));
  const stop = streamIncident("question", null, "", [], jest.fn(), done, error);
  stop();
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(mockFetch.mock.calls[0][1].signal.aborted).toBe(true);
  expect(done).not.toHaveBeenCalled();
  expect(error).not.toHaveBeenCalled();
});

test.each(["quick", "analysis"] as const)(
  "chat-only %s uses same-origin JSON without account, history, or upload data",
  async (mode) => {
    const env = jest.replaceProperty(process, "env", {
      ...process.env,
      NEXT_PUBLIC_CHAT_ONLY: "true",
    });
    try {
      (Cookies.get as jest.Mock).mockReturnValue("old-token");
      mockFetch.mockResolvedValue(Response.json({ answer: "Check upstream latency." }));
      const onEvent = jest.fn();
      await new Promise<void>((resolve, reject) => {
        streamIncident("Why is checkout slow?", "old-chat", "old-file", [],
          onEvent, () => resolve(), reject, ["old-file.txt"], mode);
      });

      const [url, request] = mockFetch.mock.calls[0];
      expect(url).toBe("/api/demo/chat");
      expect(request.credentials).toBe("omit");
      expect(request.headers.Authorization).toBeUndefined();
      expect(JSON.parse(request.body)).toEqual({ query: "Why is checkout slow?", response_mode: mode });
      expect(onEvent).toHaveBeenCalledWith(expect.objectContaining({
        event: "result",
        data: expect.objectContaining({ natural_response: "Check upstream latency.", response_mode: mode }),
      }));
    } finally {
      env.restore();
    }
  },
);


test.each([["quick", 5_000], ["analysis", 10_000]] as const)("fast %s uses its browser deadline", async (mode, limit) => {
  jest.useFakeTimers();
  const originalFetch = jest.spyOn(global, "fetch").mockImplementation((_url, init) => (
    new Promise((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal?.reason), { once: true }))
  ));
  try {
    const onError = jest.fn();
    streamIncident("test incident", null, "", [], jest.fn(), jest.fn(), onError, [], mode, false, false, true);
    await jest.advanceTimersByTimeAsync(limit - 1);
    expect(onError).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(1);
    expect(onError).toHaveBeenCalledWith(new Error("A verified reply was unavailable within the time limit."));
  } finally {
    originalFetch.mockRestore();
    jest.useRealTimers();
  }
});
