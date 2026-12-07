import Link from "next/link";
import {
  Activity, ArrowRight, ArrowUpRight, AudioWaveform, BookOpen, ChevronDown,
  Database, FileText, GitBranch, Globe2, Network, ShieldCheck, SlidersHorizontal, Zap,
} from "lucide-react";
import ModePreview from "./components/ModePreview";
import NavBar from "./components/NavBar";
import PageFooter from "./components/PageFooter";
import SignalScene from "./components/SignalScene";
import { isChatOnlyEnabled } from "./lib/chat-only";
import { exampleHref } from "./lib/examples";
import "./home.css";

const workflow = [
  { title: "Add the evidence", icon: FileText, description: "Paste the symptoms, affected service, and recent changes. Attach logs or a numbered question list if you have one." },
  { title: "Pick an analysis mode", icon: SlidersHorizontal, description: "Use Quick reply for concise triage. Choose Full analysis to follow the specialist agents and their evidence." },
  { title: "Verify before acting", icon: ShieldCheck, description: "Run the read-only checks. Apply a mitigation only when the evidence supports it." },
];

const tools = [
  { title: "Documents & question lists", icon: FileText, description: "Upload PDF, Word, PowerPoint, Excel, CSV, HTML, Markdown, or plain text. Send a numbered list for all answers, or ask for a question by number.", href: "/chat", action: "Open Chat" },
  { title: "Dependencies & blast radius", icon: Network, description: "Follow service dependencies, ownership, and runbook context with Graph Analyzer in Full analysis.", href: "/chat?mode=analysis", action: "Open Full analysis" },
  { title: "GitHub & Terraform", icon: GitBranch, description: "Configure repository and workspace context for code changes and infrastructure drift.", href: "/settings#integrations", action: "Manage integrations" },
  { title: "Models & runtime", icon: Database, description: "See which model provider, Quick reply model, and Full analysis model your backend is using.", href: "/settings", action: "View settings" },
  { title: "Activity & chat history", icon: Activity, description: "Return to earlier chats, review agent activity, and open step details as an investigation streams.", href: "/chat?mode=analysis", action: "Open workspace" },
  { title: "Help & support", icon: BookOpen, description: "See what to include in an incident, how to connect your tools, and where to get support.", href: "/help", action: "Read the guide" },
];

const standaloneWorkflow = [
  { ...workflow[0], description: "Paste the symptoms, affected service, recent changes, and relevant log lines." },
  { ...workflow[1], description: "Use Quick reply for concise triage or Analysis to compare hypotheses and evidence." },
  workflow[2],
];

const standaloneTools = [
  { title: "Quick incident triage", icon: Zap, description: "Get a likely cause, read-only checks, and a conditional mitigation.", href: "/chat?mode=quick", action: "Open Quick reply" },
  { title: "Incident analysis", icon: Network, description: "Compare possible causes, identify missing evidence, and plan what to verify.", href: "/chat?mode=analysis", action: "Open Analysis" },
  { title: "Model & runtime", icon: Database, description: "See the active Bonsai model and available chat modes.", href: "/settings", action: "View settings" },
  { title: "Account", icon: ShieldCheck, description: "View your signed-in email and manage your session.", href: "/profile", action: "Open profile" },
  { title: "Help", icon: BookOpen, description: "Learn what to include in an incident and how to check a reply.", href: "/help", action: "Read the guide" },
  { title: "Contact", icon: Activity, description: "Get help with setup or share feedback about an incident response.", href: "/contact", action: "Contact the maintainer" },
];

const agents = [
  ["Orchestrator", "Routes the investigation and combines findings."],
  ["Conversationalist", "Turns findings into a readable reply."],
  ["Classifier", "Identifies the incident type, affected service, and severity."],
  ["Entity Extractor", "Finds service names, deploys, metrics, and timestamps."],
  ["Document Processor", "Reads and extracts evidence from attached files."],
  ["Graph Analyzer", "Traces service dependencies and blast radius."],
  ["Repo Scanner", "Looks for relevant commits, releases, and pull requests."],
  ["Terraform Scanner", "Examines infrastructure plans, state, and drift."],
  ["Ops Analyst", "Examines errors, latency, saturation, and resource pressure."],
  ["Web Intelligence", "Looks up relevant provider incidents and advisories."],
  ["Crew Intelligence", "Brings together external evidence and specialist findings."],
  ["Root Cause Analyzer", "Weighs the evidence and proposes a causal chain."],
  ["Remediator", "Drafts mitigation, rollback, and validation steps."],
];

export default function Home() {
  const standalone = isChatOnlyEnabled();
  return (
    <div className="ops-home">
      <NavBar variant="home" />
      <main id="main-content">
        <section className="ops-hero" aria-labelledby="home-title">
          <div className="ops-container hero-layout">
            <div className="hero-copy">
              <p className="ops-kicker"><AudioWaveform size={17} /> AI incident response</p>
              <h1 id="home-title">Find what<br className="hero-break" /> <em>broke first.</em></h1>
              <p className="hero-description">Turn alerts, logs, and incident questions into a likely cause, read-only checks, and a mitigation you can verify.</p>
              <div className="hero-actions">
                <Link href="/chat" className="ops-button ops-button--primary">Open incident chat <ArrowUpRight size={19} /></Link>
                <Link href={exampleHref("/chat", "tls")} className="ops-button ops-button--secondary">Try a sample incident <ArrowUpRight size={17} /></Link>
              </div>
            </div>
            <div className="hero-art">
              <SignalScene />
              <span className="hero-coordinate hero-coordinate--top" aria-hidden="true" />
              <span className="hero-coordinate hero-coordinate--bottom" aria-hidden="true" />
            </div>
          </div>
        </section>

        <section id="how-to-use" className="ops-container ops-workflow" aria-labelledby="workflow-title">
          <div className="ops-section-heading">
            <h2 id="workflow-title">How to use Ops-Pilot</h2>
            <Link href="/help" className="ops-text-link">Read the guide <ArrowUpRight size={16} /></Link>
          </div>
          <ol className="workflow-list">
            {(standalone ? standaloneWorkflow : workflow).map(({ title, icon: Icon, description }) => (
              <li key={title}>
                <span className="ops-tool-icon"><Icon size={20} /></span>
                <div><h3>{title}</h3><p>{description}</p></div>
              </li>
            ))}
          </ol>
        </section>

        <section id="orchestration" className="ops-container ops-modes" aria-labelledby="modes-title">
          <div className="ops-section-heading">
            <h2 id="modes-title">Choose how deep to go</h2>
          </div>
          <ModePreview standalone={standalone} />
        </section>

        <section className="ops-container ops-toolbox" aria-labelledby="toolbox-title">
          <div className="ops-section-heading">
            <h2 id="toolbox-title">The Ops-Pilot toolbox</h2>
          </div>
          <div className="tool-grid">
            {(standalone ? standaloneTools : tools).map(({ title, icon: Icon, description, href, action }) => (
              <article className="tool-card" key={title}>
                <span className="ops-tool-icon"><Icon size={20} /></span>
                <h3>{title}</h3>
                <p>{description}</p>
                <Link href={href} className="ops-text-link" aria-label={action + " for " + title}>{action} <ArrowUpRight size={15} /></Link>
              </article>
            ))}
          </div>
          {!standalone && <details className="agent-directory">
            <summary><Globe2 size={19} /> <span>Specialist agent directory</span> <ChevronDown size={17} /></summary>
            <dl>
              {agents.map(([name, description]) => (
                <div key={name}><dt>{name}</dt><dd>{description}</dd></div>
              ))}
            </dl>
          </details>}
        </section>

        <section className="ops-container ops-closing">
          <div><Zap size={22} /><h2>Bring your next incident.</h2></div>
          <Link href="/chat" className="ops-button ops-button--primary">Open Chat <ArrowRight size={18} /></Link>
        </section>
      </main>
      <PageFooter />
    </div>
  );
}
