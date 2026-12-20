"""Failure memory across sessions (app.memory): pure parts and the recall tool, no database."""

import asyncio
from datetime import UTC, datetime, timedelta

import app.memory as mem
from app import tools
from app.gates import check_verdict
from app.schemas import Verdict

NOW = datetime(2026, 12, 21, 12, 0, tzinfo=UTC)
LOG = ["##[group]Run pytest", "E   AssertionError: assert 3 == 4", "##[error]Process completed with exit code 1."]


def row(**kw):
    base = {"run_url": "https://github.com/o/r/actions/runs/7", "failed_at": NOW - timedelta(days=2), "verdict": "flaky",
            "confidence": "medium", "summary": "timing", "outcome": "rerun_passed", "job_id": "j0"}
    return {**base, **kw}


def test_describe_says_when_what_and_whether_it_was_confirmed():
    t = mem.describe(row(), NOW)
    assert t.startswith("2 days earlier") and "verdict flaky (medium)" in t and "rerun passed (confirmed)" in t


def test_fix_loop_status_maps_to_an_outcome():
    assert mem.fix_outcome("passed") == "fix_passed"
    assert mem.fix_outcome("stopped") == "fix_failed"
    assert mem.fix_outcome("rejected") == "rejected"
    assert mem.fix_outcome(None) is None


def _patch(monkeypatch, rows=None, calls=None):
    ctx = type("C", (), {})()
    ctx.ref = type("R", (), {"full": "o/r", "run_id": 99})()
    ctx.run = {"created_at": "2026-12-21T12:00:00Z"}

    async def get(gh, url):
        return ctx

    async def failed_log(gh, c, name):
        return {"name": "test"}, LOG

    async def recall(repo, fp, before, run_id):
        if calls is not None:
            calls.append((repo, fp, before, run_id))
        return rows or []

    monkeypatch.setattr(tools._Ctx, "get", staticmethod(get))
    monkeypatch.setattr(tools, "_failed_log", failed_log)
    monkeypatch.setattr(mem, "recall", recall)


def test_without_a_database_recall_is_empty_but_still_gives_the_key(monkeypatch):
    _patch(monkeypatch)
    monkeypatch.setattr(mem, "POOL", None)
    out = asyncio.run(mem.recall_failure(None, "https://github.com/o/r/actions/runs/99"))
    assert out["ok"] and out["found"] == 0 and out["evidence"] == [] and not out["memory_on"]
    assert out["ui"]["key"]["fingerprint"].startswith("fp_") and out["ui"]["key"]["repo"] == "o/r"


def test_recall_is_frozen_at_failure_time_and_skips_this_run(monkeypatch):
    calls = []
    _patch(monkeypatch, rows=[row()], calls=calls)
    monkeypatch.setattr(mem, "POOL", object())
    out = asyncio.run(mem.recall_failure(None, "https://github.com/o/r/actions/runs/99"))
    repo, _fp, before, run_id = calls[0]
    assert (repo, run_id) == ("o/r", 99) and before == NOW  # only failures before this run's own failure
    assert out["found"] == 1 and out["evidence"][0]["kind"] == "memory"
    assert "rerun passed (confirmed)" in out["evidence"][0]["text"]
    assert out["ui"]["matches"][0]["confirmed"] is True


def test_the_same_failure_on_another_run_gets_the_same_fingerprint():
    from app.fixloop import fingerprint

    other = ["##[group]Run pytest", "E   AssertionError: assert 5 == 6", "##[error]Process completed with exit code 1."]
    assert fingerprint(LOG) == fingerprint(other)


def test_memory_alone_never_satisfies_a_verdict():
    ev = {"ev_mem00001": {"id": "ev_mem00001", "kind": "memory", "source": "failure memory", "text": "seen before: flaky"}}
    v = Verdict(category="flaky", confidence="high", summary="s", root_cause="r", evidence_ids=["ev_mem00001"])
    assert check_verdict(v, ev)  # rejected: flaky needs log evidence from this run


def test_writes_are_skipped_without_a_database(monkeypatch):
    monkeypatch.setattr(mem, "POOL", None)
    asyncio.run(mem.remember({"repo": "o/r"}, "j1", {"category": "flaky"}))
    asyncio.run(mem.set_outcome("j1", "rerun_passed"))
