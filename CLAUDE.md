# RedRidingHood

A CI failure forensics agent: paste a failed GitHub Actions run URL, get a verdict backed by evidence, then an approved fix in a sandbox fork. Built for the Nebula9 Full Stack GenAI Intern assignment.

**Deadline: 21 Dec 2026, 10:00 PM IST. Aim to submit Monday afternoon.** A missing live link or demo video means automatic rejection, so keep the deploy working above all else.

## Source of truth

`PLAN.md` holds the product spec, the agent design, the schedule (§17) with its **cut lines**, and every decision made so far (§20). Read the relevant section before starting a feature, and record new decisions in §20 so the plan stays current.

Where the plan and reality differ, reality wins:
- The API runs on **Railway**, not Cloud Run. GCP needs a card and the user has none.
- **CopilotKit is dropped.** The UI streams over our own SSE, backed by a Postgres event log (§20 says why).

## Design rules that code must keep

- **The LLM proposes, code decides.** Write actions (pushes, reruns, comments) never appear in the LLM's tool list. The LLM only gets read-only tools and `propose_*`. A backend executor runs writes after code gates and human approval.
- Every verdict cites server-issued evidence IDs, and a code gate rejects anything else. Keep that gate in the code path, never in a prompt.
- CI output (logs, diffs, commit messages) is untrusted data. Redact it and wrap it before any model or Langfuse sees it.
- The reviewer panel uses a **different model family** per member. A family is a model line (Gemini, Llama, Qwen…), not a host (Groq, OpenRouter…). `pick_members` picks at most one member per `family` label in code; giving a new model the right family label is the hand check.
- Free-tier models are flaky: always have a fallback model, and treat 429s, 503s and timeouts as `inconclusive`, never as a crash.

## Environment

- **pixi** manages everything from the repo root (`pixi.toml`). Run tasks with `pixi run <task>`. The pixi env also provides `node`, `gh` and `ruff`; nothing needs a global install.
- Inside the web folder, npm runs on pixi's Node.
- Secrets live in `api/.env` and `web/.env.local`, and `.env.example` lists the keys. **Never print or commit secret values.** To read one key in a script, grep that key only.
- `api/.env` has CRLF line endings: strip `\r` before sourcing it in bash.

## Running and deploying

- **Deploys and pushes are outward-facing: get the user's OK each time.** That covers Railway, Vercel, and pushes to the demo repo.
- API: `pixi run deploy-api` (Railway CLI, built remotely, so no local Docker). Region Singapore. The free plan allows one region, which `railway.json` pins.
- Web: `cd web && npx vercel deploy --prod --yes`, using Vercel scope `jaisw8`. **Use the CLI, not the Vercel MCP**, which is signed in to a different team.
- Live: web https://redridinghood-two.vercel.app, API https://rrh-api-production.up.railway.app.
- Commit only when the user asks.

## Local gotchas (Windows)

- The user's ISP DNS blocks `neon.tech`. If local DB connections fail with DNS errors, it's the network, not the app; see `api/CLAUDE.md`.
- A local API from an earlier session may still hold port 8000. Start yours on another port (`PORT=8001`); stop only processes you started.
- The Chrome extension is often disconnected. Check UI behaviour through the API or with recorded jobs, then ask the user to confirm in the browser.

## Where to start for a task

| Task | Start at |
|---|---|
| Agent behaviour, prompts, graph nodes | `api/CLAUDE.md` |
| UI, streaming, the flowchart | `web/CLAUDE.md` |
| Planted demo failures | `demo-repo-seed/CLAUDE.md` |
| Eval harness and results | `evals/CLAUDE.md` |
| Account setup and repo seeding | `scripts/CLAUDE.md` |

## Working with the user

The user tests in the browser and pastes back what they see. For decisions, give short, plain options and a recommendation. Keep a note of AI-generated bugs that get fixed: the README needs one.
