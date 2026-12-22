import Link from "next/link";
import { ChevronDown, FileText, Globe2, Network, ShieldCheck } from "lucide-react";
import Toolbox from "./components/Toolbox";
import ModePreview from "./components/ModePreview";
import NavBar from "./components/NavBar";
import PageFooter from "./components/PageFooter";
import SignalScene from "./components/SignalScene";
import { isChatOnlyEnabled } from "./lib/chat-only";
import "./home.css";

const workflow = [
  { title: "Add the evidence", description: "Paste the symptoms, affected service, and recent changes. Attach logs or a numbered question list if you have one." },
  { title: "Choose a response", description: "Use Quick reply for concise triage. Choose Full analysis to follow the specialist agents and their evidence." },
  { title: "Verify before acting", description: "Run the read-only checks before applying a fix." },
];

const standaloneWorkflow = [
  { ...workflow[0], description: "Paste the symptoms, service name, recent changes, and relevant logs." },
  { ...workflow[1], description: "Get a quick reply or compare possible causes in Analysis." },
  workflow[2],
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
          <SignalScene />
        </section>

        <section id="how-to-use" className="ops-container ops-workflow" aria-labelledby="workflow-title">
          <div className="ops-section-heading">
            <h2 id="workflow-title">How to use Ops-Pilot</h2>
            <Link href="/help" className="ops-text-link">Read the guide</Link>
          </div>
          <ol className="workflow-list">
            {(standalone ? standaloneWorkflow : workflow).map(({ title, description }, index) => (
              <li key={title}>
                <span className="step-number" aria-hidden="true">{index === 0 ? <FileText /> : index === 1 ? <Network /> : <ShieldCheck />}</span>
                <div><h3>{title}</h3><p>{description}</p></div>
              </li>
            ))}
          </ol>
        </section>

        <section id="orchestration" className="ops-container ops-modes" aria-labelledby="modes-title">
          <div className="ops-section-heading">
            <h2 id="modes-title">Compare response modes</h2>
          </div>
          <ModePreview standalone={standalone} />
        </section>

        <section className="ops-container ops-toolbox" aria-labelledby="toolbox-title">
          <Toolbox standalone={standalone} />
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
          <h2>Investigate your own incident.</h2>
          <Link href="/chat" className="ops-button">Open Chat</Link>
        </section>
      </main>
      <PageFooter />
    </div>
  );
}
