# Field guide: Express

On where a `package.json` lists `express` as a dependency. Routes, mount prefixes and `.listen(` are read only inside the packages that depend on it, tests aside. Assumes Express 4 or 5, CommonJS or ES modules, JavaScript or TypeScript.

Checked: 2026-12-12 against https://expressjs.com/en/guide/migrating-5.html.

## How an Express server is put together

- **The app is a list of functions, run in the order they were added.** `express()` makes the app. `app.use(fn)` adds a middleware for every request, `app.use("/path", router)` mounts a router under a prefix, `app.get("/path", handler)` adds a route. A request walks the list from the top until something answers.
- **A router is a small app.** `express.Router()` in `routes/users.js` holds routes written relative to wherever it is mounted. The full path is the mount prefix plus the route's own path: the survey lists them apart as `route-prefix` and `route` literals. Join them yourself, through every level of mounting.
- **Path syntax differs between 4 and 5.** Express 5 (Node 18+) needs named wildcards (`/*splat`, or `/{*splat}` to include the root), writes optional parts in braces (`/:file{.:ext}`) and drops `?` and regex characters in strings. `route` literals keep the path as written, so a 4-style `/*` or `/:id?` in an app on Express 5 does not mean what it did in 4: check it. `app.listen` passes errors such as `EADDRINUSE` to its callback in 5 instead of throwing.
- **Order is behaviour.** Body parsing, auth and logging apply only to what is added after them. The line number of an `app.use` matters as much as its content.
- **Error middleware has four parameters,** `(err, req, res, next)`, and is added last. `next(err)` or a throw (in Express 5, also a rejected promise) jumps straight to it.

## Entry points

- `http-start` (`.listen(`) is the real start: trace from there to the file that builds the app (`http-app`). They are often two files, so tests can import the app without a port.
- `http-routes` is one candidate per file, with the number of routes as its count. Open the file for the list.
- `error-handler` is where every failed request ends. It belongs at the end of most flows as the failure branch.

## Links, and the ones a regex cannot see

- Seen: imports between files, and mounts. A file that is imported and then passed to `app.use` counts twice in `refs`.
- Not seen: routers mounted in a loop over a folder (`fs.readdirSync("routes")`), routes added inside a function that receives the app under an unusual name (only `app` and `router` are assumed), `app.set`/`app.get("name")` settings, things hung on `req` by one middleware and read by a later one (`req.user`), and `app.locals`.
- A handler calling a service calling a model is ordinary imports: `refs` has them.

## Story skeleton

Client request -> global middleware in order (parse body, CORS, session or token check, attach `req.user`) -> router chosen by mount prefix -> route-level middleware (validation, permission) -> handler -> service or model -> database or outside API -> `res.json(...)`. On failure: `next(err)` -> error middleware -> error response.

## Traps

- Do not make an entity per route. Group by router file or by resource, and name the middleware that guards them.
- `app.get("/x", fn)` is a route. `app.get("view engine")` with one argument reads a setting. The survey counts every call whose first argument is a quoted string, so a settings read is counted as a route and listed as a `route` literal: check a surprising one.
- `axios.get("/x")` and similar client calls in the same package are not routes. The survey skips them unless the client object is named `app` or `router`.
- Middleware from packages (`cors`, `helmet`, `passport`) changes behaviour with no code in the repository. Mention it where it decides the outcome (auth), leave the rest out.
- A file that only exports `(req, res) => ...` handlers has no Express call in it. It is reached through the router file that imports it.
