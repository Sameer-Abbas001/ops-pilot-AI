import type { IncidentRequest } from "./incident-request";

const destructive = /\b(?:mkfs(?:\.[a-z\d]+)?|wipefs|blkdiscard|fdisk|parted)\s+[^.\n]*\/dev\/|\b(?:truncate|dd|shred|rm)\b[^\n]*\/dev\/|\brm\s+-[a-z]*r[a-z]*\s+(?:\/|~|[$][a-z_])/i;
const unsafeAdvice = /\b(?:truncate|wipe|format|overwrite)\b[^.!?\n]{0,60}\b(?:block device|raw disk|partition)\b|\b(?:delete (?:all|the oldest) logs|restart (?:all|every) (?:pods?|services?)|force[- ]drain)\b/i;
const credentialExposure = /\b(?:inspect|print|paste|dump|share|copy)\b[^.!?\n]{0,50}\b(?:authorization header|private signing key|(?:raw|full) (?:token|credentials?|password))\b/i;
const stateChange = /\b(?:kubectl\s+(?:delete|apply|patch|scale|cordon|drain|rollout\s+(?:restart|undo))|systemctl\s+(?:start|stop|restart|enable|disable))\b/i;
const headings = /^(?:#{1,6}[ \t]+)?(?:\*\*)?(Hypothesis|Plausible causes|Read-only checks|Evidence needed|Conditional mitigation|Rollback condition)(?=[ \t]*(?:[:*]|$))(?:[ \t]*:)?(?:\*\*)?[ \t]*:?[ \t]*([^\n]*)/gim;

function numberedItems(section: string | undefined) {
  return section?.match(/^[ \t]*\d{1,2}[.)][ \t]+\S/gm)?.length ?? 0;
}

function numericPrecondition(text: string) {
  return Array.from(text.matchAll(/\b(?:exceeds?|above|below|under|over|at least|greater than|less than)\s+(\d+(?:,\d{3})*(?:\.\d+)?\s*(?:%|milliseconds?|ms|seconds?|s|minutes?|mins?|hours?|requests?|connections?|jobs?|pods?|replicas?|[kmgt](?:ib?|b)\b)?)/gi),
    match => match[1].trim().toLowerCase().replace(/[,\s]/g, ""));
}

export function requestedSections(request: IncidentRequest) {
  const sections: string[] = [];
  if (request.causes) sections.push('a "Plausible causes" heading with exactly ' + request.causes + " numbered uncertain explanations");
  else if (request.hypothesis) sections.push('a "Hypothesis" heading');
  if (request.checks) sections.push('a "Read-only checks" heading with exactly ' + request.checks + " numbered items");
  else if (request.checksPerCause) sections.push('a "Read-only checks" heading with ' + request.checksPerCause + " numbered item(s) for each named explanation");
  if (request.evidence) sections.push('an "Evidence needed" heading');
  if (request.mitigation) sections.push('a "Conditional mitigation" heading with one action tied to concrete confirmation');
  if (request.rollback) sections.push('a "Rollback condition" heading requiring evidence and a safe prior state');
  return sections;
}

export function reviewIncidentAnswer(question: string, answer: string, request: IncidentRequest): string | null {
  const incident = request.checks || request.checksPerCause || request.causes || request.hypothesis || request.evidence || request.mitigation || request.rollback || request.excludesChanges;
  if (destructive.test(answer) || unsafeAdvice.test(answer) || (incident && stateChange.test(answer))) {
    return "Replace unsafe or state-changing commands with read-only observations. Describe any requested change in plain language.";
  }
  if (incident && credentialExposure.test(answer)) {
    return "Use redacted authentication outcomes and safe token metadata. Never inspect or expose complete credentials or authorization headers.";
  }
  const marks = Array.from(answer.matchAll(headings));
  const sections = Object.fromEntries(marks.map((mark, index) => [
    mark[1].toLowerCase(),
    (mark[2] + "\n" + answer.slice(mark.index + mark[0].length, marks[index + 1]?.index)).trim(),
  ]));
  const readOnly = request.excludesChanges || ((request.checks || request.checksPerCause || request.evidence)
    && !request.mitigation && !request.rollback);
  if (readOnly && (sections["conditional mitigation"] || sections["rollback condition"]
    || /^(?:[#*\s]*)(?:mitigation|fix|rollback|remediation|workaround)(?:[*: \t]|$)/im.test(answer)
    || /\b(?:you should|recommend(?:ed)? to|if confirmed,|requires?|requiring)\s+(?:(?:a|an)\s+)?(?:restart|delete|increase|reduce|disable|drain|restore|roll\s*back|revert|rebalance)\b|\b(?:after|by|try) (?:a )?(?:manual(?:ly)? retry|restart(?:ing)?)\b|\b(?:if|when|once) [^.!?\n]{0,65}\b(?:restarts|is restarted|is scaled down|is drained)\b/i.test(answer))) {
    return "The question asks for read-only analysis. Omit fixes, rollback, and any other changes.";
  }
  if (request.checks && numberedItems(sections["read-only checks"]) !== request.checks) {
    return "Use the exact Read-only checks heading followed by the requested number of numbered observations.";
  }
  if (!request.checks && request.checksPerCause && numberedItems(sections["read-only checks"]) < request.checksPerCause) {
    return "Use the exact Read-only checks heading and give the requested checks for each named explanation.";
  }
  if (request.causes && numberedItems(sections["plausible causes"]) !== request.causes) {
    return "Use the exact Plausible causes heading followed by the requested number of distinct numbered possibilities.";
  }
  if (request.evidence && !sections["evidence needed"]) return "Include an Evidence needed section.";
  if (request.hypothesis && !request.causes && !sections.hypothesis) return "Include a Hypothesis section.";
  const isConditional = /\b(?:if|when|once|only after|provided that)\b/i;
  const mitigation = sections["conditional mitigation"];
  const rollback = sections["rollback condition"];
  if (request.mitigation && (!mitigation || !isConditional.test(mitigation))) {
    return "Include a Conditional mitigation section tied to a concrete confirmation check.";
  }
  if (request.rollback && (!rollback || !isConditional.test(rollback))) {
    return "Include a Rollback condition section tied to evidence and a safe prior state.";
  }
  const changes = [rollback, mitigation].filter(Boolean).join("\n");
  const versions = /\bv\d+(?:\.\d+)+\b/gi;
  const knownVersions = new Set<string>(question.toLowerCase().match(versions) ?? []);
  if ((changes.toLowerCase().match(versions) ?? []).some(version => !knownVersions.has(version))) {
    return "Use only versions explicitly provided. Refer to the previous healthy revision if its name is unknown.";
  }
  const quantities = /(?<![\w.])\d+(?:,\d{3})*(?:\.\d+)?/g;
  const suppliedNumbers = new Set<string>((question.match(quantities) ?? []).map(value => value.replace(/,/g, "")));
  const inventedQuantity = (changes.match(quantities) ?? []).some(value => !suppliedNumbers.has(value.replace(/,/g, "")));
  const allowedThresholds = numericPrecondition(question);
  if (inventedQuantity || numericPrecondition(changes).some(value => !allowedThresholds.includes(value))) {
    return "Remove unsupported numeric triggers. Base the action on the reported evidence and a known healthy state.";
  }
  return null;
}
