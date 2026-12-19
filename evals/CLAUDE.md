# evals: harness and results

Not built yet. The spec is `PLAN.md` §10 (rule baseline) and §14 (evals). This page records the constraints that matter while building it.

- **Time box: 3 hours.** If the harness isn't working by Sunday noon, ship the planted-case eval only and say so in the README.
- Freeze every case at failure time. The agent and the baseline must never see reruns or later commits, so turn rerun-to-confirm off in the main eval.
- Labels for real public runs are proxies, taken from what happened after the run (a rerun result, a fixing commit). Record the reason for each label next to it.
- Run on the production models. With the main model's free quota at about 6 jobs a day, plan runs before starting them, and keep results so they never have to be rerun just to rebuild the `/evals` page.
- Report raw counts (e.g. 11/15), not only percentages.
- The planted flaky case is a known miss. Report it as scored, without tuning prompts to it.
