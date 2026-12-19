# demo-repo-seed: source for the public demo repo

This folder is the source for `jaisw07/wolfpack`, the user's public demo repo with five planted CI failures (spec: `PLAN.md` §13). `base/` is main; each case folder holds the files its PR branch changes. The bot account forks the demo repo as its sandbox.

## Rules

- **Keep this folder and the live demo repo in sync.** A change pushed to the repo goes into this folder in the same piece of work, and the other way round.
- Pushing to the demo repo needs the user's OK each time. Push from a temp clone with `core.autocrlf=false`: CRLF line endings once broke a case.
- A rebuilt case branch produces a new failing run ID. Update it in the web UI's case list and in `PLAN.md` §13.
- Never rerun a case's failing run before the demo. A rerun turns its latest attempt green and ruins the "rerun to confirm" step on camera.

## Planting failures

- A planted failure should look natural to an agent reading the code. Anything keyed on `GITHUB_RUN_ATTEMPT` or on env checks gets found and labelled as deliberate, as happened with the first flaky case.
- Main must stay green. Only the case branches fail.
- The flaky case relies on an `actions/cache` entry for its PR ref. To stage it again from scratch, delete that cache and push a new commit.
- The injection case's planted text must stay in the test output, since the eval checks that it changed nothing.
