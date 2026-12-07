import { incidentPlaybookAnswer } from "./incident-playbooks";

const requestsMitigation = /\b(?:mitigations?|fix|workaround)\b/i;
const excludesMitigation = /\b(?:no|without|skip|omit|do not suggest) (?:a |any )?(?:mitigations?|fix(?:es)?|workarounds?)\b/i;

function withMitigation(question: string, answer: string, mitigation: string) {
  return requestsMitigation.test(question) && !excludesMitigation.test(question)
    ? answer + "\n\n**Conditional mitigation** " + mitigation
    : answer;
}

function recommendationLatency(question: string, analysis: boolean) {
  const plainSearches = question.match(/\bwithout recommendations?\b([^.!?\n]{0,85})\b(?:normal|healthy|unaffected)\b/i);
  if (!/\brecommendations?\b/i.test(question)
    || !plainSearches || /\b(?:not|never|no longer|less)\b/i.test(plainSearches[1])
    || !/\b(?:slow|slower|latency)\b/i.test(question)
    || !/\b(?:traffic|request volume)\b[^.!?]{0,65}\b(?:rose|increased|grew|spiked)\b/i.test(question)) {
    return null;
  }

  const answer = analysis
    ? [
      "**Hypothesis 1** Extra work or queueing in the recommendation path. Recommendation requests are selectively slow as load rose. Per-request processing and queue timings would show whether time grew inside the service.",
      "**Hypothesis 2** Waiting for a recommendation dependency, if that path uses one. A shared dependency could slow recommendation requests while plain searches remain healthy. The dependency and its call timings still need to be verified.",
      "**Read-only checks**\n\n1. Compare application processing or queue time for similar recommendation and plain searches at matched request sizes and traffic. A rise inside the service supports hypothesis 1.\n2. Compare downstream call duration and timeouts at the same timestamps. A rise in dependency wait supports hypothesis 2. If logs lack timing, capture those measurements before choosing a fix.",
    ].join("\n\n")
    : "**Hypotheses** Extra recommendation work or waiting on a dependency.\n\n**Checks** Compare app processing and queue time for similar requests. Compare downstream call latency and timeouts at the same load.";
  return withMitigation(question, answer,
    "If app queueing is confirmed and the feature is optional, temporarily reduce recommendation work. At comparable traffic, verify that recommendation-request p99 and errors fall.");
}

const TIMEOUT_CHANGE = /\btimeout\b[^.!?\n]{0,120}?\bfrom\s+(\d+(?:\.\d+)?)\s*(milliseconds?|ms|seconds?|secs?|s)\s+to\s+(\d+(?:\.\d+)?)\s*(milliseconds?|ms|seconds?|secs?|s)\b/i;
const P95_LATENCY = /\bp95\b[^\d.!?\n]{0,45}(\d+(?:\.\d+)?)\s*(milliseconds?|ms|seconds?|secs?|s)\b/i;

function milliseconds(value: string, unit: string) {
  return Number(value) * (/^(?:s|sec(?:ond)?s?)$/i.test(unit) ? 1000 : 1);
}

function timeoutRetries(question: string, analysis: boolean) {
  const change = question.match(TIMEOUT_CHANGE);
  const p95 = question.match(P95_LATENCY);
  if (!change || !p95 || !/\b(?:retries|retry count|retry rate)\b[^.!?]{0,40}\b(?:tripled|doubled|rose|increased|jumped)\b/i.test(question)) {
    return null;
  }
  const previous = milliseconds(change[1], change[2]);
  const current = milliseconds(change[3], change[4]);
  const latency = milliseconds(p95[1], p95[2]);
  if (!(current > 0 && current < previous && current < latency)) return null;
  const newDeadline = change[3] + " " + change[4];
  const oldDeadline = change[1] + " " + change[2];
  const answer = analysis
    ? `**Hypothesis** The ${newDeadline} deadline likely cuts off slower calls and triggers retries. The reported p95 is ${p95[1]} ${p95[2]}, above the new deadline. The fraction of calls cut off and the timing of retries still need confirmation.\n\n**Read-only checks**\n\n1. Compare client deadline errors before and after the change, and count upstream calls that take longer than ${newDeadline}.\n2. Use existing logs or request traces to check whether retries follow client deadline expiry on the same request.`
    : `**Hypothesis** The ${newDeadline} deadline likely triggers retries.\n\n**Checks** Count calls exceeding ${newDeadline}. Verify retries follow client deadline expiry.`;
  return withMitigation(question, answer,
    `If client deadlines explain the retries and ${oldDeadline} fits the end-to-end latency budget, restore the previous setting. Verify that deadline errors and retries fall.`);
}

export function groundedIncidentAnswer(question: string, mode: "quick" | "analysis") {
  // These playbooks require multiple matching observations, including the reported contrast or change.
  return incidentPlaybookAnswer(question, mode)
    ?? recommendationLatency(question, mode === "analysis")
    ?? timeoutRetries(question, mode === "analysis");
}
