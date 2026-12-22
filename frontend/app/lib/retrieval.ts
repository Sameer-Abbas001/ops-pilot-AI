import { observationsFor } from "./evidence-plans";
import catalog from "./ops-library.json";

// Sparse concept index. Keep service identifiers and error codes distinct.
// Index labels rather than solutions to avoid matching a hypothetical remedy.
const phrases: [RegExp, string][] = [
  [/\b(?:out of memory|oom killed|oom kills?)\b/g, "oomkilled"],
  [/\b(?:crash loop back off|restart(?:s|ing)? (?:again and again|repeatedly|in a loop)|keeps? (?:crashing|restarting))\b/g, "crashloopbackoff"],
  [/\b(?:unable to pull|cannot pull|failed to pull|pulling failed) (?:the )?(?:container )?image\b/g, "imagepullbackoff"],
  [/\b(?:takes? too long|slow response|responding slowly|sluggish|slowness)\b/g, "latency"],
  [/\b(?:timed? out|timing out)\b/g, "timeout"],
  [/\b(?:behind (?:the )?(?:primary|leader)|falling behind|backed up)\b/g, "lag"],
  [/\b(?:ran out of|exhaustion|at capacity|saturated|depleted|full)\b/g, "exhausted"],
  [/\b(?:blocked by|waiting (?:on|for) (?:a )?lock)\b/g, "lock wait"],
  [/\b(?:twice|repeated deliveries|more than once|duplicated)\b/g, "duplicate"],
  [/\b(?:no space left on device|enospc)\b/g, "disk full"],
  [/\b(?:permission denied|access denied|not authorized)\b/g, "forbidden"],
];
const aliases: Record<string, string> = {
  k8s: "kubernetes", postgres: "postgresql", pg: "postgresql", pgsql: "postgresql", ssl: "tls",
  cert: "certificate", certs: "certificate", expired: "expiry", expiring: "expiry",
  evicted: "eviction", evicting: "eviction", lagging: "lag", replicas: "replica",
  queries: "query", denied: "forbidden", crashed: "crash", unschedulable: "pending",
  pods: "pod", containers: "container", restarts: "restart", evictions: "eviction",
  rebalancing: "rebalance", rebalances: "rebalance", timeouts: "timeout", connections: "connection",
  consumers: "consumer", partitions: "partition", messages: "message", payments: "payment",
  orders: "order", tokens: "token", disks: "disk", certificates: "certificate",
};
const weak = new Set("the a an on my at and or to with is of our in after during this it what when how do from does why would for only service error errors issue problem failure failed failing high low bad".split(" "));
function concepts(s: string) {
  let normalized = s.toLowerCase().replace(/[-_]+/g, " ");
  for (const [pattern, term] of phrases) normalized = normalized.replace(pattern, term);
  return new Set((normalized.match(/[a-z0-9]+/g) ?? []).map(t => Object.hasOwn(aliases, t) ? aliases[t] : t)
    .filter(t => t.length > 1 && !weak.has(t)));
}

const labels = catalog.topics.flatMap((topic, id) => [topic.title, ...topic.aliases].map(label => ({ id, terms: concepts(label) })));
const postings = new Map<string, number[]>();
labels.forEach(({ terms }, i) => terms.forEach(term => {
  if (!postings.has(term)) postings.set(term, []);
  postings.get(term)!.push(i);
}));
const weight = (t: string) => Math.log(1 + labels.length / (1 + (postings.get(t)?.length ?? 0)));
const anchors = /^(?:crashloopbackoff|imagepullbackoff|errimagepull|oomkilled|nxdomain|servfail|failedmount)$/;
export function symptomText(query:string) {
  return observationsFor(query, true).filter(f=>!f.negative && !(f.healthy &&
    !/\b(?:failed|errors?|stalls?|slow|timeout|lag|crashes|missing|degraded)\b/i.test(f.text)))
    .map(f=>f.text).join(". ");
}

export function retrieveCases(query: string) {
  query=symptomText(query);
  const parts = query.split(/[.!?,;\n]|\b(?:but|however|whereas)\b/i)
    .filter(t => !/\b(?:none|resolved)\b/i.test(t));
  const terms = concepts(parts.join(" "));
  const candidates = new Set<number>();
  terms.forEach(t => postings.get(t)?.forEach(i => candidates.add(i)));
  const scores = new Map<number, number>();
  for (const i of candidates) {
    const label = labels[i], keys = [...label.terms];
    const shared = keys.filter(t => terms.has(t));
    if (shared.length < 2 && !shared.some(k => anchors.test(k))) continue;
    // Do not infer a service or HTTP code that the user never mentioned.
    if (keys.some(t => /^(?:postgresql|mysql|mongodb|redis|kafka|rabbitmq|sqs|azure|aws|oci|[45]\d\d)$/.test(t) && !terms.has(t))) continue;
    const mass = shared.reduce((n, k) => n + weight(k), 0);
    const coverage = mass / keys.reduce((n, k) => n + weight(k), 0);
    if (coverage < 0.72) continue;
    scores.set(label.id, Math.max(scores.get(label.id) ?? 0, mass * coverage));
  }
  return [...scores].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([id]) => catalog.topics[id]);
}
