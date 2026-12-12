# Field guide: Hono

On where a `package.json` lists `hono` as a dependency. Routes, mounts and the exported `fetch` are read only inside the packages that depend on it, tests aside. Assumes Hono 4.

## How a Hono app is put together

- **One app, many runtimes.** `new Hono()` builds an app whose only interface is `app.fetch(request, env, ctx)`. The same code runs on Cloudflare Workers, Bun, Deno, Node, AWS Lambda and Vercel. What differs is the few lines that hand `fetch` to the runtime: the adapter.
- **Routes are chained or separate.** `app.get("/x", handler)`, or `new Hono().get(...).post(...)` as one expression. The chained form exists so the app's type can be exported (`export type AppType = typeof app`) and a typed client (`hc<AppType>()`) can call it: that client is a link to another codebase or package.
- **Sub-apps mount with `route`.** `app.route("/books", books)` puts another Hono app under a prefix. `basePath("/api")` prefixes a whole app. Both are `route-prefix` literals. Join them with the `route` literals yourself.
- **Middleware is `app.use(path?, fn)`** and runs in registration order around the handler (`await next()` splits before and after).
- **The context `c` carries everything.** `c.req` the request, `c.env` the runtime's bindings and secrets (on Workers: KV, D1, queues, variables), `c.set`/`c.get` values passed from middleware to handler, `c.json()` the response.

## Entry points

- `http-start`: the file imports `@hono/node-server` and calls `serve(...)`. A long-lived Node process.
- `fetch-handler`: `export default app` (or `{ fetch: app.fetch }`, `Bun.serve`, `Deno.serve`). The runtime calls it per request. Nothing "starts".
- `serverless-handler`: `handle(app)` from `hono/aws-lambda`, `hono/vercel` and the like. One invocation per request.
- `http-app` and `http-routes` say where apps are built and which files hold routes (counted per file).

## Links, and the ones a regex cannot see

- Seen: imports, and `route("/p", name)` of an imported sub-app (counted on top of the import).
- Not seen: what `c.env.NAME` is. The name is an `env` literal. The thing behind it is declared in `wrangler.toml` or `wrangler.jsonc` (bindings) or the platform's settings. Read that file to learn which are stores.
- Not seen: `c.get("user")` reading what a middleware `c.set("user", ...)` wrote, the typed client `hc<AppType>` calling this app from a front end, and a Worker's other handlers (`scheduled`, `queue`) exported beside `fetch`.
- `process.env.X` on Node (collected by the `js_literals` pack) and `c.env.X` on Workers are the same idea. An app that runs on both reads through `env(c)` from `hono/adapter`, which is not collected.

## Story skeleton

Client request -> runtime adapter calls `app.fetch` -> middleware in order (logger, CORS, auth sets a value on `c`) -> sub-app chosen by mount prefix -> validator (`zValidator`) -> handler -> binding or outside API through `c.env` -> `c.json(...)` -> middleware after `next()` -> response. On failure: `app.onError`.

## Traps

- The deployed unit is decided by the adapter and its config file, not by the app file. One repository may deploy the same app twice.
- A chained route line starts with `.get(`. The survey counts those only in files that mention Hono, so a chain split across files is missed.
- Do not make an entity per route. Group by sub-app.
- JSX in `.tsx` files here is server-rendered by Hono (`hono/jsx`), not React in a browser.
