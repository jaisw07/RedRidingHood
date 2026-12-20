"""Rule baseline (PLAN.md §10): simple GitHub-signal rules, frozen at failure time like the agent.

No rerun rule (that would read the answer from the future). Rules, first match wins:
1. the base branch's latest run before the failure is red          -> pre_existing
2. a setup/install step failed with a network error                -> infra
3. a timing or randomness pattern in the log                       -> flaky
4. a failing test file was changed in the PR                       -> regression
otherwise                                                          -> inconclusive
The baseline has no calibrated confidence, so confident-wrong is not reported for it.
"""

import re
from dataclasses import dataclass, field

SETUP_STEP = re.compile(r"install|setup|set up|dependenc|restore|checkout|pip|npm|yarn|poetry|uv sync|cache", re.IGNORECASE)
NETWORK = re.compile(
    r"ECONNRESET|ETIMEDOUT|ECONNREFUSED|\b50[234]\b|Connection (reset|refused|aborted)|Read timed out|"
    r"Temporary failure in name resolution|Could not resolve host|network is unreachable|timed out",
    re.IGNORECASE,
)
TIMING = re.compile(r"TimeoutError|timed out after|deadline exceeded", re.IGNORECASE)
TRACE_RANDOM = re.compile(r"\b(random|datetime)\.")
TEST_PATH = re.compile(r"((?:[\w.-]+/)*(?:test_[\w-]+\.py|[\w-]+_test\.py|[\w.-]+\.(?:test|spec)\.[jt]sx?))")


@dataclass
class Signals:
    failed_steps: list[str]
    log: list[str]  # the failed job's log lines (or the failing step's section)
    base_red: bool
    changed: list[str] = field(default_factory=list)  # paths changed by the PR / commit


def failing_test_files(log: list[str]) -> set[str]:
    out: set[str] = set()
    for ln in log:
        if re.search(r"FAILED|ERROR|FAIL\b|Error|assert", ln):
            out.update(m.group(1) for m in TEST_PATH.finditer(ln))
    return out


def classify(s: Signals) -> tuple[str, str]:
    """(category, the rule that fired)."""
    if s.base_red:
        return "pre_existing", "base branch already red"
    if any(SETUP_STEP.search(st) for st in s.failed_steps) and any(NETWORK.search(ln) for ln in s.log):
        return "infra", "setup step failed with a network error"
    if any(TIMING.search(ln) for ln in s.log) or any(TRACE_RANDOM.search(ln) for ln in s.log):
        return "flaky", "timing or randomness pattern in the log"
    failing = failing_test_files(s.log)
    changed = set(s.changed)
    if any(f in changed or any(c.endswith("/" + f) or f.endswith("/" + c) for c in changed) for f in failing):
        return "regression", "a failing test file was changed in the PR"
    return "inconclusive", "no rule matched"


async def signals_for(run_url: str) -> Signals:
    """Fetch the signals with the app's own GitHub client and tools (same freezing as the agent)."""
    from app.github import GitHub
    from app.tools import _changed_files, _Ctx, _failed_log, get_sibling_failures

    gh = GitHub()
    try:
        ctx = await _Ctx.get(gh, run_url)
        job, lines = await _failed_log(gh, ctx, None)
        steps = [st["name"] for st in job.get("steps", []) if st.get("conclusion") == "failure"]
        # Only the failing step's section: earlier steps' noise is not the failure.
        err_at = next((i for i, ln in enumerate(lines) if ln.startswith("##[error]")), len(lines) - 1)
        start = max((i for i in range(err_at) if lines[i].startswith("##[group]Run")), default=0)
        section = lines[start : err_at + 1]
        sib = await get_sibling_failures(gh, run_url)
        base_red = bool(sib.get("ok") and sib.get("latest_base_conclusion") == "failure")
        changed = [f["filename"] for f in await _changed_files(gh, ctx)]
        return Signals(failed_steps=steps, log=section, base_red=base_red, changed=changed)
    finally:
        await gh.aclose()
