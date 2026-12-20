"""Approval mode per job, switchable mid-run (PLAN.md §6).

The graph state holds the mode chosen at start. A switch while the job runs cannot touch the state of a
running graph, so the live value sits here (loaded from rrh_jobs when a run starts) and the policy node
reads it before each push.
"""

MODES: dict[str, str] = {}
PAUSE: set[str] = set()  # jobs whose user pressed pause; honoured at the next safe point (before the fixer)


def mode_for(job_id: str | None, default: str | None) -> str:
    return MODES.get(job_id or "", default or "plan")
