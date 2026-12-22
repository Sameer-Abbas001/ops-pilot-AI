// An observation can support a mechanism, rule it out for a particular path,
// or describe a working control. Use the same distinctions for retrieval
// and for the independent comparison in Analysis.
type Signal = { text: string; negative: boolean; healthy: boolean };
export function observationsFor(query: string, includeQuestions = false): Signal[] {
  return query.split(/\n+|(?<=[.!?])\s+|[,;]\s+|\s+(?:but|whereas|yet|while)\s+/i)
    .filter(s => s && (includeQuestions || !/^(?:what|how|which|why|give|explain|list|should|write|can we|would|is it|does|name|describe|return)\b/i.test(s.trim())))
    .map(s => {
      const text = s.trim();
      const negative = /\b(?:no (?!space left|such file)|zero|without (?!a default|default|a response)|never|ruled out|not (?!found|ready|healthy|authorized|responding|mov(?:e|ed|ing)|advanc\w*|progress\w*|updat\w*|chang\w*|complet\w*|working)|absent)\b/i.test(text);
      return { text, negative, healthy: !negative && !/\bnot\b/i.test(text) && /\b(?:healthy|successful|succeed\w*|unchanged|working|works?|complete[ds]?|green|passing|passed|normal|still answering|still available)\b/i.test(text) };
    });
}
type Link = {
  id: string;
  // Each evidence group must match. An optional observation increases
  // specificity. A contrary observation vetoes the match.
  all: RegExp[];
  support?: RegExp;
  veto?: RegExp;
  mechanism: string;
  check: string;
  alternative: string;
  test: string;
  constraint?: string;
};
const links: Link[] = [
  {
    id: "cold-start",
    all: [/\b(?:inactivity|idle|first (?:request|reply|response|call)|cold start)\b/i, /\b(?:loads?|loading|initializ\w*|warmup)\b/i, /\b(?:seconds?|latency|delay|slower)\b/i],
    veto: /\b(?:load(?:ing)?|initialization) (?:time )?(?:is |was )?(?:zero|0)\b/i,
    mechanism: "A one-time load after inactivity points to cold start. Prompt length alone would not explain a load confined to the first call.",
    check: "Compare the same input and output length on the first call after idle and on warm repeats. Break out queue, load, prompt evaluation, time to first token and generation time.",
    alternative: "Long prompt processing or slow generation can also dominate warm calls.",
    test: "Compare the cold-minus-warm difference with the measured load time. If they track, test the idle eviction policy against available memory before increasing residency."
  },
  {
    id: "generation",
    all: [/tokens? (?:per second|\/s)|tokens?\/s/i, /generat\w*|output|completion/i, /model|inference|llm/i],
    mechanism: "Generation time is output tokens divided by the sustained token rate. Keeping a model loaded only saves load time.",
    check: "Compare per-request load, queue, prompt evaluation and decode durations. If decoding fills most of the request, test a shorter output cap or faster inference and recheck answer quality.",
    alternative: "A long time to first token with quick decoding points to a different bottleneck.",
    test: "Hold prompt and output lengths fixed. Compare warm and cold timings, throughput, memory pressure and concurrent requests."
  },
  {
    id: "blocker",
    all: [/idle (?:in|inside) (?:a |an )?(?:transaction|txn)|open transaction/i, /\block\w*|blocked|waiting writers/i],
    mechanism: "An idle session can still hold locks from earlier statements until the transaction ends.",
    check: "Join waiting sessions to their actual blocking session IDs and the conflicting lock resource and mode. Compare transaction start, state, last statement and wait start.",
    alternative: "An old transaction can be unrelated to these waits.",
    test: "Follow the wait chain to the root blocker. Matching the idle transaction to a conflicting held lock establishes the link. Age alone is insufficient."
  },
  {
    id: "schema",
    all: [/column|schema|migration/i, /required|non.null|not null|constraint/i, /old|older|previous|legacy|rollback/i, /insert|writes?|upsert/i],
    mechanism: "Rolling back application code alone can spread write failures if the older writer omits a field the current schema requires.",
    check: "Compare effective constraints, nullability and defaults with the actual insert fields and error for each version. Verify the schema migration timeline.",
    alternative: "An incompatible client path can fail even when reads and other writes succeed.",
    test: "Reproduce old and new inserts against the deployed schema in isolation. Establish a compatible writer or reviewed backward-compatible migration and verify existing data before a rollback."
  },
  {
    id: "single-writer",
    all: [/primary/i, /standby|replica\b/i, /replay|replication|write status|data loss/i],
    veto: /\b(?:analytics|invoices|reporting|read traffic|replay \d+|how (?:far|long))\b/i,
    mechanism: "Reachability alone cannot justify promotion. Verify that the old writer is fenced and that the candidate meets the recovery point objective.",
    check: "Confirm exclusive writer ownership using the cluster authority, lease and fencing state. Compare the last durable primary position with replicated and applied log positions.",
    alternative: "A stale replay timestamp can indicate missing telemetry or idle writes as well as actual lag.",
    test: "Bound missing acknowledged writes against the allowed data loss. Keep promotion on hold if either single-writer safety or the loss bound is unknown. Escalate to the failover owner."
  },
  {
    id: "container-quota",
    all: [/\bcpu\b/i, /\bthrottl\w*/i, /quota|limit|core|cgroup/i],
    mechanism: "A container can exhaust its CPU time allowance while other host cores remain idle. Host utilization averages across a different capacity.",
    check: "Compare effective CPU quota and period with per-container throttled periods, throttled time and runnable demand during slow requests.",
    alternative: "A request waiting on a dependency may consume little CPU.",
    test: "Align throttling with trace spans and runnable time at equal load. Stalls tracking downstream wait without local throttling favor the dependency."
  },
  {
    id: "startup",
    all: [/autoscal\w*|desired (?:count|replicas)|scale.out/i, /replicas?|pods?|deployment/i, /\bready|readiness|starting|startup/i],
    mechanism: "Desired count records controller intent. Traffic capacity requires ready, routable instances.",
    check: "Time the scaling decision, desired count update and pod creation separately. Measure creation to scheduling, then scheduling to image pull, init completion and container start.",
    alternative: "A running container can still be warming up or failing its readiness probe.",
    test: "Compare container start to first Ready transition and then endpoint registration. Use per-pod events to identify which interval dominates."
  },
  {
    id: "environment",
    all: [/interactive|manually|terminal|shell/i, /scheduled|cron\b|systemd|overnight/i, /file not found|no such file|command not found|enoent/i],
    mechanism: "A scheduled process can resolve paths differently under the same account. Compare these three differences before changing access.",
    check: "1. Compare working directories and relative paths used inside the script.",
    alternative: "2. Compare PATH, environment variables and the resolved interpreter with the interactive session.",
    test: "3. Check the filesystem view, mounts and file availability at execution time. Match the exact missing path to the failing step, including helpers and the script interpreter."
  },
  {
    id: "monitor-boundary",
    all: [/dashboard|monitor\w*|metrics?/i, /authentication|login|sign.in/i, /end.to.end|synthetic|outside|external/i],
    mechanism: "A success rate that starts after authentication excludes requests that never pass that boundary.",
    check: "Compare attempted logins, authentication failures, gateway requests, admitted application traffic and completed journeys by region and time.",
    alternative: "A broken synthetic identity or test path can also fail across regions.",
    test: "Compare representative user traffic with independent synthetic checks through the full sign-in and application path before declaring recovery."
  },
  {
    id: "restore-dependencies",
    all: [/restor\w*|recovery drill/i, /attachment\w*|object storage|uploaded files/i, /references?|metadata|database|rows?/i],
    mechanism: "Matching row counts checks database completeness only at the count level. A reference can exist while its object is missing or unreadable.",
    check: "Reconcile references against object versions at the same recovery point. Check missing objects, access policies, encryption key access and integrity against backup manifests.",
    alternative: "A restored object can still be unreachable from the application.",
    test: "In an isolated restore, verify checksums and open representative files through normal authorized application paths. Check denied access too and report unresolved references."
  },

  {
    id: "liveness",
    all: [/\bliveness\b/i, /\b(?:restarts?|restarted|restarting|killed|terminated|fails?|failed|failing)\b/i],
    veto: /\bliveness (?:probe|checks?)?(?:\s+\w+){0,2}\s+(?:green|healthy|passed|passing|succeed\w*)\b|\bno (?:failed )?liveness failures?\b/i,
    support: /threshold|consecutive|each restart/i,
    mechanism: "A failing liveness check can trigger a container restart even when local requests still work.",
    check: "Match failed probe times and the configured failure threshold to kubelet restart or killing events. Compare probe duration with its timeout and local request health.",
    alternative: "An application crash can instead precede the failed probe.",
    test: "Compare exit reason and previous logs with the first probe failure. If external calls stall first while local work continues, check whether liveness depends on an unavailable service.",
    constraint: "Verify the process can make progress before changing health checks."
  },
  {
    id: "readiness",
    all: [/\breadiness\b/i, /\b(?:exit(?:ed)?|exception|crash\w*|restarts?)\b/i, /\b(?:failed|unready|lost|missing|fails?)\b/i],
    support: /unhandled|exit code|exit was|exit status/i,
    mechanism: "A failed readiness probe can remove a pod from serving endpoints. Readiness alone does not restart the container.",
    check: "Check ready endpoint membership when traffic dropped. Separately match the previous container exit status, exception timestamp and restart policy to each restart.",
    alternative: "An application exception can explain a nonzero exit. A single last exit cannot explain every restart.",
    test: "Look for the same exception before each exit and compare kubelet events for other termination causes. Distinguish exits followed by probe failures from probe failures on a running process."
  },
  {
    id: "quota",
    all: [/disk quota|edquot|(?:file|user|storage|volume|project) quota/i, /exceed\w*|write|writ\w+|fail\w*|limit|free space/i],
    support: /account|user|project|identity/i,
    mechanism: "A user, group or project quota can block writes even when the filesystem has free space. Expanding a volume may leave that limit unchanged.",
    check: "Identify the writer's effective UID, groups and project on the actual mount. Compare charged bytes, inodes, soft and hard limits and grace periods with a working identity.",
    alternative: "The existing file and a newly created file can be charged to different owners or projects.",
    test: "Compare ownership and the failing operation's error code. An empty file creation does not prove there is space under the byte quota for more data."
  },
  {
    id: "memory",
    all: [/\b(?:linux|host|node|server)\b/i, /\b(?:ram|memory)\b/i, /\b(?:available|page cache|buff\/cache|swap|reclaim)\b/i],
    veto: /\b(?:oomkilled|oom killer|out of memory|segfault)\b/i,
    mechanism: "A high used-memory percentage alone does not justify restarting the largest process. Linux can reclaim some cached memory.",
    check: "Compare available memory over time with reclaim activity, swap traffic and memory pressure stalls.",
    alternative: "A process or container can still be near its own limit despite host headroom.",
    test: "Compare the process working set with its limit and baseline. Investigate growth that persists as traffic falls or coincides with stalls."
  },
  {
    id: "late-commit",
    all: [/time[ds]? out|timeouts?|deadline|stops? waiting|gave up/i, /\b(?:commit\w*|durable write|side effect)\b/i, /\bretr(?:y|ies|ied|ying)\b/i],
    veto: /\b(?:no|without a|never) commit\w*\b/i, support: /idempoten|request id|database/i,
    mechanism: "A client timeout does not undo a server-side commit. A retry could repeat the operation. A new request ID alone cannot establish a duplicate.",
    check: "Before another attempt, reconcile the business operation and idempotency key with the committed transaction, response and retry outcome. Hold automatic replay while the result is uncertain.",
    alternative: "A later attempt might have returned the first result or been rejected without another write.",
    test: "Compare durable outcome IDs across attempts and check how deadlines and cancellation propagate. Confirm the idempotency key remains stable when the request ID changes."
  },
  {
    id: "connection-affinity",
    all: [/load balanc\w*|backend|targets?|replicas?/i, /long[- ]lived|connection reuse|multiplex\w*|persistent connections?|keep[- ]?alive/i, /distribut\w*|skew|imbalance|traffic|requests?|scal\w*/i],
    support: /connection opens|per connection|connection level/i,
    mechanism: "With connection-level balancing, many requests can share a target selected when a connection opened. Adding replicas may only affect new connections.",
    check: "Group requests by connection and backend. Compare age, request counts per connection, and destinations of existing versus newly established connections.",
    alternative: "Weight or affinity rules can also skew routing.",
    test: "If new connections are balanced but a few old ones carry most requests, favor connection reuse. If new connections are skewed too, inspect weights, session affinity and target health."
  },
  {
    id: "old-address",
    all: [/\b(?:dns|resolv\w*|ip address)\b/i, /\b(?:old|previous|stale|retired|former)\b/i, /\b(?:address|ip|endpoint|connection|process|client)\b/i],
    veto: /\b(?:nxdomain|servfail|no such host)\b/i, support: /fresh process|fresh connection|existing requests/i,
    mechanism: "A persistent connection may still point at the previous address without making another DNS lookup.",
    check: "Compare actual peer IP and socket creation time with the DNS change. Identify whether requests used a pooled socket or opened a new one.",
    alternative: "An in-process resolver cache or a pinned endpoint can affect even newly opened connections.",
    test: "Compare the running process's resolution and TTL with the system resolver and a fresh process. If only reused connections reach the old IP, connection reuse is the stronger explanation."
  },
  {
    id: "packet-size",
    all: [/\b(?:mtu|vpn|tunnel|packet size|mss)\b/i, /\b(?:large\w*|size|packets?|fragment\w*)\b/i, /stall\w*|drop\w*|fail\w*|slow|time(?:s? out|outs?)/i],
    support: /tiny|small|retransmission/i,
    mechanism: "Size-dependent stalls can indicate a path MTU or fragmentation problem. A completed handshake alone does not test large transfers.",
    check: "Compare packet sizes, retransmissions, tunnel MTU and existing packet-too-big feedback on affected and working paths for similar transfers.",
    alternative: "Slow application processing or streaming can also delay larger responses.",
    test: "Compare server generation time, time to first byte and bytes sent. Quick generation followed by repeated transport stalls at a consistent size favors the network."
  },
  {
    id: "configuration",
    all: [/feature flag|configuration store|config map|configmap|config refresh|flag value/i, /launch\w*|replicas?|processes|reload|start\w*|instances?/i],
    mechanism: "Processes may load settings at startup or retain a cached value even when the image is identical.",
    check: "Compare effective flag values, configuration versions, launch times and last successful refresh on instances started before and after the change.",
    alternative: "Targeting rules or different configuration sources can split behavior without a refresh failure.",
    test: "Compare identical request attributes, audience rules and configuration sources. A split that follows process age with matching audiences favors refresh drift."
  },
  {
    id: "ordering",
    all: [/partitions?|broker|event stream/i, /order(?:ing|ed)?\b|out.of.sequence|event version/i, /consumer|producer|commit\w*|process\w*/i],
    support: /version \d|out.of.order/i,
    mechanism: "A broker's per-partition order alone cannot establish the order of database writes.",
    check: "For one entity compare versions and producer publish order. Then compare routing keys, partition IDs and offsets. Only compare offsets within the same partition.",
    alternative: "Parallel handlers can finish in the reverse order even when delivery was ordered.",
    test: "Line up worker start, retry and commit timestamps. Reversed publication implicates the producer. Different partitions allow interleaving. Ordered delivery with reversed commits points to processing concurrency.",
    constraint: "Check whether the destination rejects older versions atomically and handles gaps."
  },
  {
    id: "progress",
    all: [/\b(?:lag|backlog|behind)\b/i, /committed offset|checkpoint|commit progress|offsets? (?:stuck|frozen)|offset commit/i],
    support: /fresh|new records|still (?:writ|produc)/i,
    mechanism: "Lag measured from a checkpoint does not prove processing stopped. Durable writes can advance while offset commits stall.",
    check: "For each partition compare source end, last fetched, processed, durably written and committed positions over time. Check commit errors and consumer ownership.",
    alternative: "Fresh records can come from healthy partitions while another is blocked.",
    test: "Match output IDs back to input partitions. Advancing output with a flat commit position points to checkpoint trouble. Flat processing with rising input points to a real backlog.",
    constraint: "Reconcile durable outcomes before replay to avoid duplicate writes."
  },
  {
    id: "scheduling",
    all: [/\b(?:scheduler|job|cron\w*|scheduled run)\b/i, /\b(?:overlap\w*|backfill\w*|skipped|missed run)\b/i],
    mechanism: "A previous run may still have been active at the next scheduled start. A no-overlap policy can skip that start.",
    check: "Match scheduled intervals to actual starts, finish times and the scheduler's recorded skip reason. Verify timezone and overlap policy.",
    alternative: "A skipped trigger does not necessarily mean an interval was left unprocessed.",
    test: "Compare the previous run's input coverage and final watermark against expected output IDs. Check whether a later run already covered the gap.",
    constraint: "Before backfill verify the missing interval and idempotency. Avoid reprocessing completed work."
  },
  {
    id: "artifact",
    all: [/image|container|artifact/i, /digest|image id|same tag|mutable tag/i, /build|tag|revision|nodes?|deploy\w*/i],
    mechanism: "Identify the immutable artifact actually running. A shared tag is insufficient to establish identical code.",
    check: "Match each running image ID and digest to its registry manifest and approved build provenance, including the source commit.",
    alternative: "Different platform images may belong to the same multi-platform release.",
    test: "Check architecture and platform-specific manifests before interpreting a difference. Then compare pull policy, rollout status and runtime configuration."
  },
  {
    id: "build-input",
    all: [/lock ?file|dependency versions?|dependencies|package manager/i, /builds?|install\w*|pipeline|ci\b|cache/i],
    mechanism: "An ignored lockfile can allow different versions to resolve for the same commit.",
    check: "Compare lockfile presence and hash, working directory, package manager versions, install flags and resolved dependency trees for the same source revision.",
    alternative: "Reused build artifacts can differ even if the resolved dependency trees match.",
    test: "Compare cache keys and restored paths. In an isolated build, hold toolchain and locked inputs fixed and vary only the cache. If the difference disappears without cache, investigate cache invalidation."
  }
];

function timeline(query: string) {
  const events = [...query.matchAll(/\b(?:at|after)\s+(\d+(?:\.\d+)?)\s*(?:s|seconds?)\b/gi)];
  const read = (pattern: RegExp) => {
    const found = events.filter((m, i) => pattern.test(query.slice(i ? events[i - 1].index! + events[i - 1][0].length : 0, m.index)));
    return found.length === 1 ? Number(found[0][1]) : undefined;
  };
  const timeout = read(/stops? waiting|times? out|timed out/i), commit = read(/commit/i), retry = read(/retr(?:y|ies|ied)/i);
  if (timeout === undefined || commit === undefined || retry === undefined || !/at /i.test(query) || timeout >= commit || commit >= retry) return "";
  return "On the reported timeline, the client stopped waiting at " + timeout + " s, the write committed at " + commit + " s and the retry came at " + retry + " s. ";
}
export function reasonFromEvidence(query: string, analysis: boolean) {
  if (/\bcold\b/i.test(query) && /\bwarm\b/i.test(query) && /\b(?:execution|starts?|invocation|initialization)\b/i.test(query) &&
    /\b(?:compare|measure|test|experiment)\b/i.test(query) && !/\b(?:only|exactly|commands?|scripts?)\b/i.test(query)) {
    const base = "Run repeated paired trials with the same payload, code, memory, region and concurrency. Confirm a new runtime for each cold invocation and reuse the same initialized instance for its warm partner. Record initialization and handler duration separately from end-to-end latency.";
    return base + (analysis ? "\n\n**Control for variation** Repeat pairs across representative payload sizes. Compare median and tail latency within each size group. Track cache state and downstream timings so response caching or a slow dependency cannot masquerade as initialization cost." : "");
  }
  const facts = observationsFor(query);
  const evidence = facts.filter(x => !x.negative).map(x => x.text).join(" ");
  const concepts = links.flatMap(link => {
    if (link.id === "single-writer" && !/\b(?:promot\w*|failover|switch.?over|fenc\w*|single writer|split.brain)\b/i.test(query)) return [];
    if (link.veto?.test(query) || !link.all.every(pattern => pattern.test(evidence))) return [];
    const same = facts.some(f => !f.negative && link.all.every(p => p.test(f.text)));
    return [{ link, score: link.all.length + (same ? 1 : 0) + (link.support?.test(evidence) ? 2 : 0) }];
  }).sort((a, b) => b.score - a.score);
  if (!concepts.length) return;
  if (/\b(?:only|exactly|give|list|provide)\s+(?:[1-9]|one|two|three|four|five)\s+(?:read.only )?(?:checks|causes|hypotheses|steps)\b/i.test(query) &&
    !(concepts[0].link.id === "memory" && /\btwo checks\b/i.test(query))) return;
  const { link } = concepts[0];
  const prefix = link.id === "late-commit" ? timeline(query) : "";
  const lines = [prefix + link.mechanism, "**First check** " + link.check];
  if (link.id === "environment") return [link.mechanism, link.check, link.alternative, link.test,
  analysis && "Match the failing executable or path to its resolution context. A missing path and a denied access attempt require different evidence."
  ].filter(Boolean).join("\n");
  if (analysis) {
    // Cite the observations that selected the mechanism, including a
    // contrasting control when available. Never echo instructions or logs.
    const relevant = facts.filter(f => f.text.length <= 140 && !/[<>{}\x60@*_\\]|https?:|ignore |instructions?|password|secret|bearer|token|^\s*(?:run|execute|delete)\b/i.test(f.text));
    const primary = relevant.filter(f => !f.negative && !f.healthy && link.all.some(p => p.test(f.text)));
    const control = relevant.find(f => (f.healthy || f.negative) && !primary.includes(f));
    const support = relevant.find(f => link.support?.test(f.text) && !primary.includes(f));
    const signals = [...new Set([primary[0], primary[1], support, control])].filter(f => f !== undefined).slice(0, 3);
    if (signals.length) lines.splice(1, 0, "**Reported evidence** " + signals.map(f => "“" + f.text + "”").join(" · "));
  }
  const needsComparison = /\b(?:distinguish|separate|vs|versus|two|differentiate|compare|before|how|what evidence|what explains|why|what|conclude|explain|could|which|would|should|can|does|prove|justified)\b/i.test(query);
  if (analysis || needsComparison || link.id === "memory") lines.push((analysis ? "**Alternative** " + link.alternative + "\n\n**How to tell** " : link.alternative + " ") + link.test);
  if (link.constraint) lines.push(link.constraint);
  if (analysis && concepts[1] && concepts[1].score >= concepts[0].score - 1) {
    lines.push("**Also check** " + concepts[1].link.check);
  }
  return lines.join("\n\n");
}
