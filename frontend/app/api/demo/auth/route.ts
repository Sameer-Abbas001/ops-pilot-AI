import { NextResponse } from "next/server";
import { z } from "zod";
import { isChatOnlyEnabled } from "../../../lib/chat-only";
import {
  chatAuthRequired,
  chatSessionCookie,
  loginChatAccount,
  logoutChatAccount,
  registerChatAccount,
  sessionSeconds,
} from "../../../lib/chat-accounts.server";

export const runtime = "nodejs";

const credentials = z.object({
  action: z.enum(["register", "login"]),
  email: z.string().trim().email().max(254).toLowerCase(),
  password: z.string().min(12).max(128),
});
const headers = { "Cache-Control": "no-store" };
const attempts = new Map<string, { count: number; expires: number }>();
let activePasswordChecks = 0;

function error(detail: string, status: number) {
  return NextResponse.json({ detail }, { status, headers });
}

export async function POST(request: Request) {
  if (!isChatOnlyEnabled() || !chatAuthRequired()) return error("Accounts are disabled.", 404);
  const origin = new URL(process.env.CHAT_PUBLIC_ORIGIN || request.url).origin;
  const requestOrigin = request.headers.get("origin");
  if (requestOrigin && requestOrigin !== origin) return error("Invalid request origin.", 403);
  if (!request.headers.get("content-type")?.startsWith("application/json")) {
    return error("Send the account request as JSON.", 415);
  }
  if (Number(request.headers.get("content-length")) > 4096) return error("Account request is too large.", 413);

  const body = await request.json().catch(() => null);
  const response = NextResponse.json({ ok: true }, { headers });
  const cookie = {
    httpOnly: true,
    sameSite: "strict" as const,
    secure: origin.startsWith("https://"),
    path: "/",
  };
  if (body?.action === "logout") {
    try {
      logoutChatAccount(request);
      response.cookies.set(chatSessionCookie, "", { ...cookie, maxAge: 0 });
      return response;
    } catch {
      return error("Sign-out is temporarily unavailable.", 503);
    }
  }

  const parsed = credentials.safeParse(body);
  if (!parsed.success) return error("Enter a valid email and a password of 12 to 128 characters.", 400);
  const { action, email, password } = parsed.data;
  if (action === "register" && process.env.CHAT_ALLOW_REGISTRATION === "false") {
    return error("Registration is closed.", 403);
  }
  const now = Date.now();
  for (const [address, record] of attempts) {
    if (record.expires <= now) attempts.delete(address);
  }
  const attempt = attempts.get(email);
  if ((attempt?.count ?? 0) >= 8 || activePasswordChecks >= 2 || (!attempt && attempts.size >= 1024)) {
    return error("Too many attempts. Try again in a few minutes.", 429);
  }
  attempts.set(email, { count: (attempt?.count ?? 0) + 1, expires: attempt?.expires ?? now + 5 * 60_000 });

  activePasswordChecks++;
  try {
    const token = action === "register"
      ? await registerChatAccount(email, password)
      : await loginChatAccount(email, password);
    if (!token) return error(
      action === "register" ? "An account already exists. Sign in to continue." : "Invalid email or password.",
      action === "register" ? 409 : 401,
    );
    attempts.delete(email);
    logoutChatAccount(request);
    response.cookies.set(chatSessionCookie, token, { ...cookie, maxAge: sessionSeconds });
    return response;
  } catch {
    return error("Accounts are temporarily unavailable.", 503);
  } finally {
    activePasswordChecks--;
  }
}
