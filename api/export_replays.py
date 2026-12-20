"""Export recorded jobs to web/public/replays/ for Replay mode (PLAN.md §11).

Each file is one real job's event log, read from rrh_events. The web app streams it back, so the
live link still works when the model quota is gone. Run from api/: `pixi run export-replays`.
To change which job a case uses, edit CASES and run again.
"""

import json
import re
from pathlib import Path

import psycopg
from app.config import settings
from psycopg.rows import dict_row

# case id -> recorded job id. Pick finished jobs from the current graph (repo_map + panel events).
CASES = {
    "regression": "343d1ca3d7f3",  # verdict, plan approved, fix passed CI on the bot fork
    "flaky": "e0e0d14c3871",  # cold-cache run; ends at the approval
    "dependency": "649c6f86df0c",  # older graph: no repo map or panel
    "injection": "2b166db68aee",  # ignores the planted instruction; ends at the plan approval
    "infra": "d16786398c70",  # simulated rerun on the bot fork passes
}

OUT = Path(__file__).resolve().parent.parent / "web" / "public" / "replays"
SECRET = re.compile(r"gh[pousr]_[A-Za-z0-9]{20,}|github_pat_\w{20,}|sk-[A-Za-z0-9-]{20,}|AIza[\w-]{30,}|gsk_\w{20,}")


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    with psycopg.connect(settings.db_conninfo(), row_factory=dict_row) as c:
        for case, job_id in CASES.items():
            job = c.execute("select id, run_url, created_at from rrh_jobs where id=%s", (job_id,)).fetchone()
            if not job:
                raise SystemExit(f"{case}: job {job_id} not found")
            rows = c.execute("select data from rrh_events where job_id=%s order by seq", (job_id,)).fetchall()
            body = json.dumps(
                {
                    "case": case,
                    "job_id": job_id,
                    "run_url": job["run_url"],
                    "recorded_at": job["created_at"].isoformat(),
                    "events": [r["data"] for r in rows],
                },
                ensure_ascii=False,
            )
            if SECRET.search(body):
                raise SystemExit(f"{case}: looks like a secret in the events, not writing it")
            (OUT / f"{case}.json").write_text(body, encoding="utf-8")
            print(f"{case}: {len(rows)} events -> {OUT / f'{case}.json'}")


if __name__ == "__main__":
    main()
