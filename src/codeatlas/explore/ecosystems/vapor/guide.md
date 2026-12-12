# Field guide: Vapor

Assumed: Vapor 4 (async/await style), Fluent 4. Written from memory, not checked against current docs.

## What the files mean

- **`Package.swift`** lists `vapor` as a package and one executable target, by convention `App` (older templates: a `Run` executable over an `App` library).
- **`entrypoint.swift`** (or `main.swift`) builds the `Application` and calls `configure`. **`configure.swift`** registers databases, migrations, middleware and then `routes(app)`. It is the composition root.
- **`routes.swift`** and `Controllers/*.swift` hold the routes. A controller is a `RouteCollection`: its `boot(routes:)` registers its handlers, and `app.register(collection:)` mounts it.
- **`Models/`** are Fluent models (`static let schema = "todos"` is the table). **`Migrations/`** create them.

## Where execution starts

- `program`: the `@main` entry point starts the server.
- `http-app`: `configure(_:)`, run once at start.
- `http-routes`: one line per file with routes. Each route is a `route` literal with its method. The path is components joined with `/`, and `:id` is a parameter.

## Links a regex cannot see

- A `route-prefix` literal (`grouped("api", "todos")`) is not joined onto the routes under it: read the file to build full paths.
- `app.register(collection: TodoController())` joins `configure` or `routes` to a controller by type name only.
- Middleware order (`app.middleware.use`), `req.application` services and storage keys, and Fluent relations (`@Parent`, `@Children`).
- Queues jobs (`app.queues.add`) and scheduled jobs (`app.queues.schedule`) are not reported by this pack.

## Story skeleton

request -> middleware -> route group -> controller handler -> `Content` decoding and validation -> Fluent query on `req.db` -> response encoding.

## Traps

- `req.client.get(...)` is an outbound call, not a route.
- `Environment.get("X")` reads the process environment (`env` literals).
- Tests under `Tests/` register routes on a test application: left out.
