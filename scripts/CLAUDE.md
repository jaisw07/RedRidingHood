# scripts: one-off setup scripts

These scripts are meant to be run by the user, not by an agent.

- The setup wizard walks the user through creating accounts and keys by hand: GitHub bot, Neon, Langfuse, Railway, Vercel. Some steps need a browser and the user's own login, so hand them to the user instead of trying them yourself.
- The bot uses a **classic** token with `public_repo` and `workflow` scopes (decided in `PLAN.md` §20).
- Several hosts were ruled out because they need a card or block Postgres port 5432: GCP, Hugging Face, Koyeb, Northflank. The user has no card, so don't suggest them.
- The seed script pushes `demo-repo-seed/` to the demo repo. That's outward-facing, so get the user's OK before each run (see `demo-repo-seed/CLAUDE.md`).
