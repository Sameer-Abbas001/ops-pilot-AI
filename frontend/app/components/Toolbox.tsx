"use client";

import Link from "next/link";
import { Activity, BookOpen, Database, FileText, GitBranch, Network, Search, ShieldCheck, X, Zap } from "lucide-react";
import { useEffect, useRef, useState } from "react";

const tools = [
  { title: "Documents & question lists", icon: FileText, description: "Upload PDF, Word, PowerPoint, Excel, CSV, HTML, Markdown, or plain text. Send a numbered list for all answers, or ask for a question by number.", href: "/chat", action: "Open Chat" },
  { title: "Dependencies & blast radius", icon: Network, description: "Follow service dependencies, ownership, and runbook context with Graph Analyzer in Full analysis.", href: "/chat?mode=analysis", action: "Open Full analysis" },
  { title: "GitHub & Terraform", icon: GitBranch, description: "Configure repository and workspace context for code changes and infrastructure drift.", href: "/settings#integrations", action: "Manage integrations" },
  { title: "Models & runtime", icon: Database, description: "See which model provider, Quick reply model, and Full analysis model your backend is using.", href: "/settings", action: "View settings" },
  { title: "Activity & chat history", icon: Activity, description: "Return to earlier chats, review agent activity, and open step details as an investigation streams.", href: "/chat?mode=analysis", action: "Open workspace" },
  { title: "Help & support", icon: BookOpen, description: "See what to include in an incident, how to connect your tools, and where to get support.", href: "/help", action: "Read the guide" },
];

const standaloneTools = [
  { title: "Quick incident triage", icon: Zap, description: "Get a likely cause, read-only checks, and a conditional mitigation.", href: "/chat?mode=quick", action: "Open Quick reply" },
  { title: "Incident analysis", icon: Network, description: "Compare possible causes, identify missing evidence, and plan what to verify.", href: "/chat?mode=analysis", action: "Open Analysis" },
  { title: "Model & runtime", icon: Database, description: "See the active model and available chat modes.", href: "/settings", action: "View settings" },
  { title: "Account", icon: ShieldCheck, description: "View your signed-in email and manage your session.", href: "/profile", action: "Open profile" },
  { title: "Help", icon: BookOpen, description: "Learn what to include in an incident and how to check a reply.", href: "/help", action: "Read the guide" },
  { title: "Contact", icon: Activity, description: "Get help with setup or share feedback about an incident response.", href: "/contact", action: "Contact the maintainer" },
];

export default function Toolbox({ standalone }: { standalone: boolean }) {
  const [query, setQuery] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const terms = query.toLowerCase().trim().split(/\s+/);
  const results = (standalone ? standaloneTools : tools).filter(({ title, description, action }) => {
    const text = [title, description, action].join(" ").toLowerCase();
    return terms.every(term => text.includes(term));
  });

  useEffect(() => {
    function focusSearch(event: KeyboardEvent) {
      if (event.key !== "/" || event.altKey || event.ctrlKey || event.metaKey || event.defaultPrevented) return;
      if (event.target instanceof HTMLElement && (event.target.isContentEditable || event.target.matches("input, textarea, select"))) return;
      event.preventDefault();
      input.current?.focus({ preventScroll: true });
      input.current?.scrollIntoView({ block: "center" });
    }
    document.addEventListener("keydown", focusSearch);
    return () => document.removeEventListener("keydown", focusSearch);
  }, []);

  function clear() {
    setQuery("");
    input.current?.focus();
  }

  return (
    <>
      <div className="ops-section-heading">
        <h2 id="toolbox-title">Ops-Pilot toolbox</h2>
        <div className="tool-search">
          <Search size={18} aria-hidden="true" />
          <input type="search" aria-label="Search tools" placeholder="Search tools" ref={input}
            aria-keyshortcuts="/" value={query} onChange={event => setQuery(event.target.value)}
            onKeyDown={event => { if (event.key === "Escape") clear(); }} />
          {query
            ? <button type="button" aria-label="Clear search" onClick={clear}><X size={16} /></button>
            : <kbd aria-hidden="true">/</kbd>}
        </div>
      </div>
      <div className="tool-grid">
        <div role="status" className={results.length ? "sr-only" : "empty-tools"}>
          {results.length ? `${results.length} tools` : "No matching tools. Try a service name or a different keyword."}
        </div>
        {results.map(({ title, icon: Icon, description, href, action }) => (
          <article className="tool-card" key={title}>
            <span className="ops-tool-icon"><Icon size={20} /></span>
            <h3>{title}</h3>
            <p>{description}</p>
            <Link href={href} className="ops-text-link" aria-label={action + " for " + title}>{action}</Link>
          </article>
        ))}
      </div>
    </>
  );
}
