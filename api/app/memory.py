"""Failure memory across sessions (PLAN.md §12).

One row per verdict: repo, the failure's fingerprint (app.fixloop.fingerprint over the failed job's log),
the verdict, and what happened next (outcome). A new hunt on a failure with the same fingerprint in the
same repo recalls the earlier rows as evidence of kind "memory".

Rules:
- Code writes memory, never the LLM. The outcome comes from what the code saw: a rerun result, the fix
  loop's result, or the user rejecting the action.
- "memory" is in no verdict contract (app.gates): a past verdict is a hint, never proof of this failure.
- Frozen at failure time: only rows for failures that happened BEFORE this run are recalled, so evals and
  old runs can't read the answer from the future.
- Memory is shared by every user of the deploy. Repos are public; summaries are redacted.
- Best effort: without a database (tests, evals) or on a DB error, recall returns nothing and writes are
  skipped. A job never fails because of memory.
"""

import logging
from datetime import UTC, datetime

from app.github import GitHub
from app.redact import redact

log = logging.getLogger("rrh.memory")

POOL = None  # psycopg AsyncConnectionPool, set by app.jobs at startup. None = memory off.

SCHEMA = """
create table if not exists failure_memory (
  id bigserial primary key,
  repo text not null,
  fingerprint text not null,
  job_id text not null,
  run_id bigint not null,
  run_url text not null,
  failed_at timestamptz not null,
  verdict text not null,
  confidence text not null,
  summary text not null,
  outcome text not null default 'unconfirmed',
  created_at timestamptz not null default now()
);
create index if not exists failure_memory_lookup on failure_memory (repo, fingerprint, failed_at);
"""

# Outcomes. Only the confirmed ones say the earlier verdict held up.
CONFIRMED = {"rerun_passed", "fix_passed"}
OUTCOME_TEXT = {
    "unconfirmed": "no outcome recorded",
    "rerun_passed": "a rerun passed (confirmed)",
    "rerun_failed": "a rerun failed, so the verdict was revised",
    "fix_passed": "a sandbox fix passed CI (confirmed)",
    "fix_failed": "the sandbox fix loop gave up",
    "rejected": "the user rejected the proposed action",
}
MAX_MATCHES = 3


def _age(then: datetime, now: datetime) -> str:
    s = max(0, int((now - then).total_seconds()))
    if s < 3600:
        return f"{s // 60} min"
    if s < 86400:
        return f"{s // 3600} h"
    return f"{s // 86400} days"


def describe(row: dict, now: datetime) -> str:
    """One recalled row as a plain line for the investigator and the UI."""
    return (
        f"{_age(row['failed_at'], now)} earlier, run {row['run_url']}: verdict {row['verdict']} "
        f"({row['confidence']}), outcome: {OUTCOME_TEXT.get(row['outcome'], row['outcome'])}. "
        f"Summary then: {row['summary']}"
    )


def fix_outcome(status: str | None) -> str | None:
    """The fix loop's end status -> memory outcome."""
    return {"passed": "fix_passed", "stopped": "fix_failed", "error": "fix_failed", "rejected": "rejected"}.get(status or "")


def _ts(iso: str | None) -> datetime:
    if not iso:
        return datetime.now(UTC)
    return datetime.fromisoformat(iso)


# ---------------------------------------------------------------- database (best effort)


async def setup(pool) -> None:
    global POOL
    async with pool.connection() as c:
        await c.execute(SCHEMA)
    POOL = pool


async def recall(repo: str, fp: str, before: datetime, run_id: int) -> list[dict]:
    if POOL is None:
        return []
    try:
        async with POOL.connection() as c:
            cur = await c.execute(
                "select run_url, failed_at, verdict, confidence, summary, outcome, job_id from failure_memory "
                "where repo=%s and fingerprint=%s and failed_at < %s and run_id <> %s "
                "order by (outcome = any(%s)) desc, failed_at desc limit %s",
                (repo, fp, before, run_id, list(CONFIRMED), MAX_MATCHES),
            )
            return list(await cur.fetchall())
    except Exception as e:  # memory must never break a job  # noqa: BLE001
        log.warning("recall failed: %s", e)
        return []


async def remember(key: dict | None, job_id: str | None, verdict: dict) -> None:
    """Store this job's verdict. If the job's latest row has no outcome yet, update it (a re-plan), else add one."""
    if POOL is None or not key or not job_id or verdict.get("category") == "inconclusive":
        return
    vals = (verdict["category"], verdict["confidence"], redact(verdict.get("summary", ""))[:500])
    try:
        async with POOL.connection() as c:
            row = await (await c.execute(
                "select id, outcome from failure_memory where job_id=%s order by id desc limit 1", (job_id,))).fetchone()
            if row and row["outcome"] == "unconfirmed":
                await c.execute("update failure_memory set verdict=%s, confidence=%s, summary=%s where id=%s", (*vals, row["id"]))
                return
            await c.execute(
                "insert into failure_memory (repo, fingerprint, job_id, run_id, run_url, failed_at, verdict, confidence, summary) "
                "values (%s,%s,%s,%s,%s,%s,%s,%s,%s)",
                (key["repo"], key["fingerprint"], job_id, key["run_id"], key["run_url"], _ts(key["failed_at"]), *vals),
            )
    except Exception as e:  # noqa: BLE001
        log.warning("remember failed: %s", e)


async def set_outcome(job_id: str | None, outcome: str | None) -> None:
    """Record what happened to the job's latest verdict."""
    if POOL is None or not job_id or not outcome:
        return
    try:
        async with POOL.connection() as c:
            await c.execute(
                "update failure_memory set outcome=%s where id = (select max(id) from failure_memory where job_id=%s)",
                (outcome, job_id),
            )
    except Exception as e:  # noqa: BLE001
        log.warning("set_outcome failed: %s", e)


# ---------------------------------------------------------------- the read-only tool


async def recall_failure(gh: GitHub, run_url: str) -> dict:
    """Earlier hunts on the same failure (same repo, same fingerprint), from before this run failed."""
    from app.fixloop import (
        fingerprint,  # fixloop imports app.tools: keep this import local
    )
    from app.tools import _Ctx, _err, _failed_log, evidence

    try:
        ctx = await _Ctx.get(gh, run_url)
        _, lines = await _failed_log(gh, ctx, None)
    except Exception as e:  # typed error, never a crash  # noqa: BLE001
        return _err(e)
    fp = fingerprint(lines)
    failed_at = ctx.run.get("created_at")
    now = _ts(failed_at)
    key = {"repo": ctx.ref.full, "fingerprint": fp, "run_id": ctx.ref.run_id, "run_url": run_url, "failed_at": failed_at}
    rows = await recall(ctx.ref.full, fp, now, ctx.ref.run_id)
    out: dict = {
        "ok": True,
        "found": len(rows),
        "memory_on": POOL is not None,
        "matches": [describe(r, now) for r in rows],
        "evidence": [],
        "ui": {"key": key, "matches": [
            {"run_url": r["run_url"], "verdict": r["verdict"], "confidence": r["confidence"], "outcome": r["outcome"],
             "confirmed": r["outcome"] in CONFIRMED, "age": _age(r["failed_at"], now), "summary": r["summary"],
             "job_id": r["job_id"]} for r in rows]},
    }
    if rows:
        text = "Earlier hunts on the same failure in this repo:\n- " + "\n- ".join(out["matches"])
        out["evidence"] = [evidence("memory", f"failure memory {fp}", text)]
    else:
        out["note"] = "No earlier hunt saw this failure." if POOL is not None else "Failure memory is off here."
    return out
