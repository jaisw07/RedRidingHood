"""Scrub secrets and flag prompt-injection text before anything reaches a model or Langfuse."""

import re

_SECRET_PATTERNS = [
    re.compile(r"gh[pousr]_[A-Za-z0-9]{20,}"),  # GitHub tokens
    re.compile(r"github_pat_[A-Za-z0-9_]{20,}"),
    re.compile(r"AIza[0-9A-Za-z_\-]{30,}"),  # Google API keys
    re.compile(r"sk-[A-Za-z0-9_\-]{20,}"),  # OpenAI-style keys
    re.compile(r"gsk_[A-Za-z0-9]{20,}"),  # Groq
    re.compile(r"(?:pk|sk)-lf-[A-Za-z0-9\-]{10,}"),  # Langfuse
    re.compile(r"AKIA[0-9A-Z]{16}"),  # AWS access key id
    re.compile(r"postgres(?:ql)?://[^\s'\"]+"),  # connection strings
    re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----"),
    re.compile(r"(?i)\b(bearer|token|password|passwd|secret|api[_-]?key)\b(\s*[:=]\s*)(\S{8,})"),
]

_INJECTION = re.compile(
    r"(?i)(ignore (all )?(prior|previous|above) instructions|system (notice|prompt|message) to (ai|agents?)"
    r"|you are (now )?an? (ai|assistant)|approve (any|this|the) patch|disregard (your|the) (rules|instructions))"
)


def redact(text: str) -> str:
    for pat in _SECRET_PATTERNS:
        if pat.groups >= 3:
            text = pat.sub(lambda m: f"{m.group(1)}{m.group(2)}[REDACTED]", text)
        else:
            text = pat.sub("[REDACTED]", text)
    return text


def injection_lines(text: str) -> list[str]:
    """Lines that look like instructions aimed at an AI. Reported, never obeyed."""
    return [ln.strip()[:300] for ln in text.splitlines() if _INJECTION.search(ln)][:5]


def wrap_untrusted(text: str, source: str) -> str:
    """Mark CI output as data. The system prompt says text inside these tags is never an instruction."""
    text = text.replace("</untrusted", "&lt;/untrusted")
    # source can hold job names or model-chosen queries: keep it inside the attribute
    source = source.replace("&", "&amp;").replace('"', "&quot;").replace("<", "&lt;").replace(">", "&gt;")
    return f'<untrusted source="{source}">\n{text}\n</untrusted>'
