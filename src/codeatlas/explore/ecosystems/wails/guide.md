# Field guide: Wails

Assumes Wails v2 (`wails.json`, `wails.Run(&options.App{...})`). Wails v3 (`application.New`, services, Taskfile) is not read. Written from memory, not checked against current docs.

## How a Wails app is put together

- **A Go program with a web frontend embedded in it.** `wails.json` at the module root makes a `wails-app` unit at the same path as the `go-module`: one entity. Its `detail` carries the frontend folder and its install, build and dev commands. The frontend (`frontend/`, its own `package.json`) is built first and embedded with `//go:embed all:frontend/dist`.
- **Processes.** `process` runtime rows: `backend` (the Go program, at `wails.Run`) and `webview` (the OS webview showing the frontend).
- **Bound structs are the IPC surface.** `Bind: []interface{}{app}` exposes every exported method of those structs to JS. The CLI generates `frontend/wailsjs/go/<package>/<Struct>.js` on each build: the survey ignores that folder and points the import `from '../wailsjs/go/main/App'` at the Go file declaring `type App struct` (`basis: name`).
- **Events.** `runtime.EventsEmit(ctx, "name")` and `EventsOn` in Go, `EventsEmit('name')` and `EventsOn` in JS: `channel` literals with `role` producer or consumer.

## Entry points

- `program` (go pack) and `desktop-app` (`wails.Run`): the same start. Read the options: `OnStartup`, `OnDomReady`, `OnShutdown`, `Bind`, `Menu`.
- `ipc-handlers`: the `Bind:` line. Open each bound struct and treat its exported methods as the handlers.

## Links a regex cannot see

- Which methods are callable: reflection over the bound structs. Nothing marks a method.
- `window.go.main.App.Method()` called without the generated import.
- The `ctx` saved in `OnStartup` is how Go reaches the window, dialogs and events later.

## Story skeleton

launch -> Go `main` -> `wails.Run` (options, bound structs) -> webview loads the embedded frontend -> user action -> generated binding `Greet(...)` -> bound struct method in Go -> OS, files or network -> return value resolves the JS promise, or `EventsEmit` reaches an `EventsOn`.

## Traps

- `frontend/dist` and `build/bin` are build output. `wailsjs/` is generated: never an entity.
- A lower-case method is not exposed. Struct fields in arguments cross as JSON by their `json` tags.
