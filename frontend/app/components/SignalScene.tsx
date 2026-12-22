"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  ArrowUpRight, Check, ChevronLeft, ChevronRight, MessageSquareText, Pause,
  Play, RotateCcw, ShieldCheck, SquareTerminal,
} from "lucide-react";
import { exampleHref, incidentExamples, type IncidentExampleId } from "../lib/examples";
import IncidentMap from "./IncidentMap";

const samples = {
  tls: {
    href: exampleHref("/chat", "tls"),
    events: [
      "Clients report an expired certificate after renewal.",
      "Reproduce the error on each route with the same hostname.",
      "Balancer A serves the renewed certificate. The handshake succeeds.",
      "Balancer B still serves the expired certificate. The handshake fails.",
      "Attach the renewed certificate to the listener on balancer B.",
    ],
    success: "Both routes serve the renewed certificate. TLS handshakes pass.",
    readings: ["Both routes connect securely.", "Balancer A serves the renewed certificate.", "Balancer B now serves the same certificate as A.", "The listener update cleared the simulated incident."],
  },
  memory: {
    href: exampleHref("/chat", "memory"),
    events: [
      "New checkout pods keep restarting after a rollout.",
      "Compare startup events across the two checkout revisions.",
      "The original pods start normally with a 1 GiB memory limit.",
      "New pods hit the 512 MiB limit at startup and exit with OOMKilled.",
      "Check node capacity, then test the previous 1 GiB limit.",
    ],
    success: "With enough capacity and the 1 GiB limit restored, both revisions start.",
    readings: ["Checkout is available.", "The original pods are healthy at 1 GiB.", "The new pods now start at 1 GiB.", "The simulated rollout is healthy after restoring the limit."],
  },
};

const stages = ["Alert", "Reproduce", "Compare", "Isolate", "Mitigate"];

export default function SignalScene() {
  const [example, setExample] = useState<IncidentExampleId>("tls");
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [fixed, setFixed] = useState(false);
  const [paused, setPaused] = useState(false);
  const selected = samples[example];
  const atEnd = step === stages.length - 1;

  useEffect(() => {
    if (!playing || atEnd) return;
    const timer = window.setTimeout(() => setStep(step + 1), 3200);
    return () => window.clearTimeout(timer);
  }, [playing, step, atEnd]);

  function inspect(index: number) {
    setPlaying(false);
    setStep(index);
  }

  function reset() {
    setFixed(false);
    inspect(0);
  }

  function switchSample() {
    reset();
    setExample(example === "tls" ? "memory" : "tls");
  }

  function advance() {
    if (fixed) {
      reset();
    } else if (atEnd) {
      setFixed(true);
      inspect(0);
    } else if (playing) {
      setPlaying(false);
    } else {
      setStep(step + 1);
      setPlaying(true);
    }
  }

  const status = fixed ? selected.readings[step - 1] ?? selected.success : selected.events[step];
  const action = fixed ? "Reset demo" : atEnd ? "Test fix" : playing ? "Pause trace" : step ? "Continue" : "Trace failure";
  const ActionIcon = fixed ? RotateCcw : atEnd ? ShieldCheck : playing ? Pause : Play;

  return (
    <div className="ops-container lab" data-paused={paused}>
      <div className="hero-layout">
        <div className="hero-copy">
          <h1 id="home-title">Find what<br />broke first<span>.</span></h1>
          <p className="hero-description">Ops-Pilot traces service failures with AI and suggests read-only checks to verify the cause before you act.</p>
          <div className="hero-actions">
            <Link href={selected.href} className="ops-button" aria-describedby="sample-title">
              Try a sample incident <ArrowUpRight size={19} aria-hidden="true" />
            </Link>
            <Link href="/chat" className="chat-link"><MessageSquareText size={18} aria-hidden="true" /> Open incident chat</Link>
          </div>
        </div>
        <div className="map-stage">
          <IncidentMap example={example} active={step} fixed={fixed} inspect={inspect} />
          <button type="button" className="motion-control" onClick={() => setPaused(!paused)}
            aria-label={paused ? "Play animation" : "Pause animation"} title={paused ? "Play animation" : "Pause animation"}>
            {paused ? <Play size={14} /> : <Pause size={14} />}
          </button>
        </div>
      </div>
      <section className="trace-console" aria-label="Incident simulation" data-fixed={fixed}>
        <div className="sample-picker">
          <span className="demo-label"><SquareTerminal size={17} /> Incident simulator</span>
          <div className="sample-row">
            <span id="sample-title" aria-live="polite">{incidentExamples[example].title}</span>
            <div className="sample-arrows">
              <button type="button" onClick={switchSample} aria-label="Previous sample"><ChevronLeft size={16} /></button>
              <button type="button" onClick={switchSample} aria-label="Next sample"><ChevronRight size={16} /></button>
            </div>
          </div>
        </div>
        <div className="trace-status">
          {fixed ? <span className="success"><Check size={16} /> Simulation resolved</span> : (
            <div className="trace-steps" role="group" aria-label="Trace steps">
              {stages.map((label, i) =>
                <button type="button" key={label} onClick={() => inspect(i)}
                  aria-pressed={step === i} data-complete={step > i}>{label}</button>
              )}
            </div>
          )}
          <div id="trace-readout" role="status" aria-atomic="true">
            {status}
          </div>
        </div>
        <button type="button" className="trace-action" onClick={advance}>
          <ActionIcon size={16} fill={!fixed && !atEnd ? "currentColor" : "none"} aria-hidden="true" />{action}
        </button>
      </section>
    </div>
  );
}
