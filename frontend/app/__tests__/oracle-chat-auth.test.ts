/** @jest-environment node */

import { POST as changeAccount } from "../api/demo/auth/route";
import { GET as getSettings, POST as chat } from "../api/demo/chat/route";

const origin = "https://oracle-ops.example.test";

function request(path: string, body?: object, cookie?: string) {
  return new Request(origin + path, {
    method: body ? "POST" : "GET",
    headers: {
      Origin: origin,
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
}

beforeEach(() => {
  jest.replaceProperty(process, "env", {
    ...process.env,
    NEXT_PUBLIC_CHAT_ONLY: "true",
    CHAT_AUTH_REQUIRED: "true",
    CHAT_DATABASE_PATH: ":memory:",
    CHAT_PUBLIC_ORIGIN: origin,
    CHAT_ALLOW_REGISTRATION: "true",
  });
});

afterEach(() => jest.restoreAllMocks());

test("registration creates a secure SQLite session and sign-out revokes it", async () => {
  const email = "reviewer@example.com";
  const password = "a strong demo password";
  expect((await chat(request("/api/demo/chat", { query: "Explain latency." }))).status).toBe(401);

  const registration = await changeAccount(request("/api/demo/auth", { action: "register", email, password }));
  expect(registration.status).toBe(200);
  const header = registration.headers.get("set-cookie")!;
  expect(header).toMatch(/HttpOnly/i);
  expect(header).toMatch(/Secure/i);
  expect(header).toMatch(/SameSite=strict/i);
  expect(header).not.toContain(password);
  const cookie = header.split(";")[0];
  expect(await getSettings(request("/api/demo/chat", undefined, cookie)).json()).toMatchObject({
    chat_auth_required: true, chat_account: { email },
  });

  expect((await changeAccount(request("/api/demo/auth", { action: "logout" }, cookie))).status).toBe(200);
  expect((await chat(request("/api/demo/chat", { query: "Explain latency." }, cookie))).status).toBe(401);
  const login = await changeAccount(request("/api/demo/auth", { action: "login", email, password }));
  expect(login.status).toBe(200);
  expect(login.headers.get("set-cookie")).not.toContain(cookie);
});

test("registration can be closed without disabling sign-in", async () => {
  const email = "existing@example.com";
  const password = "a separate strong password";
  const options = { email, password };
  expect((await changeAccount(request("/api/demo/auth", { ...options, action: "register" }))).status).toBe(200);
  process.env.CHAT_ALLOW_REGISTRATION = "false";
  expect((await changeAccount(request("/api/demo/auth", { ...options, email: "another@example.com", action: "register" }))).status).toBe(403);
  expect((await changeAccount(request("/api/demo/auth", { ...options, action: "login" }))).status).toBe(200);
});

test("a wrong password does not create a session and sign-in accepts normalized email", async () => {
  const email = "workspace@example.com";
  const password = "a local account example";
  const registered = await changeAccount(request("/api/demo/auth", {action:"register", email, password}));
  expect(registered.status).toBe(200);
  const wrong = await changeAccount(request("/api/demo/auth", {action:"login", email, password:"incorrect password"}));
  expect(wrong.status).toBe(401);
  expect(wrong.headers.has("set-cookie")).toBe(false);
  const login = await changeAccount(request("/api/demo/auth", {action:"login", email:email.toUpperCase(), password}));
  expect(login.status).toBe(200);
  const cookie = login.headers.get("set-cookie")!.split(";")[0];
  expect((await getSettings(request("/api/demo/chat", undefined, cookie)).json()).chat_account).toEqual({email});
});

test("sign-in requires a same-origin request", async () => {
  const req = request("/api/demo/auth", {action:"login", email:"person@example.com", password:"an example passphrase"});
  req.headers.set("Origin","https://other.example.com");
  expect((await changeAccount(req)).status).toBe(403);
});
