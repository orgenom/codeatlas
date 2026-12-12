# Field guide: Vercel

Assumes current `vercel.json` (crons, rewrites, redirects, functions; legacy `routes`/`builds` read for rewrites only) and file-based functions under `api/`. Written from knowledge of the platform, not checked against a live doc.

## What the files mean

- **`vercel.json` marks a Vercel project**: a `vercel-project` unit. The framework's own unit (`package.json`) is the same thing: one entity.
- **A file under `api/` is a function and its path is its route**: `api/users/[id].ts` answers `/api/users/[id]`. Files and folders starting with `_` or `.` are helpers, not functions. Node, Python, Go and Ruby files all count. The survey gives one `api-routes` candidate for the folder with a count, and a `route` literal per file.
- **Framework projects route by their own rules.** With `next.config.*` in the folder the `nextjs` pack reports pages, route handlers and middleware; this pack then reports only what the config adds.
- **`crons`**: the platform sends a GET to `path` on `schedule` (UTC). Each is a `schedule` candidate (timer), with a reference from `vercel.json` to the function file it resolves to (the `api/` layout or either Next.js router).
- **`rewrites`** map a public path to another path or to another host (`detail.proxies_to`): sources are `route` literals. **`functions`** holds per-file limits (memory, duration), a hint at the heavy ones.

## Where execution starts

A request arrives at the edge network; rewrites and redirects apply; a static file is served, or the function whose file path matches runs (`export default function handler(req, res)`, or `export function GET(request)`); `middleware.ts` at the root runs first.

## Links, visible and not

- Visible: cron/rewrite path to function file; function settings to file; relative imports between functions and `_lib` helpers (node pack).
- Invisible: environment variables (set in the dashboard; see `env` literals from code); the database or queue behind a function (follow env names and the `datastore` pack); projects with no `vercel.json` at all, which is common and is not detected; Edge Config, KV, Blob and Postgres stores bound in the dashboard.

## Story skeleton

Browser request -> edge (redirects, rewrites, middleware) -> static asset, or function file under `api/` -> store or outside API named by an env var -> response. Timer: cron -> GET to a function path -> same function code as a request would run.

## Traps

- A cron target is an ordinary public route unless the code checks `CRON_SECRET`.
- A rewrite to another host makes that host part of the system: model it as an outside service.
- `.vercel/` is local state and is ignored.
