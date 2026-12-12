"""Electron: which files are which process, what the manifest and packaging configs declare.

An Electron app is several programs in one package. The main process is a Node program
named by ``package.json`` ``main`` (usually a build output). Each window runs a preload
script and a page, in a renderer process. Nothing in the file names says which is which,
so the roles are read from what the code proves: ``app.whenReady`` and ``ipcMain`` are
only reachable in the main process, ``contextBridge`` only in a preload.

The table rows (entries, channel literals) are in ``pack.toml``. Here: the ``electron-app``
unit, one ``process`` runtime row per role, and the resolvers behind the reference rows.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from typing import Any

from ...refs import RefIndex
from ...survey import Findings, Runtime, SourceFiles, Unit
from .. import resolver
from ..shared.js_paths import resolve_relative as _node_relative

CODE = (".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts", ".vue", ".svelte")
_NOT_PROGRAM = re.compile(r"\.d\.[cm]?ts$|\.(?:test|spec)\.\w+$|(?:^|/)__(?:tests|mocks)__/")
_SECTIONS = ("dependencies", "devDependencies", "optionalDependencies")

#: Tools that bundle or package the app. Their presence goes in the unit's ``tech``.
TOOLING = {
    "electron-vite": "electron-vite", "vite-plugin-electron": "vite-plugin-electron",
    "@electron-forge/cli": "electron-forge", "electron-builder": "electron-builder",
    "electron-packager": "electron-packager", "@electron/packager": "electron-packager",
    "electron-updater": "electron-updater",
}  # fmt: skip
#: Dependencies compiled against Electron's Node ABI: a second build step and a common trap.
NATIVE = (
    "better-sqlite3", "sqlite3", "node-pty", "serialport", "keytar", "robotjs", "sharp",
    "node-hid", "usb", "ffi-napi", "node-addon-api", "bindings", "nan",
)  # fmt: skip
_REBUILD = ("electron-rebuild", "@electron/rebuild")

_Q = "['\"`]"
_READY = re.compile(rf"\bapp\.whenReady\(\)|\bapp\.(?:on|once)\(\s*{_Q}ready{_Q}")
_MAIN = re.compile(r"\bipcMain\.\w+\(|\bnew BrowserWindow\(")
_PRELOAD = re.compile(r"\bcontextBridge\.exposeInMainWorld\(")
_WINDOW = re.compile(r"\bpreload\s*:\s*(.+)|\.loadFile\((.+)|\.loadURL\((.+)")
_UTILITY = re.compile(r"\butilityProcess\.fork\((.+)")
_HANDLE = re.compile(rf"\bipcMain\.(?:handle|handleOnce|on|once)\(\s*{_Q}([^'\"`$]+){_Q}")
_LISTEN = re.compile(rf"\bipcRenderer\.(?:on|once)\(\s*{_Q}([^'\"`$]+){_Q}")
_STRING = re.compile(rf"{_Q}([^'\"`]*){_Q}")
_BUILDER = re.compile(r"electron-builder\.(?:ya?ml|json5?|toml|[cm]?js|ts)")
_FORGE = re.compile(r"forge\.config\.(?:[cm]?js|ts)")
_EVITE = re.compile(r"electron\.vite\.config\.(?:[cm]?js|[cm]?ts)")
#: Entry files a forge.config names: vite `entry: 'src/main.ts'`, webpack `html:` / `js:`.
_FORGE_ENTRY = re.compile(rf"\b(?:entry|html|js)\s*:\s*{_Q}([^'\"`]+){_Q}")
_FORGE_PART = re.compile(r"@electron-forge/(maker|publisher|plugin)-([\w-]+)")
_YAML_KEY = re.compile(r"""^(appId|productName)\s*:\s*['"]?([^'"#\n]+?)['"]?\s*(?:#.*)?$""")
_PROVIDER = re.compile(r"""\bprovider['"]?\s*:\s*['"]?([\w-]+)""")


def resolve_relative(index: RefIndex, origin: str, target: str) -> str | None:
    """The node pack's rules for ``./x`` (an extension, an index file), as one path."""
    hit = _node_relative(index, origin, target)
    return hit if isinstance(hit, str) else None


def _folder(path: str) -> str:
    return path.rpartition("/")[0]


def _join(*parts: str) -> str:
    return "/".join(p for p in parts if p)


def _under(folder: str, path: str) -> bool:
    return not folder or path.startswith(folder + "/")


def _line(lines: list[str], pattern: re.Pattern[str]) -> int | None:
    return next((n for n, text in enumerate(lines, 1) if pattern.search(text)), None)


@dataclass
class App:
    """One package that depends on ``electron``, and the files under it by proven role."""

    name: str
    folder: str  # "" is the source root
    manifest: str
    data: dict[str, Any]
    deps: set[str]
    files: list[str] = field(default_factory=list)
    #: role -> files, in path order. ``main``, ``preload``, ``renderer``, ``utility``.
    roles: dict[str, list[str]] = field(default_factory=dict)
    #: role -> (path, line) of the line that proves the first file of that role.
    proof: dict[str, tuple[str, int | None]] = field(default_factory=dict)

    def add(self, role: str, path: str, line: int | None = None) -> None:
        members = self.roles.setdefault(role, [])
        if path not in members:
            members.append(path)
        self.proof.setdefault(role, (path, line))


def _manifest(files: SourceFiles, path: str) -> App | None:
    try:
        data = json.loads(files.text(path) or "")
    except json.JSONDecodeError:
        return None
    if not isinstance(data, dict):
        return None
    deps = {dep for key in _SECTIONS if isinstance(data.get(key), dict) for dep in data[key]}
    if "electron" not in deps:
        return None
    folder = _folder(path)
    name = data.get("name") if isinstance(data.get("name"), str) and data.get("name") else None
    return App(name or folder.rsplit("/", 1)[-1] or files.root.name, folder, path, data, deps)


def apps(files: SourceFiles) -> list[App]:
    """Every Electron app of a source, each owning the files no deeper app owns."""
    found = [a for a in (_manifest(files, p) for p in files.named("package.json")) if a]
    folders = sorted((a.folder for a in found), key=len, reverse=True)
    by_folder = {a.folder: a for a in found}
    for path in files.files:
        owner = next((f for f in folders if _under(f, path)), None)
        if owner is not None:
            by_folder[owner].files.append(path)
    return found


# -- paths written in window options ---------------------------------------------------------


def _package_root(index: RefIndex, origin: str) -> str:
    """The folder of the nearest ``package.json`` at or above a file."""
    folder = _folder(origin)
    while folder and not index.exists(_join(folder, "package.json")):
        folder = _folder(folder)
    return folder


def written_path(argument: str) -> str | None:
    """The file path an argument spells out, pieces joined: ``join(__dirname, '..', 'a.js')``.

    None for a URL, and for a template with a placeholder other than ``__dirname``.
    """
    pieces = _STRING.findall(argument.split(")", 1)[0])
    pieces = [re.sub(r"^file://|\$\{__dirname\}", "", piece) for piece in pieces]
    pieces = [piece.strip("/") if i else piece.rstrip("/") for i, piece in enumerate(pieces)]
    path = "/".join(piece for piece in pieces if piece)
    if not path or "://" in path or "${" in path or path.startswith("//"):
        return None
    # A lone word (`{ type: 'module' }` after a variable) is an option, not a file.
    return path if "/" in path or "." in path.rsplit("/", 1)[-1] else None


def _resolve_file(index: RefIndex, origin: str, argument: str) -> str | None:
    """A written path as a source file: seen from the citing file, then from its package.

    The main process is usually compiled to another folder with the same layout, so
    ``../preload/index.js`` from ``src/main/index.ts`` is ``src/preload/index.ts``. Where the
    layout differs (``loadFile(join(DIST, 'index.html'))``) the package folder and its
    ``src`` are tried with the leading ``../`` removed.
    """
    path = written_path(argument)
    if path is None:
        return None
    local = path if path.startswith(".") else f"./{path.lstrip('/')}"
    hit = resolve_relative(index, origin, local)
    if hit:
        return hit
    bare = re.sub(r"^(?:\.{1,2}/)+", "", local)
    root = _package_root(index, origin)
    for base in (root, _join(root, "src")):
        hit = resolve_relative(index, _join(base, "_"), f"./{bare}")
        if hit:
            return hit
    return None


@resolver("electron-file")
def electron_file(index: RefIndex, origin: str, target: str) -> str | None:
    """``preload:``, ``loadFile(``, ``utilityProcess.fork(``: the file the argument names."""
    return _resolve_file(index, origin, target)


# -- channels ----------------------------------------------------------------------------------


def _channels(index: RefIndex) -> tuple[dict[str, list[str]], dict[str, list[str]]]:
    """``{channel: files that handle it in main}`` and ``{channel: files that listen for it}``."""
    if "electron-channels" not in index.cache:
        handled: dict[str, list[str]] = {}
        heard: dict[str, list[str]] = {}
        for path in index.files.with_suffix(*CODE):
            for line in index.files.lines(path):
                for pattern, table in ((_HANDLE, handled), (_LISTEN, heard)):
                    for match in pattern.finditer(line):
                        if path not in table.setdefault(match.group(1), []):
                            table[match.group(1)].append(path)
        index.cache["electron-channels"] = (handled, heard)
    return index.cache["electron-channels"]


@resolver("electron-ipc-main")
def ipc_main(index: RefIndex, origin: str, target: str) -> list[str]:
    """A channel invoked or sent from a window: the main-process files that handle it."""
    return _channels(index)[0].get(target, [])


@resolver("electron-ipc-renderer")
def ipc_renderer(index: RefIndex, origin: str, target: str) -> list[str]:
    """A channel the main process pushes on: the preload or renderer files that listen."""
    return _channels(index)[1].get(target, [])


# -- roles -----------------------------------------------------------------------------------


def _roles(app: App, files: SourceFiles, index: RefIndex) -> None:
    """Sort the app's code by what it proves. A file with no proof gets no role."""
    code = [p for p in app.files if p.lower().endswith(CODE) and not _NOT_PROGRAM.search(p)]
    ready = [(p, _line(files.lines(p), _READY)) for p in code]
    for path, line in ready:  # the file that waits for `ready` leads the main process
        if line:
            app.add("main", path, line)
    for path in code:
        lines = files.lines(path)
        if _line(lines, _PRELOAD):
            app.add("preload", path, _line(lines, _PRELOAD))
        elif _line(lines, _MAIN):
            app.add("main", path, _line(lines, _MAIN))
    for path in list(app.roles.get("main", [])):
        for number, line in enumerate(files.lines(path), start=1):
            window, utility = _WINDOW.search(line), _UTILITY.search(line)
            if utility:
                target = _resolve_file(index, path, utility.group(1))
                if target:
                    app.add("utility", target, number)
            if not window:
                continue
            target = _resolve_file(index, path, window.group(window.lastindex or 0))
            if target and target.lower().endswith((".html", ".htm")):
                app.add("renderer", target, number)
            elif target and window.group(1):
                app.add("preload", target, number)


def _declared(app: App, files: SourceFiles, index: RefIndex, configs: dict[str, list[str]]) -> None:
    """Roles a config names when the code does not: electron-vite's layout, forge's entries."""
    if configs["electron-vite"]:
        for role, stem in (("main", "src/main/index"), ("preload", "src/preload/index")):
            hit = resolve_relative(index, _join(app.folder, "_"), f"./{stem}")
            if hit and not app.roles.get(role):
                app.add(role, hit)
        page = _join(app.folder, "src/renderer/index.html")
        if index.exists(page):
            app.add("renderer", page)
    for config in configs["electron-forge"]:
        for number, line in enumerate(files.lines(config), start=1):
            for match in _FORGE_ENTRY.finditer(line):
                hit = resolve_relative(index, config, f"./{match.group(1).removeprefix('./')}")
                if hit and hit.lower().endswith((".html", ".htm")):
                    app.add("renderer", hit, number)


# -- packaging -------------------------------------------------------------------------------


def _configs(app: App) -> dict[str, list[str]]:
    """The bundler and packager config files that sit in the app's own folder tree."""
    out: dict[str, list[str]] = {"electron-builder": [], "electron-forge": [], "electron-vite": []}
    for path in app.files:
        base = path.rsplit("/", 1)[-1].lower()
        for tool, pattern in (("electron-builder", _BUILDER), ("electron-forge", _FORGE), ("electron-vite", _EVITE)):  # fmt: skip
            if pattern.fullmatch(base):
                out[tool].append(path)
    return out


def _builder(app: App, files: SourceFiles, configs: list[str]) -> dict[str, Any]:
    """``appId``, ``productName`` and publish providers from electron-builder's settings."""
    out: dict[str, Any] = {}
    inline = app.data.get("build")
    texts = [json.dumps(inline, indent=0)] if isinstance(inline, dict) else []
    if isinstance(inline, dict):
        out.update(
            {k: inline[k] for k in ("appId", "productName") if isinstance(inline.get(k), str)}
        )
    for config in configs:
        text = files.text(config) or ""
        texts.append(text)
        if config.lower().endswith((".json", ".json5")):
            try:
                data = json.loads(text)
            except json.JSONDecodeError:
                data = {}
            pairs = (
                [(k, data.get(k)) for k in ("appId", "productName")]
                if isinstance(data, dict)
                else []
            )
        else:
            pairs = [m.groups() for m in map(_YAML_KEY.match, text.splitlines()) if m]
        out.update({k: v for k, v in pairs if isinstance(v, str) and v})
    providers = sorted({p for text in texts for p in _PROVIDER.findall(text)})
    if providers:
        out["publish"] = providers
    return out


def _forge(app: App, files: SourceFiles, configs: list[str]) -> dict[str, Any]:
    """Makers, publishers and plugins an electron-forge config names."""
    inline = app.data.get("config")
    forge = inline.get("forge") if isinstance(inline, dict) else None
    texts = [files.text(c) or "" for c in configs] + ([json.dumps(forge)] if forge else [])
    parts: dict[str, set[str]] = {}
    for text in texts:
        for kind, name in _FORGE_PART.findall(text):
            parts.setdefault(f"{kind}s", set()).add(name)
    return {kind: sorted(names) for kind, names in sorted(parts.items())}


def _detail(app: App, files: SourceFiles, index: RefIndex, configs: dict[str, list[str]]) -> dict[str, Any]:  # fmt: skip
    detail: dict[str, Any] = {}
    main = app.data.get("main")
    if isinstance(main, str) and main:
        detail["main"] = main  # as declared: usually a build output that is not in the tree
        source = resolve_relative(index, _join(app.folder, "_"), f"./{main.removeprefix('./')}")
        leaders = app.roles.get("main", [])
        if source or leaders:
            detail["main_source"] = source or leaders[0]
    for role in ("preload", "renderer", "utility"):
        if app.roles.get(role):
            detail[role] = app.roles[role]
    packaging = sorted(path for paths in configs.values() for path in paths)
    if packaging:
        detail["packaging"] = packaging
    detail.update(_builder(app, files, configs["electron-builder"]))
    detail.update(_forge(app, files, configs["electron-forge"]))
    native = sorted(app.deps & set(NATIVE))
    if native or app.deps & set(_REBUILD):
        detail["native_modules"] = native or True
    return detail


def _processes(app: App) -> list[Runtime]:
    """One runtime row per process kind the code proves: they are separate OS processes."""
    out: list[Runtime] = []
    for role in ("main", "preload", "renderer", "utility"):
        members = app.roles.get(role)
        if not members:
            continue
        path, line = app.proof[role]
        detail = {"shell": "electron", "role": role, "app": app.name, "files": members[:12]}
        out.append(Runtime("process", f"{app.name}:{role}", path, line, detail))
    return out


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    index = RefIndex(files)
    for app in apps(files):
        configs = _configs(app)
        _roles(app, files, index)
        _declared(app, files, index, configs)
        tech = ["electron"] + sorted({TOOLING[d] for d in app.deps if d in TOOLING})
        detail = _detail(app, files, index, configs)
        found.units.append(
            Unit("electron-app", app.name, app.folder or ".", app.manifest, tech, detail)
        )
        found.runtime += _processes(app)
    return found
