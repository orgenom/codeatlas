"""The desktop shell packs: Electron, Tauri, Wails and Neutralino.

In these stacks the process split is the architecture and IPC names are the links, so the
tests check both ends of each channel, the files each process is made of, and that a call
on one side becomes a reference to the handler on the other.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

from codeatlas.explore.ecosystems import ecosystems, present, reader
from codeatlas.explore.ecosystems.electron.detect import written_path
from codeatlas.explore.ecosystems.tauri.detect import commands_in, parse, registered_in
from codeatlas.explore.survey import survey_source


def _tree(root: Path, files: dict[str, str]) -> Path:
    for name, text in files.items():
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")
    return root


def _names(result: dict[str, Any]) -> set[str]:
    return {e["name"] for e in result["ecosystems"]}


def _entries(result: dict[str, Any]) -> dict[tuple[str, str], dict[str, Any]]:
    return {(e["what"], e["path"]): e for e in result["entry_points"]}


def _units(result: dict[str, Any], kind: str) -> dict[str, dict[str, Any]]:
    return {u["name"]: u for u in result["units"] if u["kind"] == kind}


def _literals(result: dict[str, Any], kind: str) -> set[tuple[str, str, str | None]]:
    """``(value, path, role)`` of every literal of one kind."""
    return {(x["value"], x["path"], x["role"]) for x in result["literals"] if x["kind"] == kind}


def _refs(result: dict[str, Any]) -> dict[tuple[str, str], str]:
    return {(r[0], r[1]): r[3] for r in result["references"]}


def _processes(result: dict[str, Any]) -> dict[str, dict[str, Any]]:
    return {r["name"]: r for r in result["runtime"] if r["kind"] == "process"}


# -- Electron ----------------------------------------------------------------------------------

ELECTRON = {
    "package.json": (
        '{\n  "name": "notes-desktop",\n  "main": "./out/main/index.js",\n'
        '  "scripts": {"dev": "electron-vite dev", "build": "electron-vite build && electron-builder"},\n'
        '  "dependencies": {"electron-updater": "^6.3.0", "better-sqlite3": "^11.0.0"},\n'
        '  "devDependencies": {"electron": "^33.0.0", "electron-vite": "^2.3.0", "electron-builder": "^25.0.0"}\n}\n'
    ),
    "electron.vite.config.ts": "import { defineConfig } from 'electron-vite'\nexport default defineConfig({ main: {}, preload: {}, renderer: {} })\n",
    "electron-builder.yml": "appId: com.example.notes\nproductName: Notes\npublish:\n  provider: github\nmac:\n  target: dmg\n",
    "src/main/index.ts": (
        "import { app, BrowserWindow, Menu, globalShortcut, utilityProcess } from 'electron'\n"
        "import { join } from 'path'\n"
        "import { autoUpdater } from 'electron-updater'\n"
        "import { registerIpc } from './ipc'\n\n"
        "function createWindow(): void {\n"
        "  const win = new BrowserWindow({\n"
        "    webPreferences: {\n"
        "      preload: join(__dirname, '../preload/index.js'),\n"
        "      sandbox: false\n"
        "    }\n"
        "  })\n"
        "  if (process.env['ELECTRON_RENDERER_URL']) {\n"
        "    win.loadURL('http://localhost:5173')\n"
        "  } else {\n"
        "    win.loadFile(join(__dirname, '../renderer/index.html'))\n"
        "  }\n"
        "  win.webContents.send('update-ready', '1.2.0')\n"
        "}\n\n"
        "app.whenReady().then(() => {\n"
        "  registerIpc()\n"
        "  createWindow()\n"
        "  Menu.setApplicationMenu(Menu.buildFromTemplate([]))\n"
        "  globalShortcut.register('CommandOrControl+Shift+N', createWindow)\n"
        "  app.setAsDefaultProtocolClient('notes')\n"
        "  utilityProcess.fork(join(__dirname, 'indexer.js'))\n"
        "  autoUpdater.checkForUpdatesAndNotify()\n"
        "})\n"
        "app.on('window-all-closed', () => app.quit())\n"
        "app.on('open-url', (_e, url) => console.log(url))\n"
    ),
    "src/main/ipc.ts": (
        "import { ipcMain } from 'electron'\n\n"
        "export function registerIpc(): void {\n"
        "  ipcMain.handle('notes:list', async () => [])\n"
        "  ipcMain.handle('notes:save', async (_e, note) => note)\n"
        "  ipcMain.on('window:minimize', () => {})\n"
        "  ipcMain.handle(`notes:${kind}`, () => {})\n"
        "}\n"
    ),
    "src/main/indexer.ts": "process.parentPort.on('message', () => {})\n",
    "src/main/ipc.test.ts": "import { ipcMain } from 'electron'\nipcMain.handle('test-only', () => 1)\n",
    "src/preload/index.ts": (
        "import { contextBridge, ipcRenderer } from 'electron'\n\n"
        "contextBridge.exposeInMainWorld('api', {\n"
        "  listNotes: () => ipcRenderer.invoke('notes:list'),\n"
        "  saveNote: (note: unknown) => ipcRenderer.invoke('notes:save', note),\n"
        "  minimize: () => ipcRenderer.send('window:minimize'),\n"
        "  onUpdateReady: (cb: (v: string) => void) => ipcRenderer.on('update-ready', (_e, v) => cb(v))\n"
        "})\n"
    ),
    "src/renderer/index.html": '<!doctype html>\n<div id="root"></div>\n<script type="module" src="./src/main.tsx"></script>\n',
    "src/renderer/src/main.tsx": "import { App } from './App'\nwindow.api.listNotes().then(console.log)\nconsole.log(App)\n",
    "src/renderer/src/App.tsx": "export const App = () => null\n",
    "dist-electron/main.js": "ipcMain.handle('built', () => 1)\n",
}


def test_electron_is_present_only_where_package_json_depends_on_it(tmp_path: Path) -> None:
    assert ecosystems()["electron"].requires == ["node"]
    app = _tree(tmp_path / "app", ELECTRON)
    files = ["package.json", "src/main/index.ts"]
    assert "electron" in {p.name for p in present(files, reader(app))}

    web = _tree(tmp_path / "web", {
        "package.json": '{"name": "web", "dependencies": {"react": "^18.0.0", "electron-to-chromium": "^1.5.0"}}\n',
        "src/main.ts": "import { ipcMain } from './fake'\nipcMain.handle('x', () => 1)\n",
    })  # fmt: skip
    assert "electron" not in {p.name for p in present(["package.json", "src/main.ts"], reader(web))}
    result = survey_source("web", web)
    assert "electron" not in _names(result)
    assert not [e for e in result["entry_points"] if e["what"] == "ipc-handlers"]
    assert not _literals(result, "channel")


def test_electron_unit_and_processes(tmp_path: Path) -> None:
    result = survey_source("app", _tree(tmp_path, ELECTRON))
    assert {"electron", "node"} <= _names(result)

    unit = _units(result, "electron-app")["notes-desktop"]
    assert unit["path"] == "." and unit["manifest"] == "package.json"
    assert unit["tech"] == ["electron", "electron-builder", "electron-updater", "electron-vite"]
    detail = unit["detail"]
    assert detail["main"] == "./out/main/index.js"  # the build output, as declared
    assert detail["main_source"] == "src/main/index.ts"  # the file that waits for `ready`
    assert detail["preload"] == ["src/preload/index.ts"]
    assert detail["renderer"] == ["src/renderer/index.html"]
    assert detail["utility"] == ["src/main/indexer.ts"]
    assert detail["packaging"] == ["electron-builder.yml", "electron.vite.config.ts"]
    assert detail["appId"] == "com.example.notes" and detail["productName"] == "Notes"
    assert detail["publish"] == ["github"]
    assert detail["native_modules"] == ["better-sqlite3"]

    processes = _processes(result)
    assert set(processes) == {
        "notes-desktop:main", "notes-desktop:preload", "notes-desktop:renderer", "notes-desktop:utility",
    }  # fmt: skip
    main = processes["notes-desktop:main"]
    assert (main["path"], main["line"]) == ("src/main/index.ts", 21)
    assert main["detail"]["files"] == ["src/main/index.ts", "src/main/ipc.ts"]
    assert main["detail"]["role"] == "main" and main["detail"]["shell"] == "electron"
    assert processes["notes-desktop:preload"]["path"] == "src/preload/index.ts"
    assert processes["notes-desktop:renderer"]["path"] == "src/renderer/index.html"


def test_electron_entries(tmp_path: Path) -> None:
    entries = _entries(survey_source("app", _tree(tmp_path, ELECTRON)))
    main = "src/main/index.ts"
    app = entries[("desktop-app", main)]
    assert (app["line"], app["count"], app["trigger_kind"]) == (21, 2, "lifecycle")
    assert entries[("desktop-window", main)]["trigger_kind"] == "lifecycle"
    assert entries[("desktop-menu", main)]["trigger_kind"] == "person"
    assert entries[("desktop-menu", main)]["count"] == 2  # the menu and the global shortcut
    assert entries[("deep-link", main)]["count"] == 2  # setAsDefaultProtocolClient and open-url
    assert entries[("deep-link", main)]["trigger_kind"] == "event"
    assert entries[("auto-update", main)]["trigger_kind"] == "lifecycle"

    handlers = entries[("ipc-handlers", "src/main/ipc.ts")]
    assert (handlers["count"], handlers["trigger_kind"]) == (
        4,
        "event",
    )  # one candidate for the file
    bridge = entries[("preload-bridge", "src/preload/index.ts")]
    assert (bridge["name"], bridge["trigger_kind"]) == ("api", "lifecycle")
    assert entries[("ipc-listeners", "src/preload/index.ts")]["trigger_kind"] == "event"
    # test files and bundler output are left out
    assert ("ipc-handlers", "src/main/ipc.test.ts") not in entries
    assert not [key for key in entries if key[1].startswith("dist-electron/")]


def test_electron_channels_pair_across_processes(tmp_path: Path) -> None:
    result = survey_source("app", _tree(tmp_path, ELECTRON))
    channels = _literals(result, "channel")
    assert channels == {
        ("notes:list", "src/main/ipc.ts", "consumer"),
        ("notes:save", "src/main/ipc.ts", "consumer"),
        ("window:minimize", "src/main/ipc.ts", "consumer"),
        ("notes:list", "src/preload/index.ts", "producer"),
        ("notes:save", "src/preload/index.ts", "producer"),
        ("window:minimize", "src/preload/index.ts", "producer"),
        ("update-ready", "src/main/index.ts", "producer"),
        ("update-ready", "src/preload/index.ts", "consumer"),
    }
    via = {
        (x["value"], x["role"]): x["detail"]["via"]
        for x in result["literals"]
        if x["kind"] == "channel"
    }
    assert (
        via[("notes:list", "consumer")] == "handle" and via[("notes:list", "producer")] == "invoke"
    )
    assert (
        via[("window:minimize", "consumer")] == "on"
        and via[("window:minimize", "producer")] == "send"
    )

    assert _literals(result, "electron-bridge") == {("api", "src/preload/index.ts", None)}
    assert _literals(result, "electron-protocol") == {("notes", "src/main/index.ts", None)}
    assert _literals(result, "electron-shortcut") == {
        ("CommandOrControl+Shift+N", "src/main/index.ts", None)
    }
    assert _literals(result, "electron-load-url") == {
        ("http://localhost:5173", "src/main/index.ts", None)
    }


def test_electron_references(tmp_path: Path) -> None:
    result = survey_source("app", _tree(tmp_path, ELECTRON))
    refs = _refs(result)
    main = "src/main/index.ts"
    # the window's own lines: a built `.js` name finds its `.ts` source
    assert refs[(main, "src/preload/index.ts")] == "path"
    assert refs[(main, "src/renderer/index.html")] == "path"
    assert refs[(main, "src/main/indexer.ts")] == "path"
    # the IPC link, by channel name, in both directions
    assert refs[("src/preload/index.ts", "src/main/ipc.ts")] == "name"
    assert (
        refs[(main, "src/preload/index.ts")] == "path"
    )  # path wins over the push on the same pair
    counts = {(r[0], r[1]): r[4] for r in result["references"]}
    assert counts[("src/preload/index.ts", "src/main/ipc.ts")] == 3
    assert counts[(main, "src/preload/index.ts")] == 2  # `preload:` and the `update-ready` push
    assert {d["path"] for d in result["ignored"] if d["rule"] == "electron pack"} == {
        "dist-electron"
    }


def test_electron_written_paths() -> None:
    assert (
        written_path("path.join(__dirname, '..', 'preload', 'index.js'), sandbox: true")
        == "../preload/index.js"
    )
    assert written_path("`file://${__dirname}/index.html`)") == "/index.html"
    assert written_path("'http://localhost:3000')") is None
    assert written_path("`../renderer/${MAIN_WINDOW_VITE_NAME}/index.html`)") is None
    assert written_path("workerPath, { type: 'module' })") is None
    assert written_path("MAIN_WINDOW_PRELOAD_WEBPACK_ENTRY") is None


def test_electron_forge_and_passthrough_bridge(tmp_path: Path) -> None:
    result = survey_source("forge", _tree(tmp_path, {
        "package.json": (
            '{"name": "forge-app", "main": ".vite/build/main.js",\n'
            ' "devDependencies": {"electron": "33.0.0", "@electron-forge/cli": "^7.5.0", "@electron/rebuild": "^3.6.0"}}\n'
        ),
        "forge.config.ts": (
            "export default {\n  makers: [new MakerSquirrel({}), { name: '@electron-forge/maker-deb' }],\n"
            "  publishers: [{ name: '@electron-forge/publisher-github' }],\n"
            "  plugins: [{ name: '@electron-forge/plugin-vite', config: { build: [\n"
            "    { entry: 'src/main.ts', config: 'vite.main.config.ts' },\n"
            "    { entry: 'src/preload.ts', config: 'vite.preload.config.ts' } ] } }]\n}\n"
        ),
        "index.html": '<script type="module" src="/src/renderer.ts"></script>\n',
        "src/main.ts": (
            "import { app, BrowserWindow, ipcMain } from 'electron'\nimport path from 'node:path'\n"
            "app.on('ready', () => {\n  const win = new BrowserWindow({ webPreferences: { preload: path.join(__dirname, 'preload.js') } })\n"
            "  win.loadFile(path.join(__dirname, `../renderer/${MAIN_WINDOW_VITE_NAME}/index.html`))\n"
            "  win.loadFile(path.join(RENDERER_DIST, 'index.html'))\n})\n"
            "ipcMain.handle('save', () => true)\n"
        ),
        "src/preload.ts": (
            "import { contextBridge, ipcRenderer } from 'electron'\n"
            "contextBridge.exposeInMainWorld('bridge', {\n  invoke: (channel: string, ...args: unknown[]) => ipcRenderer.invoke(channel, ...args)\n})\n"
        ),
        "src/renderer.ts": "window.bridge.invoke('save', { id: 1 })\n",
    }))  # fmt: skip
    unit = _units(result, "electron-app")["forge-app"]
    assert unit["tech"] == ["electron", "electron-forge"]
    detail = unit["detail"]
    assert detail["main_source"] == "src/main.ts" and detail["preload"] == ["src/preload.ts"]
    assert detail["renderer"] == ["index.html"]  # found from the package folder
    assert (
        detail["makers"] == ["deb"]
        and detail["publishers"] == ["github"]
        and detail["plugins"] == ["vite"]
    )
    assert detail["native_modules"] is True  # a rebuild step, with no known native dependency named
    refs = _refs(result)
    assert refs[("src/main.ts", "src/preload.ts")] == "path"
    assert refs[("src/main.ts", "index.html")] == "path"
    # a bridge that passes the channel through: the page's call is the producer
    assert ("save", "src/renderer.ts", "producer") in _literals(result, "channel")
    assert refs[("src/renderer.ts", "src/main.ts")] == "name"


# -- Tauri -------------------------------------------------------------------------------------

TAURI = {
    "package.json": (
        '{"name": "notes-ui", "scripts": {"dev": "vite", "tauri": "tauri"},\n'
        ' "dependencies": {"@tauri-apps/api": "^2.0.0"}, "devDependencies": {"@tauri-apps/cli": "^2.0.0"}}\n'
    ),
    "src/App.tsx": (
        "import { invoke } from '@tauri-apps/api/core'\n"
        "import { listen, emit } from '@tauri-apps/api/event'\n\n"
        "export async function load() {\n"
        "  const notes = await invoke<string[]>('list_notes')\n"
        "  await invoke('save_note', { text: 'hi' })\n"
        "  await invoke('plugin:fs|read_file', { path: 'a' })\n"
        "  await listen<number>('sync-progress', (e) => console.log(e.payload))\n"
        "  await emit('cancel-sync')\n"
        "  return notes\n}\n"
    ),
    "src/widgets/Button.vue": "<script setup>\nconst emit = defineEmits(['press'])\nemit('press')\n</script>\n",
    "src-tauri/Cargo.toml": (
        '[package]\nname = "notes"\nversion = "0.1.0"\nedition = "2021"\n\n[lib]\nname = "notes_lib"\n'
        'crate-type = ["staticlib", "cdylib", "rlib"]\n\n[build-dependencies]\ntauri-build = "2"\n\n'
        '[dependencies]\ntauri = "2"\ntauri-plugin-fs = "2"\nserde = "1"\n'
    ),
    "src-tauri/build.rs": "fn main() {\n    tauri_build::build()\n}\n",
    "src-tauri/tauri.conf.json": (
        '{\n  "$schema": "https://schema.tauri.app/config/2",\n  "productName": "Notes",\n  "version": "0.1.0",\n'
        '  "identifier": "com.example.notes",\n  "build": {\n    "beforeDevCommand": "npm run dev",\n'
        '    "devUrl": "http://localhost:1420",\n    "beforeBuildCommand": "npm run build",\n'
        '    "frontendDist": "../dist"\n  },\n'
        '  "app": {\n    "windows": [{ "label": "main", "title": "Notes" }, { "label": "settings", "url": "settings.html" }],\n'
        '    "security": { "csp": null }\n  },\n'
        '  "bundle": { "active": true, "externalBin": ["binaries/sync-daemon"] },\n'
        '  "plugins": { "updater": { "endpoints": [] } }\n}\n'
    ),
    "src-tauri/tauri.linux.conf.json": '{ "bundle": { "targets": ["deb"] } }\n',
    "src-tauri/capabilities/default.json": (
        '{\n  "identifier": "default",\n  "windows": ["main"],\n  "permissions": [\n    "core:default",\n'
        '    { "identifier": "fs:allow-read-file", "allow": [{ "path": "$APPDATA/*" }] }\n  ]\n}\n'
    ),
    "src-tauri/gen/schemas/desktop-schema.json": "{}\n",
    "src-tauri/gen/android/app/build.gradle.kts": "plugins { }\n",
    "src-tauri/src/main.rs": "fn main() {\n    notes_lib::run()\n}\n",
    "src-tauri/src/lib.rs": (
        "mod commands;\n\nuse tauri::{Emitter, Listener, Manager};\n\n"
        "#[cfg_attr(mobile, tauri::mobile_entry_point)]\npub fn run() {\n"
        "    tauri::Builder::default()\n"
        "        .plugin(tauri_plugin_fs::init())\n"
        "        .setup(|app| {\n"
        '            let window = app.get_webview_window("main").unwrap();\n'
        '            app.listen("cancel-sync", |_event| {});\n'
        '            app.emit("sync-progress", 10).unwrap();\n'
        '            app.emit_to("settings", "theme-changed", "dark").unwrap();\n'
        "            Ok(())\n        })\n"
        "        .invoke_handler(tauri::generate_handler![\n"
        "            commands::list_notes,\n            commands::save_note, // writes to disk\n        ])\n"
        "        .run(tauri::generate_context!())\n"
        '        .expect("error while running tauri application");\n}\n'
    ),
    "src-tauri/src/commands.rs": (
        "#[tauri::command]\npub fn list_notes() -> Vec<String> {\n    vec![]\n}\n\n"
        '#[tauri::command(rename_all = "snake_case")]\n#[allow(unused)]\npub async fn save_note(text: String) -> Result<(), String> {\n    Ok(())\n}\n\n'
        "#[tauri::command]\nfn forgotten() {}\n\nfn helper() {}\n"
    ),
}


def test_tauri_is_present_by_its_config(tmp_path: Path) -> None:
    pack = ecosystems()["tauri"]
    assert pack.requires == ["rust", "node"]
    here = {p.name for p in present(["src-tauri/tauri.conf.json", "src-tauri/Cargo.toml"])}
    assert {"tauri", "rust", "node"} <= here
    assert "tauri" in {p.name for p in present(["app/src-tauri/Tauri.toml"])}
    # a Rust crate with a web frontend beside it is not a Tauri app
    plain = {p.name for p in present(["Cargo.toml", "src/main.rs", "package.json", "conf.json"])}
    assert "tauri" not in plain
    result = survey_source("plain", _tree(tmp_path, {
        "Cargo.toml": '[package]\nname = "svc"\nversion = "0.1.0"\n',
        "src/main.rs": '#[command]\nfn x() {}\nfn main() { bus.emit("tick", 1); }\n',
        "web/app.js": "invoke('do_it')\n",
    }))  # fmt: skip
    assert "tauri" not in _names(result)
    assert not _literals(result, "channel")


def test_tauri_unit_and_processes(tmp_path: Path) -> None:
    result = survey_source("app", _tree(tmp_path, TAURI))
    assert {"tauri", "rust", "node"} <= _names(result)
    unit = _units(result, "tauri-app")["Notes"]
    assert unit["path"] == "src-tauri" and unit["manifest"] == "src-tauri/tauri.conf.json"
    assert unit["tech"] == ["tauri", "rust", "mobile"]
    assert unit["detail"] == {
        "tauri": 2,
        "identifier": "com.example.notes",
        "frontend_dist": "../dist",
        "dev_url": "http://localhost:1420",
        "before_dev_command": "npm run dev",
        "before_build_command": "npm run build",
        "frontend_package": ".",
        "windows": ["main", "settings"],
        "plugins": ["fs", "updater"],
        "sidecars": ["binaries/sync-daemon"],
        "capabilities": ["src-tauri/capabilities/default.json"],
        "mobile": ["android"],
        "platform_configs": ["src-tauri/tauri.linux.conf.json"],
        "unregistered": ["forgotten"],
        "commands": 3,
    }
    # the crate and the frontend package keep their own units: one app, three rows
    assert {u["kind"] for u in result["units"]} >= {"tauri-app", "node-package"}

    processes = _processes(result)
    assert set(processes) == {"Notes:core", "Notes:webview", "Notes:sync-daemon"}
    core = processes["Notes:core"]
    assert (core["path"], core["line"], core["detail"]["role"]) == (
        "src-tauri/src/lib.rs",
        7,
        "core",
    )
    webview = processes["Notes:webview"]
    assert webview["path"] == "src-tauri/tauri.conf.json"
    assert webview["detail"]["windows"] == ["main", "settings"]
    assert webview["detail"]["dev_url"] == "http://localhost:1420"
    assert processes["Notes:sync-daemon"]["detail"] == {
        "shell": "tauri", "app": "Notes", "role": "sidecar", "binary": "binaries/sync-daemon",
    }  # fmt: skip
    assert {d["path"] for d in result["ignored"] if d["rule"] == "tauri pack"} == {
        "**/src-tauri/gen/schemas"
    }


def test_tauri_entries(tmp_path: Path) -> None:
    entries = _entries(survey_source("app", _tree(tmp_path, TAURI)))
    lib = "src-tauri/src/lib.rs"
    assert (
        entries[("desktop-app", lib)]["line"],
        entries[("desktop-app", lib)]["trigger_kind"],
    ) == (7, "lifecycle")
    assert entries[("mobile-entry", lib)]["trigger_kind"] == "lifecycle"
    assert entries[("ipc-handlers", lib)]["count"] == 1  # the registration
    commands = entries[("ipc-handlers", "src-tauri/src/commands.rs")]
    assert (commands["count"], commands["trigger_kind"]) == (
        3,
        "event",
    )  # one candidate, three commands
    assert entries[("ipc-listeners", lib)]["trigger_kind"] == "event"
    assert entries[("ipc-listeners", "src/App.tsx")]["trigger_kind"] == "event"
    assert ("program", "src-tauri/src/main.rs") in entries  # the rust pack's, not repeated here
    assert len([key for key in entries if key[0] == "desktop-app"]) == 1


def test_tauri_commands_and_events_pair(tmp_path: Path) -> None:
    result = survey_source("app", _tree(tmp_path, TAURI))
    commands, lib, ui = "src-tauri/src/commands.rs", "src-tauri/src/lib.rs", "src/App.tsx"
    assert _literals(result, "channel") == {
        ("list_notes", commands, "consumer"),
        ("save_note", commands, "consumer"),
        ("forgotten", commands, "consumer"),
        ("list_notes", ui, "producer"),
        ("save_note", ui, "producer"),
        ("plugin:fs|read_file", ui, "producer"),
        ("sync-progress", lib, "producer"),
        ("sync-progress", ui, "consumer"),
        ("cancel-sync", ui, "producer"),
        ("cancel-sync", lib, "consumer"),
        ("theme-changed", lib, "producer"),
    }  # fmt: skip  (the Vue component's own `emit('press')` is not a Tauri event)
    via = {
        (x["value"], x["path"]): x["detail"].get("via")
        for x in result["literals"]
        if x["kind"] == "channel"
    }
    assert via[("save_note", commands)] == "command" and via[("save_note", ui)] == "invoke"
    assert via[("theme-changed", lib)] == "emit_to" and via[("sync-progress", ui)] == "listen"

    conf, capability = "src-tauri/tauri.conf.json", "src-tauri/capabilities/default.json"
    assert _literals(result, "tauri-window") == {
        ("main", conf, None), ("settings", conf, None), ("main", capability, None), ("main", lib, None),
    }  # fmt: skip
    assert _literals(result, "tauri-permission") == {
        ("core:default", capability, None), ("fs:allow-read-file", capability, None),
    }  # fmt: skip
    assert _literals(result, "port") == {("1420", conf, None)}


def test_tauri_references(tmp_path: Path) -> None:
    files = dict(TAURI)
    files["src-tauri/tauri.conf.json"] = files["src-tauri/tauri.conf.json"].replace(
        "../dist", "../static"
    )
    files["static/index.html"] = "<!doctype html>\n"
    result = survey_source("app", _tree(tmp_path, files))
    refs = _refs(result)
    counts = {(r[0], r[1]): r[4] for r in result["references"]}
    # invoke('list_notes') and invoke('save_note') point at the file that defines the commands
    assert refs[("src/App.tsx", "src-tauri/src/commands.rs")] == "name"
    assert counts[("src/App.tsx", "src-tauri/src/commands.rs")] == 2
    assert (
        refs[("src-tauri/src/lib.rs", "src-tauri/tauri.conf.json")] == "path"
    )  # generate_context!
    assert (
        refs[("src-tauri/tauri.conf.json", "static/index.html")] == "path"
    )  # frontendDist in the tree
    assert (
        refs[("src-tauri/src/lib.rs", "src-tauri/src/commands.rs")] == "path"
    )  # the rust pack's `mod`


def test_tauri_helpers_and_v1_config(tmp_path: Path) -> None:
    lines = [
        "#[tauri::command]",
        "#[specta::specta]",
        "pub(crate) async fn a() {}",
        "#[command]",
        "struct X;",
        "fn b() {}",
    ]
    assert commands_in(lines) == [("a", 3)]
    assert registered_in("generate_handler![a, cmd::b,\n  // old\n  x::y::c,\n]") == {"a", "b", "c"}
    toml = parse(
        "Tauri.toml",
        'product-name = "T"\n[build]\nfrontend-dist = "../web"\ndev-url = "http://localhost:3000"\n',
    )
    assert toml == {
        "productName": "T",
        "build": {"frontendDist": "../web", "devUrl": "http://localhost:3000"},
    }
    assert parse(
        "tauri.conf.json", '{\n  // comment\n  "a": "http://x", /* b */ "c": [1,],\n}'
    ) == {"a": "http://x", "c": [1]}

    result = survey_source("old", _tree(tmp_path, {
        "ui/package.json": '{"name": "ui"}\n',
        "ui/src-tauri/Cargo.toml": '[package]\nname = "old"\nversion = "0.1.0"\n\n[dependencies]\ntauri = "1"\n',
        "ui/src-tauri/tauri.conf.json": (
            '{\n  "build": { "distDir": "../build", "devPath": "http://localhost:3000" },\n'
            '  "package": { "productName": "Old" },\n'
            '  "tauri": {\n    "allowlist": { "all": false, "shell": { "open": true } },\n'
            '    "bundle": { "identifier": "com.example.old" },\n    "windows": [{ "title": "Old" }]\n  }\n}\n'
        ),
        "ui/src-tauri/src/main.rs": (
            "#[tauri::command]\nfn greet() {}\n\nfn main() {\n    tauri::Builder::default()\n"
            "        .invoke_handler(tauri::generate_handler![greet])\n"
            '        .run(tauri::generate_context!())\n        .expect("failed");\n}\n'
        ),
        "ui/src/main.js": "const { invoke } = window.__TAURI__.tauri\nwindow.__TAURI__.invoke('greet')\n",
    }))  # fmt: skip
    unit = _units(result, "tauri-app")["Old"]
    assert unit["path"] == "ui/src-tauri" and unit["tech"] == ["tauri", "rust"]
    assert unit["detail"] == {
        "tauri": 1, "identifier": "com.example.old", "frontend_dist": "../build",
        "dev_url": "http://localhost:3000", "frontend_package": "ui", "windows": ["main"],
        "allowlist": ["shell"], "commands": 1,
    }  # fmt: skip
    assert _refs(result)[("ui/src/main.js", "ui/src-tauri/src/main.rs")] == "name"
    assert _processes(result)["Old:core"]["line"] == 5


# -- Wails and Neutralino ----------------------------------------------------------------------


def test_wails(tmp_path: Path) -> None:
    assert "wails" not in {p.name for p in present(["go.mod", "main.go", "frontend/package.json"])}
    result = survey_source("app", _tree(tmp_path, {
        "wails.json": '{\n  "name": "clock",\n  "outputfilename": "clock",\n  "frontend:install": "npm install",\n  "frontend:build": "npm run build"\n}\n',
        "go.mod": "module example.com/clock\n\ngo 1.22\n\nrequire github.com/wailsapp/wails/v2 v2.9.0\n",
        "main.go": (
            'package main\n\nimport (\n\t"embed"\n\n\t"github.com/wailsapp/wails/v2"\n\t"github.com/wailsapp/wails/v2/pkg/options"\n)\n\n'
            "//go:embed all:frontend/dist\nvar assets embed.FS\n\n"
            "func main() {\n\tapp := NewApp()\n\terr := wails.Run(&options.App{\n\t\tTitle: \"clock\",\n"
            "\t\tOnStartup: app.startup,\n\t\tBind: []interface{}{\n\t\t\tapp,\n\t\t},\n\t})\n\t_ = err\n}\n"
        ),
        "app.go": (
            'package main\n\nimport (\n\t"context"\n\n\t"github.com/wailsapp/wails/v2/pkg/runtime"\n)\n\n'
            "type App struct {\n\tctx context.Context\n}\n\n"
            "func (a *App) Greet(name string) string {\n\truntime.EventsEmit(a.ctx, \"tick\", 1)\n"
            "\truntime.EventsOn(a.ctx, \"reset\", func(_ ...interface{}) {})\n\treturn name\n}\n"
        ),
        "frontend/package.json": '{"name": "frontend"}\n',
        "frontend/src/main.js": (
            "import { Greet } from '../wailsjs/go/main/App'\nimport { EventsOn, EventsEmit } from '../wailsjs/runtime/runtime'\n"
            "Greet('x')\nEventsOn('tick', () => {})\nEventsEmit('reset')\n"
        ),
        "frontend/wailsjs/go/main/App.js": "export function Greet(arg1) { return window['go']['main']['App']['Greet'](arg1) }\n",
        "frontend/wailsjs/runtime/runtime.js": "export function EventsOn() {}\n",
    }))  # fmt: skip
    assert {"wails", "go", "node"} <= _names(result)
    unit = _units(result, "wails-app")["clock"]
    assert (
        unit["path"] == "." and unit["manifest"] == "wails.json" and unit["tech"] == ["wails", "go"]
    )
    assert unit["detail"] == {
        "output": "clock", "frontend_install": "npm install", "frontend_build": "npm run build",
        "frontend_dir": "frontend",
    }  # fmt: skip
    entries = _entries(result)
    assert entries[("desktop-app", "main.go")]["trigger_kind"] == "lifecycle"
    assert entries[("ipc-handlers", "main.go")]["trigger_kind"] == "event"
    assert _literals(result, "channel") == {
        ("tick", "app.go", "producer"), ("reset", "app.go", "consumer"),
        ("tick", "frontend/src/main.js", "consumer"), ("reset", "frontend/src/main.js", "producer"),
    }  # fmt: skip
    # the generated binding is ignored, and the import that names it points at the Go struct
    assert {d["path"] for d in result["ignored"] if d["rule"] == "wails pack"} == {"wailsjs"}
    assert _refs(result)[("frontend/src/main.js", "app.go")] == "name"
    processes = _processes(result)
    assert (processes["clock:backend"]["path"], processes["clock:backend"]["line"]) == (
        "main.go",
        15,
    )
    assert processes["clock:webview"]["detail"]["frontend_dir"] == "frontend"


def test_neutralino(tmp_path: Path) -> None:
    assert "neutralino" not in {p.name for p in present(["package.json", "resources/js/main.js"])}
    result = survey_source("app", _tree(tmp_path, {
        "neutralino.config.json": (
            '{\n  "applicationId": "js.example.notes",\n  "defaultMode": "window",\n  "port": 8123,\n'
            '  "documentRoot": "/resources/",\n  "url": "/",\n  "nativeAllowList": ["app.*", "os.*"],\n'
            '  "extensions": [{ "id": "js.example.sync", "command": "node ${NL_PATH}/extensions/sync/main.js" }],\n'
            '  "cli": { "binaryName": "notes", "resourcesPath": "/resources/", "clientLibrary": "/resources/js/neutralino.js" }\n}\n'
        ),
        "resources/index.html": '<script src="js/neutralino.js"></script>\n<script src="js/main.js"></script>\n',
        "resources/js/neutralino.js": "var Neutralino = {}\n",
        "resources/js/main.js": (
            "Neutralino.init()\nNeutralino.events.on('windowClose', () => Neutralino.app.exit())\n"
            "Neutralino.events.on('syncDone', () => {})\nNeutralino.events.broadcast('themeChanged', 'dark')\n"
            "Neutralino.extensions.dispatch('js.example.sync', 'startSync', {})\n"
        ),
        "extensions/sync/main.js": "console.log('sync')\n",
    }))  # fmt: skip
    assert "neutralino" in _names(result)
    unit = _units(result, "neutralino-app")["notes"]
    assert unit["path"] == "." and unit["manifest"] == "neutralino.config.json"
    assert unit["detail"] == {
        "application_id": "js.example.notes", "mode": "window", "url": "/", "document_root": "/resources/",
        "native_allow_list": ["app.*", "os.*"], "extensions": ["js.example.sync"],
    }  # fmt: skip
    entries = _entries(result)
    main = "resources/js/main.js"
    assert entries[("desktop-app", main)]["trigger_kind"] == "lifecycle"
    assert (
        entries[("ipc-listeners", main)]["count"],
        entries[("ipc-listeners", main)]["trigger_kind"],
    ) == (2, "event")
    assert _literals(result, "channel") == {
        ("windowClose", main, "consumer"), ("syncDone", main, "consumer"),
        ("themeChanged", main, "producer"), ("startSync", main, "producer"),
    }  # fmt: skip
    sent = next(x for x in result["literals"] if x["value"] == "startSync")
    assert sent["detail"] == {"via": "dispatch", "extension": "js.example.sync"}
    assert _literals(result, "port") == {("8123", "neutralino.config.json", None)}
    assert _refs(result)[("neutralino.config.json", "resources/index.html")] == "path"
    assert {d["path"] for d in result["ignored"] if d["rule"] == "neutralino pack"} == {
        "neutralino.js"
    }
    processes = _processes(result)
    assert set(processes) == {"notes:webview", "notes:js.example.sync"}
    assert processes["notes:js.example.sync"]["detail"]["role"] == "extension"
