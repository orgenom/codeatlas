# Field guide: shelf (Dart HTTP servers)

Read the `dart` guide first. Assumes shelf 1.x and shelf_router 1.x. Written from knowledge of those versions, not checked against current docs.

- **A handler is a function** `FutureOr<Response> Function(Request)`. **Middleware** wraps a handler and returns a handler. `Pipeline().addMiddleware(a).addMiddleware(b).addHandler(h)` runs `a`, then `b`, then `h` (`http-middleware` entry).
- **Start**: `bin/server.dart` `main` -> `shelf_io.serve(handler, host, port)` (`http-start`). The port is usually `Platform.environment['PORT']` (an `env` literal).
- **Routes**: `Router()` with `router.get('/users/<id>', handler)`, or `@Route.get('/x')` methods plus a generated `_$ServiceRouter` part (`http-routes`, one candidate per file; `route` literals with `detail.method`). `router.mount('/api/', other)` is a `route-prefix`: join it to the routes of the mounted router yourself.
- **Invisible**: which handler a `mount` reaches (a variable), `Cascade().add(a).add(b)` trying handlers in order, values passed down in `request.context`, and dependency injection through middleware (`shelf` has none of its own).
- **Story skeleton**: request -> `serve` -> middleware in pipeline order -> router match -> handler -> service or store -> `Response` -> middleware on the way out.
- **Traps**: in a repository that also holds a client, `dio.get('/x')` looks like a route: check the folder. Paths built from constants are not found. Tests are left out.
