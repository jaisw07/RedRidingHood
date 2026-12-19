# api: FastAPI + LangGraph backend

## Run and test

- Local server: run `python -m app.main` from this folder, using pixi's Python. Don't run `uvicorn` directly: on Windows, psycopg's async mode needs the selector event loop, which `main.py` sets up.
- `pixi run test` and `pixi run lint` must pass before you hand work back. A deliberate broad `except` carries `# noqa: BLE001` and a reason.
- The local job flow: `POST /jobs` with a run URL, then poll `GET /jobs/{id}`. That's faster than the UI for checking an agent change.

## Database (Neon Postgres)

- Use the **direct (non-pooler)** URL. The pooler breaks the prepared statements that the LangGraph checkpointer uses.
- The user's ISP DNS refuses `neon.tech`. Locally, `api/.env` sets `DB_HOSTADDR` to the resolved IP, and that variable is **local only**: never set it on Railway. If it goes stale, resolve the host again through 1.1.1.1 or 8.8.8.8.

## Models

- Main `gemini-3-flash-preview`, with fallback and cheap model `gemini-3.1-flash-lite`. Change them through env vars, not code.
- Models that don't work for us: `gemini-2.5-flash` returns 404 for new keys, and `gemini-3.5-flash` hangs or 503s on the free tier.
- **The main model's free daily quota runs out after about 6 jobs.** Use the free tier sparingly: one live check per change, not repeated runs. The quota resets around 13:30 IST.
- Gemini 3 needs thought signatures on tool calls, so never inject synthetic tool calls into the message history. Pass prefetched data as a plain message instead.
- Panel keys: Groq and OpenRouter are set. Cerebras is empty. The roster and the decision rule are in `app/panel.py`; `/health` lists the members that have keys.
- Panel reviewers don't use Gemini quota by default (Gemini is the 5th member). To test a panel prompt change, call `review()` on a hand-made verdict, not a full job: it's quick and costs no main-model quota. Check that a correct verdict on the injection case still **passes**: an over-eager `unsafe` rule vetoes it.
- Nemotron (OpenRouter) is a reasoning model: it needs a high `max_tokens`, or it returns empty content, which shows up as `BAD_JSON`.

## Decisions to keep

- Jobs run in the background, detached from the request. Each approval is a short request that resumes the graph from its Postgres checkpoint. The UI must never depend on one long request.
- All events go to a Postgres event log, which drives both SSE and polling. A page refresh reconnects by job ID and replays from a sequence number.
- The same FastMCP server is used in-process by the agent and mounted over HTTP. Add a tool once, in the MCP server, and both get it.
- Railway has 512 MB of RAM, so keep dependencies lean. API dependencies go in pixi's `prod` environment, dev tools in `dev`.
- The repo mapper (`app/repomap.py`) is pure functions plus one fetch. Test map changes with `tests/test_repomap.py` and a direct `get_repo_map()` call: no Gemini quota needed. Tool results may carry a `ui` key; `_run_tool` strips it before the model sees the result.
- Prompt changes to the category rules affect every case: after one, recheck the regression, injection and infra cases, not only the case you were fixing.

## Known misses

The planted **flaky** case (a cold-cache timing failure) comes out as `regression` or `test_issue`. That's accepted for now, and the README lists it as a known miss.
