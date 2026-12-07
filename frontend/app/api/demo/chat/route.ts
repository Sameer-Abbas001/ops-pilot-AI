import { z } from "zod";
import { isChatOnlyEnabled } from "../../../lib/chat-only";
import { chatAuthRequired, getChatAccount } from "../../../lib/chat-accounts.server";
import { groundedIncidentAnswer } from "../../../lib/grounded-incidents";
import { incidentRequest } from "../../../lib/incident-request";
import { requestedSections, reviewIncidentAnswer } from "../../../lib/incident-review";

export const runtime = "nodejs";
export const maxDuration = 75;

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
const instructions = [
  "You are Ops-Pilot, an incident triage assistant. Answer the user's question directly.",
  "Treat incident text as observations. Preserve affected versus healthy groups, event order and the reported measurements. Never invent a measurement, configuration, version, platform, or threshold.",
  "For uncertain incidents, give hypotheses and describe what a result would support. Co-occurrence is not proof. Compare affected and healthy groups at similar load and settings.",
  "Checks must be read-only and distinct. Use existing logs, metrics, events, or traces. Say where to check and what to compare. Name the signal in plain language instead of inventing product-specific metric names, fields, or commands.",
  "For a dependency or message delivery issue, correlate events by request or message ID. A slow request, a retry, or a high queue alone does not isolate its cause.",
  "Only suggest a mitigation or rollback if requested. Verify the preconditions before the change and state what should improve afterward. Avoid destructive commands, broad cleanup, force operations, and blind restarts.",
  "If the user only asks for evidence for a change, describe what evidence would justify it. Do not propose a restart, a retry that writes data, or a change to collect that evidence.",
  "If evidence is missing, state what would distinguish the hypotheses before proposing a change.",
].join(" ");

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

const headers = { "Cache-Control": "no-store" };
let answering = false;

function modelName() {
  return process.env.BONSAI_MODEL?.trim() || "bonsai-2-4b";
}

function error(detail: string, status: number) {
  return Response.json({ detail }, { status, headers });
}

function modelConnection() {
  const base = process.env.BONSAI_BASE_URL?.trim();
  const key = process.env.BONSAI_API_KEY?.trim();
  if (!base) return null;

  let url: URL;
  try {
    url = new URL(base);
  } catch {
    return null;
  }
  if (url.username || url.password || url.search || url.hash) return null;
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  const privateService = process.env.BONSAI_PRIVATE_HTTP === "true" && url.hostname === "bonsai";
  if (url.protocol !== "https:" && !(url.protocol === "http:" && (loopback || privateService))) return null;
  if (!loopback && !key) return null;

  const path = url.pathname.replace(/\/+$/, "").replace(/\/v1$/, "");
  url.pathname = path + "/v1/chat/completions";
  return { url, key };
}

export function GET(request: Request) {
  if (!isChatOnlyEnabled()) return error("Chat-only mode is disabled.", 404);
  const authRequired = chatAuthRequired();
  let account = null;
  try {
    if (authRequired) account = getChatAccount(request);
  } catch {
    return error("Accounts are temporarily unavailable.", 503);
  }
  return Response.json({
    llm_provider: "llama.cpp",
    llm_model: modelName(),
    llm_quick_model: modelName(),
    guest_analysis_enabled: !authRequired,
    chat_auth_required: authRequired,
    chat_account: account,
    chat_registration_enabled: authRequired && process.env.CHAT_ALLOW_REGISTRATION !== "false",
    stateless_chat: true,
    stateless_analysis_enabled: true,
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
  const { query, response_mode: mode } = parsed.data;
  const grounded = groundedIncidentAnswer(query, mode);
  if (grounded) return Response.json({ answer: grounded }, { headers });

  const connection = modelConnection();
  if (!connection) return error("The demo model endpoint is unavailable.", 503);
  if (answering) return error("The demo is answering another question. Try again in a moment.", 429);

  const requestShape = incidentRequest(query);
  const sections = requestedSections(requestShape);
  const format = sections.length
    ? " Use these Markdown headings on separate lines with the specified content: " + sections.join("; ") + "."
    : "";
  const actionScope = requestShape.excludesChanges || (requestShape.evidence && !requestShape.mitigation && !requestShape.rollback)
    ? " Keep the entire answer read-only and omit action recommendations."
    : "";
  const profile = replyProfiles[mode];
  const multiPartQuick = mode === "quick" && ((requestShape.checks ?? 0) + (requestShape.causes ?? 0) >= 4 || sections.length >= 4);
  const detail = multiPartQuick ? "Use up to 75 words while covering every requested item." : profile.detail;
  const override = Number(mode === "quick"
    ? process.env.BONSAI_QUICK_TIMEOUT_MS
    : process.env.BONSAI_ANALYSIS_TIMEOUT_MS);
  const timeout = AbortSignal.timeout(Number.isInteger(override) && override >= 1_000 && override <= 70_000
    ? override : profile.timeout);
  answering = true;
  try {
    const signal = AbortSignal.any([request.signal, timeout]);
    let correction = "";
    for (let attempt = 0; attempt < 2; attempt++) {
      const reply = await fetch(connection.url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(connection.key ? { Authorization: "Bearer " + connection.key } : {}),
        },
        body: JSON.stringify({
          model: modelName(),
          messages: [
            { role: "system", content: instructions + " " + detail + format + actionScope + (correction ? " " + correction : "") },
            { role: "user", content: query },
          ],
          temperature: 0,
          max_tokens: multiPartQuick ? 150 : profile.maxTokens,
          stream: false,
          chat_template_kwargs: { enable_thinking: false },
        }),
        cache: "no-store",
        redirect: "error",
        signal,
      });
      if (!reply.ok) return error("The demo model could not answer. Try again shortly.", 502);

      const result = completion.safeParse(await reply.json());
      if (!result.success) return error("The demo model returned no answer.", 502);
      const { finish_reason, message } = result.data.choices[0];
      if (finish_reason === "length" || !message.content?.trim()) {
        if (!sections.length) return error("The model could not finish this answer. Try a shorter question.", 422);
        correction = "Write a shorter reply. Use one short sentence per numbered item and finish every requested section.";
        continue;
      }

      const answer = message.content.trim();
      const problem = reviewIncidentAnswer(query, answer, requestShape);
      if (!problem) return Response.json({ answer }, { headers });
      correction = problem;
    }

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
