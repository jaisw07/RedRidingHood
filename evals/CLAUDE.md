# evals: harness and results

The spec is `PLAN.md` §10 (rule baseline) and §14 (evals).

## Files

- `cases.json`: 5 planted cases plus 9 real public runs. Each has a `label` and a `label_reason`. Real labels are proxies from the next green run's diff, checked by hand (one relabeled to `infra` from its log).
- `find_cases.py`: proposes real candidates and proxy labels (`candidates.json`). Never copy a proposal into `cases.json` without reading its log.
- `baseline.py`: the §10 rules (`classify`, pure) plus `signals_for` (one GitHub fetch through the app's own tools).
- `run.py`: runs the production graph in-process up to its first approval stop (no writes, no reruns), plus the baseline. One file per case in `results/cases/`. It skips cases that already have an agent result, and it does not save a case whose model failed (quota, bad key), so a run can resume.
- `score.py`: raw counts to `results/summary.json` and `web/public/evals.json` (the `/evals` page reads that).
- Tests: `api/tests/test_eval_baseline.py`.

## Running

```
cd api && python ../evals/run.py                  # all cases; or list case ids
cd api && python ../evals/run.py --baseline-only  # no model quota
cd api && python ../evals/score.py
```

The Gemini key is `EVAL_GEMINI_API_KEY` from `api/.env` when set (passed like a BYO key, never printed), else the server key. Panel keys are the server's.

## Rules

- Freeze every case at failure time. The harness stops at the first approval, so rerun-to-confirm never runs.
- Panel off = the verdict the gate passed; panel on = after the panel's confidence cap. One run gives both.
- Run on the production models. `models` in each result lists who answered, so a quiet fallback to flash-lite shows up.
- Report raw counts (e.g. 11/14). The baseline has no confidence, so confident-wrong is "n/a" for it.
- The planted flaky case is a known miss. Report it as scored, without tuning prompts to it. Don't tune the baseline rules to cases either.
