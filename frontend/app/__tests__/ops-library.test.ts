/** @jest-environment node */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import catalog from "../lib/ops-library.json";
import { lookupOps } from "../lib/ops-library";
import { POST } from "../api/demo/chat/route";

test("all canonical single-topic questions return the requested answer locally", () => {
  const questions = new Set<string>();
  const replies = new Set<string>();
  for (const topic of catalog.topics) {
    for (const intent of Object.keys(catalog.prompts) as (keyof typeof catalog.prompts)[]) {
      const q = catalog.prompts[intent][0] + " " + topic.title + "?";
      questions.add(q);
      replies.add(topic[intent]);
      for (const mode of ["quick", "analysis"] as const) {
        const hit = lookupOps(q, mode);
        expect(hit?.intent).toBe(intent);
        expect(hit?.answer).toContain(topic[intent]);
      }
    }
  }
  expect(questions.size).toBe(1800);
  expect(replies.size).toBe(questions.size);
});

test("glossary, symptom aliases and extra evidence stay distinct", () => {
  for (const entry of catalog.concepts) {
    for (const term of entry.terms) {
      expect(lookupOps("What is " + term + "?", "quick")?.answer).toBe(entry.answer);
    }
  }
  expect(lookupOps("Why are my pods stuck in CrashLoopBackOff?", "quick")?.topic).toBe("Kubernetes CrashLoopBackOff");
  expect(lookupOps("What does a readiness probe do in one sentence?", "quick")?.answer).toMatch(/ready to serve traffic\.$/);
  expect(lookupOps("What is exponential backoff with 3 retries?", "analysis")).toBeUndefined();
  expect(lookupOps("Why are my pods not in CrashLoopBackOff?", "quick")).toBeUndefined();
});

test("both runtimes ship the same answers", () => {
  const file = resolve(__dirname, "../../../backend/app/core/ops-library.json");
  expect(JSON.parse(readFileSync(file, "utf8"))).toEqual(catalog);
});

test.each([
  "We did NOT see HTTP 503",
  "How do I fix HTTP 503 only on one replica?",
  "HTTP 503 and HTTP 429",
  "HTTP 5020",
  "Kafka consumer lag fell from 30 to 2",
  "How can I prevent duplicate orders without changing anything?",
  "Only JSON. DNS timeout",
  "My new container is NOT OOMKilled",
])("extra context must not turn into a simple answer: %s", text => {
  expect(lookupOps(text, "quick")).toBeUndefined();
});

test("the two local modes skip inference for a known problem and call Gemma on a miss", async () => {
  jest.replaceProperty(process, "env", {
    ...process.env, NEXT_PUBLIC_CHAT_ONLY:"true", CHAT_AUTH_REQUIRED:"false",
    LLM_PROVIDER:"ollama", LLM_MODEL:"gemma3:270m", LLM_PRIVATE_HTTP:"true",
    LLM_BASE_URL:"http://ollama:11434", LLM_MODEL_ONLY:"false", LLM_FAST_CHAT:"false",
  });
  const upstream = jest.spyOn(global, "fetch").mockImplementation(async () => Response.json({
    done: true, message: { content: "A regional failover redirects traffic to another region." },
  }));
  try {
    for (const response_mode of ["quick","analysis"]) {
      const ask = (query: string) => POST(new Request("http://localhost/api/demo/chat", {
        method:"POST", headers: {"Content-Type":"application/json"}, body: JSON.stringify({query,response_mode}),
      }));
      const hit = await (await ask("How to fix K8s CrashLoopBackOff?")).json();
      expect(hit.source).toBe("library");
      expect(hit.answer).toMatch(/exit codes/);
      for (const query of ["How do I distinguish K8s readiness probe failure from liveness probe failed?",
        "What should I include in a handoff for Kubernetes startup probe failure?"]) {
        const result = await (await ask(query)).json();
        expect(result.source).toBe("library");
        expect(result.answer).toBe(lookupOps(query, response_mode === "quick" ? "quick" : "analysis")?.answer);
      }
      expect(upstream).not.toHaveBeenCalled();
      await ask("Describe a regional failover for our analytics jobs.");
      expect(upstream).toHaveBeenCalledTimes(1);
      const body = JSON.parse(String(upstream.mock.calls[0][1]?.body));
      expect(body).toMatchObject({model:"gemma3:270m", options:{num_ctx:2048, num_thread:1}});
      upstream.mockClear();
    }
  } finally {
    jest.restoreAllMocks();
  }
});

test("every combined scenario returns the right evidence in each mode", () => {
  const pairs = new Set<string>();
  const topics = new Map(catalog.topics.map(t => [t.title, t]));
  function verify(query: string, intent: string, titles: string[], fields: string[]) {
    const quick = lookupOps(query, "quick"), analysis = lookupOps(query, "analysis");
    if (quick?.intent !== intent || analysis?.intent !== intent || quick.answer === analysis.answer)
      throw Error("Missing response or incorrect mode for " + query);
    for (const title of titles) {
      const topic = topics.get(title)!;
      for (const key of fields) {
        const evidence = topic[key as keyof typeof catalog.prompts];
        if (!quick.answer.includes(evidence) || !analysis.answer.includes(evidence)) throw Error(query);
      }
    }
  }
  for (const title of topics.keys()) {
    for (const task of catalog.singleTasks) {
      verify(task.prefixes[0] + " " + title + "?", task.intent, [title], task.fields);
    }
  }
  for (const {members} of catalog.groups) {
    for (const [i, left] of members.entries()) {
      for (const right of members.slice(i + 1)) {
        const key = [left, right].sort().join("|");
        if (pairs.has(key)) continue;
        pairs.add(key);
        for (const task of catalog.pairTasks) {
          verify(task.prefixes[0] + " " + left + task.join + right + "?", task.intent, [left, right], task.fields);
        }
      }
    }
  }
  expect(pairs.size).toBe(6561);
});

test.each([
  "Compare Redis evictions and Redis hot key only after a failover",
  "How to prevent Kafka consumer lag and Kafka partition skew without retries?",
  "Compare Redis evictions and Redis evictions",
  "Compare Redis evictions and Kubernetes startup probe failure",
  "What should I monitor during Kafka consumer lag above 300?",
])("keep extra information and unrelated pairs out of direct answers: %s", query => {
  expect(lookupOps(query, "analysis")).toBeUndefined();
});
