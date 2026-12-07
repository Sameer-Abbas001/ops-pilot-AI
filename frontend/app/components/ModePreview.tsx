"use client";

import Link from "next/link";
import { ArrowUpRight, Check, FileText, Network, Zap } from "lucide-react";
import { useState } from "react";
import { exampleHref } from "../lib/examples";

const modes = {
  quick: {
    title: "Find your next check.",
    description: "Get a likely cause, read-only checks, and a conditional mitigation. Upload a numbered question list to work through it in one reply.",
    href: exampleHref("/chat", "tls"),
    action: "Try the TLS example",
    response: [
      { label: "Hypothesis", text: "One load balancer likely still serves the expired certificate." },
      { label: "Read-only checks", text: "Compare both certificates for the same hostname and inspect the affected listener." },
      { label: "Mitigation", text: "Attach the renewed certificate if the checks confirm the mismatch." },
    ],
  },
  analysis: {
    title: "Follow the evidence.",
    description: "Coordinate specialist agents, inspect their evidence, and follow the analysis as it streams. Use this mode when an incident spans several systems.",
    href: exampleHref("/chat", "memory"),
    action: "Try the memory-limit example",
    response: [
      { label: "Classify the incident", text: "Identify the affected service and the reported symptoms." },
      { label: "Trace the evidence", text: "Compare recent changes, dependencies, and operational signals." },
      { label: "Review the plan", text: "Inspect the evidence, validation steps, and rollback conditions." },
    ],
  },
};

const standaloneModes = {
  quick: {
    ...modes.quick,
    description: "Get a likely cause, read-only checks, and a conditional mitigation. Attach a numbered text list to answer each question in order.",
  },
  analysis: {
    ...modes.analysis,
    description: "Use Bonsai to weigh possible causes, identify missing evidence, and plan validation for a complex incident.",
    response: [
      { label: "Leading hypothesis", text: "The new memory limit likely explains the restart loop." },
      { label: "Evidence to check", text: "Verify the effective limit, termination reason, and memory before restarts." },
      { label: "Conditional mitigation", text: "Restore the previous limit if the evidence supports it and nodes have capacity." },
    ],
  },
};

export default function ModePreview({ standalone = false }: { standalone?: boolean }) {
  const [mode, setMode] = useState<keyof typeof modes>("quick");
  const selected = (standalone ? standaloneModes : modes)[mode];

  return (
    <div className="mode-showcase">
      <div className="mode-showcase-copy">
        <div role="group" aria-label="Preview an analysis mode" className="mode-switch">
          <button type="button" aria-pressed={mode === "quick"} onClick={() => setMode("quick")}>
            <Zap size={16} /> Quick reply
          </button>
          <button type="button" aria-pressed={mode === "analysis"} onClick={() => setMode("analysis")}>
            <Network size={16} /> {standalone ? "Analysis" : "Full analysis"}
          </button>
        </div>
        <h3>{selected.title}</h3>
        <p>{selected.description}</p>
        <div className="flex flex-wrap gap-x-5 gap-y-3">
          <Link href={selected.href} className="ops-text-link">
            {selected.action} <ArrowUpRight size={17} />
          </Link>
          {mode === "quick" && (
            <a href="/sample-incident-questions.txt" download className="ops-text-link">
              Download sample questions
            </a>
          )}
        </div>
      </div>
      <div className="mode-sample" aria-live="polite">
        <div className="mode-sample-title">
          <FileText size={15} />
          <span>{mode === "quick" ? "Sample incident reply" : standalone ? "Sample incident analysis" : "Sample investigation workflow"}</span>
        </div>
        <ul>
          {selected.response.map((row) => (
            <li key={row.label}>
              <span className="sample-check"><Check size={13} /></span>
              <div><strong>{row.label}</strong><p>{row.text}</p></div>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
