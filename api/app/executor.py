"""Backend-only GitHub writer (PLAN.md §7, §12). Never in the LLM's tool list.

Writes go to the bot's fork only: a branch rrh/<job-id> at the failing commit, one commit per fix
attempt (Git Data API, no clone), CI started with workflow_dispatch, or a PR inside the fork when
the workflow has no dispatch trigger. Never to the user's repo.
"""

import asyncio
import posixpath
import time
from datetime import datetime

import httpx

from app.config import settings
from app.github import API, GitHub, ToolError
from app.schemas import FileChange


def _epoch(iso: str | None) -> float:
    if not iso:
        return 0.0
    return datetime.fromisoformat(iso).timestamp()


def tree_entries(changes: list[FileChange]) -> list[dict]:
    """Git tree entries for a commit on top of base_tree. sha=None deletes a file."""
    out = []
    for c in changes:
        if c.after is None:
            out.append({"path": c.path, "mode": "100644", "type": "blob", "sha": None})
        else:
            out.append({"path": c.path, "mode": "100644", "type": "blob", "content": c.after})
    return out


def compare_url(upstream: str, base_branch: str, fork: str, branch: str) -> str:
    """Where the user opens the PR themselves (we never open PRs on their repo)."""
    owner, repo = fork.split("/")
    return f"https://github.com/{upstream}/compare/{base_branch}...{owner}:{repo}:{branch}"


class Sandbox:
    def __init__(self, token: str | None = None):
        tok = token or (settings.github_bot_token.get_secret_value() if settings.github_bot_token else None)
        if not tok or not settings.bot_login:
            raise ToolError("BAD_INPUT", "sandbox needs GITHUB_BOT_TOKEN and BOT_LOGIN")
        self.bot = settings.bot_login
        self.read = GitHub(tok)
        headers = {
            "Accept": "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
            "Authorization": f"Bearer {tok}",
        }
        self._c = httpx.AsyncClient(base_url=API, headers=headers, timeout=30)

    async def aclose(self) -> None:
        await self._c.aclose()
        await self.read.aclose()

    async def _req(self, method: str, path: str, ok: tuple[int, ...] = (), **kw) -> httpx.Response:
        try:
            r = await self._c.request(method, path, **kw)
        except httpx.TimeoutException as e:
            raise ToolError("TIMEOUT", f"GitHub timed out on {method} {path}") from e
        except httpx.HTTPError as e:
            raise ToolError("UPSTREAM", f"GitHub request failed: {type(e).__name__}") from e
        if r.status_code in ok or r.status_code < 400:
            return r
        if r.status_code == 429 or (r.status_code == 403 and r.headers.get("x-ratelimit-remaining") == "0"):
            raise ToolError("RATE_LIMITED", "GitHub API rate limit hit; try again later")
        if r.status_code == 404:
            raise ToolError("NOT_FOUND", f"{method} {path}: not found")
        msg = ""
        try:
            msg = r.json().get("message", "")
        except ValueError:
            pass
        raise ToolError("UPSTREAM", f"GitHub {r.status_code} on {method} {path}: {msg[:200]}")

    # ---------------------------------------------------------------- fork + branch

    async def fork_for(self, upstream: str) -> str:
        """The bot's fork of an allowlisted repo; created (and Actions enabled) if missing."""
        if upstream.lower() not in {r.lower() for r in settings.sandbox_repos}:
            raise ToolError("BAD_INPUT", f"{upstream} is not on the sandbox allowlist; diagnosis only")
        fork = f"{self.bot}/{upstream.split('/')[1]}"
        r = await self._req("GET", f"/repos/{fork}", ok=(404,))
        if r.status_code == 404:
            await self._req("POST", f"/repos/{upstream}/forks", json={"default_branch_only": True})
            for _ in range(20):  # forks are created asynchronously
                await asyncio.sleep(3)
                if (await self._req("GET", f"/repos/{fork}", ok=(404,))).status_code == 200:
                    break
            else:
                raise ToolError("TIMEOUT", f"fork {fork} did not appear in 60 s")
            await self._req("PUT", f"/repos/{fork}/actions/permissions", json={"enabled": True, "allowed_actions": "all"})
        return fork

    async def reset_branch(self, fork: str, branch: str, sha: str) -> None:
        """Create rrh/<job> at sha, or force it there (restore). Only ever on the bot's fork."""
        if not fork.startswith(f"{self.bot}/"):
            raise ToolError("BAD_INPUT", "refusing to write outside the bot's fork")
        r = await self._req("POST", f"/repos/{fork}/git/refs", ok=(422,), json={"ref": f"refs/heads/{branch}", "sha": sha})
        if r.status_code == 422:  # exists
            await self._req("PATCH", f"/repos/{fork}/git/refs/heads/{branch}", json={"sha": sha, "force": True})

    async def commit(self, fork: str, branch: str, parent: str, changes: list[FileChange], message: str) -> str:
        if not fork.startswith(f"{self.bot}/"):
            raise ToolError("BAD_INPUT", "refusing to write outside the bot's fork")
        base_tree = (await self._req("GET", f"/repos/{fork}/git/commits/{parent}")).json()["tree"]["sha"]
        tree = (await self._req("POST", f"/repos/{fork}/git/trees", json={"base_tree": base_tree, "tree": tree_entries(changes)})).json()["sha"]
        sha = (await self._req("POST", f"/repos/{fork}/git/commits", json={"message": message, "tree": tree, "parents": [parent]})).json()["sha"]
        await self._req("PATCH", f"/repos/{fork}/git/refs/heads/{branch}", json={"sha": sha, "force": False})
        return sha

    # ---------------------------------------------------------------- CI

    async def start_ci(self, fork: str, workflow_path: str, branch: str) -> str:
        """workflow_dispatch on the branch; fallback: a PR inside the fork. Returns how CI was started."""
        wf = posixpath.basename(workflow_path.split("@")[0])
        r = await self._req("POST", f"/repos/{fork}/actions/workflows/{wf}/dispatches", ok=(422,), json={"ref": branch})
        if r.status_code < 400:
            return "workflow_dispatch"
        # No dispatch trigger: a PR from the branch to the fork's default branch (inside the fork only).
        open_prs = (await self._req("GET", f"/repos/{fork}/pulls", params={"head": f"{self.bot}:{branch}", "state": "open"})).json()
        if open_prs:
            return "fork_pr"  # the new commit already triggered pull_request: synchronize
        default = (await self._req("GET", f"/repos/{fork}")).json()["default_branch"]
        await self._req(
            "POST",
            f"/repos/{fork}/pulls",
            json={"title": f"RedRidingHood sandbox {branch}", "head": branch, "base": default, "body": "Sandbox CI run. Not for merging."},
        )
        return "fork_pr"

    async def find_run(self, fork: str, sha: str, timeout_s: float = 120, since: float | None = None) -> dict:
        """The Actions run for this commit (it takes a few seconds to appear). since: epoch seconds; skip older
        runs of the same commit (a rerun simulation reuses the failing commit, which may have old fork runs)."""
        t0 = time.monotonic()
        while time.monotonic() - t0 < timeout_s:
            runs = (await self._req("GET", f"/repos/{fork}/actions/runs", params={"head_sha": sha, "per_page": 5})).json()
            fresh = [r for r in runs.get("workflow_runs") or [] if since is None or _epoch(r.get("created_at")) >= since - 5]
            if fresh:
                return fresh[0]
            await asyncio.sleep(5)
        raise ToolError("TIMEOUT", f"no CI run appeared for {sha[:7]} in {int(timeout_s)} s")

    async def run_status(self, fork: str, run_id: int) -> tuple[dict, list[dict]]:
        run = (await self._req("GET", f"/repos/{fork}/actions/runs/{run_id}")).json()
        jobs = (await self._req("GET", f"/repos/{fork}/actions/runs/{run_id}/jobs")).json()["jobs"]
        return run, jobs

    async def can_push(self, repo: str) -> bool:
        """Whether the bot may rerun the real run (the user added it as a collaborator)."""
        try:
            r = await self._req("GET", f"/repos/{repo}")
        except ToolError:
            return False
        return bool((r.json().get("permissions") or {}).get("push"))

    async def rerun_failed(self, repo: str, run_id: int) -> None:
        """Rerun only the failed jobs. On the bot's fork, or on an allowlisted repo the bot can push to."""
        allowed = {r.lower() for r in settings.sandbox_repos}
        if not repo.startswith(f"{self.bot}/") and not (repo.lower() in allowed and await self.can_push(repo)):
            raise ToolError("BAD_INPUT", f"no rerun rights on {repo}")
        await self._req("POST", f"/repos/{repo}/actions/runs/{run_id}/rerun-failed-jobs", json={})

    async def wait_run(self, repo: str, run_id: int, on_tick, *, min_attempt: int = 1,
                       timeout_s: float | None = None, poll_s: float | None = None) -> tuple[dict, list[dict]]:
        """Poll a run until its attempt >= min_attempt is completed. on_tick(run, jobs, elapsed_s) streams progress.
        Cancels the run on timeout and returns conclusion 'timed_out'."""
        timeout_s = timeout_s or settings.ci_timeout_s
        poll_s = poll_s or settings.ci_poll_s
        t0 = time.monotonic()
        while True:
            run, jobs = await self.run_status(repo, run_id)
            elapsed = int(time.monotonic() - t0)
            fresh = int(run.get("run_attempt") or 1) >= min_attempt
            on_tick(run if fresh else {**run, "status": "queued"}, jobs if fresh else [], elapsed)
            if fresh and run.get("status") == "completed":
                return run, jobs
            if elapsed > timeout_s:
                await self.cancel_run(repo, run_id)
                return {**run, "conclusion": "timed_out"}, jobs
            await asyncio.sleep(poll_s)

    async def cancel_run(self, fork: str, run_id: int) -> None:
        await self._req("POST", f"/repos/{fork}/actions/runs/{run_id}/cancel", ok=(409,))

    async def failed_log(self, fork: str, jobs: list[dict]) -> tuple[str, list[str]]:
        bad = [j for j in jobs if j.get("conclusion") in ("failure", "timed_out", "cancelled")] or jobs
        if not bad:
            return "", []
        return bad[0]["name"], await self.read.job_log(fork, bad[0]["id"])


def step_status(jobs: list[dict]) -> list[dict]:
    """Small live view of jobs and steps for the waiting-for-CI card."""
    return [
        {
            "name": j["name"],
            "status": j.get("status"),
            "conclusion": j.get("conclusion"),
            "steps": [
                {"name": s["name"], "status": s.get("status"), "conclusion": s.get("conclusion")}
                for s in j.get("steps", [])
            ],
        }
        for j in jobs
    ]
