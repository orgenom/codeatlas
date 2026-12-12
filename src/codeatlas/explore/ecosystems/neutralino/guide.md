# Field guide: Neutralinojs

Assumes Neutralinojs 4 or 5 (`neutralino.config.json`, the `Neutralino.*` client). Written from memory, not checked against current docs.

## How a Neutralino app is put together

- **A web page plus a prebuilt native runtime.** There is no main-process code of your own: the runtime binary (downloaded by `neu update`, not in the tree) serves `documentRoot`, opens the window at `url`, and answers native calls over a local WebSocket. `neutralino.config.json` makes a `neutralino-app` unit whose `detail` carries `application_id`, `mode`, `url`, `document_root`, `native_allow_list` and `extensions`.
- **Processes.** `process` runtime rows: `webview` (the page) and one per extension (a separate program in any language, started by the runtime with the `command` in the config).
- **Native calls are plain function calls.** `Neutralino.filesystem.readFile(...)`, `Neutralino.os.execCommand(...)`: each namespace is a link from the page to the OS, allowed only if `nativeAllowList` covers it.
- **Events.** `Neutralino.events.on('name')` is the consumer. `events.dispatch` / `broadcast` and `extensions.dispatch(id, 'name')` are producers. All are `channel` literals. Built-in names (`windowClose`, `trayMenuItemClicked`, `ready`) come from the runtime.

## Entry points

- `desktop-app`: `Neutralino.init()` in the page script. `ipc-listeners`: the file's `events.on` handlers.
- The config's `url` is a `basis: path` reference to the page.

## Links a regex cannot see

- Extensions talk to the runtime over WebSocket with a token from stdin: nothing in the page names their file. The link is the extension id.
- `Neutralino.os.execCommand` and `spawnProcess` start arbitrary programs: read the command strings.

## Story skeleton

launch -> runtime binary reads the config -> window opens `url` -> page calls `Neutralino.init()` -> user action -> `Neutralino.<namespace>.<fn>()` over WebSocket -> runtime checks the allow list and calls the OS (or forwards to an extension) -> promise resolves, or an event reaches `events.on`.

## Traps

- `neutralino.js` and `bin/neutralino-*` are downloaded, and ignored here. `dist/` is the packaged app.
- `tokenSecurity`, `exportAuthInfo` and `enableServer` change who may call native functions: note them when they are off-default.
