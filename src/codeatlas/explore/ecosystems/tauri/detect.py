"""Tauri: what ``tauri.conf.json`` declares, the command names, and the JS side's events.

A Tauri app is a Rust program (the core) that opens a system webview and serves it a web
frontend. The two halves share nothing but names: a command name passed to ``invoke``, an
event name passed to ``emit`` and ``listen``. The config file says where the frontend is,
which windows open, and which capability files grant the frontend its permissions.

Handles Tauri 2 (``app``, ``frontendDist``, ``devUrl``, capabilities) and Tauri 1
(``tauri``, ``distDir``, ``devPath``, allowlist). ``Tauri.toml`` is read with kebab-case
keys folded to the JSON names.
"""

from __future__ import annotations

import json
import re
import tomllib
from typing import Any

from ...refs import RefIndex
from ...survey import EntryPoint, Findings, Literal, Runtime, SourceFiles, Unit
from .. import resolver

CONFIGS = ("tauri.conf.json", "tauri.conf.json5", "tauri.toml")
JS = (".ts", ".tsx", ".js", ".jsx", ".mjs", ".vue", ".svelte", ".astro")
_NOT_PROGRAM = re.compile(r"\.d\.[cm]?ts$|\.(?:test|spec)\.\w+$|(?:^|/)__(?:tests|mocks)__/")
_JSONC = re.compile(r'"(?:\\.|[^"\\])*"|//[^\n]*|/\*.*?\*/', re.S)

_COMMAND = re.compile(r"^\s*#\[(?:tauri::)?command\b")
_FN = re.compile(r"^\s*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?fn\s+(\w+)")
_HANDLER = re.compile(r"\bgenerate_handler!\s*\[(.*?)\]", re.S)
_BUILDER = re.compile(r"\btauri::Builder::(?:default|new)\(\)")
_MOBILE = re.compile(r"\btauri::mobile_entry_point\b")
#: A file may call bare `listen(` / `emit(` as Tauri's only if it imports the event or window API.
_API = re.compile(
    r"""['"]@tauri-apps/api(?:/(?:event|window|webviewWindow|webview))?['"]|__TAURI__"""
)
_Q = "['\"`]"
_EVENT = re.compile(rf"(?<![\w$])(emit|listen|once)(?:<[^<>()]*>)?\(\s*{_Q}([^'\"`$]+){_Q}")
_EVENT_TO = re.compile(rf"(?<![\w$])(emitTo)\(\s*[^,]+,\s*{_Q}([^'\"`$]+){_Q}")
_LISTEN = re.compile(r"(?<![\w$])(?:listen|once)(?:<[^<>()]*>)?\(")
_PORT = re.compile(r"^https?://[^/:]+:(\d+)")


def _folder(path: str) -> str:
    return path.rpartition("/")[0]


def _join(*parts: str) -> str:
    return "/".join(p for p in parts if p)


def _under(folder: str, path: str) -> bool:
    return not folder or path.startswith(folder + "/")


def _camel(value: Any) -> Any:
    """``frontend-dist`` to ``frontendDist``, at every depth: Tauri.toml to the JSON names."""
    if isinstance(value, dict):
        return {
            re.sub(r"-(\w)", lambda m: m.group(1).upper(), k): _camel(v) for k, v in value.items()
        }
    return [_camel(v) for v in value] if isinstance(value, list) else value


def parse(path: str, text: str) -> dict[str, Any] | None:
    """A config or capability file as a dict. JSON with comments is allowed, full JSON5 is not."""
    try:
        if path.lower().endswith(".toml"):
            data = _camel(tomllib.loads(text))
        else:
            bare = _JSONC.sub(lambda m: m.group(0) if m.group(0).startswith('"') else "", text)
            data = json.loads(re.sub(r",(\s*[}\]])", r"\1", bare))
    except (json.JSONDecodeError, tomllib.TOMLDecodeError):
        return None
    return data if isinstance(data, dict) else None


def _table(data: Any, *keys: str) -> dict[str, Any]:
    for key in keys:
        data = data.get(key) if isinstance(data, dict) else None
    return data if isinstance(data, dict) else {}


def _line_of(lines: list[str], word: str) -> int | None:
    return next((n for n, text in enumerate(lines, 1) if word in text), None)


def _strings(value: Any) -> list[str]:
    return [v for v in value if isinstance(v, str)] if isinstance(value, list) else []


def _command_text(value: Any) -> str | None:
    """``beforeDevCommand`` is a string, or ``{ script, cwd }``."""
    if isinstance(value, dict):
        value = value.get("script")
    return value if isinstance(value, str) and value else None


# -- commands --------------------------------------------------------------------------------


def commands_in(lines: list[str]) -> list[tuple[str, int]]:
    """``(name, line)`` of every function under a ``#[tauri::command]`` attribute."""
    out: list[tuple[str, int]] = []
    pending = False
    for number, line in enumerate(lines, start=1):
        if _COMMAND.match(line):
            pending = True
        match = _FN.match(line) if pending else None
        if match:
            out.append((match.group(1), number))
            pending = False
        elif pending and line.strip() and not line.lstrip().startswith(("#", "//")):
            pending = False  # the attribute was on something that is not a function
    return out


def registered_in(text: str) -> set[str]:
    """Names listed in ``generate_handler![a, commands::b]``, over several lines."""
    names: set[str] = set()
    for body in _HANDLER.findall(text):
        body = re.sub(r"//[^\n]*", "", body)
        names.update(part.strip().rsplit("::", 1)[-1] for part in body.split(",") if part.strip())
    return names


def _commands(files: SourceFiles, rust: list[str]) -> tuple[set[str], set[str]]:
    """The command names some Rust files define, and the ones they register."""
    defined: set[str] = set()
    registered: set[str] = set()
    for path in rust:
        defined.update(name for name, _ in commands_in(files.lines(path)))
        text = files.text(path) or ""
        if "generate_handler!" in text:
            registered |= registered_in(text)
    return defined, registered


def _command_literals(files: SourceFiles) -> list[Literal]:
    """Every command of the source, once: the receiving end of an ``invoke``."""
    return [
        Literal("channel", name, path, line, "consumer", {"via": "command"})
        for path in files.with_suffix(".rs")
        for name, line in commands_in(files.lines(path))
    ]


# -- the JS side's events ----------------------------------------------------------------------


def _js_events(files: SourceFiles) -> Findings:
    """Event names and listener entries, only in files that import Tauri's event or window API."""
    found = Findings()
    for path in files.with_suffix(*JS):
        text = files.text(path)
        if not text or _NOT_PROGRAM.search(path) or not _API.search(text):
            continue
        listener: EntryPoint | None = None
        for number, line in enumerate(text.splitlines(), start=1):
            for match in (*_EVENT.finditer(line), *_EVENT_TO.finditer(line)):
                via = match.group(1)
                role = "producer" if via.startswith("emit") else "consumer"
                found.literals.append(
                    Literal("channel", match.group(2), path, number, role, {"via": via})
                )
            if _LISTEN.search(line):
                if listener:
                    listener.count += 1
                else:
                    listener = EntryPoint("ipc-listeners", path, path, number,
                                          "The Rust core or another window emits an event.",
                                          trigger_kind="event")  # fmt: skip
        if listener:
            found.entry_points.append(listener)
    return found


# -- the app ---------------------------------------------------------------------------------


def _capabilities(files: SourceFiles, folder: str, found: Findings) -> list[str]:
    """Capability files beside the config. Each permission and window label is a literal."""
    prefix = _join(folder, "capabilities") + "/"
    paths = [
        p for p in files.files if p.startswith(prefix) and p.lower().endswith((".json", ".toml"))
    ]
    for path in paths:
        data = parse(path, files.text(path) or "")
        lines = files.lines(path)
        if data is None:
            continue
        for entry in data.get("permissions") or []:
            name = entry.get("identifier") if isinstance(entry, dict) else entry
            if isinstance(name, str):
                found.literals.append(
                    Literal("tauri-permission", name, path, _line_of(lines, name))
                )
        for label in _strings(data.get("windows")):
            found.literals.append(
                Literal("tauri-window", label, path, _line_of(lines, f'"{label}"'))
            )
    return paths


def _cargo_plugins(files: SourceFiles, folder: str) -> list[str]:
    try:
        data = tomllib.loads(files.text(_join(folder, "Cargo.toml")) or "")
    except tomllib.TOMLDecodeError:
        return []
    deps = dict(_table(data, "dependencies"))
    for target in _table(data, "target").values():  # `[target.'cfg(desktop)'.dependencies]`
        deps.update(_table(target, "dependencies"))
    return sorted(d.removeprefix("tauri-plugin-") for d in deps if d.startswith("tauri-plugin-"))


def _frontend(files: SourceFiles, folder: str) -> str | None:
    """The nearest ``package.json`` at or above the config's parent: the frontend package."""
    known = set(files.files)
    here = _folder(folder)
    while True:
        if _join(here, "package.json") in known:
            return here or "."
        if not here:
            return None
        here = _folder(here)


def _app(files: SourceFiles, conf: str, found: Findings) -> None:
    data = parse(conf, files.text(conf) or "")
    if data is None:
        return
    lines = files.lines(conf)
    folder = _folder(conf)
    v1 = _table(data, "tauri")
    app = _table(data, "app") or v1
    bundle = _table(data, "bundle") or _table(v1, "bundle")
    build = _table(data, "build")
    product = data.get("productName") or _table(data, "package").get("productName")
    name = (
        product
        if isinstance(product, str) and product
        else folder.rsplit("/", 1)[-1] or files.root.name
    )
    rust = [p for p in files.with_suffix(".rs") if _under(folder, p)]
    defined, registered = _commands(files, rust)

    detail: dict[str, Any] = {"tauri": 1 if v1 else 2}
    identifier = data.get("identifier") or bundle.get("identifier")
    for key, value in (
        ("identifier", identifier),
        ("frontend_dist", build.get("frontendDist") or build.get("distDir")),
        ("dev_url", build.get("devUrl") or build.get("devPath")),
        ("before_dev_command", _command_text(build.get("beforeDevCommand"))),
        ("before_build_command", _command_text(build.get("beforeBuildCommand"))),
        ("frontend_package", _frontend(files, folder)),
    ):
        if isinstance(value, str) and value:
            detail[key] = value
    windows = [w for w in app.get("windows") or [] if isinstance(w, dict)]
    labels = [str(w.get("label") or "main") for w in windows]
    if labels:
        detail["windows"] = labels
    for label in labels:
        found.literals.append(
            Literal(
                "tauri-window",
                label,
                conf,
                _line_of(lines, f'"{label}"') or _line_of(lines, "windows"),
            )
        )
    plugins = sorted({*_table(data, "plugins"), *_cargo_plugins(files, folder)})
    sidecars = _strings(bundle.get("externalBin"))
    capabilities = _capabilities(files, folder, found)
    mobile = [os for os, sub in (("android", "gen/android/"), ("ios", "gen/apple/"))
              if any(p.startswith(_join(folder, sub)) for p in files.all_files)]  # fmt: skip
    allowlist = sorted(k for k, v in _table(v1, "allowlist").items() if v)
    overrides = sorted(p for p in files.files if _folder(p) == folder
                       and re.fullmatch(r"tauri\.\w+\.conf\.json5?", p.rsplit("/", 1)[-1].lower()))  # fmt: skip
    for key, value in (
        ("plugins", plugins), ("sidecars", sidecars), ("capabilities", capabilities),
        ("allowlist", allowlist), ("mobile", mobile), ("platform_configs", overrides),
        ("unregistered", sorted(defined - registered)[:20] if registered else []),
    ):  # fmt: skip
        if value:
            detail[key] = value
    if defined:
        detail["commands"] = len(defined)
    tech = ["tauri", "rust"] + (
        ["mobile"] if mobile or any(_MOBILE.search(files.text(p) or "") for p in rust) else []
    )
    found.units.append(Unit("tauri-app", name, folder or ".", conf, tech, detail))
    found.runtime += _processes(files, name, conf, rust, detail)
    dev = detail.get("dev_url")
    port = _PORT.match(dev) if isinstance(dev, str) else None
    if port:
        found.literals.append(Literal("port", port.group(1), conf, _line_of(lines, port.group(1))))


def _processes(files: SourceFiles, name: str, conf: str, rust: list[str], detail: dict[str, Any]) -> list[Runtime]:  # fmt: skip
    """The core, the webview and each sidecar are separate OS processes."""
    start: tuple[str, int | None] = (conf, None)
    for path in rust:
        line = next(
            (n for n, text in enumerate(files.lines(path), 1) if _BUILDER.search(text)), None
        )
        if line:
            start = (path, line)
            break
    lines = files.lines(conf)
    common = {"shell": "tauri", "app": name}
    view = {k: detail[k] for k in ("windows", "frontend_dist", "dev_url") if k in detail}
    out = [
        Runtime("process", f"{name}:core", start[0], start[1], {**common, "role": "core"}),
        Runtime(
            "process",
            f"{name}:webview",
            conf,
            _line_of(lines, "windows"),
            {**common, "role": "webview", **view},
        ),
    ]
    for sidecar in detail.get("sidecars", []):
        base = sidecar.rsplit("/", 1)[-1]
        out.append(Runtime("process", f"{name}:{base}", conf, _line_of(lines, sidecar),
                           {**common, "role": "sidecar", "binary": sidecar}))  # fmt: skip
    return out


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    confs = [p for p in files.named(*CONFIGS)]
    for conf in confs:
        _app(files, conf, found)
    if confs:
        found.literals += _command_literals(files)
        found.extend(_js_events(files))
    return found


# -- references --------------------------------------------------------------------------------


def _command_files(index: RefIndex) -> dict[str, list[str]]:
    if "tauri-commands" not in index.cache:
        table: dict[str, list[str]] = {}
        for path in index.files.with_suffix(".rs"):
            for name, _ in commands_in(index.files.lines(path)):
                if path not in table.setdefault(name, []):
                    table[name].append(path)
        index.cache["tauri-commands"] = table
    return index.cache["tauri-commands"]


@resolver("tauri-command")
def tauri_command(index: RefIndex, origin: str, target: str) -> list[str]:
    """A command name given to ``invoke``: the Rust files that define a command of that name."""
    return _command_files(index).get(target, [])


@resolver("tauri-conf")
def tauri_conf(index: RefIndex, origin: str, target: str) -> str | None:
    """``generate_context!()``: the config file at or above the crate's source."""
    folder = _folder(origin)
    while True:
        for name in ("tauri.conf.json", "tauri.conf.json5", "Tauri.toml"):
            if index.exists(_join(folder, name)):
                return _join(folder, name)
        if not folder:
            return None
        folder = _folder(folder)


@resolver("tauri-dist")
def tauri_dist(index: RefIndex, origin: str, target: str) -> str | None:
    """``frontendDist``: the page in that folder, when the folder is in the tree."""
    if "://" in target:
        return None
    page = _join(index.join(_folder(origin), target), "index.html")
    return page if index.exists(page) else None
