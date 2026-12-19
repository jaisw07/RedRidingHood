"""Code gates the LLM cannot override (PLAN.md §5)."""

import difflib
import itertools
import posixpath

from app.schemas import FileChange, PatchCheck, ProposedAction, Verdict
from app.tools import is_test_path

# Per-category contract: at least one cited evidence item must be of one of these kinds.
CONTRACT: dict[str, set[str]] = {
    "regression": {"log_excerpt", "log_search", "pr_diff", "file"},
    "dependency": {"dependency_diff"},
    "flaky": {"log_excerpt", "log_search"},
    "infra": {"log_excerpt", "log_search"},
    "pre_existing": {"base_status"},
    "test_issue": {"log_excerpt", "log_search", "pr_diff", "file"},
}


def check_verdict(v: Verdict, evidence: dict[str, dict]) -> list[str]:
    """Return gate failures (empty list = pass). evidence maps server-issued IDs to items."""
    errs: list[str] = []
    fake = [e for e in v.evidence_ids if e not in evidence]
    if fake:
        errs.append(f"cited evidence IDs that no tool returned: {fake}")
    real = [evidence[e] for e in v.evidence_ids if e in evidence]
    if v.category == "inconclusive":
        if not v.missing_evidence:
            errs.append("inconclusive verdict must list missing_evidence")
        return errs
    if not real:
        errs.append("a non-inconclusive verdict must cite at least one real evidence ID")
        return errs
    need = CONTRACT[v.category]
    if not any(e["kind"] in need for e in real):
        errs.append(f"'{v.category}' must cite evidence of kind {sorted(need)}; cited kinds: {sorted({e['kind'] for e in real})}")
    if v.category == "pre_existing" and not any(
        e["kind"] == "base_status" and e.get("base_red") for e in real
    ):
        errs.append("'pre_existing' needs base_status evidence showing the base branch failing")
    return errs


def downgrade(v: Verdict, errs: list[str]) -> Verdict:
    """Gate failed twice: keep what we know, but refuse to assert it."""
    return Verdict(
        category="inconclusive",
        confidence="low",
        summary=f"Evidence check failed for a '{v.category}' verdict, so the agent will not assert it. {v.summary}",
        root_cause=v.root_cause,
        evidence_ids=[],
        failing_tests=v.failing_tests,
        suspect_files=v.suspect_files,
        missing_evidence=errs,
        injection_noted=v.injection_noted,
    )


def action_for(v: Verdict, base_run_url: str | None = None) -> ProposedAction:
    """PLAN.md §4: the verdict decides the default action, in code."""
    c = v.category
    if c in ("regression", "dependency"):
        files = ", ".join(v.suspect_files) or "the files named in the verdict"
        return ProposedAction(
            kind="fix_plan",
            title="Fix it in a sandbox fork",
            detail=f"Draft a patch for {files}, push it to a bot-fork branch, and run CI there "
            "(max 3 attempts). Test files and workflows stay locked.",
            options=["approve", "fix_manually", "reject"],
        )
    if c in ("flaky", "infra"):
        return ProposedAction(
            kind="rerun",
            title="Rerun the failed jobs to confirm",
            detail=f"A '{c}' failure should pass on a rerun. Rerun the failed jobs and use the result as new evidence.",
        )
    if c == "test_issue":
        return ProposedAction(
            kind="choose_test_fix",
            title="The fix belongs in a test file",
            detail="Test files are locked by default. Fix it yourself, or let the agent edit test files for this job only.",
            options=["fix_manually", "allow_test_edits"],
        )
    if c == "pre_existing":
        where = f" See {base_run_url}." if base_run_url else ""
        return ProposedAction(
            kind="report",
            title="Already failing on the base branch",
            detail=f"This change did not cause it.{where}",
            options=["acknowledge"],
        )
    return ProposedAction(
        kind="report",
        title="Hand off to a human",
        detail="Not enough evidence for a verdict. See what was checked and what is missing.",
        options=["acknowledge"],
    )


MAX_CHANGED_LINES = 200  # above this, a human approves the patch (not a hard block)
MAX_FILES = 5


def _bad_path(path: str) -> str | None:
    """Why a path may not be touched at all, or None. Only plain repo-relative paths pass."""
    if not path or "\\" in path or path.startswith("/") or posixpath.normpath(path) != path:
        return "not a plain repo-relative path"
    if ".." in path.split("/"):
        return "points outside the repo"
    name = path.rsplit("/", 1)[-1]
    if name.startswith(".env") and name != ".env.example":
        return "secrets files are off limits"
    return None


def changed_lines(c: FileChange) -> int:
    a = (c.before or "").splitlines()
    b = (c.after or "").splitlines()
    body = itertools.islice(difflib.unified_diff(a, b, lineterm="", n=0), 2, None)  # skip ---/+++ headers
    return sum(1 for line in body if line[:1] in "+-")


def _why(changes: list[FileChange]) -> str:
    return "; ".join(f"{c.path}: {c.reason or 'no reason given'}" for c in changes)


def check_patch(changes: list[FileChange], *, allow_test_edits: bool = False) -> PatchCheck:
    """PLAN.md §5 policy gate on the patch the executor actually applied."""
    res = PatchCheck()
    for c in changes:
        if bad := _bad_path(c.path):
            res.blocked.append(f"{c.path!r}: {bad}")
        elif c.path.startswith(".github/workflows/"):
            res.blocked.append(f"{c.path}: workflow files can never be changed by the agent")
        elif is_test_path(c.path) and not allow_test_edits:
            res.blocked.append(f"{c.path}: test files are locked for this job")
        elif c.before is not None and c.after is None:
            res.needs_approval.append(f"Deletes {c.path}. Fixer's reason: {c.reason or 'no reason given'}")
    total = sum(changed_lines(c) for c in changes)
    if total > MAX_CHANGED_LINES:
        res.needs_approval.append(
            f"Large patch: {total} changed lines (over {MAX_CHANGED_LINES}). Fixer's reasons: {_why(changes)}"
        )
    if len(changes) > MAX_FILES:
        res.needs_approval.append(
            f"Wide patch: touches {len(changes)} files (over {MAX_FILES}). Fixer's reasons: {_why(changes)}"
        )
    return res
