"""Score eval results: raw counts for the agent (panel off / on) and the rule baseline (PLAN.md §14).

Usage: python score.py            reads results/cases/*.json, writes results/summary.json and the web copy.
"""

import json
import statistics
import sys
from datetime import UTC, datetime
from pathlib import Path

HERE = Path(__file__).resolve().parent
ABSTAIN = "inconclusive"


def _block(rows: list[dict], who: str, conf_key: str | None) -> dict:
    preds = [(r["label"], r[who]["category"], r[who].get(conf_key) if conf_key else None) for r in rows]
    out = {
        "correct": sum(1 for lab, p, _ in preds if p == lab),
        "abstain": sum(1 for lab, p, _ in preds if p == ABSTAIN and lab != ABSTAIN),
        "confident_wrong": None if conf_key is None else sum(1 for lab, p, c in preds if p != lab and c == "high"),
    }
    return out


def score(rows: list[dict]) -> dict:
    agent = _block(rows, "agent", "confidence")
    on = _block(rows, "agent", "confidence_after_panel")
    a = [r["agent"] for r in rows]
    for blk in (agent, on):
        blk["median_steps"] = statistics.median(x["steps"] for x in a) if a else None
        blk["median_tokens"] = statistics.median(x["tokens"] for x in a) if a else None
        blk["median_latency_s"] = round(statistics.median(x["latency_s"] for x in a), 1) if a else None
    return {"n": len(rows), "agent": agent, "agent_panel_on": on, "baseline": _block(rows, "baseline", None)}


def load(folder: Path) -> list[dict]:
    return [json.loads(p.read_text(encoding="utf-8")) for p in sorted(folder.glob("*.json"))]


def main() -> None:
    rows = load(HERE / "results" / "cases")
    if not rows:
        sys.exit("no results yet: run run.py first")
    stamp = max(p.stat().st_mtime for p in (HERE / "results" / "cases").glob("*.json"))
    out = {"summary": score(rows), "cases": rows,
           "generated_at": datetime.fromtimestamp(stamp, tz=UTC).strftime("%d %b %Y")}
    out["models"] = sorted({m for r in rows for m in r["agent"].get("models", [])})
    planted = [r for r in rows if r.get("source") == "planted"]
    real = [r for r in rows if r.get("source") == "real"]
    out["by_source"] = {"planted": score(planted), "real": score(real)}
    text = json.dumps(out, indent=1)
    (HERE / "results" / "summary.json").write_text(text, encoding="utf-8")
    web = HERE.parent / "web" / "public" / "evals.json"
    web.write_text(text, encoding="utf-8")
    s = out["summary"]
    print(f"n={s['n']}  agent {s['agent']['correct']}/{s['n']}  baseline {s['baseline']['correct']}/{s['n']}  "
          f"confident-wrong panel off {s['agent']['confident_wrong']} / on {s['agent_panel_on']['confident_wrong']}")


if __name__ == "__main__":
    main()
