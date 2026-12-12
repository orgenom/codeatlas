# Field guide: Tauri

Assumes Tauri 2 (config with `app`, `frontendDist`, `devUrl`, capabilities, `lib.rs` `run()`), and reads Tauri 1 configs (`tauri`, `distDir`, `devPath`, allowlist). Written from memory of those conventions, not checked against current docs.

## How a Tauri app is put together

- **Two halves that share only names.** `src-tauri/` is a Rust crate (the core). The web frontend lives beside it, usually in the parent folder's `package.json`. The survey lists a `tauri-app` unit at the config's folder, the crate at the same path and the frontend's `node-package`: one app, so one entity with the crate and the frontend as its parts.
- **`tauri.conf.json` is the wiring.** The unit's `detail` carries it: `identifier`, `frontend_dist` (the built frontend, embedded in the binary), `dev_url` and `before_dev_command` (the dev server the webview loads while developing), `windows`, `plugins`, `sidecars`, `capabilities`, `mobile`, `platform_configs`.
- **Processes.** `process` runtime rows: `core` (the Rust program, at the builder line), `webview` (the OS webview running the frontend, one per window), and one per sidecar binary (`bundle.externalBin`).
- **Commands are the IPC surface.** A `#[tauri::command]` function is callable from JS only if `generate_handler![...]` lists it: `detail.unregistered` names commands that are defined and not listed. `channel` literals pair the two ends: `role: consumer` at the Rust `fn`, `role: producer` at `invoke('name')`. `refs` points each `invoke` at the Rust file that defines the command (`basis: name`).
- **Events go both ways.** `emit` is the producer and `listen` / `once` the consumer, on either side, with the event name as the `channel` literal.
- **Capabilities grant the frontend its powers.** Every file in `src-tauri/capabilities/` is loaded by convention. `tauri-permission` literals (`fs:allow-read-file`) say which plugin commands a window (`tauri-window` literals) may call.

## Entry points

- `program` (rust pack): `main.rs`, which in Tauri 2 only calls `lib::run()`.
- `desktop-app`: `tauri::Builder::default()`. Read the chain: `.plugin(...)`, `.manage(state)`, `.setup(...)`, `.invoke_handler(...)`, `.run(...)`. `mobile-entry` is the same `run()` on Android and iOS.
- `ipc-handlers` (one per file): commands and their registration. `ipc-listeners`: event listeners, Rust or JS.
- The frontend's own entries (Vite page, router) come from its packs. npm scripts `tauri dev` / `tauri build` are `minor-entry`.

## Links a regex cannot see

- **Arguments by name.** `invoke('save', { noteId })` fills the Rust parameter `note_id` (camelCase to snake_case). `State<'_, T>`, `AppHandle` and `Window` parameters are injected, not passed.
- **Plugins.** `invoke('plugin:fs|read_file')` and the `@tauri-apps/plugin-*` packages call Rust code that is in no file here. Custom plugins register commands in a `Builder::new("name")` of their own.
- **Generated bindings** (tauri-specta, `commands.ts`): the frontend calls typed wrappers and the `invoke` string lives in a generated file.
- **Managed state** (`.manage(Mutex<AppState>)`) is the hub every command shares. Channels (`tauri::ipc::Channel`) stream without an event name.
- JS events are read only in files that import `@tauri-apps/api` (event, window, webview). Names held in constants are missed on both sides.

## Story skeleton

launch -> Rust `main` -> `tauri::Builder` (plugins, state, setup, handlers) -> window created from the config -> webview loads `frontendDist` (or `devUrl`) -> user action -> `invoke('command', args)` -> permission check against capabilities -> `#[tauri::command]` fn -> state, file system, sidecar or network -> `Result` resolves the JS promise, or `app.emit('event')` reaches a `listen`.

## Traps

- `frontendDist` is a build output. The frontend's source is the node package named in `detail.frontend_package`.
- A command that never answers is often unregistered, or blocked by a missing permission: check `detail.unregistered` and the capability files before the code.
- `src-tauri/gen/android` and `gen/apple` are generated projects that teams then edit. Tag them `minor-entry` unless mobile is the product.
- `tauri.<platform>.conf.json` files override the main config per OS. Tauri.toml and JSON with comments are read; other JSON5 syntax is not.
