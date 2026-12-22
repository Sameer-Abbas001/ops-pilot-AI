"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  ChevronDown,
  LogIn,
  LogOut,
  Moon,
  Settings,
  Sun,
  User,
} from "lucide-react";
import { getAccessToken, clearTokens } from "../lib/apis";
import { useRouter } from "next/navigation";
import { isChatOnlyEnabled } from "../lib/chat-only";
import { useRuntimeSettings } from "./RuntimeSettingsProvider";

export default function ProfileMenu() {
  const [open, setOpen] = useState(false);
  const [authed, setAuthed] = useState(false);
  const [theme, setTheme] = useState<"dark" | "light">("light");
  const router = useRouter();
  const runtime = useRuntimeSettings();
  const standalone = isChatOnlyEnabled() || runtime?.stateless_chat;

  useEffect(() => {
    if (runtime === undefined || standalone) return;
    function syncAuth() {
      setAuthed(Boolean(getAccessToken()));
    }
    syncAuth();
    const interval = setInterval(syncAuth, 1000);
    return () => clearInterval(interval);
  }, [runtime, standalone]);

  useEffect(() => {
    try {
      const preference = localStorage.getItem("ops-pilot-theme") ?? document.documentElement.dataset.theme;
      const initialTheme = preference === "light" ? "light" : "dark";
      setTheme(initialTheme);
      document.documentElement.dataset.theme = initialTheme;
    } catch {
      // The theme remains available when browser storage is unavailable.
    }
  }, []);

  function handleLogout() {
    clearTokens();
    setAuthed(false);
    setOpen(false);
    router.push("/login");
  }

  function toggleTheme() {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem("ops-pilot-theme", next);
    } catch {
      // Apply the theme for this visit even if it cannot be saved.
    }
  }

  return (
    <div className="nav-profile">
      <button
        type="button"
        onClick={toggleTheme}
        className="nav-icon-button"
        aria-label="Toggle theme"
        title={`Switch to ${theme === "dark" ? "light" : "dark"} theme`}
      >
        {theme === "dark" ? <Sun size={15} /> : <Moon size={15} />}
      </button>

      {standalone && runtime?.chat_auth_required && !runtime.chat_account ? (
        <Link href="/login" className="nav-profile-button nav-sign-in">
          <LogIn size={15} aria-hidden="true" />
          Sign in
        </Link>
      ) : standalone && process.env.NEXT_PUBLIC_SHOW_FULL_SITE === "true" && (
        <Link href="/profile" aria-label="Profile" className="nav-profile-button">
          <User size={14} />
          <span>Profile</span>
        </Link>
      )}

      {runtime !== undefined && !standalone && <div className="relative">
        <button
          type="button"
          onClick={() => setOpen((value) => !value)}
          aria-label="Profile"
          aria-expanded={open}
          className="nav-profile-button"
        >
          <User size={14} />
          <span>Profile</span>
          <ChevronDown size={13} className="nav-profile-chevron" />
        </button>

        {open && (
          <div className="absolute right-0 mt-2 w-48 bg-surface-1 border border-border-1 rounded-lg p-2 shadow-xl">
            {authed ? (
              <>
                <Link
                  href="/profile"
                  onClick={() => setOpen(false)}
                  className="flex items-center gap-2 px-3 py-2 rounded text-xs font-mono text-chrome-dim hover:bg-surface-2 hover:text-plasma"
                >
                  <User size={13} />
                  View profile
                </Link>
                <button
                  onClick={handleLogout}
                  className="w-full flex items-center gap-2 px-3 py-2 rounded text-xs font-mono text-chrome-dim hover:bg-surface-2 hover:text-ember transition-colors"
                >
                  <LogOut size={13} />
                  Logout
                </button>
              </>
            ) : (
              <Link
                href="/login"
                onClick={() => setOpen(false)}
                className="flex items-center gap-2 px-3 py-2 rounded text-xs font-mono text-chrome-dim hover:bg-surface-2 hover:text-plasma"
              >
                <LogIn size={13} />
                Login
              </Link>
            )}

            <Link
              href="/settings"
              onClick={() => setOpen(false)}
              className="flex items-center gap-2 px-3 py-2 rounded text-xs font-mono text-chrome-dim hover:bg-surface-2 hover:text-plasma"
            >
              <Settings size={13} />
              Settings
            </Link>
          </div>
        )}
      </div>}
    </div>
  );
}
