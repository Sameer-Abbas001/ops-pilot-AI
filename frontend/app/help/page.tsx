"use client";

import Link from "next/link";
import { motion } from "framer-motion";
import {
  BookOpen,
  CheckCircle2,
  GitBranch,
  HelpCircle,
  Network,
  Settings,
  Terminal,
  User,
  Workflow,
} from "lucide-react";
import { isChatOnlyEnabled } from "../lib/chat-only";
import NavBar from "../components/NavBar";
import PageFooter from "../components/PageFooter";

const sections = [
  {
    title: "Start an incident",
    icon: Terminal,
    text: "Open Chat, paste the incident symptoms, include affected services, timestamps, deployment IDs, and any useful log fragments.",
  },
  {
    title: "Choose a reply mode",
    icon: Terminal,
    text: "Use Quick reply for a brief hypothesis, checks, and mitigation. Choose Full analysis to see agent activity and review a detailed response.",
  },
  {
    title: "Upload a question list",
    icon: BookOpen,
    text: "Attach a numbered question list in Quick reply and click Send. Type “Answer question 2” if you only want that question.",
  },
  {
    title: "Understand orchestration",
    icon: Workflow,
    text: "The Orchestrator routes work to specialist agents, merges evidence, and asks for more analysis when confidence is low.",
  },
  {
    title: "Connect repo context",
    icon: GitBranch,
    text: "Configure the GitHub integration so Repo Scanner can inspect recent commits, PRs, and releases.",
  },
  {
    title: "Use graph evidence",
    icon: Network,
    text: "Graph Analyzer explains blast radius from service dependencies and helps identify upstream and downstream risk.",
  },
];

const checklist = [
  "Backend API is reachable through the configured app URL.",
  "The model server shown in Settings is running.",
  "GitHub repository is configured for Repo Scanner.",
  "Incident text includes service names and approximate time window.",
  "Operators validate remediation before running production changes.",
];

const standaloneSections = [
  sections[0],
  {
    ...sections[1],
    text: "Choose Quick reply for a brief hypothesis, checks, and mitigation. Use Analysis to compare explanations and identify what evidence is missing.",
  },
  {
    title: "Try a sample",
    icon: BookOpen,
    text: "Open the TLS or memory-limit example from the homepage. Sign in to load the incident in the chat composer.",
  },
  {
    title: "Upload a question list",
    icon: BookOpen,
    text: "Use the paperclip to attach a numbered .txt or .md file. Send it to answer all questions, or type “Answer question 2” for one item.",
  },
  {
    title: "Check the response",
    icon: Workflow,
    text: "Start with the read-only checks. Compare their results with the hypothesis before deciding on a change.",
  },
];

export default function HelpPage() {
  const standalone = isChatOnlyEnabled();
  const checks = standalone ? checklist.slice(3) : checklist;
  return (
    <div className="min-h-screen bg-void grid-bg text-chrome">
      <NavBar variant="inner" />

      <main className="max-w-6xl mx-auto px-6 py-16 pt-24">
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          className="mb-12"
        >
          <div className="inline-flex items-center gap-2 px-3 py-1 border border-border-2 rounded text-xs text-chrome-dim mb-6 font-mono">
            <HelpCircle size={12} className="text-plasma" />
            OPERATOR GUIDE
          </div>
          <h1 className="font-display text-4xl font-bold mb-4">Help Center</h1>
          <p className="text-chrome-dim font-mono text-sm max-w-2xl leading-relaxed">
            {standalone
              ? "Learn how to describe an incident, select a mode, and verify the response."
              : "Use this page as the quick guide for running incidents through Ops-Pilot and understanding what each agent contributes."}
          </p>
        </motion.div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-12">
          {(standalone ? standaloneSections : sections).map((section, index) => (
            <motion.section
              key={section.title}
              initial={{ opacity: 0, y: 18 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: index * 0.06 }}
              className="bg-surface-1 border border-border-1 rounded-xl p-6"
            >
              <section.icon size={22} className="text-plasma mb-4" />
              <h2 className="font-display font-semibold mb-2">
                {section.title}
              </h2>
              <p className="text-sm text-chrome-dim font-mono leading-relaxed">
                {section.text}
              </p>
            </motion.section>
          ))}
        </div>

        <section className="bg-surface-1 border border-border-1 rounded-xl p-6">
          <div className="flex items-center gap-2 mb-6">
            <Settings size={18} className="text-plasma" />
            <h2 className="font-display font-semibold">Pre-flight checklist</h2>
          </div>
          <div className="space-y-3">
            {checks.map((item) => (
              <div key={item} className="flex items-start gap-3">
                <CheckCircle2
                  size={15}
                  className="text-plasma mt-0.5 shrink-0"
                />
                <p className="text-sm text-chrome-dim font-mono">{item}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="bg-surface-1 border border-border-1 rounded-xl p-6 mb-8">
          <div className="flex items-center gap-2 mb-4">
            <User size={18} className="text-plasma" />
            <h2 className="font-display font-semibold">Author & License Information</h2>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs font-mono text-chrome-dim">
            <div className="border border-border-2 rounded-lg p-4 bg-surface-2/40">
              <span className="text-plasma font-bold block mb-1">Created & Maintained By</span>
              <p className="text-chrome font-semibold text-sm">Sameer Abbas</p>
              <p>Software Engineering & Full Stack Developer</p>
              <p>Agra, Uttar Pradesh, India</p>
              <p className="mt-1">
                Email:{" "}
                <a href="mailto:sanagsa2028@gmail.com" className="text-plasma hover:underline">
                  sanagsa2028@gmail.com
                </a>
              </p>
              <p>Phone: +91 70555-73184</p>
            </div>
            <div className="border border-border-2 rounded-lg p-4 bg-surface-2/40">
              <span className="text-plasma font-bold block mb-1">Open Source License</span>
              <p className="text-chrome font-semibold text-sm">Apache License 2.0</p>
              <p className="mt-1">
                Ops-Pilot is released under the terms of the Apache License 2.0.
                You are free to use, modify, and distribute this software subject to license terms.
              </p>
              <p className="mt-2 text-[11px] text-chrome-dim">Copyright © 2026 Sameer Abbas. All rights reserved.</p>
            </div>
          </div>
        </section>

        <div className="mt-8 flex flex-wrap gap-3">
          <Link
            href="/chat"
            className="px-5 py-3 bg-plasma text-void rounded-lg font-display font-bold text-sm hover:bg-plasma-dim transition-colors"
          >
            Open Chat
          </Link>
          <Link
            href="/settings"
            className="px-5 py-3 border border-border-2 text-chrome-dim rounded-lg font-mono text-sm hover:border-plasma hover:text-plasma transition-colors"
          >
            Configure Settings
          </Link>
        </div>
      </main>
      <PageFooter />
    </div>
  );
}
