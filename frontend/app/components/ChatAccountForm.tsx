"use client";

import { useState, type FormEvent } from "react";
import { updateChatAccount } from "../lib/apis";

export default function ChatAccountForm({ registrationEnabled }: { registrationEnabled: boolean }) {
  const [register, setRegister] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    setError("");
    const fields = new FormData(event.currentTarget);
    try {
      await updateChatAccount(register ? "register" : "login", {
        email: String(fields.get("email")),
        password: String(fields.get("password")),
      });
      window.location.reload();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not complete sign-in.");
      setSubmitting(false);
    }
  }

  return (
    <section className="mx-auto mt-8 max-w-sm rounded-xl border border-border-1 bg-surface-1 p-6">
      <h1 className="text-xl font-semibold text-chrome">{register ? "Create an account" : "Sign in to Ops-Pilot"}</h1>
      <form className="mt-5 grid gap-4" onSubmit={submit} key={String(register)}>
        <label className="grid gap-1 text-sm text-chrome">
          Email
          <input name="email" type="email" autoComplete="email" maxLength={254} required
            className="rounded border border-border-2 bg-surface-2 px-3 py-2" />
        </label>
        <label className="grid gap-1 text-sm text-chrome">
          Password
          <input name="password" type="password" autoComplete={register ? "new-password" : "current-password"}
            minLength={12} maxLength={128} required
            className="rounded border border-border-2 bg-surface-2 px-3 py-2" />
        </label>
        {register && <p className="text-xs text-chrome-dim">Use at least 12 characters.</p>}
        {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
        <button type="submit" disabled={submitting}
          className="rounded bg-plasma px-4 py-2 font-semibold text-void disabled:opacity-50">
          {submitting ? "Please wait…" : register ? "Create account" : "Sign in"}
        </button>
      </form>
      {registrationEnabled && (
        <button type="button" disabled={submitting} onClick={() => { setRegister(!register); setError(""); }}
          className="mt-4 text-sm text-plasma underline">
          {register ? "Back to sign in" : "Create an account"}
        </button>
      )}
    </section>
  );
}

export function ChatSignOutButton() {
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  async function signOut() {
    setSubmitting(true);
    try {
      await updateChatAccount("logout");
      window.location.reload();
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
