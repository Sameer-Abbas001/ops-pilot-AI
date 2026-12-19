"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { ArrowRight, AudioWaveform, Eye, EyeOff, LockKeyhole, Mail } from "lucide-react";
import { updateChatAccount } from "../lib/apis";
import { exampleHref, readExample, type IncidentExampleId } from "../lib/examples";
import NavBar from "./NavBar";
import { useRuntimeSettings } from "./RuntimeSettingsProvider";

export default function ChatAccountPage({ register = false }: { register?: boolean }) {
  const runtime = useRuntimeSettings();
  const [example, setExample] = useState<IncidentExampleId | null>(null);
  const [visible, setVisible] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const redirect = runtime && (!runtime.chat_auth_required || runtime.chat_account);

  useEffect(() => {
    const id = readExample(window.location.search);
    setExample(id);
    if (redirect) window.location.replace(exampleHref("/chat", id));
  }, [redirect]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    const fields = new FormData(event.currentTarget);
    setSubmitting(true);
    setError("");
    try {
      await updateChatAccount(register ? "register" : "login", {
        email: String(fields.get("email")),
        password: String(fields.get("password")),
      });
      // Reload the runtime settings with the new HttpOnly session cookie.
      window.location.replace(exampleHref("/chat", example));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not complete sign-in.");
      setSubmitting(false);
    }
  }

  const inputClass = "w-full min-w-0 rounded-lg border border-border-2 bg-void py-3 pl-11 pr-3 text-base text-chrome placeholder:text-chrome-dim focus:border-plasma focus:outline-none focus:ring-1 focus:ring-plasma";
  const iconClass = "pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-chrome-dim";

  return (
    <div className="grid-bg min-h-screen bg-void text-chrome">
      <NavBar variant="auth" />
      <main className="grid min-h-[100svh] place-items-center px-4 pb-10 pt-24">
        <section className="w-full max-w-md min-w-0 rounded-2xl border border-border-1 bg-surface-1 p-6 shadow-xl sm:p-9">
          <div className="mb-6 flex items-center gap-3 text-plasma">
            <span className="site-brand-mark"><AudioWaveform size={20} aria-hidden="true" /></span>
            <span className="font-mono text-xs font-semibold uppercase tracking-widest">Incident Chat</span>
          </div>
          {runtime === null ? (
            <div role="alert">
              <p>Account services are temporarily unavailable.</p>
              <button className="mt-4 font-semibold text-plasma underline" onClick={() => window.location.reload()}>Try again</button>
            </div>
          ) : !runtime || redirect ? (
            <p role="status">{redirect ? "Opening chat…" : "Checking your session…"}</p>
          ) : register && !runtime.chat_registration_enabled ? (
            <>
              <h1 className="mb-3 text-2xl font-bold">Registration is closed</h1>
              <Link className="font-semibold text-plasma hover:underline" href={exampleHref("/login", example)}>Sign in with an existing account</Link>
            </>
          ) : (
            <>
              <h1 className="text-3xl font-bold tracking-tight">{register ? "Create your account" : "Sign in to Ops-Pilot"}</h1>
              <form className="mt-7 grid gap-5" onSubmit={submit}>
                <div className="grid gap-2">
                  <label htmlFor="account-email" className="text-sm font-semibold">Email address</label>
                  <div className="relative">
                    <Mail size={17} className={iconClass} aria-hidden="true" />
                    <input id="account-email" name="email" type="email" autoComplete="username"
                      placeholder="you@example.com" maxLength={254} required className={inputClass} />
                  </div>
                </div>
                <div className="grid gap-2">
                  <label htmlFor="account-password" className="text-sm font-semibold">Password</label>
                  <div className="relative">
                    <LockKeyhole size={17} className={iconClass} aria-hidden="true" />
                    <input id="account-password" name="password" type={visible ? "text" : "password"}
                      autoComplete={register ? "new-password" : "current-password"} required minLength={12} maxLength={128}
                      aria-describedby={register ? "password-help" : undefined}
                      className={inputClass + " !pr-12"} />
                    <button type="button" aria-label={visible ? "Hide password" : "Show password"}
                      className="absolute inset-y-0 right-0 grid w-12 place-items-center rounded-lg text-chrome-dim hover:text-plasma"
                      onClick={() => setVisible(!visible)}>
                      {visible ? <EyeOff size={18} /> : <Eye size={18} />}
                    </button>
                  </div>
                  {register && <p id="password-help" className="text-sm text-chrome-dim">Use 12 to 128 characters.</p>}
                </div>
                {error && <p role="alert" className="text-sm text-ember">{error}</p>}
                <button type="submit" disabled={submitting}
                  className="flex items-center justify-center gap-2 rounded-lg bg-plasma px-4 py-3 font-bold text-void hover:bg-plasma-dim disabled:opacity-60">
                  {submitting ? "Please wait…" : register ? "Create account" : "Sign in"}
                  <ArrowRight size={18} aria-hidden="true" />
                </button>
              </form>
              {runtime.chat_registration_enabled && (
                <p className="mt-6 text-center text-sm text-chrome-dim">
                  {register ? "Already have an account? " : "New to Ops-Pilot? "}
                  <Link className="font-semibold text-plasma hover:underline" href={exampleHref(register ? "/login" : "/register", example)}>
                    {register ? "Sign in" : "Create an account"}
                  </Link>
                </p>
              )}
            </>
          )}
        </section>
      </main>
    </div>
  );
}

export function ChatSignOutButton() {
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  async function signOut() {
    setSubmitting(true);
    try {
      await updateChatAccount("logout");
      window.location.replace("/login");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Sign-out failed.");
      setSubmitting(false);
    }
  }

  return (
    <span className="flex flex-col items-end gap-1">
      <button type="button" onClick={signOut} disabled={submitting}
        className="rounded border border-border-1 px-2 py-2 text-xs text-chrome">
        {submitting ? "Signing out…" : "Sign out"}
      </button>
      {error && <span role="alert" className="text-xs text-red-400">{error}</span>}
    </span>
  );
}
