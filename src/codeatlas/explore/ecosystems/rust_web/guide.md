# Field guide: Rust web and RPC servers

For axum (0.7 and 0.8), actix-web 4, Rocket 0.5 and tonic (0.10 or later). On when a `Cargo.toml` names one of them (or warp). Read the Rust guide first. A unit's `tech` in the survey says which of these a crate depends on.

## How a server is put together

- **One function builds the app.** axum: `Router::new().route("/path", get(handler)).nest("/api", sub).layer(mw).with_state(state)`. actix-web: `HttpServer::new(|| App::new().app_data(state).wrap(mw).service(handler))`. Rocket: `rocket::build().manage(state).mount("/", routes![a, b])`. tonic: `Server::builder().add_service(GreeterServer::new(imp)).serve(addr)`. That function is the composition root: everything reachable hangs off it.
- **Handlers are plain functions.** The framework fills their arguments from the request by type (extractors): `Path`, `Query`, `Json<T>`, `State<S>` in axum, `web::Data<S>` in actix-web, `&State<S>` in Rocket. The `T` in `Json<T>` is the wire format.
- **Routes are written in two places.** axum writes path and handler together in the builder. actix-web and Rocket write the path on the handler (`#[get("/users/{id}")]`, Rocket `#[get("/users/<id>")]`) and only the function name in `service(...)` or `routes![...]`.
- **Prefixes add up.** `nest("/api", ...)`, `web::scope("/api")` and `mount("/api", ...)` put a prefix before every path under them. The survey lists the prefix (`route-prefix`) and the paths (`route`) separately: join them yourself.
- **tonic services come from a contract.** `build.rs` compiles the `.proto` (the survey links `build.rs` to it), `tonic::include_proto!("pkg")` pulls in the generated code, and `#[tonic::async_trait] impl Greeter for MyGreeter` is the service. The RPC names are the trait's methods and they match the `.proto`.

## Entry points

- `http-start` / `grpc-start`: where the listener is bound. It is inside a `program`: make them one entry, not two.
- `http-routes`: one candidate per file, with a count. In axum the file is the router and the handlers may be elsewhere. In actix-web and Rocket the file is the handlers.
- `grpc-service`: one per file that implements a service trait.
- Middleware (`.layer(...)`, `.wrap(...)`, Rocket fairings and request guards) is not an entry. It is a step every request passes through.

## Links a regex cannot see

- Handler to route when the handler is passed by name through several modules, or routers are built by functions returning `Router`.
- State: `with_state`, `app_data`, `manage` register a value by type, and an extractor of that type receives it. No name connects them.
- Request guards and `FromRequest` implementations run because of an argument's type.
- axum layers wrap in reverse: the last `.layer` added is the outermost.
- gRPC clients (`GreeterClient::connect(url)`) call another service: pair them with that service's `.proto`, not with a file here.

## Story skeleton

Request arrives -> middleware (trace, auth, CORS) -> router matches the path -> extractors parse path, query, body and state -> handler -> service or repository module -> database or outside call -> the handler's return value becomes the response (`IntoResponse`, `Responder`), and an `Err` becomes a status code through the error type's own conversion.

## Traps

- `App::new()` in actix-web runs once per worker thread: state built inside the closure is per thread, state moved in is shared.
- A builder `route` literal has no method (read it from the same line); an attribute route keeps it in `detail.method`. A literal bind address is a `port` literal.
- Path syntax differs: axum 0.8 and actix-web use `{id}`, axum 0.7 uses `:id`, Rocket uses `<id>`.
- Background work started beside the server (`tokio::spawn` before `serve`) is a second entry with its own trigger. Do not fold it into a request flow.
