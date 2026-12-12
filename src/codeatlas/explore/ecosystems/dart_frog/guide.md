# Field guide: Dart Frog

Read the `dart` guide first. Assumes Dart Frog 1.x. Written from knowledge of that version, not checked against current docs.

- **A route is a file under `routes/`.** `routes/index.dart` answers `/`, `routes/users/index.dart` answers `/users`, `routes/users/[id].dart` answers `/users/<id>` and receives `id` as an argument. Each exports `onRequest(RequestContext context, ...)`, which switches on `context.request.method` itself. The survey gives one `http-routes` candidate per folder; the path is the file's location, so there are no `route` literals.
- **`_middleware.dart`** wraps every route in its folder and below (`http-middleware`), outermost folder first. It is also where dependencies are provided: `handler.use(provider<Db>((_) => db))`, read in a route with `context.read<Db>()`. That link is by type, invisible to a pattern: cite the `provider<T>` line and the `read<T>` line.
- **Start**: `dart_frog dev` / `dart_frog build` generate the server (`.dart_frog/`, `build/`): there is no hand-written `main` unless the project has a root `main.dart` exporting `run(handler, ip, port)`.
- **Story skeleton**: request -> generated server -> `_middleware.dart` chain from the root folder down -> `onRequest` of the matching file -> method switch -> service or store -> `Response`.
- **Traps**: `.dart_frog/` and `build/` are generated. A `routes/` folder in a package without the `dart_frog` dependency is not this. WebSocket handlers come from `dart_frog_web_socket` inside an ordinary route file.
