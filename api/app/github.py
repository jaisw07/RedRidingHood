"""Read-only GitHub client used by the tools. Typed errors, cached logs."""

import re
import time
from dataclasses import dataclass

import httpx

from app.config import settings

API = "https://api.github.com"
_RUN_URL = re.compile(r"github\.com/([\w.-]+)/([\w.-]+)/actions/runs/(\d+)(?:/job/(\d+))?")
_TS = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d+Z ?")
_ANSI = re.compile(r"\x1b\[[0-9;]*[A-Za-z]")


class ToolError(Exception):
    """Typed tool error. code is one of RATE_LIMITED, LOG_EXPIRED, TIMEOUT, NOT_FOUND, BAD_INPUT, UPSTREAM."""

    def __init__(self, code: str, message: str):
        super().__init__(f"{code}: {message}")
        self.code = code
        self.message = message


@dataclass(frozen=True)
class RunRef:
    owner: str
    repo: str
    run_id: int
    job_id: int | None = None

    @property
    def full(self) -> str:
        return f"{self.owner}/{self.repo}"


def parse_run_url(url: str) -> RunRef:
    m = _RUN_URL.search(url or "")
    if not m:
        raise ToolError("BAD_INPUT", "expected https://github.com/<owner>/<repo>/actions/runs/<id>")
    return RunRef(m.group(1), m.group(2), int(m.group(3)), int(m.group(4)) if m.group(4) else None)


def clean_log(raw: str) -> list[str]:
    return [_ANSI.sub("", _TS.sub("", ln)).rstrip() for ln in raw.splitlines()]


class GitHub:
    def __init__(self, token: str | None = None):
        tok = token or (settings.github_bot_token.get_secret_value() if settings.github_bot_token else None)
        headers = {"Accept": "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28"}
        if tok:
            headers["Authorization"] = f"Bearer {tok}"
        # httpx drops Authorization on cross-host redirects (log blobs live on another host).
        self._c = httpx.AsyncClient(base_url=API, headers=headers, timeout=30, follow_redirects=True)

    async def aclose(self) -> None:
        await self._c.aclose()

    async def _get(self, path: str, *, accept: str | None = None, **params) -> httpx.Response:
        try:
            r = await self._c.get(path, params=params or None, headers={"Accept": accept} if accept else None)
        except httpx.TimeoutException as e:
            raise ToolError("TIMEOUT", f"GitHub timed out on {path}") from e
        except httpx.HTTPError as e:
            raise ToolError("UPSTREAM", f"GitHub request failed: {type(e).__name__}") from e
        if r.status_code in (403, 429) and (r.headers.get("x-ratelimit-remaining") == "0" or r.status_code == 429):
            raise ToolError("RATE_LIMITED", "GitHub API rate limit hit; try again later")
        if r.status_code == 410:
            raise ToolError("LOG_EXPIRED", "logs are gone (GitHub keeps them 90 days)")
        if r.status_code == 404:
            raise ToolError("NOT_FOUND", f"{path} not found (private repo or wrong id?)")
        if r.status_code >= 400:
            raise ToolError("UPSTREAM", f"GitHub {r.status_code} on {path}")
        return r

    async def json(self, path: str, **params):
        return (await self._get(path, **params)).json()

    async def run(self, ref: RunRef) -> dict:
        return await self.json(f"/repos/{ref.full}/actions/runs/{ref.run_id}")

    async def jobs(self, ref: RunRef) -> list[dict]:
        return (await self.json(f"/repos/{ref.full}/actions/runs/{ref.run_id}/jobs", per_page=100))["jobs"]

    async def job_log(self, full: str, job_id: int) -> list[str]:
        key = (full, job_id)
        hit = _LOG_CACHE.get(key)
        if hit:
            return hit[1]
        r = await self._get(f"/repos/{full}/actions/jobs/{job_id}/logs")
        lines = clean_log(r.text)
        _LOG_CACHE[key] = (time.time(), lines)
        if len(_LOG_CACHE) > 64:  # tiny LRU-ish bound
            oldest = min(_LOG_CACHE, key=lambda k: _LOG_CACHE[k][0])
            _LOG_CACHE.pop(oldest, None)
        return lines

    async def pr_files(self, full: str, number: int) -> list[dict]:
        return await self.json(f"/repos/{full}/pulls/{number}/files", per_page=100)

    async def compare_files(self, full: str, base: str, head: str) -> list[dict]:
        return (await self.json(f"/repos/{full}/compare/{base}...{head}")).get("files", [])

    async def file_at(self, full: str, path: str, ref: str) -> str:
        r = await self._get(f"/repos/{full}/contents/{path}", accept="application/vnd.github.raw+json", ref=ref)
        return r.text

    async def tarball(self, full: str, ref: str, max_bytes: int) -> bytes:
        """The repo at ref as a .tar.gz, streamed into memory; TOO_LARGE past max_bytes."""
        path = f"/repos/{full}/tarball/{ref}"
        buf = bytearray()
        try:
            async with self._c.stream("GET", path, timeout=60) as r:
                if r.status_code == 404:
                    raise ToolError("NOT_FOUND", f"{path} not found")
                if r.status_code in (403, 429):
                    raise ToolError("RATE_LIMITED", "GitHub API rate limit hit; try again later")
                if r.status_code >= 400:
                    raise ToolError("UPSTREAM", f"GitHub {r.status_code} on {path}")
                async for chunk in r.aiter_bytes():
                    buf += chunk
                    if len(buf) > max_bytes:
                        raise ToolError("TOO_LARGE", f"repo archive is over {max_bytes // 1_000_000} MB")
        except httpx.TimeoutException as e:
            raise ToolError("TIMEOUT", f"GitHub timed out on {path}") from e
        except httpx.HTTPError as e:
            raise ToolError("UPSTREAM", f"GitHub request failed: {type(e).__name__}") from e
        return bytes(buf)

    async def runs(self, full: str, workflow_id: int, **params) -> list[dict]:
        return (await self.json(f"/repos/{full}/actions/workflows/{workflow_id}/runs", per_page=20, **params))[
            "workflow_runs"
        ]


_LOG_CACHE: dict[tuple[str, int], tuple[float, list[str]]] = {}
