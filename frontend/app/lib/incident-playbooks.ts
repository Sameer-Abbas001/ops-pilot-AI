import { incidentRequest } from "./incident-request";

type Plan = {
  hypothesis?: string;
  reasoning?: string;
  causes?: readonly string[];
  checks: readonly string[];
  evidence?: string;
  mitigation?: string;
  rollback?: string;
};

const rollout = /\b(?:rollout|rolled out|deployment|deployed)\b/i;
const onlyNew = /\bonly (?:(?:affects?|impacts?) )?(?:the )?(?:new|updated|replacement) (?:[a-z\d]+[-.][a-z\d.-]* )?(?:pods|replicas|instances)\b/i;
const risingLoad = /\b(?:traffic|load|request rate|request volume) (?:doubled|tripled|rose|increased|spiked|surged)\b/i;
const diskPressure = /\b(?:no space left on device|out of disk space|(?:disk|filesystem|volume)(?: usage)? (?:hit|reached|is at) (?:9[5-9]|100)\s*%)/i;
const rollbackWhenIsolated = "Consider rollback if failures are isolated to the new revision and the previous revision is healthy and safe to restore.";

type FixedPlaybook = { signals: readonly RegExp[]; plan: Plan };

const comparisonPlaybooks: readonly FixedPlaybook[] = [
  {
    signals: [/\b429\b/i, /\b(?:gateway|proxy|rate limit)\b/i, /\b(?:limit|quota)\b/i, /\b(?:counter|bucket)s?\b|\bcount\w* [^.!?]{0,48}\btogether\b/i],
    plan: {
      causes: ["A lower customer-specific limit or a different rate-limit window now applies.", "Requests from multiple customers increment the same counter."],
      checks: [
        "Compare the effective limit, window, and policy for the affected customer before and after the update. A lower allowance at the same traffic explains earlier throttling.",
        "Match gateway request IDs to the rate-limit counter key using existing logs or traces. Requests from distinct customers incrementing the same key support a shared counter.",
      ],
    },
  },
  {
    signals: [/\b503\b/i, /\b(?:rolling|rollout|deploy\w*)\b/i, /\b(?:terminat\w*|shut(?:ting)? down|drain\w*)\b/i, /\b(?:not ready|unready|readiness|weren[’']t ready)\b/i],
    plan: {
      causes: ["Traffic could still be reaching old pods during shutdown.", "Traffic could be reaching new pods before they are ready."],
      checks: [
        "Match each 503 to its upstream pod in ingress logs and compare the request time with old-pod termination events.",
        "Match 503s routed to new pods with their first Ready event. Requests that arrived earlier support premature routing.",
      ],
    },
  },
  {
    signals: [/\bduplicat\w*\b/i, /\b(?:emails?|messages?)\b/i, /\bredeliver\w*\b/i, /\bpublish\w*\b/i],
    plan: {
      causes: ["The broker may have redelivered a message after the first email was sent.", "The producer may have published more than once for the same order or event."],
      checks: [
        "Match the order or event ID to one successful publish and repeated deliveries of the same message ID. Compare the first email send time with its acknowledgment.",
        "Group successful producer publishes by order or event ID. Two publishes that led to emails support double-publishing, even if the message IDs differ.",
      ],
    },
  },
];

const playbooks: readonly FixedPlaybook[] = [
  {
    signals: [/\bread[- ]only file\s*system\b/i, /\b(?:logged|reported|recorded|showed) (?:disk|storage|block device) (?:i\/o|io) errors?\b|\b(?:disk|storage|block device) (?:i\/o|io) errors? (?:preceded|were logged before)\b/i, /\b(?:only[^.!?\n]*\bon|isolated to|limited to)\s+(?:one|a single) node\b/i],
    plan: {
      hypothesis: "Storage I/O errors may have forced the affected filesystem into read-only mode.",
      reasoning: "The impact is isolated to one node and the I/O errors preceded the write failures.",
      checks: [
        "Verify whether the mount for the failing path is read-only.",
        "Match kernel or storage errors around the failure to the device backing that mount.",
        "Compare the affected mount's volume settings with those on a healthy node.",
      ],
      mitigation: "If confirmed, cordon the node. Drain only after checking rescheduling capacity, disruption budgets, and volume mobility.",
    },
  },
  {
    signals: [/\b(?:gateway|proxy|load balancer)\b[^.!?\n]{0,45}\b502\b|\b502 (?:via|through|at) (?:the )?(?:gateway|proxy|load balancer)\b/i, /\bdirect (?:requests?|calls?|probes?)\b(?:(?!\b(?:not|never|also fail)\b)[^.!?\n]){0,85}\b(?:succeed|work|pass|return (?:http )?2\d\d)\b/i],
    plan: {
      hypothesis: "The failure likely lies on the gateway-to-backend path.",
      reasoning: "Direct requests work, while the gateway may use different targets, protocol, or routing settings.",
      checks: [
        "Review gateway logs for upstream errors such as connection failures, TLS errors, or invalid responses.",
        "Compare the gateway's targets, ports, and protocol with the successful direct requests.",
        "Compare the failing request's host and path with the successful direct request.",
      ],
      mitigation: "If an upstream setting is wrong, restore the verified working gateway configuration and check whether 502s fall.",
    },
  },
  {
    signals: [/\brenewed\b[^.!?\n]{0,45}\bcert(?:ificate)?\b|\bcert(?:ificate)? (?:was|has been) renewed\b/i, /\bcert(?:ificate)? (?:has )?expired\b|\bexpired (?:tls |ssl )?cert(?:ificate)?\b/i, /\b(?:only|isolated to|limited to)\b[^.!?\n]{0,60}\bone(?: of (?:our |the )?(?:two|three|\d+))? load balancers?\b/i],
    plan: {
      hypothesis: "One load balancer likely still serves the expired certificate.",
      reasoning: "Clients see the error through just one endpoint after certificate renewal.",
      checks: [
        "Compare the certificates served by both load balancers for the same hostname and SNI.",
        "Inspect the affected HTTPS listener's certificate binding for that hostname.",
      ],
      mitigation: "If the listener still serves the expired certificate, attach the renewed certificate and verify what the endpoint presents.",
    },
  },
  {
    signals: [rollout, onlyNew, /\b(?:imagepullbackoff|errimagepull)\b/i],
    plan: {
      hypothesis: "An image pull failure is blocking the new pods from starting. The pull error will distinguish an invalid reference from registry access problems.",
      checks: [
        "Read the exact image pull error in the affected pod's events.",
        "Use the error to check the new image tag or digest and compare the pull secret reference with the working revision.",
        "Check whether the affected nodes can reach the registry.",
      ],
      rollback: rollbackWhenIsolated,
    },
  },
  {
    signals: [/\b(?:database|db|postgres(?:ql)?|mysql) (?:connection )?pool (?:is |was |became )?(?:full|saturated|exhausted|at capacity)\b/i, /\bexport(?: job)? (?:started|began)\b/i],
    plan: {
      hypothesis: "The export likely tied up connections needed by the API.",
      reasoning: "API latency rose when the export started and the pool is full. Pool wait time and connection ownership can establish whether they are related.",
      checks: [
        "Measure API connection-acquisition wait time and pending borrowers in the affected pool.",
        "Check how many connections the export holds in that pool and for how long.",
      ],
      mitigation: "If the export is driving pool waits and interruption is safe, throttle or pause it and verify that acquisition wait falls.",
    },
  },
  {
    signals: [
      /\b(?:cpu (?:quota|limit) change|(?:set|added|changed|reduced|lowered) (?:the )?cpu (?:quota|limits?))\b/i,
      /\b(?:cfs )?throttled (?:time|periods) (?:rose|increased|spiked)\b/i,
      /\b(?:latency spikes?|latency (?:rose|increased|spiked)|(?:got|became) slower)\b/i,
    ],
    plan: {
      hypothesis: "CPU throttling after the quota change may be contributing to latency spikes.",
      reasoning: "Compare the affected pods with healthy peers to see whether throttling and request latency rise together under similar load.",
      checks: [
        "Compare effective CPU quotas and the fraction of CPU periods throttled on affected and healthy pods.",
        "Align throttling and latency over time for the same endpoints and comparable request load.",
      ],
      mitigation: "If the quota change accounts for the latency and nodes have CPU headroom, restore the previous healthy quota on a small subset. Verify that throttling and latency fall before expanding the change.",
      rollback: rollbackWhenIsolated,
    },
  },
  {
    signals: [diskPressure, /\b(?:inodes? (?:usage |use )?(?:is |at |reached |hit )+100\s*%|no free inodes\b)/i],
    plan: {
      hypothesis: "Inode exhaustion is likely blocking file creation.",
      reasoning: "New files require free inodes even when there is disk space available.",
      checks: [
        "Verify inode usage on the filesystem that contains the failing write path.",
        "Check which directories on that filesystem account for the inode usage.",
      ],
      mitigation: "If confirmed, use approved cleanup for files verified to be stale and unused, then check that free inodes recover.",
    },
  },
  {
    signals: [diskPressure, /\blog rotation (?:has )?(?:stopped|failed|broke|was disabled|did not run)\b|\b(?:failed|broken|disabled) log rotation\b/i],
    plan: {
      hypothesis: "Failed rotation likely allowed logs to fill the filesystem.",
      checks: [
        "Identify the largest files on the affected filesystem and check which logs are closed.",
        "Review the last rotation result and its errors.",
      ],
      mitigation: "If closed logs account for the pressure and retention permits, move them to an approved separate filesystem and restore rotation.",
    },
  },
  {
    signals: [rollout, risingLoad, /\b(?:old and new|both) (?:pods|versions|revisions) (?:are equally affected|fail at the same rate|show similar errors|see errors|have equal error rates)\b/i],
    plan: {
      causes: ["Higher traffic saturated shared capacity.", "The rollout changed shared configuration or dependency behavior used by both revisions."],
      checks: [
        "Compare old-version error rates before and after the rollout at matched request rates, request mix, and capacity. Errors that track load favor saturation. A jump at matched load favors a shared change.",
      ],
    },
  },
  {
    signals: [
      /\b(?:pods|workloads) in one namespace (?:time out when resolving|cannot resolve)\b/i,
      /\b(?:can reach|can access|connect to) (?:those |the same )?services by ip\b/i,
      /\bin another namespace (?:can )?resolve the same names\b/i,
    ],
    plan: {
      hypothesis: "The affected namespace may have a resolver configuration or DNS connectivity problem.",
      checks: [
        "Compare resolver settings and identical fully qualified DNS queries from both namespaces.",
        "Inspect policies and existing flow logs for UDP and TCP port 53 traffic to the configured resolver.",
      ],
      evidence: "Change DNS access only if policy or flow evidence shows DNS traffic from the affected pods is blocked.",
    },
  },
  {
    signals: [
      /\b(?:broker (?:shows|reports|logged) redelivery|redelivered|retried the same message)\b/i,
      /\b(?:handler|consumer)\b[^.!?\n]{0,55}\b(?:committed successfully|completed the side effect|reported a successful commit)\b/i,
      /\b(?:renewal fail(?:ed|ure)|lease (?:expired|was lost)|lost ownership)\b/i,
    ],
    plan: {
      causes: [
        "The handler may have committed the work before its acknowledgement reached or was accepted by the broker.",
        "The consumer may have lost its lease or delivery ownership before acknowledging, making the message eligible for another delivery.",
      ],
      checks: [
        "Trace the same message ID through commit, acknowledgement or rejection, and redelivery timestamps.",
        "Compare the renewal failure and any ownership or reassignment events with the acknowledgement and redelivery.",
      ],
      evidence: "A commit followed by a missing, rejected, or late acknowledgement would explain duplicate delivery. Use ownership events to test whether the renewal failure caused that gap.",
    },
  },
  {
    signals: [
      /\b(?:one|single|one affected) partition(?:['’]s)? (?:consumer )?lag (?:grew|grows|rose|increases|is growing)\b/i,
      /\b(?:others|other partitions) (?:are|remain|stay) (?:stable|healthy)\b/i,
    ],
    plan: {
      hypothesis: "The lag is localized. The affected partition may receive more work or its consumer may process it more slowly.",
      reasoning: "Stable aggregate throughput can hide a problem on one partition.",
      checks: [
        "Compare message arrival, processing, and offset advancement rates for the affected and healthy partitions.",
        "Compare per-message processing time, errors, and consumer saturation at similar incoming rates.",
      ],
      evidence: "Moving work is justified if the affected consumer processes comparable load more slowly, the bottleneck follows that consumer rather than a hot partition, and another consumer has capacity.",
    },
  },
  {
    signals: [
      /\b(?:signing key rotation|signing keys? (?:was |were )?rotated|rotated (?:the )?(?:token )?signing key)\b/i,
      /\b(?:older?|existing|pre-rotation) (?:login |access )?tokens?\b/i,
      /\b401\b/i,
      /\b(?:new|fresh) (?:login )?(?:sessions?|tokens?|logins?) (?:work|succeed|are accepted)\b/i,
    ],
    plan: {
      hypothesis: "The verifier may no longer accept the key used by older tokens. Expired tokens are another possibility.",
      checks: [
        "Compare redacted authentication failure reasons for older tokens with successful new sessions on the same route. Look for an unknown signing key, signature failure, or expiration.",
        "Compare safe token metadata such as key ID and expiry with the verifier's active key set and rotation timeline. Keep complete tokens and signing keys out of diagnostics.",
      ],
      evidence: "Older tokens that remain unexpired but fail with an unknown key ID support a verifier key-set mismatch.",
    },
  },
  {
    signals: [
      /\b(?:scheduled|batch|background) job\b/i,
      /\b(?:duplicate (?:rows|records|writes))\b/i,
      /\btimeout\b/i,
    ],
    plan: {
      causes: [
        "The first attempt may have committed before the caller timed out, then a retry wrote the same records again.",
        "Two job executions may have overlapped and processed the same records independently.",
      ],
      checks: [
        "For the same affected business keys, compare timestamps, job-run IDs, attempt IDs, and database commit outcomes. One run with multiple attempts favors a retry. Different overlapping runs favor concurrent execution.",
      ],
      evidence: "Confirm whether the first write committed before the timeout and whether the duplicate came from a retry or a different job run before deciding what to change.",
    },
  },
  {
    signals: [/\b(?:got slower|slowed down|latency (?:rose|increased|spiked))\b/i, /\bno\b[^.!?\n]{0,100}\b(?:deployment|release) timeline\b[^.!?\n]{0,65}\btraffic (?:data|metrics)\b[^.!?\n]{0,45}\bdependency (?:data|metrics)\b/i],
    plan: {
      causes: ["Requests may be spending more time waiting in an internal queue or being processed by the app.", "Requests may be spending more time waiting for a dependency."],
      checks: [
        "Compare slow and healthy request traces or timing logs for the same endpoint. An increase in internal time favors the first hypothesis. A rise in downstream wait favors the second.",
      ],
      evidence: "Before recommending a change, establish which part of the request got slower and correlate it with the rollout timeline, traffic, or dependency health. Gather timings if existing telemetry lacks them.",
    },
  },
];

const units: Record<string, number> = {
  ki: 1024, mi: 1024 ** 2, gi: 1024 ** 3, ti: 1024 ** 4,
  kb: 1000, mb: 1000 ** 2, gb: 1000 ** 3, tb: 1000 ** 4,
  ms: 0.001, millisecond: 0.001, s: 1, sec: 1, second: 1,
  m: 60, min: 60, minute: 60, h: 3600, hr: 3600, hour: 3600,
};

function reduction(previous: string, previousUnit: string, current: string, currentUnit: string) {
  function scale(unit: string) {
    const name = unit.toLowerCase().replace(/ib$/, "i");
    return units[name] ?? units[name.replace(/s$/, "")];
  }
  return Number(current) > 0 && Number(previous) * scale(previousUnit) > Number(current) * scale(currentUnit);
}

function memoryPlan(question: string): Plan | null {
  const change = question.match(/\bmemory limits?\s+(?:(?:was |were )?(?:changed |dropped |reduced |lowered |cut ))?from\s+(\d+(?:\.\d+)?)\s*([kmgt](?:ib?|b))\s+to\s+(\d+(?:\.\d+)?)\s*([kmgt](?:ib?|b))\b/i);
  if (!change || !/\boomkilled\b/i.test(question) || !/\b(?:pod|container)s?\b/i.test(question) || !reduction(change[1], change[2], change[3], change[4])) return null;
  const previous = change[1] + " " + change[2];
  const limit = change[3] + " " + change[4];
  return {
    hypothesis: "The lower " + limit + " limit likely contributed to the container OOM kills.",
    reasoning: "Confirm which limit was applied and whether memory approached that limit before termination.",
    checks: [
      "Verify the affected container's effective memory limit and last termination reason.",
      "Check memory peaks before restarts using existing container or node telemetry.",
    ],
    mitigation: "If the lower limit caused the failures and nodes have capacity, restore " + previous + " and verify restarts stop.",
  };
}

function ttlPlan(question: string): Plan | null {
  const change = question.match(/\bcache(?:['’]s)?\s+(?:ttl|time[- ]to[- ]live)\s+(?:(?:was )?(?:changed |reduced |cut |lowered ))?from\s+(\d+(?:\.\d+)?)\s*(milliseconds?|ms|seconds?|secs?|s|minutes?|mins?|m|hours?|hrs?|h)\s+to\s+(\d+(?:\.\d+)?)\s*(milliseconds?|ms|seconds?|secs?|s|minutes?|mins?|m|hours?|hrs?|h)\b/i);
  if (!change || !/\b(?:hit rate (?:fell|dropped|declined|decreased)|misses (?:rose|increased|spiked))\b/i.test(question) || !reduction(change[1], change[2], change[3], change[4])) return null;
  return {
    hypothesis: "The shorter TTL likely increased cache misses.",
    checks: [
      "Verify the effective TTL on affected keys is " + change[3] + " " + change[4] + ".",
      "Compare expiration-related misses and database calls by endpoint before and after the change.",
    ],
    mitigation: "If expirations explain the misses and freshness permits, restore the previous TTL of " + change[1] + " " + change[2] + ".",
  };
}

function workerPlan(question: string): Plan | null {
  const change = question.match(/\b(?:worker|consumer) concurrency (?:was )?(?:dropped|fell|decreased|reduced|lowered|cut) from ([1-9]\d*) to ([1-9]\d*)\b/i);
  if (!change || Number(change[1]) <= Number(change[2]) || !/\b(?:queue(?: depth| size| backlog)?|backlog|pending jobs) (?:grew|rose|increased|climbed|jumped|spiked|built up)\b/i.test(question)) return null;
  return {
    hypothesis: "Reduced worker concurrency likely lowered throughput, so arrivals began to outpace completions.",
    checks: [
      "Verify the effective concurrency and active worker count.",
      "Compare arrivals with completions per minute before and after the change.",
    ],
    mitigation: "If the concurrency change explains the backlog and downstream systems have capacity, raise concurrency gradually toward " + change[1] + ".",
  };
}

function jobTimingPlan(question: string): Plan | null {
  const request = incidentRequest(question);
  if (request.causes !== 2 || request.checks !== 2 || !/\bread[- ]only\b/i.test(question)
    || !/\b(?:jobs?|exports?|tasks?)\b/i.test(question)
    || !/\b(?:queue time|queue wait|time in (?:the )?queue|wait(?:ing)? for (?:a |the )?worker)\b/i.test(question)
    || !/\b(?:execution time|processing time|runtime|running on (?:a |the )?(?:worker|one))\b/i.test(question)) {
    return null;
  }
  return {
    causes: ["Jobs wait longer for a free worker.", "Jobs take longer to process once a worker starts them."],
    checks: [
      "Compare queued-to-started times for similarly sized jobs using job IDs in existing logs or traces. A longer interval points to queueing.",
      "Compare started-to-finished times for those same jobs. A longer interval points to slower execution. Both delays can contribute.",
    ],
  };
}

function dependencyPlan(question: string): Plan | null {
  const dependency = question.match(/\btimeouts? (?:to|calling) ([a-z][a-z\d]*(?:[.-][a-z\d]+)+)\b/i)?.[1];
  if (!dependency || !rollout.test(question) || !onlyNew.test(question) || risingLoad.test(question)) return null;
  return {
    hypothesis: "The rollout likely disrupted calls from the new revision to " + dependency + ".",
    reasoning: "Only the new revision is reported affected. An endpoint, timeout, or connectivity difference could account for the timeouts.",
    checks: [
      "Compare request errors and downstream timeout rates by revision at comparable traffic.",
      "Compare connection errors and downstream call timings from old and new instances.",
      "Compare effective endpoint and timeout settings between the two revisions.",
    ],
    rollback: rollbackWhenIsolated,
  };
}

function serviceRolloutPlan(question: string): Plan | null {
  if (!rollout.test(question) || !onlyNew.test(question) || risingLoad.test(question)
    || !/\b(?:return|serve|show|respond with) (?:http )?503\b/i.test(question)
    || !/\b(?:old|previous) (?:pods|replicas|instances) (?:remain |are |stay )?healthy\b/i.test(question)) return null;

  return {
    hypothesis: "A readiness, routing, or startup configuration difference in the rollout may explain the new replicas' 503s.",
    reasoning: "Old replicas are healthy. First determine whether the Service excludes the new replicas or routes to them and receives an error.",
    checks: [
      "Compare pod readiness and Service endpoint membership for old and new replicas.",
      "Match the 503s with gateway or Service-facing request logs and new-pod logs to identify which component returns them.",
      "Compare the affected revision's readiness probe, ports, and startup configuration with the healthy revision.",
    ],
    mitigation: "If the failure is isolated to the rollout and the prior revision is healthy and safe to restore, stop the rollout and return traffic to the healthy revision.",
    rollback: rollbackWhenIsolated,
  };
}

export function incidentPlaybookAnswer(question: string, mode: "quick" | "analysis") {
  const request = incidentRequest(question);
  const open = !request.checks && !request.checksPerCause && !request.causes &&
    /\b(?:investigat\w*|diagnos\w*|troubleshoot\w*|isolat\w*|what (?:would|should|do|can|to)|how (?:would|can|do|should)|why|hypotheses)\b/i.test(question) &&
    !/\b(?:json|yaml|exactly|sentences?|words?|only|mitigat\w*|fix|roll(?:ing)?[ -]?back|revert\w*|prevent\w*|calculate)\b/i.test(question);
  if ((!request.checks && !open) || /\b(?:commands? only|(?:give|provide|include|list|show)\s+(?:(?:the|specific|exact|shell|kubectl)\s+)*commands?|code only|translate|answer in (?!plain (?:language|english)))\b/i.test(question)) return null;
  const matchesComparison = open || request.causes === 2 && request.checks === 2 && /\bread[- ]only\b/i.test(question);
  const availablePlaybooks = matchesComparison ? [...playbooks, ...comparisonPlaybooks] : playbooks;
  const candidates = [
    ...availablePlaybooks.filter(({ signals }) => signals.every(signal => signal.test(question))).map(({ plan }) => plan),
    memoryPlan(question), ttlPlan(question), workerPlan(question), jobTimingPlan(question), dependencyPlan(question),
  ].filter((plan): plan is Plan => plan !== null);
  if (candidates.length > 1) return null;
  const plan = candidates[0] ?? serviceRolloutPlan(question);
  if (!plan) return null;
  if ((request.checks ?? 0) > plan.checks.length
    || (request.causes && request.causes !== (plan.causes?.length ?? (plan.hypothesis ? 1 : 0)))
    || (request.hypothesis && !plan.hypothesis && !plan.causes)
    || (request.evidence && !plan.evidence)
    || (request.mitigation && !plan.mitigation)
    || (request.rollback && !plan.rollback)) return null;

  const sections: string[] = [];
  if (plan.causes) {
    sections.push("**Plausible causes**\n\n" + plan.causes.map((cause, index) => (index + 1) + ". " + cause).join("\n"));
  } else if (plan.hypothesis && !/\b(?:checks? only|only (?:give |provide )?read[- ]only checks?)\b/i.test(question)
    && (open || request.hypothesis || request.causes)) {
    sections.push("**Hypothesis** " + plan.hypothesis + (mode === "analysis" && plan.reasoning ? " " + plan.reasoning : ""));
  }

  sections.push("**Read-only checks**\n\n" + plan.checks.slice(0, request.checks).map((check, index) => (index + 1) + ". " + check).join("\n"));
  if ((open || request.evidence) && plan.evidence) sections.push("**Evidence needed** " + plan.evidence);
  if (request.mitigation && plan.mitigation) sections.push("**Conditional mitigation** " + plan.mitigation);
  if (request.rollback && plan.rollback) sections.push("**Rollback condition** " + plan.rollback);
  return sections.join("\n\n");
}
