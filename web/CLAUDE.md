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

- The design is in `PLAN.md` §22 ("night woods"): palette, fonts, routes, job-page layout, landing and sound. Keep to it.
- The job page does not scroll: step rail on the left, sectioned log on the right, job bar on top.
- `/` is the landing page; it sends returning visitors to `/hunt` (localStorage `rrh-entered`; `/?intro` forces it).
- Sound lives in `lib/sound.tsx`. Add a blip for a new event type in `blipFor`; buttons with `data-silent` skip the click sound.
- The demo case run IDs shown in the UI must match the live runs on the demo repo. Update them whenever a case gets a new run.
