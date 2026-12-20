"""Find real public failed runs and propose proxy labels from what happened next (PLAN.md §14).

    cd api && python ../evals/find_cases.py owner/repo [owner/repo ...] > ../evals/candidates.json

For each failed pull_request run whose failing step runs tests, find the next green run of the same
workflow on the same branch, and look at what the commits in between changed:
  base branch already red at failure time      -> pre_existing
  only dependency / lock / CI config files     -> dependency
  only test files                              -> test_issue
  any other source file                        -> regression
Every proposal is checked by hand before it goes into cases.json, with the reason kept next to it.
"""

import asyncio
import json
import os
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "api"))
os.chdir(HERE.parent / "api")

TEST_STEP = re.compile(r"test|pytest|tox|nox|unit", re.IGNORECASE)
DEP_FILE = re.compile(r"(requirements[^/]*\.txt|pyproject\.toml|setup\.(py|cfg)|.*\.lock|constraints[^/]*\.txt|"
                      r"package(-lock)?\.json|Pipfile(\.lock)?|tox\.ini|noxfile\.py)$")


async def candidates(repo: str, per_repo: int = 25) -> list[dict]:
    from app.github import GitHub
    from app.tools import is_test_path

    gh = GitHub()
    out: list[dict] = []
    try:
        runs = (await gh.json(f"/repos/{repo}/actions/runs", event="pull_request", status="failure", per_page=per_repo))
        for r in runs.get("workflow_runs", []):
            if r.get("run_attempt", 1) != 1:
                continue  # a rerun: the latest attempt is what tools see
            jobs = (await gh.json(f"/repos/{repo}/actions/runs/{r['id']}/jobs")).get("jobs", [])
            failed_steps = [s["name"] for j in jobs if j.get("conclusion") == "failure"
                            for s in j.get("steps", []) if s.get("conclusion") == "failure"]
            if not failed_steps or not any(TEST_STEP.search(s) for s in failed_steps):
                continue
            later = (await gh.json(f"/repos/{repo}/actions/runs", branch=r["head_branch"], event="pull_request", per_page=30)).get("workflow_runs", [])
            nxt = [x for x in later if x["workflow_id"] == r["workflow_id"] and x["created_at"] > r["created_at"]
                   and x.get("head_repository", {}).get("full_name") == r.get("head_repository", {}).get("full_name")
                   and x["head_sha"] != r["head_sha"]]
            nxt.sort(key=lambda x: x["created_at"])
            green = next((x for x in nxt if x.get("conclusion") == "success"), None)
            if not green:
                continue
            head_repo = r["head_repository"]["full_name"]
            try:
                cmp = await gh.json(f"/repos/{head_repo}/compare/{r['head_sha']}...{green['head_sha']}")
            except Exception:  # noqa: BLE001, S112  # force-pushed away: skip this candidate
                continue
            files = [f["filename"] for f in cmp.get("files", [])]
            if not files or len(files) > 15:
                continue
            base = (await gh.json(f"/repos/{repo}/actions/runs", branch=r["pull_requests"][0]["base"]["ref"] if r.get("pull_requests") else "main", status="completed", created=f"<{r['created_at']}", per_page=5)).get("workflow_runs", [])
            base = [b for b in base if b["workflow_id"] == r["workflow_id"]]
            if base and base[0].get("conclusion") == "failure":
                label, why = "pre_existing", f"base branch run {base[0]['html_url']} was already red"
            elif all(DEP_FILE.search(f) or f.startswith(".github/") for f in files):
                label, why = "dependency", f"fixed by changing only {files}"
            elif all(is_test_path(f) for f in files):
                label, why = "test_issue", f"fixed by changing only tests {files}"
            else:
                label, why = "regression", f"fixed by changing {files}"
            out.append({"run_url": r["html_url"], "label": label, "label_reason": why, "failed_steps": failed_steps,
                        "fixed_by": green["html_url"], "title": r.get("display_title", "")[:100]})
    finally:
        await gh.aclose()
    return out


async def main() -> None:
    allc = []
    for repo in sys.argv[1:]:
        try:
            got = await candidates(repo)
        except Exception as e:  # noqa: BLE001
            print(f"{repo}: {type(e).__name__}: {e}", file=sys.stderr)
            continue
        print(f"{repo}: {len(got)} candidates", file=sys.stderr)
        allc += got
    print(json.dumps(allc, indent=1))


if __name__ == "__main__":
    if sys.platform == "win32":
        asyncio.set_event_loop_policy(asyncio.WindowsSelectorEventLoopPolicy())
    asyncio.run(main())
