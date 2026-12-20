"""Check a run before a job starts, so a run with nothing to diagnose costs no model calls.

One GitHub call in POST /jobs. A green, unfinished or skipped run is refused with a plain message
and no job is created. Anything else (including GitHub being down) goes ahead: the agent copes.
"""

_NOT_DONE = {"queued", "in_progress", "waiting", "requested", "pending"}


def precheck(run: dict) -> tuple[str, str] | None:
    """(code, message) when there is nothing to hunt, else None."""
    status, conclusion = run.get("status"), run.get("conclusion")
    if status in _NOT_DONE:
        return "RUN_NOT_DONE", "This run is still going. Paste it again once it has failed."
    if conclusion == "success":
        return "RUN_PASSED", "This run passed, so there is nothing to hunt. Paste a failed run."
    if conclusion in ("skipped", "neutral"):
        return "NOTHING_FAILED", f"Nothing failed in this run (it was {conclusion}). Paste a failed run."
    return None
