"""Bring-your-own model keys (PLAN.md §11).

The browser sends keys with each start/resume request. They live in a context variable for the one
background run they came with: never in graph state, the checkpointer, the event log or logs.
A run started without keys (or resumed after a restart) uses the server's keys.
"""

from collections.abc import Iterator
from contextlib import contextmanager
from contextvars import ContextVar

from app.config import settings

HOSTS = ("gemini", "groq", "openrouter", "cerebras")
MAX_LEN = 300

_keys: ContextVar[dict[str, str]] = ContextVar("rrh_user_keys", default={})  # noqa: B039 (never mutated)


def clean(raw: dict | None) -> dict[str, str]:
    """Known hosts only, trimmed, blanks dropped."""
    out: dict[str, str] = {}
    for h, v in (raw or {}).items():
        if h in HOSTS and isinstance(v, str) and v.strip() and len(v.strip()) <= MAX_LEN:
            out[h] = v.strip()
    return out


def current() -> dict[str, str]:
    return _keys.get()


@contextmanager
def using(keys: dict[str, str]) -> Iterator[None]:
    """User keys for this run. asyncio tasks started inside copy them; other runs never see them."""
    token = _keys.set(clean(keys))
    try:
        yield
    finally:
        _keys.reset(token)


def gemini_key() -> str | None:
    if k := current().get("gemini"):
        return k
    return settings.gemini_api_key.get_secret_value() if settings.gemini_api_key else None
