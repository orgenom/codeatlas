# Field guide: Go

True of every Go repository, and not something the survey can decide for you. Assumes Go modules, up to Go 1.27 (Go 1.16+ for `//go:embed`, 1.18+ for `go.work`, 1.22+ for `"GET /x/{id}"` mux patterns); gin, echo v4, chi v5, fiber v2, gorilla/mux for routes. The framework versions are from knowledge, not checked.

Checked: 2026-12-12 against https://go.dev/doc/devel/release and https://go.dev/doc/modules/gomod-ref.

## How a Go codebase is put together

- **A module is a `go.mod`.** Its `module` line is the prefix of every import path beneath it. Each is a `go-module` unit, with `go`, local `replaces`, the stores its direct requirements prove a client for (`uses`) and a count of generated files. `go.work` lists modules developed together (`go-workspace`).
- **`go.mod` may also hold `tool` and `ignore` lines.** `tool <package>` is a development tool run with `go tool` (a code generator, a linter), not something the program calls. `ignore <dir>` hides folders from `./...` patterns: the survey still lists their files, so check it before treating such a folder as part of the build.
- **A package is a folder.** All `.go` files in one folder share one `package` name and one namespace. There is no file-level import: an import names a folder. Make entities per package or group of packages, never per file.
- **A program is a folder whose package is `main`.** `cmd/<name>/main.go` is the convention for several binaries in one module. Each is a `go-program` unit and a `program` entry (a program at a module root is folded into the `go-module` unit: `detail.also`, `detail.program`). Everything else is library code that some `main` imports.
- **`internal/` is enforced by the compiler.** Code under `a/b/internal/` can be imported only from inside `a/b/`. It is the author's own statement of what is private: a good boundary for groups, and proof that nothing outside can depend on it.
- **`pkg/` means nothing to the compiler.** It is a habit for "meant to be imported".
- **`_test.go` files are tests**, built only by `go test`. `package x_test` in the same folder is a separate black-box test package. The survey lists none of them as entries.
- **`// Code generated ... DO NOT EDIT.`** at the top marks a generated file (`*.pb.go`, `*_gen.go`, mocks, `sqlc`, `ent`). They are counted as code and not ignored, because imports land in them. Add their globs to the source's `ignore` if they drown the rest.

## Entry points

- `func main()` in `package main` is the only real start. The survey names the program after its folder. Trace from there: flags and config, building dependencies, then a blocking call (`ListenAndServe`, `Serve`, `Execute`, a `select {}`).
- `func init()` runs before `main` in every binary that imports the package, in dependency order. It is not an entry point. It matters when it registers something (a driver, a codec, a metric, a flag): say so on the flow step.
- `http-routes`, `cli` and `schedule` (and `grpc-service` from go_grpc) are surfaces inside a program: one candidate per file, with a count. A handler is where a request enters. The process still started in `main`.
- A `script` is a `package main` file with `//go:build ignore`, run by hand or by `//go:generate` (`codegen`).

## Links, and the ones a pattern cannot see

- **Imports are exact** (`basis: path`). The reference lands on one file standing for the package folder (`doc.go`, else the file named like the folder, else the first): read it as "this file uses that package". Only packages of this repository's modules resolve. `vendor/` is ignored.
- **`//go:embed`** ties a file to assets compiled into the binary.
- **Interfaces are satisfied without saying so.** No `implements`. Who implements `Store` is found by method sets, not text: look in `main` (or a `wire.go`, an `fx.New`, an `app.New`) for the line that builds the concrete type and passes it in. That composition root is where `depends_on` between layers becomes visible.
- **Registration by side effect**: `import _ "github.com/lib/pq"` runs an `init()` that registers a driver. The blank import is the whole link.
- **Goroutines and channels** carry work between parts with no call to follow. A `go worker(ch)` beside a `ch <- job` elsewhere is a `notifies` link: cite both lines.
- **Reflection and tags** (`json:"..."`, `db:"..."`, `env:"..."`) bind struct fields to the outside by name.

## Story skeleton

`main` reads env and flags -> builds stores and clients -> builds services with them -> registers routes on a router -> `ListenAndServe`. Per request: router -> middleware chain (`func(http.Handler) http.Handler`, `r.Use(...)`) -> handler -> service -> store or outbound call -> response written. `context.Context` is passed down every call and carries cancellation and deadlines. Shutdown: `signal.NotifyContext` -> `srv.Shutdown`.

## Traps

- A route's full path is its `route-prefix` literals (`Group`, `Route`, `Mount`) joined to its `route` literal. The survey lists the pieces, not the sum. Paths built by concatenation or constants are not found.
- Router frameworks, cobra and gRPC are packs of their own (`go_web`, `go_cobra`, `go_grpc`), each on when `go.mod` requires the library. Route rows skip `_test.go`.
- Handlers are often methods (`s.handleCreate`) or closures returned by a function: the route line names them, the body is elsewhere.
- Build tags (`//go:build linux`) and file suffixes (`_windows.go`, `_amd64.go`) pick files per platform. Several files may define the same function.
- One repository, several modules without `go.work` or `replace`: an import of the sibling resolves to the folder here, but the build may use a published version.
- Layers that often exist: `cmd`, `internal/<domain>`, transport (`http`, `grpc`, `api`), service, store or `repository`, `pkg`, `migrations`, generated clients. Use the repository's own names.
