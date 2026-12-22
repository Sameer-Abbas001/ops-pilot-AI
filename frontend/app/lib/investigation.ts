import { symptomText } from "./retrieval";
import { observations } from "./incident-report";
import { relatedChecks } from "./ops-library";
import { retrieveGuidance } from "./ops-guidance";
import { incidentRequest } from "./incident-request";
import policy from "./incident-policy.json";
import rules from "./ops-guidance.json";

const fullReport = new RegExp(policy.intent + "|" + rules.explicit, "i");
const specificFormat = /\b(?:json|yaml|code|commands?|scripts?|one sentence|sentences?|bullets?|words?|exactly|only (?:return|list|give)|calculate|how (?:many|long|much)|postmortem)\b/i;
const rollback = /\b(?:roll(?:ing)?[ -]?back|revert(?:ing)?|undo(?:ing)?|restoring the previous)\b/i;
const diagnostic = /\b(?:investigat\w*|troubleshoot\w*|diagnos\w+|isolat\w+|distinguish|differentiate|determin\w+|discriminat\w+|rule out|narrow (?:it|this) down|hypotheses|root cause|comparisons?|can (?:raising|increasing|adding)|what evidence|how (?:would|could) i|how can i tell|what would prove|bottleneck|what (?:could|might|would|should|to|do|can)|how (?:can|do|to|would|should)|where (?:to|would|should|do)|why|checks?|evidence|identify|tell (?:if|whether)|does this prove|(?:could|can|would|might) [^?.!\n]{1,100} explain (?:this|it|that|the \w+))\b/i;

export function asksForInvestigation(query: string) {
  return diagnostic.test(query) &&
    /\b(?:fail\w*|errors?|unavailable|slow\w*|latency|timeout\w*|tim(?:e|es|ed|ing) out|delay\w*|lag|restart\w*|crash\w*|saturat\w*|exhaust\w*|pressure|stuck|incident|outage|degrad\w*|root cause|investigat\w*|hypotheses|troubleshoot\w*|isolat\w*|reject\w*|denied|drop\w*|spike\w*|intermittent\w*|problem|block\w*|bottleneck|202|missing|cached?|cdn|skipped|repeat\w*|falling behind|pending|unschedulable|late|duplicate\w*|backlog|lagging|enospc|nxdomain|servfail|exception\w*|[45]\d\ds?)\b/i.test(query);
}

type Plan = {
  first: string;
  tests: string[];
  detail: string;
  rollback?: string;
};

function database(q: string): Plan | undefined {
  const queries = /\b(?:quer(?:y|ies)|sql|statements?)\b/i.test(q);
  const pool = /\b(?:pool(?:ing)?|connections?|sessions?|poolers?)\b/i.test(q);
  const resource = /\b(?:resource[s ]|cpu|iops|disk|memory|i\/o|quota|throttl\w*)/i.test(q);
  if (!(queries || /\b(?:postgres(?:ql)?|mysql|database|db|rds)\b/i.test(q)) ||
      !(pool || resource) || !/\b(?:load|slow\w*|limit\w*|wait\w*|saturat\w*|latency|timeouts?|throttl\w*|expensive|exhaust\w*|bottleneck|contention)\b/i.test(q)) return;

  return {
    first: "Split one slow request into time waiting for a connection and time executing SQL. Compare both with a healthy window at similar traffic. The first metric to change is the best lead." +
      (/\b(?:adding|more|increas\w*|rais\w*)\b.{0,35}\b(?:connections?|pool)\b/i.test(q)
        ? " More concurrent sessions can increase CPU demand, lock contention and I/O queues when the database is already busy. Confirm spare capacity before changing the pool." : ""),
    tests: [
      "Query load — Compare calls per second, total execution time and time per call by query fingerprint. More calls at similar cost suggest volume. Slower calls for the same inputs point to a plan change, extra reads or lock waits.",
      "Connection saturation — Compare pool acquisition time, pending borrowers and active connections against the pool and database limits. Long waits before SQL starts with normal execution time favor pool contention. Look for long-held or idle transactions.",
      "Resource limits — Align CPU throttling, memory pressure, disk queue depth and I/O latency with configured quotas. Many unrelated queries slowing together as a limit is hit supports a shared bottleneck.",
    ],
    detail: "If query duration rises before the pool fills, slow operations may be holding connections longer. More connections could increase the load. Check blocking sessions and compare existing query plans. To rank the causes, collect the engine, the first slow interval and per-stage timings.",
  };
}

function network(q: string): Plan | undefined {
  if (!/\b(?:firewall|security groups?|network polic(?:y|ies)|networkpolicy|acl|nacl|egress rules?|ingress rules?)\b/i.test(q) ||
      !/\b(?:connect\w*|timeouts?|tim(?:e|es|ed|ing) out|unreachable|cannot reach|traffic|blocked|drops?|denied)\b/i.test(q)) return;
  const resolved = /\b(?:dns|name resolution|hostname|name) (?:still |is )?(?:resolv(?:es|ing|ed)|works?|successful|correct|healthy|ok)\b/i.test(q);
  const first = resolved ? "Name resolution works. A timeout can still occur on the network path or after connection setup." :
    "First identify whether the delay occurs during lookup, connection setup, TLS or the API request.";
  return {
    first: first + " Compare a failing caller with a working caller to the same destination IP, protocol and port at the same time.",
    tests: [
      "Check the actual source IP after NAT, subnet and policy identity. Compare effective ingress and egress rules, priorities and the before/after rule diff for that exact flow. A rule matching only the failing source is a lead.",
      "Correlate timestamps with firewall or flow logs on both sides. A matching deny after the change supports filtering. With TCP, a missing handshake reply can also mean a routing or return-path issue. Missing logs alone prove nothing.",
      "If the connection completes, compare TLS and API access logs by request ID. A request reaching the application shifts the investigation toward server processing or a dependency.",
    ],
    detail: "Verify when the policy became effective on the affected interface. If both callers match the same policy, compare actual routes, proxies and stateless return rules. Check for a different backend behind the same hostname.",
    rollback: "Before rollback, confirm the change ID, activation time, affected flows, matching deny evidence and last working rule. Check the security purpose, exposure, owner approval and a scoped reversal plan. Verify the intended connection recovers and prohibited flows remain blocked. Timing alone is insufficient.",
  };
}

function rollout(q: string): Plan | undefined {
  if (!/\b(?:deploy\w*|roll(?:ed)?[ -]?out|release|new (?:version|revision|image)|upgrad\w*)\b/i.test(q) ||
      !/\b(?:pods?|k8s|kubernetes|eks|gke|aks|containers?|replicas?)\b/i.test(q) ||
      !/\b(?:[45]\d\ds?|5xx|errors?|latency|slow\w*|restart\w*|crash\w*|timeouts?|unhealthy)\b/i.test(q)) return;
  const restarts = q.split(/[.!?,\n]|\b(?:but|however)\b/i).some(part =>
    /\b(?:restart\w*|crash\w*|oomkilled)\b/i.test(part) &&
    !/\b(?:no|zero|without|not|never|0)\b.{0,25}\b(?:restart\w*|crash\w*|oomkilled)\b/i.test(part) &&
    !/\b(?:restarts?|crashes)(?: counts?)?[\s:=]*(?:(?:are|is|remain|remains|stayed|at) )*(?:0|zero|none|unchanged|flat)\b/i.test(part));
  const readiness = /\b(?:unready|not ready|readiness)\b/i.test(q);
  const limits = /\bcpu\b.{0,35}\bmemory\b.{0,30}\b(?:below|under|within|normal|low)\b/i.test(q);
  const status = q.match(/\b(?:http\s*)?5\d\ds?(?:\s+(?:errors?|rate))?(?:\s+(?:rise|rose|jump|jumped|increased|climbed|reach|reached|at|to|is)){0,2}\s+\d+(?:\.\d+)?\s*%/i)
    ?? q.match(/\b\d+(?:\.\d+)?\s*%\s+(?:http\s*)?5\d\ds?\b/i);
  const latency = q.match(/\b(?:latency|p\d\d|response time)\b[^.!?\n]{0,25}?\d+(?:\.\d+)?\s*(?:ms|s|seconds?)\s+(?:to|→|->)\s*\d+(?:\.\d+)?\s*(?:ms|seconds?|s)\b/i);
  const facts = [status?.[0], latency?.[0]].filter(Boolean);
  const resource = limits ? "CPU and memory are reported below limits, so sustained saturation is a weaker lead. Check peaks and termination reasons for short spikes." : "";
  return {
    first: (facts.length ? "You reported " + facts.join(", ") + ". " : "") +
      "Compare errors and latency by pod and revision at similar traffic, using the last healthy window if old pods are gone. Match a failed request ID to its upstream pod" +
      (restarts ? " and restart time. " : ". ") + resource,
    tests: [
      ...(restarts ? ["Crash or probe failure — Inspect previous container logs, last termination reason, exit code and pod events first. A fatal exception before exit favors an app crash. Repeated liveness or startup probe failures followed by a kill favor probe timing. Readiness failure alone does not restart a container."] : []),
      ...(readiness ? ["Readiness — Correlate failed probes and changes to ready endpoints with gateway errors. If readiness flaps while restart counts stay flat, inspect the readiness path, its dependencies and response time. A readiness failure can remove serving capacity without restarting a container."] : []),
      "Release regression — If failures cluster on new pods, compare exception traces, image digest, configuration and secret references against the working revision. Check schema compatibility. A rollout alone does not prove cause.",
      "Dependency or capacity loss — Trace slow requests through database waits and outbound calls. If both versions slow together, look for shared dependency delays. A drop in ready endpoints before latency rises suggests traffic shifted onto fewer pods.",
    ],
    detail: restarts
      ? "Order the first exception, probe failure, change in ready endpoints and latency spike on one timeline. If latency rises first, slow dependencies can cause probe timeouts. If restarts come first, reduced capacity can amplify queuing. Check whether the application or gateway produced each error."
      : "Correlate deployment events, application exceptions and request traces. Check which component produced the error and whether the same request type fails on a healthy replica.",
    rollback: "Consider rollback only if the regression is isolated to the new revision and the prior version is healthy, compatible with current data and approved to restore. Verify error rate, latency and ready capacity at comparable load.",
  };
}

function messaging(q: string): Plan | undefined {
  if (!/\b(?:kafka|consumers?|queue|workers?|broker)\b/i.test(q) ||
      !/\b(?:lag|backlog|rebalance\w*|rebalancing|queue depth|processing delay|falling behind|hot partition|partition skew|partition .{0,20}hot)\b/i.test(q)) return;
  const kafka = /\bkafka\b/i.test(q);
  return {
    first: "Compare arrival rate, successful completions and oldest pending age over the same interval. Find the first point where completions fell behind arrivals.",
    tests: [
      /\b(?:hot keys?|keys? (?:is |are )?hot|key skew|skewed keys?)\b/i.test(q)
        ? "Key distribution — Compare arrivals, completions and lag by routing key, partition and worker. A few keys dominating a busy partition with idle peers point to skew. Broad lag growth with all workers busy favors insufficient capacity. Advancing offsets alone do not prove the group is keeping up."
        : kafka ? "Partition skew — Compare lag and input rate by partition and member. One hot partition with idle peers favors skew. More consumers cannot split a single partition in one group." :
        "Uneven delivery — Compare pending and in-flight work by queue and worker. A busy queue with idle peers suggests routing or assignment constraints.",
      kafka ? "Rebalancing — Align assignment changes and gaps in consumption with group logs, poll intervals and worker restarts. Pauses at each reassignment support churn. Check commit progress separately from processing." :
        "Worker loss — Compare active concurrency, restart events and time waiting for a worker. Rising wait with stable execution time points to insufficient available slots.",
      "Slow processing — Trace the same message from receipt through downstream calls to acknowledgment. Longer call times, throttling or retries before the backlog grows support a dependency bottleneck.",
    ],
    detail: "If arrivals rise first while per-worker completion time stays steady, demand is the stronger lead. If completions stay steady but recorded progress stalls, inspect acknowledgment failures and redelivery. Reconcile unique outcomes before any replay.",
  };
}

function caching(q: string): Plan | undefined {
  if (!/\b(?:redis|cache|memcached)\b/i.test(q) ||
      !/\b(?:hit (?:rate|ratio)|miss(?:es|ing)?|evict\w*|expir\w*|ttl)\b/i.test(q)) return;
  return {
    first: "Compare hits, misses and origin requests per endpoint over equal windows. Check whether traffic or the key set changed before the hit rate moved.",
    tests: [
      "Expiry — Check effective TTLs on representative keys and the rate of expirations. Misses recurring at a shorter lifetime favor expiry.",
      /\b(?:no|zero|0)\s+(?:cache )?evictions?\b/i.test(q) ?
        "Eviction — No evictions were reported. Check whether the counter covers the affected nodes and interval. If it does, prioritize key changes and expiry." :
      "Eviction — Compare evicted keys, memory usage and the configured memory policy. Evictions rising near the memory ceiling with unchanged TTLs favor pressure.",
      "Traffic mix — Compare repeated lookups, distinct keys and key prefixes by client and version. A jump in new keys or a changed namespace with stable eviction and expiry rates suggests cold entries.",
    ],
    detail: "Separate client timeouts from genuine misses. Match a missed key to the origin lookup and subsequent cache write. Repeated misses for the same key despite successful lookups can indicate a failed fill.",
  };
}

function builds(q: string): Plan | undefined {
  if (!/\b(?:build agents?|runners?|ci|builds?|pipelines?)\b/i.test(q) ||
      !/\b(?:fail\w*|intermittent\w*|flak\w*|timeouts?|timed out)\b/i.test(q)) return;
  return {
    first: "Compare the first failing step with a successful run of the same commit. Use existing job logs to separate queue delay, setup, compilation and test execution.",
    tests: [
      "Runner differences — Group failures by agent, image and tool versions. If only one group fails, compare disk space, memory peaks and recent image changes there.",
      "Dependency failure — Align download errors, response codes and registry timings across agents. Failures at the same external call favor a shared dependency.",
      "Test instability — Compare failing test names, execution order, seed and parallelism. Different outcomes on the same input and runner suggest timing or shared state.",
    ],
    detail: "Collect the redacted first error, job ID, runner image and last successful run. If the same step fails on every agent only after a commit, prioritize its code and lockfile diff.",
  };
}

export function investigationAnswer(query: string, analysis: boolean, general = false) {
  const request = incidentRequest(query);
  const directSignal = /\b(?:http (?:413|429|502|504)|enospc|imagepullbackoff|nxdomain)\b/i.test(query) && query.includes("?");
  if ((!diagnostic.test(query) && !directSignal) || /\b(?:what is (?:a|an)|how does|how do (?:you|i) (?:set up|create|install)|give an example|define|explain the difference)\b/i.test(query) || fullReport.test(query) || specificFormat.test(query) ||
      request.checks || request.checksPerCause || request.causes || request.mitigation ||
      /\b(?:mitigat\w*|prevent\w*|remediat\w*|write|give only|only checks|severity)\b/i.test(query) ||
      (!directSignal && /\bfix(?:es)?\b/i.test(query) && !/\bwhy (?:did not|didn['’]t|hasn['’]t|doesn['’]t)\b[^?!.]{0,90}\bfix\b/i.test(query))) return;
  const money = /\b(?:payments?|refunds?|charged?|charges|debits?|settlements?)\b/i.test(query);
  const repeated = /\b(?:twice|two|2|multiple|double|duplicate\w*|repeated|retr(?:y|ies))\b/i.test(query);
  if (money && repeated && /\b(?:emails?|confirmations?|notifications?|receipts?|webhooks?)\b/i.test(query)) {
    return [
      "**What is known** Multiple messages or retries alone cannot establish a duplicate charge. The payment outcome is unconfirmed.",
      "**Read-only checks** Match the same order ID and idempotency key across retry logs, provider transaction IDs and the ledger. Distinguish authorizations and pending holds from captures and settlements.",
      "One committed payment with repeated message IDs suggests redelivery. Multiple sends for one outcome suggest a notification issue. Separate settled transactions for the same intended payment require reconciliation by the payment owner.",
      analysis && "Compare commit, acknowledgment and retry timestamps to determine whether a timeout occurred after success. Check whether parallel handlers reused the same idempotency key.",
      "Do not replay payments or issue refunds from notification counts.",
    ].filter(Boolean).join("\n\n");
  }
  const plans = general ? [] : [network, database, rollout, messaging, caching, builds]
    .map(make => make(query)).filter((p): p is Plan => !!p);
  // Give specialized playbooks and formal reports precedence over broad matches.
  const plan = plans.length === 1 ? plans[0] :
    general && (directSignal || asksForInvestigation(query) || /\b(?:different|inconsistent|unexpected|diverg\w*|mismatch\w*)\b/i.test(query)) ? evidencePlan(query) : undefined;
  if (!plan) return;
  const wantsRollback = !request.excludesChanges && rollback.test(query);
  const decision = plan.rollback ?? "Before rollback, confirm which change preceded the first regression, compare an unaffected group, verify the prior state is compatible and obtain approval. Define the recovery metric and stop condition.";
  return [
    "**First check** " + plan.first.trim(),
    plan.tests.length === 1 ? "**What the result means** " + plan.tests[0] :
      "**How to tell the causes apart**\n\n" + plan.tests.map((s,i) => (i+1) + ". " + s).join("\n"),
    analysis && "**How to interpret the results** " + plan.detail,
    wantsRollback && "**Rollback decision** " + decision,
  ].filter(Boolean).join("\n\n");
}

// A plausible-sounding summary is insufficient for a diagnostic question.
// Keep explicit formatting contracts and non-incident questions on their existing path.
export function needsBetterChecks(query: string, answer: string) {
  if (!asksForInvestigation(query) || specificFormat.test(query)) return false;
  const dnsWorks = /\b(?:dns resolves|dns works|name resolution works)\b/i.test(query);
  // Do not accept measurements Gemma invented for the current incident.
  const values = /\b\d+(?:\.\d+)?\s*(?:%|ms\b|s\b|minutes?\b|seconds?\b|hours?\b|mib\b|gib\b|mb\b|gb\b)/gi;
  const supplied = new Set(query.toLowerCase().match(values));
  if (answer.toLowerCase().match(values)?.some(n => !supplied.has(n))) return true;
  const meaningful = (s: string) => s.toLowerCase().match(/[a-z]{4,}/g) ?? [];
  const terms = new Set(meaningful(query));
  if (new Set(meaningful(answer).filter(term => !terms.has(term))).size < 4) return true;
  if (dnsWorks && /\b(?:dns (?:failure|resolution failure|records?)|check (?:the )?dns)\b/i.test(answer)) return true;
  const evidence = /\b(?:log\w*|trac\w*|metrics?|rates?|duration|events?|timings?|timestamps?|counters?|waits?|latency|throughput|versions?|limits?|status|utili[sz]ation|configuration|queues?|errors?|requests?|outputs?|records?|diff|digests?)\b/i;
  const action = /\b(?:compare|correlate|measure|trace|match|inspect|group|contrast|review|count|verify|look (?:at|for)|check)\b/i;
  const interpretation = /\b(?:if|when|while|before|after|between|against|versus|vs|relative to|indicates?|suggests?|supports?|points? to|favors?)\b/i;
  return !action.test(answer) || !evidence.test(answer) || !interpretation.test(answer) ||
    (rollback.test(query) && !incidentRequest(query).excludesChanges && !rollback.test(answer));
}

export function diagnosticFallback(query: string) {
  if (specificFormat.test(query)) return;
  const signals = observations(query);
  const checks = [...new Set([
    ...relatedChecks(query),
    ...signals.map(s => s.domain.check),
    ...retrieveGuidance(query),
  ])].slice(0, 3);
  const decision = rollback.test(query) && !incidentRequest(query).excludesChanges;
  return [
    "**Cause unconfirmed** I couldn’t verify a specific diagnosis. Match a failing operation to a successful one under similar load. Compare timestamps at each step to locate the first difference.",
    checks.length && "**Read-only checks**\n\n" + checks.map(s => "- " + s).join("\n"),
    "If the failure follows one version or host, compare its configuration and logs with a healthy peer. If all groups slow at the same step, inspect that shared dependency first.",
    decision && "Before rollback, verify the change affected that step, check compatibility of the previous state and obtain approval. Define what must recover and when to stop.",
    "**Evidence needed** Share the affected component, first failure time and a redacted error or trace from the failing step.",
  ].filter(Boolean).join("\n\n");
}


// Match failure signals separately so a request can include more than one
// layer. A match offers a comparison, never a claim about live infrastructure.
type Check = [RegExp, string, string, string];
const comparisons: Check[] = [
  [/\b(?:cdn|edge cache|stale (?:asset|version)|old (?:asset|version))\b/i,
    "Version and cache", "Match the same URL, cache key and request ID across the edge and origin. Compare response age, cache status, validators and release identifiers with the serving target.",
    "An old response on a cache hit with a current origin favors stale content. Old versions on origin misses tied to specific replicas favor mixed routing. Check traffic weights, deployment status and region before changing the cache."],
  [/\b(?:object storage|object upload|storage bucket|multipart upload|upload(?:ing|ed)? (?:large )?(?:files?|objects?))\b/i,
    "Write outcome", "Match the request and upload IDs to the object key. Check the committed object version, length and checksum against the intended content and inspect any incomplete multipart state.",
    "A timeout can follow a successful write. Separate pending uploads from committed versions. Confirm the storage API's conditional write or idempotency semantics before retrying, especially for versioned objects."],
  [/\b(?:http(?: status)? 202|202 accepted|accepted for processing)\b/i,
    "Asynchronous acceptance", "HTTP 202 only acknowledges acceptance. Do not mark the work complete from this response. Follow the operation ID to the job status and terminal result.",
    "Compare expected item IDs with durable outcomes and recipient acknowledgments. A worker success alone may mean handoff to another queue. Reconcile pending, failed and duplicate items before retrying."],
  [/\b(?:persistentvolumeclaims?|pvcs?|persistent volume claims?)\b/i,
    "Volume binding", "Read the claim events and its storage class, requested size, access modes, volume mode and selectors. Compare them with available volumes.",
    "An available volume may fail a binding requirement. For delayed binding, check the consuming pod, node affinity and allowed zones. For dynamic provisioning inspect provisioner events and quota."],
  [/\b(?:single[- ]threaded|single[- ]core|one core|per[- ]core|hot thread)\b/i,
    "Per-thread saturation", "A single runnable thread can saturate one core while machine-wide CPU looks low. Compare per-thread CPU, run queue, throughput and pending work over the same interval.",
    "A hot thread at its CPU ceiling with flat throughput and growing backlog supports a serial bottleneck. A thread spending most of its time blocked instead points to locks or I/O. Check effective CPU quotas too."],
  [/\b(?:etl|change data capture|checkpoint(?:s|ed)?|source ranges?|incremental import)\b/i,
    "Data coverage", "Compare source ranges and high-water marks with the last committed checkpoint. Trace missing record IDs through extraction, filter decisions, rejection logs and durable writes.",
    "Absent source reads across an offset gap favor a skipped range. Records read but excluded by a predicate favor filtering. Check whether the checkpoint advanced before the destination committed. Reconcile by partition before any replay."],
  [/\b(?:pagination|page token|next cursor|cursor pagination|second page)\b/i,
    "Page boundaries", "Compare adjacent requests and returned IDs against one consistent snapshot. Verify that the next request used the returned cursor, same filters, direction and sort.",
    "A reused cursor or wrong boundary can repeat a whole page. If boundaries are correct, check for ties without a unique ordering key. Inserts or deletes can also shift offset pages between reads."],
  [/\b(?:test restore|backup completeness|restore verification|missing (?:rows|tables|records) after restore)\b/i,
    "Restore coverage", "Verify the recovery point, included resources, backup manifest and replay logs. Compare an isolated restore with a consistent source snapshot at the same point.",
    "Compare per-table counts, record ranges and integrity checks. Missing items in the backup suggest capture scope or retention. Items present in the backup but absent after restore suggest restore filtering, replay gaps or errors."],
  [/\b(?:nxdomain|servfail|dns (?:answers?|records?|lookup|resolv\w*|errors?|failure|timeouts?)|name resolution fail\w*)\b/i,
    "DNS", "Compare the exact fully qualified name, record type, response code and remaining TTL from both resolvers with the authoritative answer for the same DNS view.",
    "NXDOMAIN means the name was reported nonexistent. A cached negative answer can persist after a record is created. Consistent differences by client network suggest split DNS or different forwarding rules. SERVFAIL and timeouts are separate failures."],
  [/\b(?:tls|ssl|mtls|x509|certificate|certificates)\b/i,
    "TLS", "Compare the served certificate chain, hostname, SNI, expiry and client clock for the same endpoint on a failing and a working client.",
    "Different certificates point to listener bindings or routing. If both get the same chain, compare trust stores and missing intermediates. A browser may have a cached intermediate. Keep verification enabled."],
  [/\b(?:413s?|payload too large|request entity too large)\b/i,
    "Request size", "Compare the actual request body size, including multipart overhead, with effective size limits at the CDN, gateway, proxy and application on the affected route.",
    "Match a request ID to the first layer returning 413. If the same payload succeeds directly and never reaches the application through the proxy, check the proxy route and upstream limits first. Verify both tests used equivalent encoding. Raising CPU will not change a configured body size limit."],
  [/\b(?:502s?|504s?|bad gateway|gateway timeout|reverse proxy|upstream reset)\b/i,
    "Gateway", "Match a failed request ID across the proxy and upstream, including retries, actual target, upstream status and time to first byte.",
    "An upstream 200 may belong to a different attempt or precede a truncated response. With a matching ID check proxy logs for reset, invalid headers or deadline expiry. With no matching request check target selection, TCP and TLS. Compare configured deadlines with elapsed times at each hop. Check committed outcomes before retrying a timed-out write."],
  [/\b(?:enospc|no space left|disk (?:space|full)|inode\w*|filesystem (?:full|usage))\b/i,
    "Storage", "Identify the actual mount for the failing path inside the process namespace. Compare available blocks, free inodes and applicable quotas there.",
    "Free bytes with no free inodes can explain failed file creation. A full writable layer or temporary mount can differ from the host disk. If usage totals disagree, check open deleted files. Preserve evidence before cleanup."],
  [/\b(?:pending pods?|pods? (?:are |remain |stuck (?:in )?)?pending|unschedulable|failedscheduling)\b/i,
    "Pod placement", "Read scheduler events and the PodScheduled condition. Compare CPU and memory requests with remaining allocatable capacity on eligible nodes.",
    "Low observed CPU does not guarantee room for resource requests. Check affinity, taints, topology and volume binding. If already scheduled, inspect image pulls, init containers and mount events."],
  [/\b(?:replication lag|replica(?:tion)? (?:is )?(?:lag\w*|behind|slow|stale)|replay lag|standby lag|stale reads?)\b/i,
    "Replication", "Compare source log generation with sent, received and replayed positions over time. Verify which replica served the read.",
    "A widening sent-to-received gap favors transport or receiver delay. Received data accumulating ahead of replay favors apply contention, locks or disk pressure. In PostgreSQL compare WAL positions rather than relying on last replay time during idle periods."],
  [/\b(?:jwt|jwks|signing key|signature verification|token (?:validation|verification|expiry))\b/i,
    "Token verification", "Compare redacted failure categories by verifier instance, token issue time and key ID. Check effective key-set versions and refresh timestamps against the issuer.",
    "An unknown key on only some replicas suggests cache or rotation drift. If keys match, compare clock skew, expiry, audience and issuer. Never expose raw tokens or bypass verification."],
  [/\b(?:duplicate\w*|twice|redeliver\w*|double[ -]charg\w*)\b/i,
    "Repeated operations", "Trace one business key through job IDs, attempt IDs, acknowledgments, idempotency records and committed outcomes. Count actual side effects separately from notifications.",
    "A commit followed by a timeout and another attempt favors retry after success. Overlapping distinct run IDs favor concurrent execution. Repeated deliveries with one commit need a different response. Do not replay or refund on this evidence alone."],
  [/\b(?:schedul\w*|cron|batch|jobs?|worker|enqueue\w*)\b/i,
    "Work timing", "For one delayed job, align scheduled time, enqueue, worker start, completion and delivery timestamps. Compare with an on-time run using the same clock basis.",
    "A gap before enqueue points to scheduling. Queue wait points to worker availability. Long execution points to processing or downstream calls. A delay after completion isolates delivery."],
  [/\b(?:tenant|customer|region|zone|shard)s?\b/i,
    "Scope", "Compare the same operation for affected and healthy groups at matched traffic, payload size and version. Break down latency and error rate by tenant, region and backend.",
    "If failures follow one group across hosts, inspect its configuration, quotas and data distribution. If several groups fail on one backend, check that backend's capacity and dependencies."],
  [/\b(?:deadlock\w*|lock waits?|lock contention|blocked (?:queries|transactions?)|(?:sql|update|insert|delete|query|transaction|statement)s? (?:is |are |was |remain )?blocked)\b/i,
    "Locking", "Inspect the blocking chain, transaction ages, waiting statements and lock modes during the slow window.",
    "Several sessions waiting on one long transaction favor blocking. A cycle in a deadlock report points to conflicting lock order. Slow execution without lock waits needs a different explanation."],
  [/\b(?:429s?|too many requests|rate limit\w*|throttled requests)\b/i,
    "Rate limits", "Identify the component issuing the rejection. Compare effective quota, scope, window, Retry-After and attempts per unique operation.",
    "Rising attempts at flat unique demand suggests retry amplification. Rejections at lower demand for the same identity suggest a policy or shared-counter change."],
  [/\b(?:oomkilled|oom kills?|out of memory|memory pressure|memory leak)\b/i,
    "Memory", "Align termination reason and peak working set with the effective container limit and node pressure. Compare affected and healthy instances at equal load.",
    "An increasing baseline after demand falls suggests retained memory. Peaks tracking concurrency suggest transient allocation. A node-wide event can affect unrelated workloads. Exit code 137 alone does not establish an OOM kill."],
  [/\b(?:slow\w*|latency|p9[059]|[45]\d\ds?|timeouts?|timed out)\b/i,
    "Request timing", "Compare a slow and healthy trace for the same operation. Separate queueing, connection acquisition, network, application and dependency duration.",
    "Find the first span whose duration diverged before retries or queue growth. A rise across versions at one shared dependency weakens a release-only explanation."],
];

function evidencePlan(query: string): Plan | undefined {
  const clauses = symptomText(query).split(/[.!?,\n]|\b(?:but|however)\b/i)
    .filter(s => !/\b(?:no (?!space left)|without |never |not |ruled out|resolved\b|absent\b)/i.test(s));
  const matches = comparisons.filter(([pattern]) => clauses.some(c => pattern.test(c)));
  const topics = relatedChecks(query);
  // An HTTP status or direct error is more informative than generic timing advice.
  const selected = matches.filter(m => m[1] !== "Request timing" || (matches.length === 1 && !topics.length)).slice(0, 3);
  const tests = selected.map(([,label,check,why], i) =>
    label + " — " + (i === 0 ? why : check + " " + why));
  if (!tests.length) tests.push(...topics);
  if (!tests.length) return;
  return {
    first: selected[0]?.[2] ?? "Compare the first failing operation with a successful one in the same time window at comparable traffic.",
    tests,
    detail: selected.length > 1
      ? "Check whether " + selected[0][1].toLowerCase() + " changed before " + selected[1][1].toLowerCase() + " on the same operation. Reverse the order of investigation if the timeline contradicts that sequence."
      : "Line up the first failure with changes in configuration, demand and dependencies. A change that also affected healthy requests is weaker evidence. Keep the cause open until the timing and scope fit.",
  };
}

