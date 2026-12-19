import { pipelineVersion, redact, reviewSynthesis } from "../../../lib/incident-evidence";
import { incidentReport } from "../../../lib/incident-report";
import { calculatedAnswer } from "../../../lib/ops-calculations";
import { reviewedDiagnostic, safetyAdvice, signalInterpretation } from "../../../lib/ops-guidance";
import { qwenPrompt, qwenReply } from "../../../lib/qwen";
import { z } from "zod";
import packageMetadata from "../../../../package.json";
import { isChatOnlyEnabled } from "../../../lib/chat-only";
import { chatAuthRequired, getChatAccount } from "../../../lib/chat-accounts.server";
import { groundedIncidentAnswer } from "../../../lib/grounded-incidents";
import { incidentRequest } from "../../../lib/incident-request";
import { requestedSections, reviewIncidentAnswer } from "../../../lib/incident-review";

export const runtime = "nodejs";
export const maxDuration = 180;

const input = z.object({
  query: z.string().trim().min(1).max(4000),
  response_mode: z.enum(["quick", "analysis"]).default("quick"),
});
const completion = z.object({
  choices: z.array(z.object({
    finish_reason: z.string().nullable().optional(),
    message: z.object({ content: z.string().nullable() }),
  })).min(1),
});
const ollamaCompletion = z.object({
  done: z.literal(true),
  done_reason: z.string().optional(),
  message: z.object({ content: z.string() }),
});
const sharedModel = "qwen3:1.7b";

function sharedOllama() {
  return process.env.LLM_PROVIDER === "ollama";
}
const instructions = [
  "You are Ops-Pilot, an incident triage assistant. Answer the user's question directly.",
  "Treat incident text as observations. Preserve affected versus healthy groups, event order and the reported measurements. Never invent a measurement, configuration, version, platform, or threshold.",
  "For uncertain incidents, give hypotheses and describe what a result would support. Co-occurrence is not proof. Compare affected and healthy groups at similar load and settings.",
  "Checks must be read-only and distinct. Use existing logs, metrics, events, or traces. Say where to check and what to compare. Name the signal in plain language instead of inventing product-specific metric names, fields, or commands.",
  "When asked for multiple causes, give distinct mechanisms. Tie each read-only check to a mechanism and state what outcome would support it. Treat causes as possibilities and preserve every measurement the user reported.",
  "Only suggest a mitigation or rollback if requested. Verify the preconditions before the change and state what should improve afterward. Avoid destructive commands, broad cleanup, force operations, and blind restarts.",
  "If the user only asks for evidence for a change, describe what evidence would justify it. Do not propose a restart, a retry that writes data, or a change to collect that evidence.",
  "If evidence is missing, state what would distinguish the hypotheses before proposing a change.",
  "If the user shares a proposed answer or check, give brief feedback on what it would show. Refine it using existing evidence and avoid inventing examples of endpoints or telemetry.",
].join(" ");

const projectIdentityQuestion = /\bwho\s+(?:is|was)\s+(?:sameer\b|(?:your|ops[- ]pilot'?s)\s+(?:developer|creator|author)\b|the\s+(?:developer|creator|author)\b(?:\s+of\s+(?:ops[- ]pilot|this\s+(?:app|project|assistant))\b|(?=\s*[?.!]*$)))|\bwho\s+(?:made|built|created|developed|trained)\s+(?:you\b|ops[- ]pilot\b|(?:your|the|this)\s+(?:(?:underlying|base|foundation|language)\s+)*(?:model|app|assistant)\b)|\bwho\s+are\s+you\b|\bwhat\s+model\s+(?:are\s+you|(?:do|does)\s+(?:you|ops[- ]pilot)\s+use)\b/i;

const replyProfiles = {
  quick: {
    timeout: 8_000,
    maxTokens: 96,
    detail: "Keep the answer to at most 45 words.",
  },
  analysis: {
    timeout: 24_000,
    maxTokens: 256,
    detail: [
      "Use up to 120 words. For a reported incident, use short Markdown sections.",
      "State a leading hypothesis and which reported facts support it.",
      "If asked for two causes, give two distinct mechanisms. Separate app processing and queueing from dependency wait.",
      "Explain what would distinguish the causes and which measurements are missing.",
      "Explain what each recommended check would confirm or rule out.",
      "For a general question, define the terms directly and give at most one short example if useful. Keep observed rates separate from capacity and avoid claims about causation without evidence.",
    ].join(" "),
  },
};

const thinkingProfiles = {
  quick: {
    timeout: 75_000,
    maxTokens: 224,
    detail: "Use up to 90 words for an incident. Cover each requested item in one short sentence. Explain supporting evidence under the checks, and respect any shorter limit the user supplies.",
  },
  analysis: {
    timeout: 165_000,
    maxTokens: 448,
    detail: [
      "Use up to 180 words. Respect any shorter limit the user supplies.",
      "Tie the leading explanation to reported facts. State which evidence is missing.",
      "For each check, name the observation that would distinguish the competing explanations.",
      "Answer general questions directly without forcing an incident format.",
    ].join(" "),
  },
};

const lfm3Profiles = {
  ...thinkingProfiles,
  quick: {
    timeout: 95_000,
    maxTokens: 320,
    detail: "Use up to 90 words for an incident. Give each requested item one short sentence. Pair the checks with the causes in order and put distinguishing evidence inside those checks. Stop after the last requested section.",
  },
};

const headers = { "Cache-Control": "no-store" };
let answering = false;

function modelName() {
  const model = process.env.LLM_MODEL?.trim();
  if (sharedOllama()) return model || sharedModel;
  if (process.env.LLM_BASE_URL?.trim()) return model || "lfm3:1.7b-q4_K_M";
  return process.env.BONSAI_MODEL?.trim() || "bonsai-2-4b";
}

function error(detail: string, status: number) {
  return Response.json({ detail }, { status, headers });
}

function modelConnection() {
  const llmBase = process.env.LLM_BASE_URL?.trim();
  if (sharedOllama()) {
    const development = process.env.NODE_ENV === "development" && llmBase === "http://127.0.0.1:11434";
    if (![sharedModel, "gemma3:270m"].includes(modelName()) || process.env.LLM_PRIVATE_HTTP !== "true"
      || (!development && llmBase !== "http://ollama:11434")) return null;
    return { url: new URL("/api/chat", llmBase), key: undefined };
  }
  const base = llmBase || process.env.BONSAI_BASE_URL?.trim();
  const key = (llmBase ? process.env.LLM_API_KEY : process.env.BONSAI_API_KEY)?.trim();
  if (!base) return null;

  let url: URL;
  try {
    url = new URL(base);
  } catch {
    return null;
  }
  if (url.username || url.password || url.search || url.hash) return null;
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  const privateService = llmBase
    ? process.env.LLM_PRIVATE_HTTP === "true" && url.hostname === "model"
    : process.env.BONSAI_PRIVATE_HTTP === "true" && url.hostname === "bonsai";
  if (url.protocol !== "https:" && !(url.protocol === "http:" && (loopback || privateService))) return null;
  if (!loopback && !key) return null;

  const path = url.pathname.replace(/\/+$/, "").replace(/\/v1$/, "");
  url.pathname = path + "/v1/chat/completions";
  return { url, key };
}

export function GET(request: Request) {
  if (!isChatOnlyEnabled()) return error("Chat-only mode is disabled.", 404);
  const modelOnly = process.env.LLM_MODEL_ONLY === "true";
  const authRequired = chatAuthRequired();
  let account = null;
  try {
    if (authRequired) account = getChatAccount(request);
  } catch {
    return error("Accounts are temporarily unavailable.", 503);
  }
  return Response.json({
    incident_pipeline: pipelineVersion,
    llm_provider: sharedOllama() ? "ollama" : "llama.cpp",
    llm_model: modelName(),
    llm_quick_model: modelName(),
    guest_analysis_enabled: !authRequired,
    chat_auth_required: authRequired,
    chat_account: account,
    chat_registration_enabled: authRequired && process.env.CHAT_ALLOW_REGISTRATION !== "false",
    stateless_chat: true,
    stateless_analysis_enabled: true,
    fast_chat: !modelOnly && process.env.LLM_FAST_CHAT === "true",
    model_only: modelOnly,
    runtime_integration_settings: false,
    github_token_set: false,
    terraform_token_set: false,
  }, { headers });
}

export async function POST(request: Request) {
  if (!isChatOnlyEnabled()) return error("Chat-only mode is disabled.", 404);
  try {
    if (chatAuthRequired() && !getChatAccount(request)) return error("Sign in to use the chat.", 401);
  } catch {
    return error("Accounts are temporarily unavailable.", 503);
  }
  if (!request.headers.get("Content-Type")?.startsWith("application/json")) {
    return error("Send the question as JSON.", 415);
  }
  if (Number(request.headers.get("Content-Length")) > 25_000) {
    return error("Send a shorter question.", 413);
  }

  const parsed = input.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return error("Enter a question with up to 4,000 characters and select a valid response mode.", 400);
  const { response_mode: mode } = parsed.data;
  const query = redact(parsed.data.query);
  const draft = incidentReport(query, mode === "analysis");
  const useModel = sharedOllama() && modelName() === sharedModel && process.env.LLM_FAST_CHAT !== "true";
  if (draft && (!useModel || !draft.report)) {
    return Response.json({answer:draft.answer, report:draft.report, source:"evidence-only"}, {headers});
  }
  const safety = safetyAdvice(query);
  if (!draft && safety) return Response.json({ answer:safety }, { headers });
  const modelOnly = process.env.LLM_MODEL_ONLY === "true";
  if (!modelOnly && !draft) {
    const grounded = calculatedAnswer(query) ?? groundedIncidentAnswer(query, mode) ?? signalInterpretation(query);
    if (grounded) return Response.json({ answer: grounded }, { headers });
    if (process.env.LLM_FAST_CHAT === "true") {
      return Response.json({
        answer: "I don’t have a verified answer for this question. For an incident, share the exact error, when it started, and what differs between affected and healthy requests.",
      }, { headers });
    }
  }

  const connection = modelConnection();
  if (!connection) return error("The demo model endpoint is unavailable.", 503);
  const ollama = sharedOllama();
  const qwen = ollama && modelName() === sharedModel;
  if (ollama && projectIdentityQuestion.test(query)) {
    return Response.json({
      answer: `Ops-Pilot is an incident triage assistant built by ${packageMetadata.author.name}. It uses ${qwen ? "Qwen3 1.7B" : "Google Gemma 3"} (${modelName()}) through Ollama.`,
    }, { headers });
  }
  if (answering) return error("The demo is answering another question. Try again in a moment.", 429);

  let evidenceGuidance = "";
  if (/\b(?:duplicat\w*|redeliver\w*)\b/i.test(query) && /\b(?:messages?|queue|publish\w*|orders?|events?)\b/i.test(query)) {
    evidenceGuidance = " Trace one event across producer and broker logs. One successful publish followed by repeated delivery of the same message ID supports redelivery. Multiple successful publishes for the event support double-publishing, even if the message IDs differ.";
  } else if (/\b(?:rolling|rollout|deploy\w*)\b/i.test(query) && /\b(?:503|readiness|terminat\w*|shutdown)\b/i.test(query)) {
    evidenceGuidance = " Correlate each 503's request timestamp and upstream pod identity from ingress or load balancer logs with pod lifecycle events. Separate old pods that were terminating from new pods that were not Ready at that time. Use plain signal names.";
  }
  const requestShape = incidentRequest(query);
  const sections = requestedSections(requestShape);
  const format = sections.length
    ? " Use these Markdown headings on separate lines with the specified content: " + sections.join("; ") + "."
    : "";
  const asksForChecks = Boolean(requestShape.checks || requestShape.checksPerCause);
  const comparison = asksForChecks
    ? " Match the same affected ID across existing sources at the time of the symptom. State the result that would favor each explanation in its numbered check. For stale data, compare the actual values at adjacent layers and what was served. For delays, compare the time spent between adjacent processing steps for the same job."
    : "";
  if (asksForChecks && /\bcach(?:e\w*|ing)\b/i.test(query) && /\b(?:replica\w*|materialized)\b/i.test(query)) {
    evidenceGuidance += " Compare the actual values for the same record at the time of the stale response. Propagation lag means the primary source has the new value and the backing copy is old. A stale cache means the backing copy is already current and the request trace shows the cache served the old value.";
  } else if (asksForChecks && /\b(?:worker\w*|queue\w*|enqueue\w*)\b/i.test(query)) {
    evidenceGuidance += " Use the same job ID. A longer due-to-enqueue gap supports late scheduling, a longer enqueue-to-start gap supports worker wait, and a longer start-to-finish gap supports slow execution. Use only intervals relevant to the requested explanations.";
  }
  const actionScope = requestShape.excludesChanges
    || ((asksForChecks || requestShape.evidence) && !requestShape.mitigation && !requestShape.rollback)
    ? " Keep the entire answer read-only and omit action recommendations."
    : "";
  const model = modelName();
  const gemma = /^(?:google\/)?gemma-4-/i.test(model);
  const lfm3 = /^(?:liquidai\/)?lfm3(?:[:/-]|$)/i.test(model);
  const supportsThinking = gemma || lfm3;
  const identity = projectIdentityQuestion.test(query)
    ? `Public project facts: Ops-Pilot was developed by ${packageMetadata.author.name}. ${packageMetadata.author.name} built the application and integrated and tuned its model setup. Keep the answer to the known project role.`
      + (lfm3 && /\b(?:model|lfm3|liquid ai)\b/i.test(query) ? " Base foundation model: LFM3 from Liquid AI." : "")
    : "";
  const profiles = qwen ? thinkingProfiles : lfm3 ? lfm3Profiles : supportsThinking ? thinkingProfiles : replyProfiles;
  const profile = profiles[mode];
  const multiPartQuick = !supportsThinking && mode === "quick"
    && ((requestShape.checks ?? 0) + (requestShape.causes ?? 0) >= 4 || sections.length >= 4);
  const detail = multiPartQuick ? "Use up to 75 words while covering every requested item." : profile.detail;
  const compactPrompt = qwen ? qwenPrompt(query, mode === "analysis") + evidenceGuidance + format + actionScope : [
    "You are Ops-Pilot. Answer directly. Use only reported facts. Label possible causes as hypotheses.",
    "Compare existing logs, metrics or traces. Never invent numbers, tools or outcomes. Ask for missing evidence.",
    mode === "quick" ? "Use short sentences, up to 40 words." : "Explain what each check would establish in up to 85 words total.",
    requestShape.mitigation || requestShape.rollback
      ? "Only propose a reversible change if the evidence confirms it." : "Read-only advice. No commands or changes.",
    evidenceGuidance, format,
  ].join(" ");
  const legacyTimeout = mode === "quick"
    ? process.env.BONSAI_QUICK_TIMEOUT_MS
    : process.env.BONSAI_ANALYSIS_TIMEOUT_MS;
  const modelTimeout = mode === "quick" ? process.env.LLM_QUICK_TIMEOUT_MS : process.env.LLM_ANALYSIS_TIMEOUT_MS;
  const override = Number(process.env.LLM_BASE_URL?.trim() ? modelTimeout : legacyTimeout);
  const timeoutMs = Number.isInteger(override) && override >= 1_000 && override <= 175_000
    ? override : profile.timeout;
  if (qwen && draft?.report && draft.evidence) {
    const evidence = draft.evidence;
    const deadline = AbortSignal.timeout(timeoutMs);
    const trace = { pipeline: pipelineVersion, model, inputChars: evidence.query.length, facts: evidence.facts.length,
      outline: evidence.outline, mechanisms: evidence.links.map(l=>l.id), attempts: 0, fields: [] as string[], reason: "" };
    answering = true;
    try {
      for (let attempt = 0; attempt < 2; attempt++) {
        trace.attempts++;
        const reply = await fetch(connection.url, {
          method: "POST", cache:"no-store", redirect:"error", headers: {"Content-Type":"application/json"},
          signal: AbortSignal.any([request.signal,deadline]),
          body: JSON.stringify({
            model, stream:false, think:false, keep_alive:"2m", format:evidence.schema,
            messages:[
              {role:"system",content:evidence.system + (attempt ? " Reply briefly. Give a conditional mechanism. Do not include numbers." : "")},
              {role:"user",content:evidence.modelInput},
            ],
            options:{num_ctx: evidence.query.length > 2300 ? 6144 : 4096, num_predict: mode==="analysis" ? 520 : 390,
              temperature:0.1, seed:42+attempt},
          }),
        });
        if (!reply.ok) { trace.reason = "upstream-" + reply.status; break; }
        const result = ollamaCompletion.safeParse(await reply.json());
        if (!result.success || result.data.done_reason === "length") { trace.reason = "incomplete"; continue; }
        const synthesis = reviewSynthesis(result.data.message.content,evidence);
        trace.fields = Object.keys(synthesis);
        if (!synthesis.lead && !synthesis.chain && !synthesis.check) { trace.reason = "unverified"; continue; }
        const completed = incidentReport(query,mode==="analysis",synthesis);
        if (!completed?.report) { trace.reason = "invalid-report"; continue; }
        trace.reason = "accepted";
        return Response.json({answer:completed.answer,report:completed.report,source:"qwen+evidence",trace},{headers});
      }
    } catch {
      trace.reason = deadline.aborted ? "timeout" : "unavailable";
    } finally {
      answering = false;
    }
    const notice = "Model analysis unavailable or unverified. The following is a preliminary evidence review only.";
    const report = {...draft.report, incident_summary: notice + " " + draft.report.incident_summary};
    return Response.json({source:"evidence-only", trace, report, answer: /\bjson\b/i.test(query) ? JSON.stringify(report) : notice + "\n\n" + draft.answer},{headers});
  }
  const timeout = AbortSignal.timeout(timeoutMs);
  answering = true;
  try {
    const signal = AbortSignal.any([request.signal, timeout]);
    let correction = "";
    for (let attempt = 0; attempt < (ollama && !qwen ? 1 : 2); attempt++) {
      const think = qwen && mode === "analysis" && attempt === 0;
      // Reserve time for a concise retry if thinking consumes the answer budget.
      const reasoningDeadline = think ? AbortSignal.timeout(Math.floor(timeoutMs * 0.65)) : undefined;
      let reply: Response;
      let ollamaData: unknown;
      try {
        reply = await fetch(connection.url, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(connection.key ? { Authorization: "Bearer " + connection.key } : {}),
          },
          body: JSON.stringify(ollama ? {
            model,
            messages: [
              { role: "system", content: compactPrompt + (correction ? " " + correction : "") },
              { role: "user", content: query },
            ],
            ...(qwen ? { think, keep_alive: "2m" } : {}),
            options: qwen ? {
              num_ctx: 3072, num_predict: think ? 768 : mode === "analysis" || attempt ? 352 : 240,
              temperature: think ? 0.6 : 0.3, top_p: think ? 0.95 : 0.8, top_k: 20,
            } : {
              num_ctx: 2048, temperature: 0,
              num_predict: mode === "analysis" ? 160 : multiPartQuick ? 128 : 96,
            },
            stream: false,
          } : {
            model,
            messages: [
              { role: "system", content: (identity || instructions + evidenceGuidance + " " + detail + format + comparison + actionScope) + (correction ? " " + correction : "") },
              { role: "user", content: identity
                ? "Using the public Ops-Pilot project facts, briefly answer this question about this app: " + query
                : query },
            ],
            temperature: lfm3 ? 0.1 : gemma && mode === "analysis" ? 0.4 : 0,
            max_tokens: multiPartQuick ? 150 : profile.maxTokens,
            stream: false,
            chat_template_kwargs: { enable_thinking: supportsThinking && mode === "analysis" },
          }),
          cache: "no-store",
          redirect: "error",
          signal: reasoningDeadline ? AbortSignal.any([signal, reasoningDeadline]) : signal,
        });
        if (ollama && reply.ok) ollamaData = await reply.json();
      } catch (cause) {
        if (reasoningDeadline?.aborted && !signal.aborted) {
          correction = "Give a concise final answer now.";
          continue;
        }
        throw cause;
      }
      if (ollama && [429, 503].includes(reply.status)) {
        return error("The shared model is busy. Please try again shortly.", 503);
      }
      if (!reply.ok) return error("The demo model could not answer. Try again shortly.", 502);

      if (ollama) {
        const result = ollamaCompletion.safeParse(ollamaData);
        if (!result.success) return error("The shared model returned an incomplete response.", 502);
        const content = result.data.message.content;
        const answer = qwen ? qwenReply(content, query) : content.trim();
        const warning = safetyAdvice(query, answer);
        if (warning) return Response.json({ answer: warning }, { headers });
        const problem = result.data.done_reason === "length" || !answer
          ? "Give a shorter, complete answer. Do not acknowledge the request."
          : reviewIncidentAnswer(query, answer, requestShape);
        if (!problem) return Response.json({ answer: qwen ? reviewedDiagnostic(query, answer, !!sections.length) : answer }, { headers });
        correction = problem;
        continue;
      }

      const result = completion.safeParse(await reply.json());
      if (!result.success) return error("The demo model returned no answer.", 502);
      const { finish_reason, message } = result.data.choices[0];
      if (finish_reason === "length" || !message.content?.trim()) {
        if (!sections.length) return error("The model could not finish this answer. Try a shorter question.", 422);
        correction = "Write a shorter reply. Use one short sentence per numbered item and finish every requested section.";
        continue;
      }

      const answer = message.content.trim();
      const warning = safetyAdvice(query, answer);
      if (warning) return Response.json({ answer: warning }, { headers });
      const problem = reviewIncidentAnswer(query, answer, requestShape);
      if (!problem) return Response.json({ answer }, { headers });
      correction = problem;
    }

    if (modelOnly) return error("The model could not produce a complete reply. Try asking for one check at a time.", 502);
    return Response.json({
      answer: "I couldn't verify a complete reply for this incident. Share the affected and healthy groups, the exact error, and the timing or measurements available before choosing a change.",
    }, { headers });
  } catch {
    if (timeout.aborted) return error("The model timed out. Try again once it is ready.", 504);
    return error("The demo model could not answer. Try again shortly.", 502);
  } finally {
    answering = false;
  }
}
