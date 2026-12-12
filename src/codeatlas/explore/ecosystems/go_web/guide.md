# Field guide: Go HTTP routers (gin, echo, chi, fiber)

On when `go.mod` requires `gin-gonic/gin`, `labstack/echo`, `go-chi/chi` or `gofiber/fiber`. Assumes gin 1.9+, echo v4, chi v5, fiber v2. Written from knowledge of those versions, not checked against current docs. Read `codeatlas guide go` first: this guide adds only what the routers add.

## What the files mean

- **One router object is the whole API.** `r := gin.Default()`, `e := echo.New()`, `r := chi.NewRouter()`, `app := fiber.New()`. It is built in `main` or in a `NewRouter`/`Routes` function that `main` calls, and it is the composition root of the HTTP side.
- **Routes are method calls with a path and a handler.** `r.GET("/users/:id", h)` (gin, echo), `r.Get("/users/{id}", h)` (chi), `app.Get("/users/:id", h)` (fiber). The handler is a function value: a method on a struct that holds the dependencies (`h.GetUser`), or a closure.
- **Groups carry a prefix and middleware.** `api := r.Group("/api")`, chi `r.Route("/api", func(r chi.Router) {...})` and `r.Mount("/admin", sub)`. Everything registered on the group is under the prefix.
- **Middleware is `.Use(...)`** on the router or a group. chi's are plain `func(http.Handler) http.Handler`; gin's, echo's and fiber's use their own context type.
- **chi is net/http.** Its handlers are `http.HandlerFunc`, and the server is `http.ListenAndServe(addr, r)`. gin, echo and fiber wrap the request in a context (`*gin.Context`, `echo.Context`, `*fiber.Ctx`); fiber does not use net/http at all (fasthttp).

## Entry points

- `http-routes`: one candidate per file that registers routes, with a count. Middleware (`.Use(`) is not listed: read it in the router file.
- `http-start`: `r.Run(":8080")`, `e.Start(":1323")`, `app.Listen(":3000")` with a literal address (also a `port` literal), or the go pack's `ListenAndServe` row.
- The process still starts in `main` (`program`, from the go pack).

## Links, and the ones a pattern cannot see

- **Visible:** the import of the handler package from the file that registers routes; `route`, `route-prefix` and `port` literals. A `route` literal keeps its method in `detail.method`.
- **Invisible:** which handler a route names (a method value or a closure), binding of the body to a struct by tags (`c.ShouldBindJSON(&req)`, `c.Bind`), values put on the context by middleware and read by a handler (`c.Set("user", u)` / `c.Get("user")`), and route registration spread over packages through a `RegisterRoutes(r)` function per feature: follow those calls from the router file.

## Story skeleton

`main` builds stores and services -> builds the router -> `.Use` middleware (recovery, logging, auth) -> groups and routes -> listens. Per request: router match -> middleware chain in `.Use` order -> handler binds and validates -> service -> store -> handler writes JSON (`c.JSON`, `render.JSON`).

## Traps

- The full path is every `route-prefix` on the way down joined to the `route`. The survey lists the pieces.
- `.Get("/x"` also matches an HTTP client call with a literal path. Check the receiver.
- Path parameters are spelled `:id` (gin, echo, fiber) or `{id}` (chi): normalise before pairing with a client or an OpenAPI path.
- `_test.go` files are not read for routes. A router built only in tests is not served.
