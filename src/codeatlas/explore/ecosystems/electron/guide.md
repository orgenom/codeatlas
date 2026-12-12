# Field guide: Electron

Assumes Electron 20+ (context isolation and sandbox on by default), with electron-vite, electron-forge or electron-builder. Written from memory of those conventions, not checked against current docs.

## How an Electron app is put together

- **One package, several programs.** The survey lists an `electron-app` unit at the same path as the `node-package`: one entity. Its `detail` names the declared `main` (usually a build output), `main_source`, `preload`, `renderer`, `utility`, the packaging configs, `appId`, forge makers and native modules.
- **The process split is the architecture.** Each `process` runtime row is a separate OS process: `main` (Node, full OS access, one per app), `renderer` (Chromium, one per window, no Node), `preload` (runs inside the renderer before the page, sees a slice of Node), `utility` (forked helpers). Roles are assigned from proof in the code (`app.whenReady`, `ipcMain`, `contextBridge`), not from folder names. Make each process an entity and put files under the one that runs them.
- **The preload bridge is the whole API of the page.** `contextBridge.exposeInMainWorld('api', {...})` puts an object on `window`. The literal `electron-bridge` is its key. Renderer code calls `window.api.x()`, and each `x` wraps one IPC call.
- **IPC channels are the links.** `channel` literals carry `role`: `producer` is the sender, `consumer` the receiver, and `detail.via` is the method. `invoke` pairs with `handle` (request and reply), `send` with `on` (one way), `webContents.send` with `ipcRenderer.on` (main pushes to a window). `refs` already points each call at the file that handles its channel (`basis: name`).

## Entry points

- `desktop-app`: `app.whenReady()` and the app events. Start every trace here.
- `desktop-window`: `new BrowserWindow`. Its `preload:` and `loadFile` lines are `basis: path` references to the preload file and the page.
- `ipc-handlers` (one per file): where a renderer's request lands in main. `ipc-listeners`: where a push from main lands in a window.
- `preload-bridge`, `desktop-menu` (menu, tray, global shortcut: a person), `deep-link` (custom protocol, file open, second instance), `protocol-handler`, `auto-update`.
- npm scripts (`dev`, `build`, `make`) are the node pack's `script` entries: tag them `minor-entry`.

## Links a regex cannot see

- **Channels held in constants** (`ipcMain.handle(Channels.Save, ...)`, an enum shared by both sides) and channels built from templates. Search for the constant's definition and pair by hand.
- **`window.<bridge>.method()`**: the hop from page to preload is by property name. Open the preload to map method to channel. A bridge that forwards any channel (`invoke: (ch, ...a) => ipcRenderer.invoke(ch, ...a)`) is read where the page writes `window.x.invoke('ch')`.
- **Typed IPC wrappers** (electron-trpc, `@electron-toolkit/typed-ipc`, comlink): one channel carries every call. The router object is the surface.
- **Forge's `MAIN_WINDOW_VITE_DEV_SERVER_URL` / `*_WEBPACK_ENTRY` globals**, a dev-server URL (`electron-load-url` literal) and `@electron/remote` hide which page a window loads.
- **Paths point at build output.** `join(__dirname, '../preload/index.js')` is resolved to the source with the same layout. A custom output layout resolves to nothing.

## Story skeleton

launch -> main process (`app.whenReady`) -> window created with its preload -> renderer loads the page -> user action -> `window.api.x()` -> `ipcRenderer.invoke('channel')` -> `ipcMain.handle('channel')` -> file system, database, network or OS -> reply resolves the promise, or `webContents.send` pushes an event back -> the page updates.

## Traps

- The renderer is an ordinary web app (React, Vue, Svelte): map it as one, and do not draw its imports as crossing into main. Only IPC crosses.
- Code in `src/shared` or `common` is bundled into both processes. It runs twice and shares no state.
- `process.env` reads are not collected here. Native modules (`detail.native_modules`) need a rebuild against Electron's ABI.
- `out/`, `dist/`, `release/` are build output this pack does not ignore by name. Add them to the source's `ignore` if they are in the tree.
