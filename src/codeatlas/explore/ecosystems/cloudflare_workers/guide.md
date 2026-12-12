# Field guide: Cloudflare Workers

Assumes Wrangler v3/v4 config (`wrangler.toml`, `wrangler.json`, `wrangler.jsonc`) and module-syntax Workers. Written from knowledge of the platform, not checked against a live doc.

## What the files mean

- **One wrangler config is one Worker**: a `cloudflare-worker` unit with `main`, routes, crons, environments and bindings in `detail`. A `package.json` beside it is the same thing: one entity.
- **`main`** is the module whose default export the platform calls. `export default { fetch, scheduled, queue }`: `fetch` answers HTTP, `scheduled` answers cron triggers, `queue` consumes a queue batch, `email` receives mail. `export default app` (Hono, itty-router) is `fetch`.
- **`routes` / `route`** are URL patterns with a host (`shop.example.com/api/*`), collected as `route` literals as written. Without routes the Worker answers on `*.workers.dev` or a custom domain set in the dashboard.
- **Bindings are the Worker's whole outside world.** Each puts a name on `env`: KV (`kv_namespaces`), D1 SQL (`d1_databases`), R2 objects (`r2_buckets`), Durable Objects, Queues, other Workers (`services`), plain `vars`. Stores are `datastore` runtime rows; every binding name is a `cloudflare-binding` literal to search the code for (`env.ORDERS_KV`).
- **Durable Objects** are classes the Worker exports; `class_name` in the config is linked to the file declaring the class (`basis: name`). Each instance is single-threaded state with its own storage.

## Where execution starts

At the edge. A request matching a route calls `fetch`; a cron in `[triggers]` calls `scheduled`; a batch on a consumed queue calls `queue`. The survey gives one candidate per way in, on the config line: `http-routes` (request), `schedule` (timer), `queue-worker` (event).

## Links, visible and not

- Visible: config to `main`; config to Durable Object class file; a `queue` literal with `role: producer` (binding) and `consumer` (the Worker that drains it): pair them across Workers; a `service-binding` dependency from one Worker to another.
- Invisible: routing inside `fetch` (a router library: see that pack, or read the file); `env.X.get(...)` calls (search the binding name); Durable Object stubs (`env.CART.idFromName(...)`); secrets set with `wrangler secret`; anything configured only in the dashboard.

## Story skeleton

Request hits a route -> platform calls `fetch(request, env, ctx)` in `main` -> router picks a handler -> handler reads KV/D1/R2 through `env`, or calls a Durable Object or another Worker by service binding -> optionally `env.QUEUE.send()` -> response. Later: the queue's consumer Worker gets the batch in `queue()`; cron calls `scheduled()`.

## Traps

- `[env.staging]` sections are the same Worker deployed under another name with other bindings: one entity, listed in `detail.environments`, not expanded.
- Service bindings are calls without a URL: no `fetch("https://...")` to find.
- Pages projects (`pages_build_output_dir`, a `functions/` folder of file routes) are not read as file routes.
- `.wrangler/` is local state and is ignored.
