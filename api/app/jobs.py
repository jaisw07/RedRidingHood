"""Background jobs (PLAN.md §8).

A job is one LangGraph thread. It runs as an asyncio task on the API instance, not inside an HTTP
request. Every UI event is appended to Postgres (rrh_events), so the browser can reconnect by job ID
and replay from any sequence number. Approvals are short requests that resume the graph.
"""

import asyncio
import json
import logging
import time
import uuid
from contextlib import AsyncExitStack
from typing import Any

from fastmcp import Client
from langchain_mcp_adapters.tools import load_mcp_tools
from langgraph.checkpoint.postgres.aio import AsyncPostgresSaver
from langgraph.errors import GraphRecursionError
from langgraph.types import Command
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb
from psycopg_pool import AsyncConnectionPool

from app import byok, memory
from app.config import settings
from app.graph import build_graph
from app.mcp_server import mcp
from app.modes import MODES, PAUSE
from app.retry import feedback_text, previous_brief
from app.schemas import Verdict

log = logging.getLogger("rrh.jobs")

SCHEMA = """
create table if not exists rrh_jobs (
  id text primary key,
  run_url text not null,
  status text not null,
  ip text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists rrh_events (
  job_id text not null references rrh_jobs(id) on delete cascade,
  seq int not null,
  ts timestamptz not null default now(),
  type text not null,
  data jsonb not null,
  primary key (job_id, seq)
);
alter table rrh_jobs add column if not exists approval_mode text;
alter table rrh_jobs add column if not exists retry_of text;
"""

TERMINAL = {"done", "failed", "stopped"}


def _langfuse_handler():
    if not (settings.langfuse_public_key and settings.langfuse_secret_key):
        return None
    try:
        from langfuse import Langfuse
        from langfuse.langchain import CallbackHandler

        Langfuse(
            public_key=settings.langfuse_public_key,
            secret_key=settings.langfuse_secret_key.get_secret_value(),
            host=settings.langfuse_host,
        )
        return CallbackHandler()
    except Exception as e:  # observability must never break a job  # noqa: BLE001
        log.warning("langfuse disabled: %s", e)
        return None


def crash_verdict(code: str, text: str) -> dict:
    return Verdict(
        category="inconclusive",
        confidence="low",
        summary="The agent stopped before it could decide. Nothing was changed.",
        root_cause="unknown",
        evidence_ids=[],
        missing_evidence=[f"{code}: {text}"[:300]],
    ).model_dump()


class Jobs:
    def __init__(self) -> None:
        self.pool: AsyncConnectionPool | None = None
        self.saver: AsyncPostgresSaver | None = None
        self.tasks: dict[str, asyncio.Task] = {}
        self.wake: dict[str, asyncio.Event] = {}
        self.seq: dict[str, int] = {}
        self.locks: dict[str, asyncio.Lock] = {}
        self.lf = None

    async def start(self) -> None:
        self.pool = AsyncConnectionPool(
            settings.db_conninfo(),
            min_size=1,
            max_size=6,
            open=False,
            # Neon direct URL; prepare_threshold=None keeps prepared statements off (pooler-safe too).
            kwargs={"autocommit": True, "prepare_threshold": None, "row_factory": dict_row},
            check=AsyncConnectionPool.check_connection,
        )
        await self.pool.open(wait=True, timeout=30)
        async with self.pool.connection() as c:
            await c.execute(SCHEMA)
        await memory.setup(self.pool)
        self.saver = AsyncPostgresSaver(self.pool)
        await self.saver.setup()
        self.lf = _langfuse_handler()
        # Jobs that were running when the process died cannot continue silently.
        async with self.pool.connection() as c:
            await c.execute(
                "update rrh_jobs set status='failed', updated_at=now() where status in ('queued','running')"
            )

    async def stop_all(self) -> None:
        for t in self.tasks.values():
            t.cancel()
        if self.pool:
            await self.pool.close()

    # ------------------------------------------------------------ events

    async def emit(self, job_id: str, event: dict) -> None:
        lock = self.locks.setdefault(job_id, asyncio.Lock())
        async with lock:
            if job_id not in self.seq:
                async with self.pool.connection() as c:
                    row = await (await c.execute("select coalesce(max(seq),0) m from rrh_events where job_id=%s", (job_id,))).fetchone()
                self.seq[job_id] = row["m"]
            self.seq[job_id] += 1
            seq = self.seq[job_id]
            event = {**event, "seq": seq, "ts": time.time()}
            async with self.pool.connection() as c:
                await c.execute(
                    "insert into rrh_events(job_id, seq, type, data) values (%s,%s,%s,%s)",
                    (job_id, seq, event.get("type", "event"), Jsonb(event)),
                )
        self.wake.setdefault(job_id, asyncio.Event()).set()

    async def set_status(self, job_id: str, status: str) -> None:
        async with self.pool.connection() as c:
            await c.execute("update rrh_jobs set status=%s, updated_at=now() where id=%s", (status, job_id))
        await self.emit(job_id, {"type": "status", "status": status})

    async def get(self, job_id: str) -> dict | None:
        async with self.pool.connection() as c:
            return await (await c.execute("select id, run_url, status, approval_mode, created_at from rrh_jobs where id=%s", (job_id,))).fetchone()

    async def events_after(self, job_id: str, after: int, limit: int = 200) -> list[dict]:
        async with self.pool.connection() as c:
            rows = await (
                await c.execute(
                    "select data from rrh_events where job_id=%s and seq>%s order by seq limit %s", (job_id, after, limit)
                )
            ).fetchall()
        return [r["data"] for r in rows]

    async def wait(self, job_id: str, timeout: float) -> None:
        ev = self.wake.setdefault(job_id, asyncio.Event())
        try:
            await asyncio.wait_for(ev.wait(), timeout)
        except TimeoutError:
            pass
        ev.clear()

    # ------------------------------------------------------------ lifecycle

    async def create(
        self, run_url: str, ip: str | None, panel_size: int | None = None, approval_mode: str = "plan",
        keys: dict[str, str] | None = None, retry_of: str | None = None, note: str = "",
    ) -> str:
        """Start a hunt. A retry (retry_of) carries the user's note and the earlier verdict as a lead (app.retry)."""
        job_id = uuid.uuid4().hex[:12]
        previous = previous_brief(await self.last_verdict(retry_of)) if retry_of else None
        async with self.pool.connection() as c:
            await c.execute(
                "insert into rrh_jobs(id, run_url, status, ip, approval_mode, retry_of) values (%s,%s,'queued',%s,%s,%s)",
                (job_id, run_url, ip, approval_mode, retry_of),
            )
        MODES[job_id] = approval_mode
        await self.emit(job_id, {"type": "status", "status": "queued", "run_url": run_url})
        if retry_of:
            await self.emit(job_id, {"type": "retry", "retry_of": retry_of, "note": note, "previous": previous})
        inp = {"run_url": run_url, "panel_size": panel_size or settings.panel_size, "job_id": job_id, "approval_mode": approval_mode}
        if fb := feedback_text(previous, note):
            inp["user_feedback"] = fb
        self._launch(job_id, inp, keys)
        return job_id

    async def last_verdict(self, job_id: str) -> dict | None:
        async with self.pool.connection() as c:
            row = await (await c.execute(
                "select data from rrh_events where job_id=%s and type='verdict' order by seq desc limit 1", (job_id,)
            )).fetchone()
        return row["data"].get("verdict") if row else None

    async def set_mode(self, job_id: str, mode: str) -> None:
        """Switch the approval mode, even mid-run. Takes effect at the next push."""
        async with self.pool.connection() as c:
            await c.execute("update rrh_jobs set approval_mode=%s, updated_at=now() where id=%s", (mode, job_id))
        MODES[job_id] = mode
        await self.emit(job_id, {"type": "mode", "approval_mode": mode})

    async def pause(self, job_id: str) -> None:
        """Ask the fix loop to pause at its next safe point (before the next fixer attempt)."""
        PAUSE.add(job_id)
        await self.emit(job_id, {"type": "pause_requested",
                                 "text": "Pausing before the next attempt (a running CI check finishes first)."})

    async def resume(self, job_id: str, decision: dict, keys: dict[str, str] | None = None) -> None:
        if job_id in self.tasks and not self.tasks[job_id].done():
            raise RuntimeError("job is still running")
        self._launch(job_id, Command(resume=decision), keys)

    async def stop(self, job_id: str) -> None:
        t = self.tasks.get(job_id)
        if t and not t.done():
            t.cancel()
            try:
                await t
            except (asyncio.CancelledError, Exception):  # noqa: BLE001, S110
                pass
        await self.emit(job_id, {"type": "stopped", "text": "Stopped by user. The backend run was cancelled."})
        await self.set_status(job_id, "stopped")

    async def _crashed(self, job_id: str, code: str, text: str) -> None:
        """A crash before any verdict ends as an inconclusive verdict (PLAN.md §5), not a bare error.
        After a verdict (e.g. in the fix loop) the verdict stands and the job is marked failed."""
        async with self.pool.connection() as c:
            row = await (await c.execute(
                "select 1 from rrh_events where job_id=%s and type='verdict' limit 1", (job_id,))).fetchone()
        if row:
            await self.emit(job_id, {"type": "error", "code": code, "text": text})
            await self.set_status(job_id, "failed")
            return
        await self.emit(job_id, {"type": "warning", "text": f"The job crashed before a verdict ({code}): {text}"})
        v = crash_verdict(code, text)
        await self.emit(job_id, {"type": "verdict", "verdict": v, "cited": [], "crashed": True})
        await self.set_status(job_id, "done")

    def _launch(self, job_id: str, inp: Any, keys: dict[str, str] | None = None) -> None:
        """User keys (PLAN.md §11) ride in a context variable for this one run, never in graph state."""
        self.tasks[job_id] = asyncio.create_task(self._run_with_keys(job_id, inp, byok.clean(keys)))

    async def _run_with_keys(self, job_id: str, inp: Any, keys: dict[str, str]) -> None:
        with byok.using(keys):
            await self._run(job_id, inp)

    async def _run(self, job_id: str, inp: Any) -> None:
        cfg: dict = {
            "configurable": {"thread_id": job_id},
            "recursion_limit": settings.recursion_limit,
            "metadata": {"langfuse_session_id": job_id, "langfuse_tags": ["rrh"]},
        }
        if self.lf:
            cfg["callbacks"] = [self.lf]
        try:
            if job_id not in MODES:  # after a restart: the live mode is in the jobs table
                async with self.pool.connection() as c:
                    row = await (await c.execute("select approval_mode from rrh_jobs where id=%s", (job_id,))).fetchone()
                if row and row["approval_mode"]:
                    MODES[job_id] = row["approval_mode"]
            await self.set_status(job_id, "running")
            async with AsyncExitStack() as stack:
                client = await stack.enter_async_context(Client(mcp))
                tools = await load_mcp_tools(client.session)
                graph = build_graph(tools, self.saver)
                async with asyncio.timeout(settings.job_wall_clock_s):
                    async for chunk in graph.astream(inp, cfg, stream_mode="custom"):
                        await self.emit(job_id, chunk if isinstance(chunk, dict) else {"type": "event", "data": str(chunk)})
                state = await graph.aget_state(cfg)
            if state.interrupts:
                for it in state.interrupts:
                    await self.emit(job_id, {**it.value, "type": "approval_required"})
                await self.set_status(job_id, "waiting_approval")
            else:
                await self.emit(job_id, {"type": "done", "text": "Job finished."})
                await self.set_status(job_id, "done")
        except asyncio.CancelledError:
            raise
        except TimeoutError:
            await self._crashed(job_id, "TIMEOUT", f"Job hit the {settings.job_wall_clock_s // 60} min wall-clock limit.")
        except GraphRecursionError:
            await self._crashed(job_id, "STEP_LIMIT", "Graph step limit reached.")
        except Exception as e:
            log.exception("job %s crashed", job_id)
            await self._crashed(job_id, "INTERNAL", f"{type(e).__name__}: {str(e)[:300]}")
        finally:
            if self.lf:
                try:
                    from langfuse import get_client

                    get_client().flush()
                except Exception:  # noqa: BLE001, S110
                    pass


jobs = Jobs()


def sse(event: dict) -> str:
    seq = event.get("seq")
    head = f"id: {seq}\n" if seq is not None else ""
    return head + f"data: {json.dumps(event, default=str)}\n\n"
