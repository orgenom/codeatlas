"""Godot: what ``project.godot``, add-on and extension files say runs, and when.

Everything here is fixed by the engine's file formats, so it is the same in
every Godot project. What a scene means is not, and is left to the agent.
"""

from __future__ import annotations

import re

from ...lexical import blank, scan, syntax_of
from ...refs import RefIndex
from ...survey import Dependency, EntryPoint, Findings, Reference, SourceFiles, Unit
from .. import resolver

_SECTION = re.compile(r"^\[([\w.]+)\]\s*$")
_PAIR = re.compile(r"^([\w./-]+)\s*=\s*(.+)$")
_STRINGS = re.compile(r'"([^"]*)"')
_UID = re.compile(r'\buid="(uid://[a-z0-9]+)"')
_SIGNAL = re.compile(r"^\s*signal\s+(\w+)")
#: `died.connect(...)` (Godot 4) or `connect("died", ...)` (Godot 3), and the same for emit.
_CALLS = [
    (re.compile(r"\b(\w+)\.connect\s*\("), "connect"),
    (re.compile(r"\bconnect\s*\(\s*[\"'](\w+)[\"']"), "connect"),
    (re.compile(r"\b(\w+)\.emit\s*\("), "emit"),
    (re.compile(r"\bemit_signal\s*\(\s*[\"'](\w+)[\"']"), "emit"),
]


def read_config(lines: list[str]) -> dict[str, dict[str, tuple[str, int]]]:
    """Godot's config format: ``[section]`` then ``key=value``. Values stay as written."""
    out: dict[str, dict[str, tuple[str, int]]] = {}
    section = ""
    for number, line in enumerate(lines, start=1):
        if match := _SECTION.match(line):
            section = match.group(1)
        elif (match := _PAIR.match(line)) and not line.startswith(";"):
            out.setdefault(section, {})[match.group(1)] = (match.group(2).strip(), number)
    return out


def _project_of(path: str, projects: list[str]) -> str:
    """The folder of the nearest ``project.godot`` above a file. ``""`` is the source root."""
    best = ""
    for folder in projects:
        if folder and path.startswith(folder + "/") and len(folder) > len(best):
            best = folder
    return best


def _projects(index: RefIndex) -> list[str]:
    if "godot-projects" not in index.cache:
        index.cache["godot-projects"] = [
            f.rpartition("/")[0] for f in index.all if f.rsplit("/", 1)[-1] == "project.godot"
        ]
    return index.cache["godot-projects"]


@resolver("godot-res")
def resolve_res(index: RefIndex, origin: str, target: str) -> str | None:
    """``res://`` is the folder that holds ``project.godot``."""
    root = _project_of(origin, _projects(index))
    path = index.join(root, target.removeprefix("res://"))
    return path if index.exists(path) else None


def uid_table(files: SourceFiles) -> dict[str, str]:
    """``uid://`` ids to files: from scene and resource headers and ``.uid`` side files."""
    table: dict[str, str] = {}
    for path in files.with_suffix(".tscn", ".tres"):
        lines = files.lines(path)
        if lines and (match := _UID.search(lines[0])):
            table[match.group(1)] = path
    for side in files.generated:
        if side.endswith(".uid"):
            text = (files.text(side) or "").strip()
            if text.startswith("uid://"):
                table[text] = side[: -len(".uid")]
    return table


@resolver("godot-uid")
def resolve_uid(index: RefIndex, origin: str, target: str) -> str | None:
    if "godot-uids" not in index.cache:
        index.cache["godot-uids"] = uid_table(index.files)
    path = index.cache["godot-uids"].get(target)
    return path if path and index.exists(path) else None


def _local(value: str, root: str, uids: dict[str, str]) -> str | None:
    """A quoted ``res://`` or ``uid://`` value as a path in the source."""
    value = value.lstrip("*")
    if value.startswith("uid://"):
        return uids.get(value)
    if value.startswith("res://"):
        return "/".join(p for p in (root, value.removeprefix("res://")) if p)
    return None


def global_names(files: SourceFiles) -> dict[str, str]:
    """Autoload names: singletons every script can use without importing anything."""
    uids = uid_table(files)
    names: dict[str, str] = {}
    for manifest in files.named("project.godot"):
        root = manifest.rpartition("/")[0]
        for key, (value, _) in read_config(files.lines(manifest)).get("autoload", {}).items():
            path = _local((_STRINGS.findall(value) or [""])[0], root, uids)
            if path and path.endswith(".gd"):
                names[key] = path
    return names


def signals(files: SourceFiles) -> list[Reference]:
    """Signals as references: each line that connects to a custom signal, and its emit line.

    A signal is known by name only when one script declares it, as with ``class_name``.
    The connecting line becomes a ``signal`` reference to the declaring script; the first
    line that emits it becomes a ``signal-emit`` reference from the emitter to each
    listener. ``refs`` turns the pair into one candidate ``notifies`` link.
    """
    scripts = files.with_suffix(".gd")
    declared: dict[str, list[str]] = {}
    code: dict[str, list[tuple[int, str, str]]] = {}
    for path in scripts:
        lines = files.lines(path)
        spans = scan(lines, syntax_of(path))
        code[path] = []
        for number, (line, parts) in enumerate(zip(lines, spans, strict=True), start=1):
            if match := _SIGNAL.match(line):
                declared.setdefault(match.group(1), []).append(path)
            # Strings stay for the Godot 3 forms, which name the signal in quotes.
            bare = blank(line, [p for p in parts if p[2] != "string"])
            code[path].append((number, bare, blank(line, parts)))
    owner = {name: paths[0] for name, paths in declared.items() if len(paths) == 1}
    connects: list[tuple[str, int, str]] = []
    emits: dict[str, tuple[str, int]] = {}
    for path in scripts:
        for number, bare, plain in code[path]:
            for pattern, into in _CALLS:
                for match in pattern.finditer(bare):
                    name = match.group(1)
                    # The call must be code, not text inside a string.
                    if plain[match.start()] == " " or name not in owner:
                        continue
                    if into == "connect":
                        connects.append((path, number, name))
                    elif name not in emits or (path, number) < emits[name]:
                        emits[name] = (path, number)
    out: list[Reference] = []
    for path, number, name in connects:
        out.append(Reference(path, owner[name], number, "name", "signal", name))
        if name in emits:
            emitter, line = emits[name]
            out.append(Reference(emitter, path, line, "name", "signal-emit", name))
    return out


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    found.references += signals(files)
    uids = uid_table(files)
    for manifest in files.named("project.godot"):
        root = manifest.rpartition("/")[0]
        config = read_config(files.lines(manifest))
        app = config.get("application", {})
        name = (_STRINGS.findall(app.get("config/name", ("", 0))[0]) or [root or "godot"])[0]
        features = _STRINGS.findall(app.get("config/features", ("", 0))[0])
        found.units.append(
            Unit("godot-project", name, root or ".", manifest, ["gdscript", "godot"],
                 {"features": features} if features else {})
        )  # fmt: skip
        if "run/main_scene" in app:
            value, line = app["run/main_scene"]
            written = (_STRINGS.findall(value) or [""])[0]
            scene = _local(written, root, uids) or written
            found.entry_points.append(
                EntryPoint("main-scene", scene, manifest, line, "The game starts.")
            )
        for key, (value, line) in config.get("autoload", {}).items():
            written = (_STRINGS.findall(value) or [""])[0]
            path = _local(written, root, uids) or written
            found.entry_points.append(
                EntryPoint("autoload", f"{key} ({path})", manifest, line,
                           "The engine starts, before the first scene. Reachable from everywhere.")
            )  # fmt: skip
        enabled = config.get("editor_plugins", {}).get("enabled")
        for written in _STRINGS.findall(enabled[0]) if enabled else []:
            path = _local(written, root, uids) or written
            found.entry_points.append(
                EntryPoint("editor-plugin", path, manifest, enabled[1] if enabled else None,
                           "The editor opens the project with this add-on enabled.")
            )  # fmt: skip
    for manifest in files.named("plugin.cfg"):
        folder = manifest.rpartition("/")[0]
        plugin = read_config(files.lines(manifest)).get("plugin", {})
        if not plugin:
            continue
        name = (_STRINGS.findall(plugin.get("name", ("", 0))[0]) or [folder])[0]
        found.units.append(
            Unit("godot-addon", name, folder or ".", manifest, ["gdscript", "godot"])
        )
        if "script" in plugin:
            script = (_STRINGS.findall(plugin["script"][0]) or [""])[0]
            path = "/".join(p for p in (folder, script) if p)
            found.entry_points.append(
                EntryPoint("editor-plugin", name, path, 1, "The editor enables the add-on.")
            )
    for manifest in files.with_suffix(".gdextension"):
        folder, _, file = manifest.rpartition("/")
        name = file.rsplit(".", 1)[0]
        config = read_config(files.lines(manifest))
        found.units.append(Unit("godot-extension", name, folder or ".", manifest, ["cpp", "godot"]))
        symbol = config.get("configuration", {}).get("entry_symbol")
        if symbol:
            found.entry_points.append(
                EntryPoint("native-extension", (_STRINGS.findall(symbol[0]) or [name])[0], manifest,
                           symbol[1], "The engine loads the native library at start-up.")
            )  # fmt: skip
        libraries = sorted({
            (_STRINGS.findall(value) or [""])[0]
            for value, _ in config.get("libraries", {}).values()
        })  # fmt: skip
        line = min((n for _, n in config.get("libraries", {}).values()), default=None)
        for library in libraries:
            if library:
                found.dependencies.append(Dependency(name, library, "library", manifest, line))
    return found
