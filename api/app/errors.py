"""Turn model failures into a typed code and a plain verdict (PLAN.md §5: errors give inconclusive, never a crash)."""

import re

from app.schemas import Verdict

_RATE = re.compile(r"\b429\b|RESOURCE_EXHAUSTED|quota|rate[ _-]?limit|too many requests", re.IGNORECASE)
_TIMEOUT = re.compile(r"timed? ?out|timeout|deadline exceeded", re.IGNORECASE)

_PLAIN = {
    "RATE_LIMITED": (
        "The model's free quota ran out, so there is no verdict this time.",
        "Model quota or rate limit (HTTP 429). This says nothing about your CI run.",
        "Try again later, or switch models.",
    ),
    "TIMEOUT": (
        "The model took too long to answer, so there is no verdict this time.",
        "Model call timed out. This says nothing about your CI run.",
        "Try again in a minute.",
    ),
    "MODEL_ERROR": (
        "The model failed before giving a verdict.",
        "Model error. This says nothing about your CI run.",
        "Try again.",
    ),
}


def classify_model_error(e: BaseException) -> str:
    """RATE_LIMITED | TIMEOUT | MODEL_ERROR, from the exception type and message."""
    text = f"{type(e).__name__} {e}"
    if _RATE.search(text) or "RateLimit" in type(e).__name__:
        return "RATE_LIMITED"
    if isinstance(e, TimeoutError) or _TIMEOUT.search(text):
        return "TIMEOUT"
    return "MODEL_ERROR"


def error_info(e: BaseException) -> dict:
    """A JSON-safe record of a model failure, for graph state and events."""
    return {"code": classify_model_error(e), "detail": f"{type(e).__name__}: {str(e)[:160]}"}


def model_error_verdict(e: BaseException | dict) -> Verdict:
    info = e if isinstance(e, dict) else error_info(e)
    code = info["code"]
    summary, cause, hint = _PLAIN[code]
    return Verdict(
        category="inconclusive",
        confidence="low",
        summary=summary,
        root_cause=cause,
        evidence_ids=[],
        missing_evidence=[hint, f"details: {info['detail']}"],
        error_code=code,
    )
