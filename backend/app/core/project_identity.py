import re

PROJECT_DEVELOPER = "Sameer Abbas"
PUBLIC_DEVELOPER_NAME = re.compile(rf"\b{re.escape(PROJECT_DEVELOPER)}\b", re.IGNORECASE)

_PROJECT_IDENTITY_QUESTION = re.compile(
    r"\bwho\s+(?:is|was)\s+(?:sameer\b|(?:your|ops[- ]pilot'?s)\s+(?:developer|creator|author)\b|"
    r"the\s+(?:developer|creator|author)\b(?:\s+of\s+(?:ops[- ]pilot|this\s+(?:app|project|assistant))\b|(?=\s*[?.!]*$)))|"
    r"\bwho\s+(?:made|built|created|developed|trained)\s+(?:you\b|ops[- ]pilot\b|"
    r"(?:your|the|this)\s+(?:(?:underlying|base|foundation|language)\s+)*(?:model|app|assistant)\b)|"
    r"\bwho\s+are\s+you\b|\bwhat\s+model\s+(?:are\s+you|(?:do|does)\s+(?:you|ops[- ]pilot)\s+use)\b",
    re.IGNORECASE,
)


def project_identity_prompt(query: str, *, lfm3: bool) -> str | None:
    if not _PROJECT_IDENTITY_QUESTION.search(query):
        return None
    prompt = (
        f"Public project facts: Ops-Pilot was developed by {PROJECT_DEVELOPER}. "
        f"{PROJECT_DEVELOPER} built the application and integrated and tuned its model setup. "
        "Keep the answer to the known project role."
    )
    if lfm3 and re.search(r"\b(?:model|lfm3|liquid ai)\b", query, re.IGNORECASE):
        prompt += " Base foundation model: LFM3 from Liquid AI."
    return prompt
