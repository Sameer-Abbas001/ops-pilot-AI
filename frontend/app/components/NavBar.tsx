"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowUpRight, AudioWaveform, Menu, X } from "lucide-react";
import { useState } from "react";
import ProfileMenu from "./ProfileMenu";
import { isChatOnlyEnabled } from "../lib/chat-only";
import { useRuntimeSettings } from "./RuntimeSettingsProvider";

type NavVariant = "home" | "inner" | "auth" | "workspace";

const homeLinks = [
  { label: "How to use", href: "#how-to-use" },
  { label: "Orchestration", href: "#orchestration" },
  { label: "Settings", href: "/settings" },
  { label: "Help", href: "/help" },
  { label: "Contact", href: "/contact" },
];

const appLinks = [
  { label: "Home", href: "/" },
  { label: "Chat", href: "/chat" },
  { label: "Settings", href: "/settings" },
  { label: "Help", href: "/help" },
  { label: "Contact", href: "/contact" },
];

export default function NavBar({ variant = "inner" }: { variant?: NavVariant }) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  const home = variant === "home";
  const runtime = useRuntimeSettings();
  const links = home ? homeLinks : appLinks;
  const standalone = isChatOnlyEnabled() || runtime?.stateless_chat;
  const compact = standalone && process.env.NEXT_PUBLIC_SHOW_FULL_SITE !== "true";
  const visibleLinks = compact
    ? appLinks.filter((link) => link.href === "/chat" || link.href === "/settings")
    : links;

  return (
    <header className={variant === "workspace" ? "site-header site-header--workspace" : "site-header"}>
      <div className="site-nav">
        <Link href="/" className="site-brand" onClick={() => setOpen(false)}>
          <span className="site-brand-mark"><AudioWaveform size={24} strokeWidth={2.2} /></span>
          <span>ops<span className="site-brand-accent">-pilot</span></span>
        </Link>
        <nav aria-label="Main navigation" id="site-navigation" className="site-nav-links" data-open={open}>
          {visibleLinks.map(({ href, label }) => (
            <Link
              key={href}
              href={href}
              aria-current={href === pathname ? "page" : undefined}
              onClick={() => setOpen(false)}
            >
              {standalone && href === "#orchestration" ? "Analysis modes" : label}
            </Link>
          ))}
        </nav>
        <div className="site-nav-actions">
          {home && (
            <Link href="/chat" className={runtime?.chat_auth_required && !runtime.chat_account ? "site-launch site-launch--guest" : "site-launch"} onClick={() => setOpen(false)}>
              <span className="launch-label">LAUNCH</span><ArrowUpRight size={15} aria-hidden="true" />
            </Link>
          )}
          <ProfileMenu />
          <button
            type="button"
            className="site-menu-button"
            aria-label={open ? "Close navigation" : "Open navigation"}
            aria-controls="site-navigation"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          >
            {open ? <X size={20} /> : <Menu size={20} />}
          </button>
        </div>
      </div>
    </header>
  );
}
