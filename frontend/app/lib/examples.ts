import type { ChatResponseMode } from "./apis";

export const incidentExamples = {
  tls: {
    title: "Expired TLS certificate",
    mode: "quick",
    prompt: "We renewed the TLS certificate yesterday. Clients see certificate has expired only through one of the two load balancers. Give a hypothesis, two read-only checks, and one fix if confirmed.",
  },
  memory: {
    title: "Checkout pod memory limit",
    mode: "analysis",
    prompt: "After a rollout, only the new checkout pods restart immediately at startup with OOMKilled. Their container memory limit was reduced from 1 GiB to 512 MiB. Old pods still run under the 1 GiB limit and are healthy. Give a hypothesis, two read-only checks, and one conditional mitigation.",
  },
} satisfies Record<string, { title: string; mode: ChatResponseMode; prompt: string }>;

export type IncidentExampleId = keyof typeof incidentExamples;

export function readExample(search: string): IncidentExampleId | null {
  const id = new URLSearchParams(search).get("example");
  return id === "tls" || id === "memory" ? id : null;
}

export function exampleHref(path: "/chat" | "/login" | "/register", id: IncidentExampleId | null) {
  return id ? path + "?example=" + id : path;
}
