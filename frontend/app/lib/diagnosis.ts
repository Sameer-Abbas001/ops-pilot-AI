import { retrieveCases } from "./retrieval";
import { incidentEvidence } from "./incident-evidence";

type Candidate = { label: string; support: string; check: string; against: string; weight: number };
type Finding = { lead: string; options: Candidate[]; decision: string };
const option = (label: string, support: string, check: string, against: string, weight = 1): Candidate =>
  ({ label, support, check, against, weight });

function traceTime(q: string): Finding | undefined {
  const toMs = (n: string, u: string) => Number(n) * (u.toLowerCase().startsWith("m") ? 1 : 1000);
  const elapsed = (token: RegExp) => {
    const samples = q.split(/[;\n,]|\band\b|(?<=[.!?])\s+/i).flatMap(s => {
      if (!token.test(s)) return [];
      const m = [...s.matchAll(/\b(\d+(?:\.\d+)?)\s*(ms|milliseconds?|seconds?|secs?|s)\b/gi)];
      return m.length === 1 ? [toMs(m[0][1], m[0][2])] : [];
    });
    return samples.length === 1 ? samples[0] : undefined;
  };
  const wait = elapsed(/\b(?:connection acquisition|(?:getting|acquiring|borrowing|waiting for) (?:a |the )?(?:database |db )?connection|pool (?:wait|checkout)|acquire time)\b/i);
  const sql = elapsed(/\b(?:sql|query|statement) (?:execution |runtime |time )?(?:took|was|ran|used|spent|lasted|cost|time|duration|=|:|\d)|\b(?:executing|running) (?:the )?(?:query|sql)\b/i);
  if (wait === undefined || sql === undefined || wait + sql === 0) return;
  const pool = [
    option("Demand exceeded pool capacity", "Requests could be competing for a limited number of slots.", "Compare arrival rate, active slots, pending borrowers and acquisition time with a healthy interval at the same pool size.", "If arrivals are flat and hold times rose first, demand alone is unlikely.", wait),
    option("Connections held too long", "A few long transactions or unreleased connections can starve later callers.", "Inspect connection owners, checkout ages, release counts and idle-in-transaction time.", "Normal hold times with rising arrivals point back to demand.", wait),
  ];
  const execution = [
    option("Lock contention", "A statement may be waiting on another transaction even with idle CPU.", "Check wait events and the blocking chain for this SQL fingerprint at the trace timestamp.", "No lock waits during the slow span weakens this lead.", sql),
    option("Plan or storage regression", "A changed plan or slow reads can increase execution time and keep the pool full.", "Compare the same statement and parameters with a healthy plan, rows scanned, physical reads and I/O wait.", "A stable plan and unchanged read timings favor blocking instead.", sql),
  ];
  const slower = wait === sql ? "Both stages took the same time" : wait > sql ? "Connection acquisition dominated" : "SQL execution dominated";
  return {
    lead: slower + " in this trace. Pool wait was " + wait + " ms and SQL took " + sql + " ms. A full pool alone cannot distinguish cause from consequence.",
    options: [...pool, ...execution], decision: "Check whether the same stage dominates across slow traces at matched traffic. One request cannot explain the entire latency distribution."
  };
}

function path(q: string): Finding | undefined {
  const connected = /\b(?:tcp (?:and|\/) tls (?:both )?(?:complete|succeed|work)|handshake (?:completed|succeeded)|api (?:received|logs each|receives))\b/i.test(q);
  const noReply = /\b(?:no (?:syn[- ]?ack|reply to syn)|unanswered syns?|syn[- ]?ack (?:never|missing)|tcp handshake times? out)\b/i.test(q);
  if ((!connected && !noReply) || !/\b(?:firewall|tcp|network|subnet|security group|acl)\b/i.test(q)) return;
  const db = q.match(/(?:wait\w*|spen[dt]\w*)\s+(?:for )?(\d+(?:\.\d+)?\s*(?:s|seconds?|ms))\b[^.!?\n]{0,40}\b(?:database|db|sql)\b/i);
  const dns = /\b(?:dns|lookup)\b[^.!?]{0,35}\b(?:expected|correct|works|succeeds)\b/i.test(q) && !/\b(?:wrong|incorrect|unresolved|not|unexpected)\b/i.test(q);
  const options = [
    option("Source-specific filtering", "A client-side SYN with no reply is compatible with a dropped packet.", "Compare source IP after NAT, subnet, destination, port and protocol with a successful caller. Correlate firewall deny logs, effective ingress and egress rules and the timed rule diff.", "A completed handshake on this flow moves the investigation past the client-to-API firewall.", noReply ? 4 : 0),
    option("Missing return path", "The server may receive a SYN while its reply never gets back.", "Compare existing flow logs at both ends, return routes and stateless return rules. Determine whether a SYN-ACK left the server.", "A matching explicit deny on ingress favors filtering.", noReply ? 3 : 0),
    option("API waiting on a dependency", "An accepted request can time out while waiting on the database.", "Match the request ID to database connection acquisition, execution time and blocking sessions. Compare affected and healthy caller workloads.", "If SQL is fast, check connection setup from API to database and the application queue.", connected ? 4 : 0),
    option("Different request paths", "Caller groups can reach different targets or send different work.", "Compare backend target, tenant, payload and dependency spans for the same operation.", "Matching paths and inputs weaken a routing explanation.", connected ? 2 : 0),
  ];
  return {
    lead: connected && noReply ? "The handshake evidence conflicts. Separate connection attempts by timestamp and flow before attributing the timeout." :
      connected ? "Start inside the API" + (db ? " with the reported " + db[1] + " database wait" : "") + ". The connection reached the application path. Prioritize request processing over a blanket firewall change." :
        (dns ? "DNS returned the expected address. " : "") + "Investigate TCP establishment first. A missing SYN-ACK does not identify where the packet was lost.",
    options: options.filter(o => o.weight > 0),
    decision: /\b(?:roll(?:ing)?[ -]?back|revert)\b/i.test(q) ?
      "Rollback is not justified by timing alone. Require the change ID, effective time, affected flows and a matching policy difference or deny. Review the security purpose, exposure, prior working rule and owner approval. Verify restored access for intended callers and continued blocking of prohibited flows." :
      "Compare a failing and healthy flow to the same endpoint at the same time.",
  };
}

function stale(q: string): Finding | undefined {
  if (/\b(?:no cache|without (?:a )?cache|cache (?:is )?(?:disabled|bypassed))\b/i.test(q) || !/cache/i.test(q) || !/\breplica\w*/i.test(q) || !/\b(?:stale|old|lag|previous|outdated|inconsisten\w*)\b/i.test(q)) return;
  return {
    lead: "Trace one record ID and version from the primary commit to the response at the time of the stale read.",
    options: [
      option("Stale cache", "A cache hit can return an old version even after the replica catches up.", "Compare the returned cache value and invalidation history against the replica version at the read timestamp.", "A cache miss at that time rules out a stale hit."),
      option("Replica lag", "A read routed to a lagging replica can return the previous value.", "For a cache miss, compare the serving replica's replay position and value against the primary commit.", "If the replica already had the new version, inspect cache and read routing."),
    ], decision: "Check whether a cache refill copied an older replica value. Both mechanisms can occur in sequence."
  };
}

function throttling(q: string): Finding | undefined {
  if (/\b(?:no|zero|without) (?:http )?(?:429s?|throttling|rate limits?)\b/i.test(q)) return;
  if (!/\b(?:429s?|rate limit\w*|quota|throttl\w*)\b/i.test(q) || !/\b(?:workers?|retries|retry|autoscal\w*|attempts?)\b/i.test(q)) return;
  const rates = [...q.matchAll(/(\d+(?:\.\d+)?)\s+(requests?|attempts?)\s*(?:per |\/)(second|minute|s)\b/gi)];
  const named = rates.find(m => /^request/i.test(m[2])), attempts = rates.find(m => /^attempt/i.test(m[2]));
  const measured = rates.length === 2 && named && attempts && named[3] === attempts[3] && +attempts[1] > +named[1] ?
    attempts[1] + " attempts exceed " + named[1] + " requests per " + named[3] + " by " + Number((+attempts[1] - +named[1]).toFixed(4)) + " in that interval. " : "";
  return {
    lead: measured + "Adding workers cannot raise a fixed provider quota. Parallel retries can consume the remaining quota and slow useful work.",
    options: [
      option("Retry amplification", "Rejected attempts may trigger more requests for the same messages.", "Compare attempts per unique message and HTTP 429 rates before and after scaling.", "If attempts per message stay flat, examine unique demand.", 2),
      option("Unique arrivals exceed throughput", "Consumer lag can rise despite more attempts.", "Compare unique successful deliveries per minute with new message arrivals and oldest pending age.", "If completions exceed arrivals, inspect acknowledgment or offset progress."),
    ], decision: "Check quota scope and Retry-After. Do not count retries as new work. Validate that unique completions recover and lag drains."
  };
}

function timeline(q: string): Finding | undefined {
  if (!/\b(?:dashboard|metrics?|monitoring|telemetry|counters?)\b/i.test(q) ||
    !/\b(?:zero|disappear\w*|no (?:data|samples)|missing|went blank)\b/i.test(q)) return;
  return {
    lead: "Do not close the incident on missing telemetry. No samples and a measured zero are different. Independent failures need investigation.",
    options: [
      option("Collection stopped", "The source may have stopped reporting.", "Check last sample timestamps, scrape status and expected targets before and after the change.", "Fresh samples at the source move the check downstream."),
      option("Export failed", "The agent may collect but fail to deliver.", "Inspect agent export errors, dropped samples and queue health against the receiving backend.", "Fresh matching data in the backend weakens this explanation."),
      option("Dashboard mismatch", "Label or query changes may hide a healthy data stream.", "Compare raw series and labels with the dashboard query and validate against external probes.", "If raw data is missing too, a dashboard change alone cannot explain it."),
    ], decision: "Require fresh measurements and sustained successful end-to-end probes before declaring recovery."
  };
}

function repeated(q: string): Finding | undefined {
  if (!/\b(?:deliver\w*|acknowledg\w*|published|broker)\b/i.test(q) ||
    !/\b(?:duplicate\w*|twice|redeliver\w*|(?:two|three|2|3|repeated|multiple) (?:deliveries|writes|copies|outputs?|files?|messages?|publishes|events?))\b/i.test(q)) return;
  const single = /\b(?:one|1|single) (?:published )?message id\b/i.test(q);
  return {
    lead: (single ? "A single published message ID with multiple deliveries favors redelivery. " : "") + "The number of deliveries alone cannot establish how many writes committed.",
    options: [
      option("Redelivery", "The first write could commit before its acknowledgment timed out.", "Compare delivery attempts for the same message ID and align durable writes with acknowledgment timestamps.", "Distinct successful publications for the job point to producer duplication.", single ? 2 : 1),
      option("Producer duplication", "Several publishes can represent one business operation.", "Count successful publishes for the same job key and compare message IDs with worker run IDs.", "One publication followed by retries favors redelivery."),
    ], decision: "Use a stable operation key with durable deduplication or atomic conditional output creation. Acknowledge only after the durable result is recorded. Reconcile existing results before replay."
  };
}

function readiness(q: string): Finding | undefined {
  if (!/\bready (?:pods?|replicas?)|readiness (?:endpoint|probe|check)/i.test(q) || !/\b(?:503s?|fluctuat\w*|unready|unavailable|flap\w*)\b/i.test(q)) return;
  return {
    lead: "Build a timeline of probe results, ready endpoint count, dependency latency and gateway 503s. Readiness can remove serving capacity without restarting a container.",
    options: [
      option("Readiness configuration", "A new probe path or deadline can mark a serving pod unready.", "Compare path, timeout, failure threshold and actual response times by revision. Check if normal requests to that instance still succeeded.", "If the dependency and normal requests degrade before the probes, investigate the dependency."),
      option("Shared dependency delay", "A readiness endpoint calling an unhealthy dependency can remove many replicas together.", "Compare dependency timings and errors from both revisions and independent clients against the first readiness transition.", "If only the new probe fails and the dependency remains healthy, favor the probe configuration."),
    ], decision: "Check whether lost endpoints preceded the 503s or followed an existing failure. Verify recovery at comparable load."
  };
}


function compareGroups(q: string): Finding | undefined {
  if (!/\b(?:canary|control group|experiment|variant|stable version|treatment|new version)\b/i.test(q) ||
    !/\b(?:mix|large|small|different|traffic|payload|regions?|tenants?|uploads?|cohorts?|skew\w*)\b/i.test(q) ||
    !/\b(?:errors?|latency|fail\w*|timeouts?|regression|slower)\b/i.test(q)) return;
  return {
    lead: "Comparing raw group rates cannot isolate the release effect if the requests differ. Check whether both versions actually served comparable work.",
    options: [
      option("Request mix", "A group handling more expensive work can look worse even when both versions behave identically.",
        "Split counts and errors by payload size, endpoint, region and time window. Compare the same strata and reweight both versions to a common traffic mix.",
        "A gap that disappears after matching favors a mix effect. Inspect denominators and uncertainty in each stratum."),
      option("Revision effect", "The release could introduce a regression for a particular workload.",
        "Compare matched traces for both versions, including dependency timings and resource limits.",
        "A persistent difference within comparable groups supports a revision effect. Check routing and host differences before assigning cause."),
    ], decision: "If the groups have no overlap, the data cannot separate these explanations. Use a controlled comparison with the same representative workload in staging."
  };
}

function storage(q: string): Finding | undefined {
  if (!/\b(?:enospc|no space left|out of disk space)\b/i.test(q) ||
    !/\b(?:container|mount|pod|tmpfs|volume|overlay)\b/i.test(q)) return;
  const tmp = /\/tmp\b/.test(q);
  return {
    lead: "Check the failing process's mount namespace first. Host root free space does not establish available space on " + (tmp ? "/tmp." : "the write path."),
    options: [
      option("Mount capacity", "A volume, overlay writable layer or tmpfs can have a separate limit.", "Identify the backing mount from inside the affected container. Compare its block usage and configured size with a working replica.", "If blocks remain available, check inode and quota limits."),
      option("Inodes or quota", "Creating files needs free inodes and quota headroom.", "Inspect free inodes and user or project quotas on that mount. Check container storage events and ephemeral storage limits.", "If both are healthy, confirm the exact failing path, operation and error code."),
    ], decision: "If space accounting disagrees with visible files, inspect deleted files held open. Preserve evidence and confirm ownership and retention before cleanup."
  };
}

const detectors = [traceTime, path, readiness, stale, throttling, compareGroups, storage, timeline, repeated];
export function assess(query: string, analysis: boolean) {
  if (/\b(?:json|yaml|commands? only|one sentence|in \d+ words|code only|no math)\b/i.test(query)) return;
  if (incidentEvidence(query).full) return;
  if (/\b(?:production|system|service|site|app)\b.{0,35}\bslow\b/i.test(query) &&
    /\b(?:no|without|missing)\b[^.?!]{0,90}\b(?:baseline|timestamps?|traces?|details)\b/i.test(query)) {
    return {
      source: "diagnostic-guide", answer: [
        "**Cause and severity unknown.** A normal CPU reading cannot localize a slowdown. Avoid a blanket restart.",
        "1. Identify the affected service, operation and scope, including a healthy comparison group.",
        "2. Request onset time and measured latency or error rates before and during the slowdown.",
        "3. Compare a redacted slow trace with a healthy one to locate queue, pool, application and dependency waits.",
        analysis && "If only one route slows, inspect its changes and request mix. If multiple routes slow at the same downstream span, investigate that dependency first. Preserve evidence before any intervention.",
      ].filter(Boolean).join("\n")
    };
  }
  if (/\b(?:payment|authorization|capture|refund|bank|settlement)\b/i.test(query) &&
    /\b(?:emails?|notifications?|receipts?|confirmations?)\b/i.test(query) && /\b(?:provider|capture|refund|bank)\b/i.test(query)) {
    const pair = /\b(?:one|1) authorization and (?:one|1) capture for the same transaction\b/i.test(query);
    const reported = /\b(?:user|customer)\s+reports?\b[^.]{0,40}\bbank\b/i.test(query);
    return {
      source: "diagnostic-guide", answer: [
        "**Confirmed from the description** " + (pair ? "The provider shows one authorization and one capture for the same transaction. These can be stages of a single payment. " : "") + "Count notification IDs separately from order and provider transaction IDs.",
        "**Unknown** " + (reported ? "The bank entries are a customer report. " : "") + "Duplicate settlement is unconfirmed. A pending hold may appear alongside a posted transaction.",
        "**Before any refund** Reconcile the order, idempotency key, provider captures and settlement IDs with the ledger and bank posting status. Require payment-owner review. Do not automatically refund or replay.",
        analysis && "**Competing explanations** With one settled transaction, compare notification publication and acknowledgment IDs for duplicate sends or redelivery. If two distinct payments settled for one intended order, trace retries and concurrent handlers before correcting the ledger.",
      ].filter(Boolean).join("\n\n")
    };
  }
  if (/\b(?:give|provide|return) (?:one|two|three|\d+) (?:read.only )?checks?\b/i.test(query)) return;
  const findings = detectors.map(fn => fn(query)).filter((f): f is Finding => !!f);
  if (!findings.length) return;
  const plan = findings[0];
  const ranked = plan.options.slice().sort((a, b) => b.weight - a.weight);
  const choices = ranked.filter(o => o.weight === ranked[0].weight);
  const selected = choices.length >= 2 ? choices.slice(0, 4) : ranked.slice(0, 2);
  const show = analysis ? ranked.slice(0, /\btwo (?:competing )?(?:reasons|hypotheses|causes)/i.test(query) ? 2 : 4) : selected;
  const parts = [plan.lead, ...show.map((h, i) =>
    (i + 1) + ". **" + h.label + "** " + (analysis ? h.support + " " : "") + h.check + (analysis ? " " + h.against : "")),
  plan.decision];
  for (const other of findings.slice(1, 3)) parts.push(other.lead + " " + other.options[0].check);
  return { answer: parts.join("\n\n"), source: "diagnostic-guide" };
}

// Independent comparison pass for other guides. Display observations separately
// from retrieved possibilities. Do not treat a question or suggested fix as a fact.
export function compareEvidence(query: string) {
  const evidence = incidentEvidence(query);
  if (evidence.outline || /\b(?:json|yaml|only (?:give|return|answer|list)|one sentence|no commands|\d+ words)\b/i.test(query)) return "";
  const related = retrieveCases(evidence.source);
  const lines: string[] = [];
  if (/\b(?:monitoring|probes?|check\w*|dashboard|public endpoints?)\b/i.test(query) &&
    /\b(?:healthy|passed|green|succeed\w*|ok)\b/i.test(query)) {
    lines.push("Map the successful check to the failed request path. A probe that skips the failing step cannot rule out that failure.");
  }
  if (/\b(?:deploy\w*|rollout|release|revision)\b/i.test(query)) lines.push("Compare revisions at the same request mix. A jump confined to the changed revision supports a release effect. A simultaneous jump on unchanged instances weakens it.");
  if (/\b(?:queue|pool|concurrency|lag)\b/i.test(query)) lines.push("Order demand, service time and waiting time by onset. Longer service time first suggests slower processing. Rising arrivals first with stable service times suggests excess demand.");
  if (/\b(?:only|other|unaffected|healthy|some)\b/i.test(query)) lines.push("Test whether the failure follows the caller or the destination by comparing existing traces across both. Keep route and load comparable.");
  for (const t of related) lines.push(t.title + " — " + t.check + " " + t.alternative);
  return lines.length ? "\n\n**Evidence that would change the ranking**\n\n" + lines.slice(0, 2).map(s => "- " + s).join("\n") : "";
}

export function invalidClaim(query: string, answer: string) {
  if (/^\s*[{[]/.test(answer) && /\bjson\b/i.test(query)) return false;
  const identifiers = answer.matchAll(/\b(?:id|invoice|transaction|order|pod|node|host|ticket|job|http(?: status)?)\s*[:#=]?\s*([a-z0-9_-]*\d[a-z0-9_-]*)\b/gi);
  const suppliedTokens = new Set(query.toLowerCase().match(/[a-z0-9_-]+/g));
  // Reject new concrete times, resource numbers and literal observations.
  for (const m of answer.matchAll(/\b(?:\d{4}-\d\d-\d\d(?:T\d\d:\d\d(?::\d\d)?)?|\d{1,2}:\d\d(?::\d\d)?|(?:revision|version|instance|partition|attempt|replica|worker|event|trace) [#v]?\d+)\b/gi)) {
    if (!query.toLowerCase().includes(m[0].toLowerCase())) return true;
  }
  if (Array.from(identifiers).some(m => !suppliedTokens.has(m[1].toLowerCase()))) return true;
  if (/\b(?:logs?|observation|check|trace|test|data) (?:clearly )?(?:shows?|reveals?|confirms?|proves?)\b/i.test(answer) &&
    !/\b(?:if|would|could|might|whether|may)\b/i.test(answer)) return true;
  if (/\b(?:http 202|202 accepted)\b/i.test(query) &&
    /\b(?:was|were|is|are) (?:marked as )?(?:successfully )?(?:delivered|completed|processed)\b/i.test(answer)) return true;
  const supplied = new Set(query.toLowerCase().match(/\d+(?:[.:]\d+)*/g));
  const measures = answer.matchAll(/\b(\d+(?:[.:]\d+)*)\s*(?:%|ms\b|seconds?\b|minutes?\b|hours?\b|gb\b|mb\b|mib\b|requests?\b|calls?\b|attempts?\b)/gi);
  const normalized = query.toLowerCase().replace(/\s+/g, "");
  if (Array.from(measures).some(m => !supplied.has(m[1]) || !normalized.includes(m[0].toLowerCase().replace(/\s+/g, "")))) return true;
  if (/\b(?:confirmed|proven|definitely|certainly|must be|root cause is)\b/i.test(answer) &&
    !/\b(?:not confirmed|cannot be confirmed|not proven|unconfirmed|cannot conclude)\b/i.test(answer)) return true;
  if (/\b(?:not|no|zero|without)\s+(?:pod )?restarts?\b/i.test(query) && /\b(?:pods? (?:are )?restart(?:ed|ing)|restart storm)\b/i.test(answer)) return true;
  const known = new Set(query.toLowerCase().match(/[a-z0-9]+/g));
  const words = answer.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  return words.length > 4 && words.every(w => known.has(w));
}
