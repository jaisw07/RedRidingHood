"""Rerun to confirm (PLAN.md §4). Runs after the human picks an option on the rerun card.

- rerun_now: the bot reruns the failed jobs of the real run (only when it has push access).
- simulate_on_fork: the failing commit runs again on the bot's fork. If that run fails too, its failed jobs
  get one rerun there, the same way a human would retry a flaky job. No secrets on the fork, so the result
  counts only when the failing job needs none.

The result becomes a new evidence entry. A pass supports flaky/infra and raises the confidence one step.
A fail sends the agent back to the investigator once with the new evidence (re-plan).
"""

import time
from typing import Any

from langchain_core.messages import HumanMessage
from langgraph.config import get_stream_writer

from app import memory
from app.executor import Sandbox, step_status
from app.github import GitHub, ToolError
from app.tools import _Ctx, evidence

UP = {"low": "medium", "medium": "high", "high": "high"}


def rerun_outcome(category: str, confidence: str, results: list[dict]) -> dict:
    """Pure: what a rerun's CI results mean for a flaky/infra verdict."""
    passed = bool(results) and results[-1]["conclusion"] == "success"
    if passed:
        failed_first = len(results) > 1
        how = "failed again on the first try, then passed on a rerun" if failed_first else "passed"
        return {"passed": True, "confidence": UP.get(confidence, confidence),
                "text": f"The rerun {how}. That supports '{category}': the same code can pass."}
    concl = results[-1]["conclusion"] if results else "unknown"
    return {"passed": False, "confidence": confidence,
            "text": f"The rerun did not pass ({concl}). That weakens '{category}'. The agent looks again."}


def make_rerun_node():
    async def rerun(state: dict) -> dict:
        w = get_stream_writer()
        choice = (state.get("decision") or {}).get("choice")
        v = dict(state["verdict"])
        gh = GitHub()
        ex = Sandbox()
        results: list[dict] = []
        where = ""

        async def watch(repo: str, run: dict, label: str, min_attempt: int) -> dict:
            def tick(r: dict, jobs: list[dict], elapsed: int) -> None:
                w({"type": "ci_wait", "stage": "rerun", "n": len(results) + 1, "label": label, "run_url": r.get("html_url") or run.get("html_url"),
                   "status": r.get("status"), "elapsed_s": elapsed, "jobs": step_status(jobs)})

            done, _ = await ex.wait_run(repo, run["id"], tick, min_attempt=min_attempt)
            res = {"label": label, "conclusion": done.get("conclusion"), "run_url": done.get("html_url") or run.get("html_url"),
                   "attempt": done.get("run_attempt")}
            results.append(res)
            w({"type": "ci_result", "stage": "rerun", "n": len(results), "label": label, "passed": res["conclusion"] == "success",
               "result": f"{label}: {res['conclusion']}", "run_url": res["run_url"]})
            return done

        try:
            ctx = await _Ctx.get(gh, state["run_url"])
            up = ctx.ref.full
            if choice == "rerun_now":
                where = f"the real run on {up}"
                cur, _ = await ex.run_status(up, ctx.ref.run_id)
                n = int(cur.get("run_attempt") or 1)
                w({"type": "step", "node": "rerun", "text": f"Rerunning the failed jobs of {up} run {ctx.ref.run_id}"})
                await ex.rerun_failed(up, ctx.ref.run_id)
                await watch(up, cur, f"rerun (attempt {n + 1})", n + 1)
            else:
                fork = await ex.fork_for(up)
                branch = f"rrh/{state.get('job_id') or ctx.ref.run_id}-rerun"
                sha = ctx.run["head_sha"]
                where = f"the bot's fork {fork}"
                w({"type": "step", "node": "rerun", "text": f"Running commit {sha[:7]} again on {fork}:{branch}"})
                since = time.time()
                await ex.reset_branch(fork, branch, sha)
                await ex.start_ci(fork, ctx.run.get("path") or ".github/workflows/ci.yml", branch)
                run = await ex.find_run(fork, sha, since=since)
                first = await watch(fork, run, "fork run", 1)
                if first.get("conclusion") != "success":
                    w({"type": "step", "node": "rerun", "text": "Failed on the fork too; rerunning its failed jobs once"})
                    await ex.rerun_failed(fork, run["id"])
                    await watch(fork, run, "fork rerun", int(first.get("run_attempt") or 1) + 1)
        except ToolError as e:
            w({"type": "error", "code": e.code, "text": f"Rerun failed: {e.message}"})
            return {"rerun": {"status": "error", "text": e.message}}
        finally:
            await ex.aclose()
            await gh.aclose()

        out = rerun_outcome(v["category"], v["confidence"], results)
        summary = "; ".join(f"{r['label']}: {r['conclusion']} ({r['run_url']})" for r in results)
        ev = evidence("rerun", where, f"Rerun to confirm on {where}. {summary}. {out['text']}")
        w({"type": "rerun_result", **out, "evidence_id": ev["id"], "runs": results,
           "old_confidence": v["confidence"]})
        await memory.set_outcome(state.get("job_id"), "rerun_passed" if out["passed"] else "rerun_failed")
        upd: dict[str, Any] = {"evidence": {ev["id"]: ev}, "rerun": {"status": "passed" if out["passed"] else "failed", **out}}
        if out["passed"]:
            v["confidence"] = out["confidence"]
            v["evidence_ids"] = [*v.get("evidence_ids", []), ev["id"]]
            upd["verdict"] = v
        else:
            # Re-plan: the investigator gets the new evidence and one more look (steps and gate retries reset).
            upd.update(
                messages=[HumanMessage(f"New evidence after your verdict '{v['category']}': {ev['text']} "
                                       f"(evidence {ev['id']}). Reconsider the verdict.")],
                steps=0, gate_tries=0,
            )
        return upd

    def route_rerun(state: dict) -> str:
        return "investigator" if (state.get("rerun") or {}).get("status") == "failed" else "end"

    return rerun, route_rerun
