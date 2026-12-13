const numberWords: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5 };

function countRequested(question: string, pattern: RegExp) {
  const value = question.match(pattern)?.[1]?.toLowerCase();
  return value ? numberWords[value] ?? Number(value) : undefined;
}

export function incidentRequest(question: string) {
  const checks = countRequested(question, /\b(one|two|three|four|five|[1-9]\d?)\s+(?:(?:read[- ]only|diagnostic|independent|specific)\s+)?(?:checks?|comparisons?|observations?)\b/i);
  const causes = countRequested(question, /\b(one|two|three|four|five|[1-9]\d?)\s+(?:(?:plausible|possible|likely|distinct)\s+)?(?:causes?|hypothes[ie]s|explanations?|mechanisms?)\b/i);
  const checksPerCause = countRequested(question, /\b(one|two|three|four|five|[1-9]\d?)\s+(?:(?:read[- ]only|diagnostic|independent|specific)\s+)?(?:checks?|comparisons?|observations?)\s+(?:(?:for )?each\b|per (?:cause|hypothesis|explanation|mechanism)\b)/i);
  const singleCheckPerCause = /\ba\s+(?:(?:read[- ]only|diagnostic|independent|specific)\s+)?check\s+(?:(?:for )?each\b|per (?:cause|hypothesis|explanation|mechanism)\b)/i.test(question);
  const perCause = checksPerCause ?? (singleCheckPerCause ? 1 : undefined);
  const excludesChanges = /\b(?:no|without|omit|skip|do not (?:give|suggest|recommend))\s+(?:(?:any|a|the)\s+)?(?:mitigations?|fix(?:es)?|changes?|rollback|commands? that make changes)\b|\b(?:read[- ]only checks?|diagnostics?) only\b|\bonly (?:give |provide )?(?:read[- ]only checks?|diagnostics?)\b/i.test(question);
  return {
    checks: perCause ? (causes ? causes * perCause : undefined) : checks,
    checksPerCause: perCause,
    causes,
    hypothesis: /\b(?:give|provide|include|state|what(?:'s| is))\b[^.!?\n]{0,90}\b(?:hypothesis|(?:likely|possible) cause)\b/i.test(question),
    evidence: /\b(?:what evidence|evidence (?:needed|would support|before)|evidence is needed)\b/i.test(question),
    excludesChanges,
    mitigation: !excludesChanges && /\b(?:give|provide|suggest|include|recommend)\b[^.!?\n]{0,160}\b(?:mitigations?|fix|workaround)\b/i.test(question),
    rollback: !excludesChanges && /\b(?:rollback (?:condition|trigger|criteria)|when (?:to|would you|should (?:i|we)) (?:roll\s*back|revert))\b/i.test(question),
  };
}

export type IncidentRequest = ReturnType<typeof incidentRequest>;
