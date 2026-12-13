import Cookies from "js-cookie";
import { z } from "zod";
import { chatOnlyPath, isChatOnlyEnabled } from "./chat-only";

const API = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000";

export interface RuntimeSettings {
  llm_provider: "ollama" | "llama.cpp";
  llm_model: string;
  llm_quick_model?: string;
  runtime_integration_settings: boolean;
  guest_analysis_enabled?: boolean;
  stateless_chat?: boolean;
  stateless_analysis_enabled?: boolean;
  fast_chat?: boolean;
  model_only?: boolean;
  analysis_timeout_seconds?: number;
  chat_auth_required?: boolean;
  chat_account?: { email: string } | null;
  chat_registration_enabled?: boolean;
  github_token_set: boolean;
  terraform_token_set: boolean;
}

export async function getRuntimeSettings(): Promise<RuntimeSettings> {
  return handleResponse<RuntimeSettings>(
    await fetch(isChatOnlyEnabled() ? chatOnlyPath : API + "/api/v1/settings/"),
  );
}

export function getAccessToken(): string | undefined {
  return Cookies.get("access_token");
}

export function setTokens(access: string, refresh: string): void {
  const opts = {
    sameSite: "strict" as const,
    secure: process.env.NODE_ENV === "production",
  };
  Cookies.set("access_token", access, opts);
  Cookies.set("refresh_token", refresh, opts);
}

export function clearTokens(): void {
  Cookies.remove("access_token");
  Cookies.remove("refresh_token");
}

function authHeaders(): Record<string, string> {
  const token = getAccessToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export interface ApiError {
  detail: string;
  trace_id?: string;
  path?: string;
  code?: string;
}

export class ApiException extends Error {
  status: number;
  body: ApiError;

  constructor(status: number, body: ApiError) {
    super(body.detail);
    this.status = status;
    this.body = body;
    this.name = "ApiException";
  }
}

async function handleResponse<T>(res: Response): Promise<T> {
  if (res.ok) return res.json() as Promise<T>;

  let body: ApiError;
  try {
    body = await res.json();
  } catch {
    body = { detail: res.statusText };
  }

  throw new ApiException(res.status, body);
}

export interface ContactDraft {
  name: string;
  email: string;
  topic: string;
  message: string;
}

export async function sendContact(draft: ContactDraft): Promise<void> {
  const response = await fetch(`${API}/api/v1/contact`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(draft),
    signal: AbortSignal.timeout(20_000),
  });
  const result = await handleResponse<{ sent: boolean }>(response);
  if (result.sent !== true) throw new Error("The server did not confirm delivery.");
}

const RegisterSchema = z.object({
  email: z.string().email(),
  username: z
    .string()
    .min(3)
    .max(64)
    .regex(/^[a-zA-Z0-9_-]+$/),
  password: z.string().min(8),
});

const LoginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export interface TokenResponse {
  access_token: string;
  refresh_token: string;
  token_type: string;
}

export interface UserPublic {
  id: string;
  email: string;
  username: string;
  is_active: boolean;
  is_verified: boolean;
}

export interface ChatSession {
  id: string;
  title?: string;
  created_at: string;
}

export interface WebCitation {
  title: string;
  url: string;
  snippet?: string;
}

export interface StreamEvent {
  event: string;
  agent?: string;
  step?: string;
  data?: Record<string, unknown> | string | null;
  status?: string;
}

export interface ConvertedDocument {
  filename: string;
  markdown: string;
  chunks: number;
  characters: number;
  mime_type?: string;
}

export interface DocumentConversionResponse {
  documents: ConvertedDocument[];
  combined_markdown: string;
}

export async function register(
  email: string,
  username: string,
  password: string,
): Promise<UserPublic> {
  const body = RegisterSchema.parse({ email, username, password });
  const res = await fetch(`${API}/api/v1/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return handleResponse<UserPublic>(res);
}

export async function login(
  email: string,
  password: string,
): Promise<TokenResponse> {
  const body = LoginSchema.parse({ email, password });
  const res = await fetch(`${API}/api/v1/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const tokens = await handleResponse<TokenResponse>(res);
  setTokens(tokens.access_token, tokens.refresh_token);
  return tokens;
}

export async function refreshTokens(): Promise<TokenResponse> {
  const refreshToken = Cookies.get("refresh_token");
  if (!refreshToken)
    throw new ApiException(401, { detail: "No refresh token" });

  const res = await fetch(`${API}/api/v1/auth/refresh`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ refresh_token: refreshToken }),
  });

  const tokens = await handleResponse<TokenResponse>(res);
  setTokens(tokens.access_token, tokens.refresh_token);
  return tokens;
}

export async function getMe(): Promise<UserPublic> {
  const res = await fetch(`${API}/api/v1/auth/me`, {
    headers: { "Content-Type": "application/json", ...authHeaders() },
  });
  return handleResponse<UserPublic>(res);
}

export async function logout(): Promise<void> {
  clearTokens();
}

export async function createChat(title?: string): Promise<ChatSession> {
  const res = await fetch(`${API}/api/v1/chat/`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authHeaders() },
    body: JSON.stringify({ title }),
  });
  return handleResponse<ChatSession>(res);
}

export async function listChats(): Promise<ChatSession[]> {
  const res = await fetch(`${API}/api/v1/chat/`, { headers: authHeaders() });
  if (!res.ok) return [];
  return res.json();
}

export async function getChatMessages(sessionId: string): Promise<{ role: string; content: string }[]> {
  const response = await fetch(API + "/api/v1/chat/" + encodeURIComponent(sessionId) + "/messages", {
    headers: authHeaders(),
    cache: "no-store",
  });
  return handleResponse(response);
}

export async function deleteChat(sessionId: string): Promise<void> {
  const response = await fetch(API + "/api/v1/chat/" + encodeURIComponent(sessionId), {
    method: "DELETE",
    headers: authHeaders(),
  });
  if (!response.ok) await handleResponse(response);
}

export async function uploadDocuments(
  files: File[],
): Promise<DocumentConversionResponse> {
  const form = new FormData();
  files.forEach((file) => form.append("files", file));

  const res = await fetch(`${API}/api/v1/documents/convert`, {
    method: "POST",
    headers: authHeaders(),
    body: form,
  });

  return handleResponse<DocumentConversionResponse>(res);
}

export type ChatResponseMode = "quick" | "analysis";
export const fastChatTimeoutMs = { quick: 5_000, analysis: 10_000 } as const;

export async function askDemoQuestion(
  query: string,
  responseMode: ChatResponseMode,
  includeChatSession: boolean,
  signal: AbortSignal,
) {
  const response = await fetch(chatOnlyPath, {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    credentials: includeChatSession ? "same-origin" : "omit",
    cache: "no-store",
    signal,
    body: JSON.stringify({ query, response_mode: responseMode }),
  });
  const { answer } = await handleResponse<{ answer: string }>(response);
  return answer;
}

export function streamIncident(
  query: string,
  sessionId: string | null,
  documentContext: string,
  enabledAgents: string[],
  onEvent: (e: StreamEvent) => void,
  onDone: (sessionId: string) => void,
  onError: (err: Error | ApiException) => void,
  attachmentFilenames?: string[],
  responseMode: ChatResponseMode = "analysis",
  sendAuth = true,
  includeChatSession = false,
  fastChat = false,
  fullAnalysis = false,
  analysisTimeoutSeconds?: number,
): () => void {
  const controller = new AbortController();
  const fullTimeoutMs = (analysisTimeoutSeconds ?? 180) * 1_000 + 15_000;
  const timeoutMs = fastChat ? fastChatTimeoutMs[responseMode]
    : fullAnalysis ? fullTimeoutMs : 190_000;
  const timeoutMessage = fastChat
    ? "A verified reply was unavailable within the time limit."
    : "Analysis connection timed out.";
  const timeout = setTimeout(() => controller.abort(timeoutMessage), timeoutMs);

  async function readEvents() {
    if (isChatOnlyEnabled()) {
      const answer = await askDemoQuestion(query, responseMode, includeChatSession, controller.signal);
      if (!controller.signal.aborted) {
        onEvent({
          event: "result",
          data: { natural_response: answer, response_mode: responseMode, is_incident_relevant: false },
        });
        onDone("");
      }
      return;
    }

    const response = await fetch(API + "/api/v1/stream/incident", {
      method: "POST",
      headers: {
        Accept: "text/event-stream",
        "Content-Type": "application/json",
        ...(sendAuth ? authHeaders() : {}),
      },
      credentials: "same-origin",
      cache: "no-store",
      signal: controller.signal,
      body: JSON.stringify({
        query,
        session_id: sessionId,
        document_context: documentContext.trim(),
        document_filenames: attachmentFilenames ?? [],
        enabled_agents: enabledAgents,
        response_mode: responseMode,
        ...(fullAnalysis ? { full_analysis: true } : {}),
      }),
    });
    if (!response.ok) await handleResponse(response);
    if (!response.body || !response.headers.get("Content-Type")?.startsWith("text/event-stream")) {
      throw new Error("The backend did not open an analysis stream.");
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    try {
      for (;;) {
        const { done, value } = await reader.read();
        buffer += decoder.decode(value, { stream: !done });
        let separator = /\r?\n\r?\n/.exec(buffer);
        while (separator) {
          const frame = buffer.slice(0, separator.index);
          buffer = buffer.slice(separator.index + separator[0].length);
          const lines = frame.split(/\r?\n/);
          const type = lines.find((line) => line.startsWith("event:"))?.slice(6).trim();
          const payload = lines
            .filter((line) => line.startsWith("data:"))
            .map((line) => line.slice(5).replace(/^ /, ""))
            .join("\n");
          if (type && payload) {
            const parsed = JSON.parse(payload);
            if (type === "error_event") throw new ApiException(422, parsed);
            if (type === "done") {
              onDone(typeof parsed.session_id === "string" ? parsed.session_id : "");
              return;
            }
            if (["session", "step", "graph", "reasoning", "result"].includes(type)) {
              onEvent({ ...parsed, event: type, data: type === "session" ? parsed : parsed.data });
            }
          }
          separator = /\r?\n\r?\n/.exec(buffer);
        }
        if (done) throw new Error("Analysis connection closed before completion.");
        if (buffer.length > 2_000_000) throw new Error("An analysis event exceeded the size limit.");
      }
    } finally {
      await reader.cancel().catch(() => {});
      reader.releaseLock();
    }
  }

  void readEvents().catch((error: unknown) => {
    if (controller.signal.aborted) {
      if (typeof controller.signal.reason === "string") onError(new Error(controller.signal.reason));
      return;
    }
    onError(error instanceof Error ? error : new Error("Analysis connection failed."));
  }).finally(() => clearTimeout(timeout));

  return () => controller.abort();
}

export async function updateChatAccount(
  action: "register" | "login" | "logout",
  credentials?: { email: string; password: string },
) {
  return handleResponse<{ ok: boolean }>(await fetch("/api/demo/auth", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    cache: "no-store",
    body: JSON.stringify({ action, ...credentials }),
  }));
}

export async function startOAuth(
  provider: "google" | "github",
  redirectUri: string,
): Promise<string> {
  const params = new URLSearchParams({ redirect_uri: redirectUri });
  const res = await fetch(
    `${API}/api/v1/auth/oauth/${provider}/start?${params.toString()}`,
  );
  const body = await handleResponse<{ url: string }>(res);
  return body.url;
}

export async function finishOAuth(
  provider: "google" | "github",
  code: string,
  redirectUri: string,
): Promise<TokenResponse> {
  const res = await fetch(`${API}/api/v1/auth/oauth/${provider}/callback`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code, redirect_uri: redirectUri }),
  });
  const tokens = await handleResponse<TokenResponse>(res);
  setTokens(tokens.access_token, tokens.refresh_token);
  return tokens;
}
