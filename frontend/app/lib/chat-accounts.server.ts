import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

export const chatSessionCookie = "ops_pilot_chat_session";
export const sessionSeconds = 7 * 24 * 60 * 60;

function hashPassword(password: string, salt: string) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, 64, { N: 131_072, r: 8, p: 1, maxmem: 160 * 1024 * 1024 },
      (error, derived) => {
        if (error) reject(error);
        else resolve(derived);
      });
  });
}
let database: DatabaseSync | undefined;

export function chatAuthRequired() {
  return process.env.CHAT_AUTH_REQUIRED === "true";
}

function db() {
  if (database) return database;
  const configured = process.env.CHAT_DATABASE_PATH?.trim() || ".ops-pilot/accounts.sqlite";
  const filename = configured === ":memory:" ? configured : resolve(configured);
  if (filename !== ":memory:") mkdirSync(dirname(filename), { recursive: true, mode: 0o700 });
  const connection = new DatabaseSync(filename);
  try {
    connection.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS accounts (
        id INTEGER PRIMARY KEY,
        email TEXT UNIQUE NOT NULL,
        password_salt TEXT NOT NULL,
        password_hash TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS account_sessions (
        token_hash TEXT PRIMARY KEY,
        account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        expires_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS account_session_expiry ON account_sessions(expires_at);
    `);
  } catch (error) {
    connection.close();
    throw error;
  }
  database = connection;
  return connection;
}

function tokenHash(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

function requestToken(request: Request) {
  const cookie = request.headers.get("cookie") ?? "";
  const entry = cookie.split(";").map((item) => item.trim())
    .find((item) => item.startsWith(chatSessionCookie + "="));
  const token = entry?.slice(chatSessionCookie.length + 1);
  return token && /^[A-Za-z0-9_-]{43}$/.test(token) ? token : null;
}

function createSession(accountId: number) {
  const connection = db();
  const now = Date.now();
  const token = randomBytes(32).toString("base64url");
  connection.prepare("DELETE FROM account_sessions WHERE expires_at <= ?").run(now);
  connection.prepare("INSERT INTO account_sessions VALUES (?, ?, ?)")
    .run(tokenHash(token), accountId, now + sessionSeconds * 1000);
  return token;
}

export async function registerChatAccount(email: string, password: string) {
  const salt = randomBytes(16).toString("hex");
  const hash = await hashPassword(password, salt);
  const created = db().prepare(
    "INSERT INTO accounts (email, password_salt, password_hash) VALUES (?, ?, ?) ON CONFLICT(email) DO NOTHING RETURNING id",
  ).get(email, salt, hash.toString("hex")) as { id: number } | undefined;
  return created ? createSession(created.id) : null;
}

export async function loginChatAccount(email: string, password: string) {
  const account = db().prepare("SELECT id, password_salt, password_hash FROM accounts WHERE email = ?")
    .get(email) as { id: number; password_salt: string; password_hash: string } | undefined;
  const hash = await hashPassword(password, account?.password_salt ?? "0".repeat(32));
  const expected = account ? Buffer.from(account.password_hash, "hex") : Buffer.alloc(64);
  const valid = hash.length === expected.length && timingSafeEqual(hash, expected);
  return account && valid ? createSession(account.id) : null;
}

export function getChatAccount(request: Request) {
  const connection = db();
  const token = requestToken(request);
  if (!token) return null;
  return (connection.prepare(`
    SELECT accounts.email FROM account_sessions
    JOIN accounts ON accounts.id = account_sessions.account_id
    WHERE token_hash = ? AND expires_at > ?
  `).get(tokenHash(token), Date.now()) as { email: string } | undefined) ?? null;
}

export function logoutChatAccount(request: Request) {
  const token = requestToken(request);
  if (token) db().prepare("DELETE FROM account_sessions WHERE token_hash = ?").run(tokenHash(token));
}
