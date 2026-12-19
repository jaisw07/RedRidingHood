@AGENTS.md

# web: Next.js frontend on Vercel

## Run and deploy

- Dev: `npx next dev` from this folder, with pixi's Node on `PATH`.
- Deploy: `npx vercel deploy --prod --yes` from this folder, with the user's OK. Use the CLI with scope `jaisw8`; the Vercel MCP is signed in to the wrong team.
- `NEXT_PUBLIC_API_URL` points at the API. It's inlined at build time, so a change needs a redeploy.

## Constraints

- **Next 16 has breaking changes** (see `AGENTS.md` above). Read the bundled docs before using any Next API from memory.
- `cacheComponents` is on: anything time- or request-dependent (such as `Date.now()`) can't run during render.
- The TypeScript types mirror the API's Pydantic schemas. When a schema changes in `api`, change its mirror here in the same piece of work.

## Design decisions

- The layout was the user's pick: flowchart on the left, node detail and full log on the right, top bar always visible. Keep it.
- Theme, fonts, palette and sound are specified in `PLAN.md` §22. Sound, art and the splash screen are Sunday PM polish, and the first thing to cut if time runs short.
- The demo case run IDs shown in the UI must match the live runs on the demo repo. Update them whenever a case gets a new run.
