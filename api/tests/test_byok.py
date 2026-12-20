"""BYO keys (PLAN.md §11): per-request, in memory only, never in graph state or logs."""

import asyncio

from app import byok
from app.config import settings
from app.main import StartJob
from app.panel import host_keys
from pydantic import SecretStr


def test_clean_drops_unknown_hosts_and_blanks():
    assert byok.clean({"gemini": " g-key ", "groq": "", "evil": "x", "openrouter": None}) == {"gemini": "g-key"}
    assert byok.clean(None) == {}


def test_user_keys_override_server_keys_only_inside_the_context(monkeypatch):
    monkeypatch.setattr(settings, "groq_api_key", SecretStr("server-groq"))
    monkeypatch.setattr(settings, "cerebras_api_key", None)
    assert host_keys()["groq"] == "server-groq"
    with byok.using({"groq": "user-groq", "cerebras": "user-cerebras"}):
        keys = host_keys()
        assert keys["groq"] == "user-groq"
        assert keys["cerebras"] == "user-cerebras"
    assert host_keys()["groq"] == "server-groq"
    assert "cerebras" not in host_keys()


def test_gemini_key_prefers_user_key(monkeypatch):
    monkeypatch.setattr(settings, "gemini_api_key", SecretStr("server-g"))
    assert byok.gemini_key() == "server-g"
    with byok.using({"gemini": "user-g"}):
        assert byok.gemini_key() == "user-g"


def test_keys_follow_into_tasks_but_not_across_jobs():
    async def job(k: str) -> str | None:
        with byok.using({"groq": k}):
            await asyncio.sleep(0)
            return await asyncio.create_task(_read())

    async def _read() -> str | None:
        return byok.current().get("groq")

    async def main():
        return await asyncio.gather(job("a"), job("b"))

    assert asyncio.run(main()) == ["a", "b"]


def test_keys_are_hidden_in_request_repr():
    body = StartJob(run_url="https://github.com/o/r/actions/runs/1", keys={"gemini": "secret-value"})
    assert "secret-value" not in repr(body)
    assert "secret-value" not in str(body.model_dump(mode="json"))
    assert body.plain_keys() == {"gemini": "secret-value"}
