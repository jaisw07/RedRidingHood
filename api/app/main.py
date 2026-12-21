import asyncio
import os
import time
from collections import defaultdict, deque
from contextlib import asynccontextmanager
from typing import Literal

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel, Field, SecretStr

from app import byok
from app.config import settings
from app.github import GitHub, ToolError, parse_run_url
from app.jobs import TERMINAL, jobs, sse
from app.mcp_server import mcp
from app.panel import ROSTER, host_keys, pick_members
from app.precheck import precheck
from app.retry import clean_note

mcp_http = mcp.http_app(path="/")


class SlidingWindow:
    """Per-key hit log over the last `window_s` seconds (in memory, one replica)."""

    def __init__(self, window_s: float) -> None:
        self.window_s = window_s
        self._hits: dict[str, deque] = defaultdict(deque)

    def hit(self, key: str, limit: int, now: float | None = None) -> bool:
        """Record a hit and return True, or return False if `key` is at `limit`."""
        q, now = self._hits[key], time.time() if now is None else now
        while q and now - q[0] > self.window_s:
            q.popleft()
        if len(q) >= limit:
            return False
        q.append(now)
        return True


def _client_ip(headers: dict[str, str], client: tuple | None) -> str:
    fwd = headers.get("x-forwarded-for")
    return fwd.split(",")[0].strip() if fwd else (client[0] if client else "?")


_job_hits = SlidingWindow(3600)
_mcp_hits = SlidingWindow(3600)


class McpRateLimit:
    """Pure ASGI guard for /mcp (BaseHTTPMiddleware would buffer MCP's streamed responses)."""

    def __init__(self, inner) -> None:
        self.inner = inner

    async def __call__(self, scope, receive, send) -> None:
        if scope["type"] == "http":
            headers = {k.decode().lower(): v.decode() for k, v in scope["headers"]}
            ip = _client_ip(headers, scope.get("client"))
            if not _mcp_hits.hit(ip, settings.mcp_requests_per_ip_per_hour):
                msg = f"limit is {settings.mcp_requests_per_ip_per_hour} MCP requests per hour per IP"
                await JSONResponse({"detail": msg}, status_code=429)(scope, receive, send)
                return
        await self.inner(scope, receive, send)


@asynccontextmanager
async def lifespan(app: FastAPI):
    await jobs.start()
    async with mcp_http.lifespan(app):
        yield
    await jobs.stop_all()


app = FastAPI(title="RedRidingHood API", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_methods=["*"],
    allow_headers=["*"],
)
# Same read-only tools for any external MCP client (streamable HTTP), rate-limited per IP.
app.mount("/mcp", McpRateLimit(mcp_http))


@app.get("/health")
def health() -> dict:
    return {
        "ok": True,
        "github": settings.github_bot_token is not None,
        "gemini": settings.gemini_api_key is not None,
        "db": settings.database_url is not None,
        "langfuse": settings.langfuse_public_key is not None,
        "main_model": settings.main_model,
        "panel": [m.name for m in pick_members(ROSTER, 5, set(host_keys()))],
    }


# ------------------------------------------------------------------ jobs

def _rate_limit(ip: str) -> None:
    if not _job_hits.hit(ip, settings.jobs_per_ip_per_hour):
        raise HTTPException(429, f"limit is {settings.jobs_per_ip_per_hour} jobs per hour per IP")


def _ip(req: Request) -> str:
    return _client_ip(dict(req.headers), (req.client.host,) if req.client else None)


class _Keys(BaseModel):
    """Optional user model keys (PLAN.md §11). SecretStr hides them in reprs, dumps and error bodies."""

    keys: dict[str, SecretStr] | None = None

    def plain_keys(self) -> dict[str, str]:
        return byok.clean({h: k.get_secret_value() for h, k in (self.keys or {}).items()})


class StartJob(_Keys):
    run_url: str
    panel_size: int | None = Field(default=None, ge=1, le=5)
    approval_mode: Literal["plan", "each_push"] = "plan"
    retry_of: str | None = Field(default=None, max_length=32)  # start this run again from scratch (app.retry)
    note: str | None = Field(default=None, max_length=4000)  # what the user thinks went wrong; may be empty


class Resume(_Keys):
    choice: str
    note: str | None = None


@app.post("/jobs")
async def start_job(body: StartJob, req: Request) -> dict:
    try:
        ref = parse_run_url(body.run_url)
    except ToolError as e:
        raise HTTPException(422, e.message) from e
    if body.retry_of:
        old = await jobs.get(body.retry_of)
        if not old:
            raise HTTPException(422, "The hunt to retry is no longer on the server. Start a new hunt instead.")
        prev = parse_run_url(old["run_url"])
        if (prev.full, prev.run_id) != (ref.full, ref.run_id):
            raise HTTPException(422, "A retry must use the same run as the hunt it retries.")
    await _precheck(ref)
    _rate_limit(_ip(req))
    if body.retry_of and old["status"] not in TERMINAL:  # "Stop and retry": stopping is final
        await jobs.stop(body.retry_of)
    job_id = await jobs.create(
        body.run_url.strip(), _ip(req), body.panel_size, body.approval_mode, body.plain_keys(),
        retry_of=body.retry_of, note=clean_note(body.note),
    )
    return {"job_id": job_id}


async def _precheck(ref) -> None:
    """Refuse a run with nothing to hunt (green, unfinished, skipped) before any model call."""
    gh = GitHub()
    try:
        run = await gh.run(ref)
    except ToolError as e:
        if e.code == "NOT_FOUND":
            raise HTTPException(422, "Can't find that run. Is the repo public and the URL right?") from e
        return  # GitHub flaky or rate-limited: let the job start, the agent handles it
    finally:
        await gh.aclose()
    stop = precheck(run)
    if stop:
        raise HTTPException(422, stop[1])


async def _job_or_404(job_id: str) -> dict:
    job = await jobs.get(job_id)
    if not job:
        raise HTTPException(404, "no such job")
    return job


@app.get("/jobs/{job_id}")
async def get_job(job_id: str, after: int = 0) -> dict:
    """Polling fallback: job status plus events after a sequence number."""
    job = await _job_or_404(job_id)
    return {**job, "events": await jobs.events_after(job_id, after)}


@app.get("/jobs/{job_id}/events")
async def job_events(job_id: str, req: Request, after: int = 0):
    """SSE stream. Reconnect-safe: resumes after ?after= or the Last-Event-ID header."""
    await _job_or_404(job_id)
    last = int(req.headers.get("last-event-id") or after or 0)

    async def gen():
        nonlocal last
        yield "retry: 2000\n\n"
        beat = time.time()
        while True:
            if await req.is_disconnected():
                return
            evs = await jobs.events_after(job_id, last)
            for e in evs:
                last = e["seq"]
                beat = time.time()
                yield sse(e)
            job = await jobs.get(job_id)
            if not evs and job and job["status"] in TERMINAL:
                yield sse({"type": "end", "status": job["status"]})
                return
            if not evs:
                await jobs.wait(job_id, 5.0)
                if time.time() - beat >= 5 and not (await jobs.events_after(job_id, last, 1)):
                    beat = time.time()
                    # Heartbeat so the UI never looks hung (not stored).
                    yield sse({"type": "heartbeat", "status": job["status"] if job else "?", "ts": time.time()})

    return StreamingResponse(
        gen(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@app.post("/jobs/{job_id}/resume")
async def resume_job(job_id: str, body: Resume) -> dict:
    job = await _job_or_404(job_id)
    if job["status"] != "waiting_approval":
        raise HTTPException(409, f"job is {job['status']}, not waiting for approval")
    try:
        await jobs.resume(job_id, body.model_dump(exclude={"keys"}), body.plain_keys())
    except RuntimeError as e:
        raise HTTPException(409, str(e)) from e
    return {"ok": True}


class Mode(BaseModel):
    approval_mode: Literal["plan", "each_push"]


@app.post("/jobs/{job_id}/mode")
async def set_mode(job_id: str, body: Mode) -> dict:
    """Switch the approval mode at any time, even mid-run (PLAN.md §6)."""
    job = await _job_or_404(job_id)
    if job["status"] in TERMINAL:
        raise HTTPException(409, f"job is {job['status']}")
    await jobs.set_mode(job_id, body.approval_mode)
    return {"ok": True, "approval_mode": body.approval_mode}


@app.post("/jobs/{job_id}/pause")
async def pause_job(job_id: str) -> dict:
    job = await _job_or_404(job_id)
    if job["status"] != "running":
        raise HTTPException(409, f"job is {job['status']}, not running")
    await jobs.pause(job_id)
    return {"ok": True}


@app.post("/jobs/{job_id}/stop")
async def stop_job(job_id: str) -> dict:
    job = await _job_or_404(job_id)
    if job["status"] in TERMINAL:
        return {"ok": True, "status": job["status"]}
    await jobs.stop(job_id)
    return {"ok": True, "status": "stopped"}


if __name__ == "__main__":  # local dev on Windows: psycopg async needs a selector loop
    import uvicorn

    server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=int(os.environ.get("PORT", "8000"))))
    asyncio.run(server.serve(), loop_factory=asyncio.SelectorEventLoop)
