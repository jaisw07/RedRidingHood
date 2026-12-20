"""Read-only investigation tools. Plain async functions; the MCP server exposes them.

Every result is bounded, redacted, and carries server-issued evidence IDs. The LLM can only
cite IDs that these tools returned (checked by app.gates).
"""

import hashlib
import re
from typing import ClassVar, Literal

from app.github import GitHub, RunRef, ToolError, parse_run_url
from app.redact import injection_lines, redact, wrap_untrusted

MAX_EXCERPT_LINES = 60
MAX_TEXT = 6000

_ERR = re.compile(
    r"(##\[error\]|^E\s|^FAILED |^ERROR[: ]|Error:|Exception:|Traceback \(most recent|npm ERR!|error\[|"
    r"\bfatal:|AssertionError|ModuleNotFoundError|ImportError|exit code [1-9])"
)
_TEST_PATH = re.compile(r"(^|/)(tests?|__tests__|spec)/|(^|/)test_[^/]+\.py$|_test\.(py|go)$|\.(test|spec)\.[jt]sx?$")
_DEP_FILE = re.compile(
    r"(^|/)(requirements[^/]*\.txt|pyproject\.toml|setup\.(py|cfg)|Pipfile(\.lock)?|poetry\.lock|uv\.lock|"
    r"package(-lock)?\.json|yarn\.lock|pnpm-lock\.yaml|go\.(mod|sum)|Cargo\.(toml|lock)|Gemfile(\.lock)?|"
    r"\.env\.example|[^/]+\.ya?ml)$"
)
_INSTALLED = re.compile(r"Successfully installed (.+)$")


def evidence(kind: str, source: str, text: str, **meta) -> dict:
    eid = "ev_" + hashlib.sha1(f"{kind}|{source}|{text}".encode()).hexdigest()[:8]
    return {"id": eid, "kind": kind, "source": source, "text": text, **meta}


def is_test_path(path: str) -> bool:
    return bool(_TEST_PATH.search(path))


def _err(e: Exception) -> dict:
    if isinstance(e, ToolError):
        return {"ok": False, "error": {"code": e.code, "message": e.message}, "evidence": []}
    return {"ok": False, "error": {"code": "UPSTREAM", "message": f"{type(e).__name__}: {str(e)[:200]}"}, "evidence": []}


class _Ctx:
    """Per-run facts, fetched once. Cached across calls in this process."""

    _cache: ClassVar[dict[str, "_Ctx"]] = {}

    def __init__(self, ref: RunRef, run: dict, jobs: list[dict]):
        self.ref, self.run, self.jobs = ref, run, jobs

    @classmethod
    async def get(cls, gh: GitHub, run_url: str) -> "_Ctx":
        ref = parse_run_url(run_url)
        key = f"{ref.full}/{ref.run_id}"
        if key not in cls._cache:
            run = await gh.run(ref)
            jobs = await gh.jobs(ref)
            cls._cache[key] = cls(ref, run, jobs)
        return cls._cache[key]

    @property
    def failed_jobs(self) -> list[dict]:
        bad = [j for j in self.jobs if j.get("conclusion") in ("failure", "timed_out", "cancelled")]
        if self.ref.job_id:
            bad = [j for j in bad if j["id"] == self.ref.job_id] or bad
        return bad

    @property
    def prs(self) -> list[dict]:
        """PRs into this repo. GitHub also lists PRs from forks whose head is this branch (e.g. a fork's
        PR #1 merging upstream main into the fork); their numbers mean nothing here, so drop them."""
        repo_id = (self.run.get("repository") or {}).get("id")
        return [
            p for p in self.run.get("pull_requests") or []
            if repo_id is None or ((p.get("base") or {}).get("repo") or {}).get("id") == repo_id
        ]

    @property
    def pr_number(self) -> int | None:
        prs = self.prs
        return prs[0]["number"] if prs else None

    @property
    def base_sha(self) -> str:
        """The PR's base commit as of this run (frozen at failure time); else the base branch name."""
        prs = self.prs
        return prs[0]["base"].get("sha") or self.base_branch if prs else self.base_branch

    @property
    def base_branch(self) -> str:
        prs = self.prs
        if prs:
            return prs[0]["base"]["ref"]
        return self.run.get("repository", {}).get("default_branch", "main")


async def _failed_log(gh: GitHub, ctx: _Ctx, job_name: str | None) -> tuple[dict, list[str]]:
    jobs = ctx.failed_jobs
    if job_name:
        jobs = [j for j in jobs if j["name"] == job_name] or jobs
    if not jobs:
        raise ToolError("NOT_FOUND", "this run has no failed jobs")
    job = jobs[0]
    return job, await gh.job_log(ctx.ref.full, job["id"])


_CACHE = re.compile(r"Cache (not found for input keys|restored from key): (\S+)")


def cache_signals(lines: list[str]) -> list[str]:
    """actions/cache hits and misses in a job log: runner state that a rerun can change."""
    out = []
    for ln in lines:
        m = _CACHE.search(ln)
        if m:
            out.append(f"cache {'miss' if m.group(1).startswith('not') else 'hit'}: {m.group(2)[:120]}")
    return out[:5]


# ---------------------------------------------------------------- tools


async def get_run_summary(gh: GitHub, run_url: str) -> dict:
    try:
        ctx = await _Ctx.get(gh, run_url)
        r = ctx.run
        jobs = [
            {
                "name": j["name"],
                "conclusion": j.get("conclusion"),
                "failed_steps": [s["name"] for s in j.get("steps", []) if s.get("conclusion") == "failure"],
            }
            for j in ctx.jobs
        ]
        summary = {
            "repo": ctx.ref.full,
            "workflow": r.get("name"),
            "event": r.get("event"),
            "branch": r.get("head_branch"),
            "base_branch": ctx.base_branch,
            "head_sha": r.get("head_sha"),
            "run_attempt": r.get("run_attempt"),
            "conclusion": r.get("conclusion"),
            "pr_number": ctx.pr_number,
            "commit_message": redact((r.get("head_commit") or {}).get("message", ""))[:300],
            "created_at": r.get("created_at"),
            "jobs": jobs,
        }
        try:  # best effort: the log is cached and intake reads it next anyway
            _, lines = await _failed_log(gh, ctx, None)
            caches = cache_signals(lines)
        except Exception:  # noqa: BLE001
            caches = []
        text = "\n".join(f"{k}: {v}" for k, v in summary.items() if k != "jobs") + "\njobs:\n" + "\n".join(
            f"  - {j['name']}: {j['conclusion']} (failed steps: {', '.join(j['failed_steps']) or 'none'})" for j in jobs
        )
        if caches:
            summary["caches"] = caches
            text += "\ncaches in the failed job (actions/cache, before this attempt's steps ran):\n" + "\n".join(
                f"  - {c}" for c in caches
            )
        ev = evidence("run_summary", f"{ctx.ref.full} run {ctx.ref.run_id}", text)
        return {"ok": True, **summary, "evidence": [ev]}
    except Exception as e:  # noqa: BLE001
        return _err(e)


async def get_failure_excerpt(
    gh: GitHub,
    run_url: str,
    strategy: Literal["first_error", "last_error", "pattern"] = "first_error",
    pattern: str | None = None,
    job_name: str | None = None,
) -> dict:
    try:
        ctx = await _Ctx.get(gh, run_url)
        job, lines = await _failed_log(gh, ctx, job_name)
        if strategy == "pattern":
            if not pattern:
                raise ToolError("BAD_INPUT", "strategy=pattern needs a pattern")
            try:
                rx = re.compile(pattern, re.IGNORECASE)
            except re.error as e:
                raise ToolError("BAD_INPUT", f"bad regex: {e}") from e
        else:
            rx = _ERR
        # The failed step starts at the last "##[group]Run" before the first "##[error]".
        section = 0
        err_at = next((i for i, ln in enumerate(lines) if ln.startswith("##[error]")), None)
        if err_at is not None and strategy != "pattern":
            section = max((i for i in range(err_at) if lines[i].startswith("##[group]Run")), default=0)
        hits = [i for i, ln in enumerate(lines) if i >= section and rx.search(ln)]
        if not hits:
            return {"ok": True, "found": False, "job": job["name"], "note": "no matching lines", "evidence": []}
        center = hits[0] if strategy != "last_error" else hits[-1]
        start = max(section, center - 25)
        end = min(len(lines), start + MAX_EXCERPT_LINES)
        chunk = "\n".join(f"{i + 1}: {lines[i]}" for i in range(start, end))
        chunk = redact(chunk)[:MAX_TEXT]
        src = f"log {job['name']} L{start + 1}-{end}"
        ev = evidence("log_excerpt", src, chunk)
        out = {
            "ok": True,
            "found": True,
            "job": job["name"],
            "failed_steps": [s["name"] for s in job.get("steps", []) if s.get("conclusion") == "failure"],
            "total_lines": len(lines),
            "error_line_numbers": [h + 1 for h in hits[:20]],
            "excerpt": wrap_untrusted(chunk, src),
            "evidence": [ev],
        }
        inj = injection_lines(chunk)
        if inj:
            out["injection_suspected"] = inj
        return out
    except Exception as e:  # noqa: BLE001
        return _err(e)


async def search_log(gh: GitHub, run_url: str, query: str, job_name: str | None = None, max_hits: int = 8) -> dict:
    try:
        ctx = await _Ctx.get(gh, run_url)
        job, lines = await _failed_log(gh, ctx, job_name)
        try:
            rx = re.compile(query, re.IGNORECASE)
        except re.error:
            rx = re.compile(re.escape(query), re.IGNORECASE)
        hits = [i for i, ln in enumerate(lines) if rx.search(ln)]
        blocks = []
        for i in hits[: max(1, min(max_hits, 15))]:
            blocks.append("\n".join(f"{j + 1}: {lines[j]}" for j in range(max(0, i - 2), min(len(lines), i + 3))))
        text = redact("\n---\n".join(blocks))[:MAX_TEXT]
        if not hits:
            return {"ok": True, "query": query, "hit_count": 0, "evidence": []}
        src = f"log {job['name']} search '{query[:40]}'"
        ev = evidence("log_search", src, text)
        out = {"ok": True, "query": query, "hit_count": len(hits), "hits": wrap_untrusted(text, src), "evidence": [ev]}
        if inj := injection_lines(text):
            out["injection_suspected"] = inj
        return out
    except Exception as e:  # noqa: BLE001
        return _err(e)


async def _changed_files(gh: GitHub, ctx: _Ctx) -> list[dict]:
    if ctx.pr_number:
        return await gh.pr_files(ctx.ref.full, ctx.pr_number)
    sha = ctx.run["head_sha"]
    return (await gh.json(f"/repos/{ctx.ref.full}/commits/{sha}")).get("files", [])


async def get_pr_diff(gh: GitHub, run_url: str, path_filter: str | None = None) -> dict:
    try:
        ctx = await _Ctx.get(gh, run_url)
        files = await _changed_files(gh, ctx)
        if path_filter:
            files = [f for f in files if path_filter in f["filename"]]
        listing = [
            {
                "path": f["filename"],
                "status": f["status"],
                "additions": f.get("additions"),
                "deletions": f.get("deletions"),
                "is_test": is_test_path(f["filename"]),
            }
            for f in files
        ]
        parts, budget = [], MAX_TEXT
        for f in files:
            patch = (f.get("patch") or "(binary or too large)")[:1500]
            block = f"--- {f['filename']} ({f['status']})\n{patch}"
            if len(block) > budget:
                parts.append(f"--- {f['filename']} (patch omitted, budget)")
                continue
            parts.append(block)
            budget -= len(block)
        text = redact("\n".join(parts))
        src = f"PR #{ctx.pr_number}" if ctx.pr_number else f"commit {ctx.run['head_sha'][:7]}"
        ev = evidence("pr_diff", src, text)
        return {"ok": True, "source": src, "files": listing, "diff": wrap_untrusted(text, src), "evidence": [ev]}
    except Exception as e:  # noqa: BLE001
        return _err(e)


async def read_file_at(gh: GitHub, run_url: str, path: str, ref: str = "head", start_line: int = 1) -> dict:
    try:
        ctx = await _Ctx.get(gh, run_url)
        sha = {"head": ctx.run["head_sha"], "base": ctx.base_sha}.get(ref, ref)
        body = await gh.file_at(ctx.ref.full, path.lstrip("/"), sha)
        lines = body.splitlines()
        start = max(1, start_line)
        chunk = lines[start - 1 : start - 1 + 200]
        text = redact("\n".join(f"{start + i}: {ln}" for i, ln in enumerate(chunk)))[:MAX_TEXT]
        src = f"{path}@{sha[:12]}"
        ev = evidence("file", src, text)
        return {
            "ok": True,
            "path": path,
            "ref": sha,
            "total_lines": len(lines),
            "content": wrap_untrusted(text, src),
            "evidence": [ev],
        }
    except Exception as e:  # noqa: BLE001
        return _err(e)


async def get_sibling_failures(gh: GitHub, run_url: str) -> dict:
    """Same workflow on the base branch, frozen at failure time: only runs created before this one."""
    try:
        ctx = await _Ctx.get(gh, run_url)
        wf, before = ctx.run["workflow_id"], ctx.run["created_at"]
        runs = await gh.runs(ctx.ref.full, wf, branch=ctx.base_branch, status="completed", created=f"<{before}")
        runs = [r for r in runs if r["created_at"] < before][:5]
        rows = [
            f"{r['created_at']} {r['conclusion']} sha={r['head_sha'][:7]} {r['html_url']}" for r in runs
        ]
        latest = runs[0] if runs else None
        verdict = "unknown (no earlier base-branch runs)"
        if latest:
            verdict = "base branch is RED: failure likely pre-existing" if latest["conclusion"] == "failure" else (
                f"base branch latest run: {latest['conclusion']}"
            )
        text = f"{ctx.base_branch} runs before this failure:\n" + ("\n".join(rows) or "(none)") + f"\n=> {verdict}"
        red = bool(latest and latest["conclusion"] == "failure")
        ev = evidence(
            "base_status", f"{ctx.base_branch} history", text,
            base_red=red, base_run_url=latest["html_url"] if red else None,
        )
        return {
            "ok": True,
            "base_branch": ctx.base_branch,
            "latest_base_conclusion": latest["conclusion"] if latest else None,
            "latest_base_run_url": latest["html_url"] if latest else None,
            "runs": rows,
            "evidence": [ev],
        }
    except Exception as e:  # noqa: BLE001
        return _err(e)


def _installed(lines: list[str]) -> dict[str, str]:
    out: dict[str, str] = {}
    for ln in lines:
        m = _INSTALLED.search(ln)
        if m:
            for pkg in m.group(1).split():
                name, _, ver = pkg.rpartition("-")
                if name:
                    out[name.lower()] = ver
    return out


async def dependency_diff(gh: GitHub, run_url: str) -> dict:
    """Installed versions in the failed run vs the last green base-branch run, plus changed dep/config files."""
    try:
        ctx = await _Ctx.get(gh, run_url)
        job, lines = await _failed_log(gh, ctx, None)
        failed_pkgs = _installed(lines)

        green_pkgs: dict[str, str] = {}
        green_url = None
        runs = await gh.runs(
            ctx.ref.full, ctx.run["workflow_id"], branch=ctx.base_branch, status="success",
            created=f"<{ctx.run['created_at']}",  # frozen at failure time, even for old eval runs
        )
        runs = [r for r in runs if r["created_at"] < ctx.run["created_at"]]
        if runs:
            green_url = runs[0]["html_url"]
            gjobs = (await gh.json(f"/repos/{ctx.ref.full}/actions/runs/{runs[0]['id']}/jobs"))["jobs"]
            gjob = next((j for j in gjobs if j["name"] == job["name"]), gjobs[0] if gjobs else None)
            if gjob:
                green_pkgs = _installed(await gh.job_log(ctx.ref.full, gjob["id"]))

        changes = []
        for name in sorted(set(failed_pkgs) | set(green_pkgs)):
            a, b = green_pkgs.get(name), failed_pkgs.get(name)
            if a != b:
                changes.append(f"{name}: {a or '(absent)'} -> {b or '(absent)'}")

        files = await _changed_files(gh, ctx)
        dep_files = [f for f in files if _DEP_FILE.search(f["filename"])]
        file_text = "\n".join(f"--- {f['filename']}\n{(f.get('patch') or '')[:800]}" for f in dep_files)

        found = bool(changes or dep_files)
        if not found:
            text = "No dependency, env or config differences found vs the last green run."
        else:
            text = (
                f"installed versions (last green {ctx.base_branch} run -> failed run):\n"
                + ("\n".join(changes) or "(no install lines found or no version changes)")
                + ("\nchanged dependency/config files:\n" + file_text if dep_files else "")
            )
        text = redact(text)[:MAX_TEXT]
        ev = evidence("dependency_diff", "dependency diff", text)
        return {
            "ok": True,
            "found": found,
            "version_changes": changes[:40],
            "changed_dep_files": [f["filename"] for f in dep_files],
            "last_green_run": green_url,
            "detail": wrap_untrusted(text, "dependency diff"),
            # Missing evidence: nothing differs, so nothing to cite.
            "evidence": [ev] if found else [],
        }
    except Exception as e:  # noqa: BLE001
        return _err(e)
