# Field guide: Fastify

On where a `package.json` lists `fastify` as a dependency. Routes and `.listen(` are read only inside the packages that depend on it, tests aside. Assumes Fastify 4 or 5.

## How a Fastify server is put together

- **Everything is a plugin.** A plugin is `async function (fastify, opts) {...}`. `fastify.register(plugin, { prefix: "/users" })` runs it with a child instance. Routes, hooks and decorators added inside belong to that child and its descendants only. This is encapsulation, and it is the main structure of the program.
- **`fastify-plugin` (`fp(...)`) breaks encapsulation on purpose.** What a wrapped plugin adds is visible to its parent and siblings. Database handles and auth are usually written this way.
- **Decorators add members by name.** `fastify.decorate("db", client)` makes `fastify.db` exist everywhere the plugin is visible. `decorateRequest` and `decorateReply` do the same for `request` and `reply`.
- **Routes carry schemas.** `fastify.get("/x", { schema, preHandler }, handler)` or `fastify.route({ method, url, schema, handler })`. The schema validates input and shapes output: it is the contract.
- **Hooks are the lifecycle.** Per request, in order: `onRequest`, `preParsing`, `preValidation`, `preHandler`, handler, `preSerialization`, `onSend`, `onResponse`. Per server: `onReady`, `onListen`, `onClose`.

## Entry points

- `http-start` (`.listen(`) is the start. `http-app` is where the root instance is built, often a `buildApp()` function in another file so tests can call `inject()`.
- `http-routes` is one candidate per plugin file, counted. `request-hooks` marks files whose hooks every request passes through: auth lives there.
- `server-hooks` (`onReady`, `onClose`) are where connections open and close.

## Links, and the ones a regex cannot see

- Seen: imports, and `register(name)` of an imported plugin (counted on top of the import). A `prefix` written on the register line is a `route-prefix` literal.
- Not seen: `@fastify/autoload`, which registers every file in a folder (`dir: join(__dirname, "routes")`) and takes prefixes from folder names. Look for it first. Where it is used, the folder tree is the route tree and no register line exists.
- Not seen: decorators. `fastify.db.query(...)` has no import leading to the plugin that decorated `db`. Search for `decorate("db"`.
- Not seen: a prefix on a line other than the `register(` line, and `url:` values without a leading slash.

## Story skeleton

Client request -> `onRequest` hooks (auth token check) -> body parsed -> schema validation -> `preHandler` hooks (permission) -> handler -> decorated service or database -> reply serialised by the response schema -> `onSend`, `onResponse`. On failure: the nearest `setErrorHandler` in the encapsulation chain shapes the error reply.

## Traps

- A hook applies to its own plugin scope, not to the whole server, unless the plugin is wrapped in `fp`. Check before saying "every request is authenticated".
- Registration order is not call order: plugins load asynchronously in order, and routes exist only after `ready()` or `listen()`.
- The full path is every enclosing prefix plus the route's own path. Join them through each level of `register`.
- Do not make an entity per route or per hook. Group by plugin, which is how the code is already divided.
- The receiver names `fastify`, `app`, `server` and `instance` are assumed for plugin parameters. A plugin that calls its parameter something else is not counted.
