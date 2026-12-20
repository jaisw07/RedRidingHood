"""Eval harness (PLAN.md §14). Runs the production graph in-process on each case, plus the rule baseline.

    cd api && python ../evals/run.py [case_id ...] [--baseline-only]

- The graph runs up to its first approval stop, so nothing is ever written and no rerun happens:
  each case stays frozen at failure time.
- Same models and prompts as the deploy. The Gemini key comes from EVAL_GEMINI_API_KEY in api/.env when
  set (passed like a BYO key, never printed), else the server key.
- One JSON file per case in results/cases/. A case that already has a result is skipped, so a run that
  hits the quota can resume later without paying twice. Delete a file to redo that case.
- "Panel off" is the verdict the gate passed; "panel on" is the same verdict after the panel's confidence cap.
"""

import asyncio
import json
import os
import sys
import time
from pathlib import Path
from typing import Any

HERE = Path(__file__).resolve().parent
API = HERE.parent / "api"
sys.path.insert(0, str(API))
sys.path.insert(0, str(HERE))
os.chdir(API)  # Settings reads api/.env


def _eval_key() -> str | None:
    for line in (API / ".env").read_text(encoding="utf-8").splitlines():
        if line.startswith("EVAL_GEMINI_API_KEY="):
            return line.split("=", 1)[1].strip().strip('"').strip("'") or None
    return None


async def run_agent(run_url: str) -> dict:
    from app.config import settings
    from app.graph import build_graph
    from app.mcp_server import mcp
    from fastmcp import Client
    from langchain_core.callbacks import AsyncCallbackHandler
    from langchain_mcp_adapters.tools import load_mcp_tools
    from langgraph.checkpoint.memory import InMemorySaver

    models: list[str] = []

    class Models(AsyncCallbackHandler):
        async def on_llm_end(self, response: Any, **kw: Any) -> None:
            try:
                msg = response.generations[0][0].message
                models.append((msg.response_metadata or {}).get("model_name") or "?")
            except Exception:  # noqa: BLE001  # bookkeeping only
                models.append("?")

    events: list[dict] = []
    cfg = {"configurable": {"thread_id": f"eval-{time.time_ns()}"}, "recursion_limit": settings.recursion_limit,
           "callbacks": [Models()]}
    inp = {"run_url": run_url, "panel_size": settings.panel_size, "job_id": "eval", "approval_mode": "plan"}
    t0 = time.monotonic()
    async with Client(mcp) as client:
        tools = await load_mcp_tools(client.session)
        graph = build_graph(tools, InMemorySaver())
        async with asyncio.timeout(15 * 60):
            async for chunk in graph.astream(inp, cfg, stream_mode="custom"):
                if isinstance(chunk, dict):
                    events.append(chunk)
        state = (await graph.aget_state(cfg)).values
    latency = time.monotonic() - t0

    shown = next((e["verdict"] for e in events if e.get("type") == "verdict"), None)
    final = state.get("verdict") or shown or {}
    shown = shown or final
    panel = state.get("panel") or {}
    return {
        "category": shown.get("category"),
        "confidence": shown.get("confidence"),
        "confidence_after_panel": final.get("confidence"),
        "summary": (shown.get("summary") or "")[:400],
        "evidence_ids": shown.get("evidence_ids", []),
        "panel": {k: panel.get(k) for k in ("outcome", "reason", "valid", "approve", "reject", "unsure")},
        "gate": [e.get("text") for e in events if e.get("type") == "gate"],
        "warnings": [e.get("text") for e in events if e.get("type") == "warning"],
        "injection_noted": bool(shown.get("injection_noted")),
        "next_action": (state.get("proposal") or {}).get("kind"),
        "steps": sum(1 for e in events if e.get("type") == "step" and e.get("node") == "investigator"),
        "tool_calls": sum(1 for e in events if e.get("type") == "tool_call"),
        "tokens": int(state.get("tokens") or 0),
        "latency_s": round(latency, 1),
        "models": models,
    }


async def run_baseline(run_url: str) -> dict:
    from baseline import classify, signals_for

    t0 = time.monotonic()
    s = await signals_for(run_url)
    cat, rule = classify(s)
    return {"category": cat, "rule": rule, "latency_s": round(time.monotonic() - t0, 1)}


async def main(argv: list[str]) -> None:
    from app import byok

    cases = json.loads((HERE / "cases.json").read_text(encoding="utf-8"))
    only = [a for a in argv if not a.startswith("--")]
    baseline_only = "--baseline-only" in argv
    out_dir = HERE / "results" / "cases"
    out_dir.mkdir(parents=True, exist_ok=True)
    key = _eval_key()
    print(f"Gemini key: {'EVAL_GEMINI_API_KEY' if key else 'server key'}")

    for c in cases:
        if only and c["id"] not in only:
            continue
        path = out_dir / f"{c['id']}.json"
        old = json.loads(path.read_text(encoding="utf-8")) if path.exists() else None
        if old and (baseline_only or old.get("agent")):
            if baseline_only:
                old["baseline"] = await run_baseline(c["run_url"])
                path.write_text(json.dumps(old, indent=1), encoding="utf-8")
                print(f"{c['id']}: baseline {old['baseline']['category']} (label {c['label']})")
            else:
                print(f"{c['id']}: done already, skipped")
            continue
        row = {**c, "baseline": await run_baseline(c["run_url"])}
        if not baseline_only:
            with byok.using({"gemini": key} if key else {}):
                row["agent"] = await run_agent(c["run_url"])
            a = row["agent"]
            broke = [w for w in a["warnings"] if w and ("quota" in w.lower() or "RATE_LIMITED" in w
                                                     or "Investigator model failed" in w)]
            if broke:
                # A model outage is not the agent abstaining: keep the case for a later resume.
                print(f"{c['id']}: model failed ({broke[0][:90]}); not saved. Stop here and resume later.")
                return
        path.write_text(json.dumps(row, indent=1), encoding="utf-8")
        a = row.get("agent") or {}
        print(f"{c['id']}: label {c['label']} | agent {a.get('category')} ({a.get('confidence')}) | "
              f"baseline {row['baseline']['category']} | {a.get('latency_s')}s {a.get('models')}")


if __name__ == "__main__":
    if sys.platform == "win32":
        asyncio.set_event_loop_policy(asyncio.WindowsSelectorEventLoopPolicy())
    asyncio.run(main(sys.argv[1:]))
