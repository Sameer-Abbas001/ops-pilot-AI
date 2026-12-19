"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { motion } from "framer-motion";
import { Code, Github, KeyRound, LogIn, LogOut, Settings, User } from "lucide-react";
import { clearTokens, getAccessToken, getMe, UserPublic } from "../lib/apis";
import { isChatOnlyEnabled } from "../lib/chat-only";
import { ChatSignOutButton } from "../components/ChatAccountForm";
import { useRuntimeSettings } from "../components/RuntimeSettingsProvider";
import NavBar from "../components/NavBar";
import PageFooter from "../components/PageFooter";

export default function ProfilePage() {
  const [user, setUser] = useState<UserPublic | null>(null);
  const [loading, setLoading] = useState(true);
  const runtime = useRuntimeSettings();
  const standalone = isChatOnlyEnabled();
  const account = standalone ? runtime?.chat_account : null;
  const accountLoading = standalone ? runtime === undefined : loading;

  useEffect(() => {
    if (standalone) return;
    if (!getAccessToken()) {
      setLoading(false);
      return;
    }

    getMe()
      .then(setUser)
      .catch(() => setUser(null))
      .finally(() => setLoading(false));
  }, [standalone]);

  function logout() {
    clearTokens();
    setUser(null);
  }

  return (
    <div className="min-h-screen bg-void grid-bg text-chrome flex flex-col">
      <NavBar variant="inner" />

      <main className="flex-1 max-w-5xl mx-auto w-full px-6 py-12 pt-24">
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
        >
          <div className="flex items-center gap-3 mb-8">
            <div className="w-12 h-12 rounded-lg border border-plasma/40 bg-plasma/10 flex items-center justify-center">
              <User size={22} className="text-plasma" />
            </div>
            <div>
              <h1 className="font-display text-3xl font-bold">Profile</h1>
              <p className="text-sm font-mono text-chrome-dim">
                Account and local Ops-Pilot settings
              </p>
            </div>
          </div>

          {standalone && accountLoading && <p role="status">Loading account…</p>}

          {account && (
            <section className="flex flex-wrap items-center justify-between gap-4 bg-surface-1 border border-border-1 rounded-xl p-6 mb-6">
              <div className="min-w-0 [overflow-wrap:anywhere]">
                <h2 className="font-display font-semibold mb-1">Signed in as</h2>
                <p className="text-sm font-mono text-chrome-dim">{account.email}</p>
              </div>
              <ChatSignOutButton />
            </section>
          )}

          {!accountLoading && !account && !user && (
            <section className="bg-surface-1 border border-border-1 rounded-xl p-6 mb-6">
              <h2 className="font-display font-semibold mb-2">
                You are not signed in
              </h2>
              <p className="text-sm font-mono text-chrome-dim mb-5">
                {standalone
                  ? (runtime?.chat_auth_required ? "Sign in to use Incident Chat." : "This workspace uses guest access.")
                  : "Sign in or create an account to sync chat sessions with the backend."}
              </p>
              <div className="flex flex-wrap gap-3">
                <Link
                  href={standalone && !runtime?.chat_auth_required ? "/chat" : "/login"}
                  className="inline-flex items-center gap-2 px-5 py-3 bg-plasma text-void rounded-lg font-display font-bold text-sm"
                >
                  <LogIn size={15} />
                  {standalone && !runtime?.chat_auth_required ? "Open chat" : "Sign in"}
                </Link>
                {standalone && runtime?.chat_registration_enabled && (
                  <Link className="self-center text-sm font-semibold text-plasma hover:underline" href="/register">Create an account</Link>
                )}
              </div>
            </section>
          )}

          {user && (
            <section className="bg-surface-1 border border-border-1 rounded-xl p-6 mb-6">
              <div className="flex flex-col items-start gap-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0 [overflow-wrap:anywhere]">
                  <h2 className="font-display font-semibold mb-1">
                    {user.username}
                  </h2>
                  <p className="text-sm font-mono text-chrome-dim">
                    {user.email}
                  </p>
                  <p className="text-xs font-mono text-chrome-dim mt-2">
                    Active: {user.is_active ? "yes" : "no"} | Verified:{" "}
                    {user.is_verified ? "yes" : "no"}
                  </p>
                </div>
                <button
                  onClick={logout}
                  className="inline-flex shrink-0 items-center gap-2 px-4 py-2 border border-border-2 rounded-lg text-xs font-mono text-chrome-dim hover:border-ember hover:text-ember"
                >
                  <LogOut size={14} />
                  Logout
                </button>
              </div>
            </section>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <section className="bg-surface-1 border border-border-1 rounded-xl p-6">
              <div className="flex items-center gap-2 mb-5">
                <KeyRound size={17} className="text-plasma" />
                <h2 className="font-display font-semibold">LLM Settings</h2>
              </div>
              <p className="text-sm font-mono text-chrome-dim">
                Ops-Pilot uses the AI model configured by the server administrator.{" "}
                <Link href="/settings" className="text-plasma hover:underline">
                  View active model
                </Link>
              </p>
            </section>

            {!standalone && <section className="bg-surface-1 border border-border-1 rounded-xl p-6">
              <div className="flex items-center gap-2 mb-5">
                <Github size={17} className="text-plasma" />
                <h2 className="font-display font-semibold">GitHub Settings</h2>
              </div>
              <p className="text-sm font-mono text-chrome-dim">
                GitHub credentials are managed by the server administrator.{" "}
                <Link href="/settings#integrations" className="text-plasma hover:underline">
                  View integration status
                </Link>
              </p>
            </section>}
          </div>

          <section className="mt-6 bg-surface-1 border border-border-1 rounded-xl p-6">
            <div className="flex items-center gap-2 mb-4">
              <Code size={17} className="text-plasma" />
              <h2 className="font-display font-semibold">About Ops-Pilot & Developer</h2>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs font-mono">
              <div className="min-w-0 space-y-1.5 text-chrome-dim [overflow-wrap:anywhere]">
                <p>
                  <span className="text-chrome font-semibold">Developer:</span> Sameer Abbas
                </p>
                <p>
                  <span className="text-chrome font-semibold">Location:</span> Agra, Uttar Pradesh, India
                </p>
                <p>
                  <span className="text-chrome font-semibold">Contact:</span>{" "}
                  <a href="mailto:sanagsa2028@gmail.com" className="text-plasma hover:underline">
                    sanagsa2028@gmail.com
                  </a>{" "}
                  | +91 70555-73184
                </p>
                <p>
                  <span className="text-chrome font-semibold">Education:</span> B.Tech in IT (HCST)
                </p>
              </div>
              <div className="space-y-1.5 text-chrome-dim">
                <p>
                  <span className="text-chrome font-semibold">License:</span> Apache License 2.0
                </p>
                <p>
                  <span className="text-chrome font-semibold">Version:</span> 0.1.0
                </p>
                <p className="text-[11px] pt-1">
                  Copyright © 2026 Sameer Abbas. Open-source incident response platform.
                </p>
              </div>
            </div>
          </section>

          <Link
            href="/settings"
            className="mt-6 inline-flex items-center gap-2 px-5 py-3 border border-border-2 rounded-lg text-sm font-mono text-chrome-dim hover:border-plasma hover:text-plasma"
          >
            <Settings size={15} />
            Edit settings
          </Link>
        </motion.div>
      </main>
      <PageFooter />
    </div>
  );
}
