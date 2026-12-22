import { retrieveCases, symptomText } from "./retrieval";
import catalog from "./ops-library.json";

type Topic = (typeof catalog.topics)[number];
type Intent = keyof typeof catalog.prompts;

// Only accept a complete symptom name and an optional supported question.
// Never discard extra evidence, negations, service names or numerical limits.
function normalize(text: string) {
  return text.toLowerCase().trim().replace(/[?.!]+$/, "")
    .replace(/\bk8s\b/g, "kubernetes").replace(/\bpostgres\b/g, "postgresql")
    .replace(/[-_\s]+/g, " ").replace(/^please /, "").trim();
}

const definitions = new Map<string, string>();
for (const { terms, answer } of catalog.concepts) {
  for (const term of terms) definitions.set(normalize(term), answer);
}

function definition(text: string) {
  const term = text.replace(/^(?:what is the difference between|what is the purpose of|what is|what are|explain the role of|explain|define|describe|compare|what does) /, "")
    .replace(/^(?:a|an|the) /, "").replace(/ in one sentence$/, "").replace(/ (?:do|measure|mean)$/, "");
  const answer = definitions.get(term);
  if (!answer) return;
  const end = answer.indexOf(". ");
  const short = text.endsWith(" in one sentence") && end >= 0;
  return { topic: term, intent: "definition", answer: short ? answer.slice(0, end + 1) : answer };
}

const index = new Map<string, Topic>();
for (const topic of catalog.topics) {
  for (const label of [topic.title, ...topic.aliases]) {
    const key = normalize(label);
    if (index.has(key) && index.get(key) !== topic) throw Error("Ambiguous topic: " + key);
    index.set(key, topic);
  }
}

const prefixes = (Object.keys(catalog.prompts) as Intent[])
  .flatMap(intent => catalog.prompts[intent].map(prefix => ({ intent, prefix: prefix + " " })))
  .sort((a, b) => b.prefix.length - a.prefix.length);

// Longer incidents may use the library as diagnostic context, never as an
// exact lookup. Prefer complete phrases, then consider close concept matches.
export function relatedChecks(query: string) {
  const found = new Set<Topic>();
  const parts = normalize(symptomText(query)).split(/[.!?,\n]+|\b(?:but|however)\b/);
  for (const part of parts) {
    if (/\b(?:not|never|without|none|no|resolved|ruled out|absent|zero)\b/.test(part)) continue;
    const words = " " + part.replace(/[^\w/]+/g, " ") + " ";
    for (const [key, topic] of index) {
      if ((key.includes(" ") || key.length >= 8) && words.includes(" " + key + " ")) found.add(topic);
    }
  }
  for (const topic of retrieveCases(query)) found.add(topic);
  return Array.from(found).slice(0, 3).map(topic => topic.check + " " + topic.alternative);
}

// Keep only references to each topic's groups. Do not materialize the
// combination of every pair, every question and both modes at startup.
type Group = (typeof catalog.groups)[number];
type PairContext = Exclude<keyof Group, "members">;
const groupsByTopic = new Map<Topic, Group[]>();
for (const group of catalog.groups) {
  for (const title of group.members) {
    const topic = index.get(normalize(title));
    if (!topic) throw Error("Unknown scenario topic: " + title);
    const groups = groupsByTopic.get(topic) ?? [];
    groups.push(group);
    groupsByTopic.set(topic, groups);
  }
}

function taskPrefixes<T extends { prefixes: string[] }>(tasks: T[]) {
  return tasks.flatMap(task => task.prefixes.map(p => ({ task, prefix: p + " " })))
    .sort((a, b) => b.prefix.length - a.prefix.length);
}

const singleTasks = taskPrefixes(catalog.singleTasks);
const pairTasks = taskPrefixes(catalog.pairTasks);
const topicFor = (s: string) => index.get(s.replace(/^(?:a|an|the) /, ""));

function renderFields(topic: Topic, fields: string[]) {
  return Array.from(new Set(fields), field => topic[field as Intent]).join(" ");
}

function scenarioAnswer(text: string, analysis: boolean) {
  const single = singleTasks.find(t => text.startsWith(t.prefix));
  if (single) {
    const topic = topicFor(text.slice(single.prefix.length));
    if (!topic) return;
    const { fields, note, intent } = single.task;
    const answer = renderFields(topic, analysis ? [...fields, "alternative", "check", "prevention"] : fields);
    return { topic: topic.title, intent, answer: answer + " " + note };
  }

  const pair = pairTasks.find(t => text.startsWith(t.prefix));
  if (!pair) return;
  const { intent, context, fields, extra } = pair.task;
  const separator = intent === "compare" ? / (?:from|and|vs\.?|versus|or) / : / and /;
  const parts = text.slice(pair.prefix.length).split(separator);
  if (parts.length !== 2) return;
  const left = topicFor(parts[0]), right = topicFor(parts[1]);
  if (!left || !right || left === right) return;
  const group = groupsByTopic.get(left)?.find(g => groupsByTopic.get(right)?.includes(g));
  if (!group) return;
  const selected = analysis ? [...fields, extra] : fields;
  const answer = [left, right].map(t => t.title + " — " + renderFields(t, selected));
  answer.push(group[context as PairContext]);
  return { topic: left.title + " / " + right.title, intent, answer: answer.join("\n\n") };
}


export function lookupOps(query: string, mode: "quick" | "analysis") {
  if (query.length > 180) return;
  const text = normalize(query);
  const concept = definition(text);
  if (concept) return concept;
  const scenario = scenarioAnswer(text, mode === "analysis");
  if (scenario) return scenario;
  const prefix = prefixes.find(p => text.startsWith(p.prefix));
  const name = text.slice(prefix?.prefix.length ?? 0).replace(/^(?:a|an|the) /, "");
  const topic = index.get(name);
  if (!topic) return;
  const intent = prefix?.intent ?? "cause";
  const fields = new Set<Intent>(intent === "mitigation" ? ["cause", "check", intent, "recovery"] : [intent]);
  if (intent === "cause" || intent === "alternative" || mode === "analysis") fields.add("check");
  if (mode === "analysis" || intent === "check") fields.add("alternative");
  return {
    topic: topic.title, intent,
    answer: Array.from(fields, field => topic[field]).join(" "),
  };
}
