"""Unreal Engine: what the descriptors and build scripts say is built, and where the game starts.

An Unreal project keeps much of its structure outside C++. The ``.uproject`` and
``.uplugin`` descriptors (JSON) list modules with a type and a loading phase. Each
module folder holds a ``<Module>.Build.cs`` naming the modules it uses, and each
``*.Target.cs`` is one thing that gets built. They are C# read by the engine's own
build tool, so they are read here by line patterns and not as a .NET project.
``Config/Default*.ini`` says which map, game instance and game mode start the game,
as ``/Game/...`` asset paths or ``/Script/Module.Class`` class paths. Assets
(``.uasset``, ``.umap``) are binary and never read: only their paths are used.
Line patterns live in ``pack.toml``.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from typing import Any

from ...refs import RefIndex
from ...survey import Dependency, EntryPoint, Findings, SourceFiles, Unit
from .. import resolver

_TECH = ["cpp", "unreal"]
_HEADERS = (".h", ".hpp", ".inl")
_ASSETS = (".umap", ".uasset")
#: A resolver gives up on a folder target with more files than this.
_FOLDER_LIMIT = 200

#: ``PublicDependencyModuleNames.AddRange(new string[] { "Core", ... });`` and its relatives.
_DEPENDS = re.compile(
    r"\b(PublicDependencyModuleNames|PrivateDependencyModuleNames|DynamicallyLoadedModuleNames"
    r"|PublicIncludePathModuleNames|PrivateIncludePathModuleNames|ExtraModuleNames)"
    r"\s*\.\s*Add(?:Range)?\s*\("
)
_STRING = re.compile(r'"(\w+)"')
_TARGET_TYPE = re.compile(r"\bType\s*=\s*TargetType\.(\w+)")
_REFLECTED = re.compile(r"^\s*(UCLASS|USTRUCT|UENUM|UINTERFACE)\s*\(")
_TYPE = re.compile(r"^\s*(?:class|struct|enum(?:\s+class)?)\s+(?:\w+_API\s+)?(\w+)\b(?!\s*;)")
#: How far below a reflection macro its type may be declared (specifiers can span lines).
_MACRO_REACH = 6

#: What a build script list means for the modules that depend on this one.
_VISIBILITY = {
    "PublicDependencyModuleNames": "public: also visible to modules that depend on this one",
    "PrivateDependencyModuleNames": "private: used by this module's own code only",
    "DynamicallyLoadedModuleNames": "loaded at run time by name, not linked",
    "PublicIncludePathModuleNames": "headers only, public",
    "PrivateIncludePathModuleNames": "headers only, private",
}

#: Config keys that say where the game starts: ``key -> (what, trigger)``.
_START_KEYS: dict[str, tuple[str, str]] = {
    "GameDefaultMap": ("default-map", "The game starts and the engine loads this map first."),
    "ServerDefaultMap": ("default-map", "A dedicated server starts and loads this map first."),
    "EditorStartupMap": ("editor-startup-map", "Someone opens the project in the editor."),
    "GameInstanceClass": (
        "game-instance",
        "The engine starts and creates the one game instance, before any map.",
    ),
    "GlobalDefaultGameMode": (
        "game-mode",
        "A map with no game mode of its own loads: this class spawns the pawn and controller.",
    ),
    "GlobalDefaultServerGameMode": (
        "game-mode",
        "A dedicated server loads a map with no game mode of its own.",
    ),
}
_START = re.compile(r"^\s*(" + "|".join(_START_KEYS) + r")\s*=\s*(\S+)")


@dataclass
class Descriptor:
    """A ``.uproject`` or ``.uplugin``: the JSON that lists modules and plugins."""

    path: str
    folder: str
    name: str
    plugin: bool
    data: dict[str, Any]

    def modules(self) -> list[dict[str, Any]]:
        return _tables_in(self.data.get("Modules"))

    def plugins(self) -> list[dict[str, Any]]:
        return _tables_in(self.data.get("Plugins"))


@dataclass
class Tables:
    """Everything a resolver looks up, read once per source."""

    descriptors: list[Descriptor] = field(default_factory=list)
    #: Module name to its ``.Build.cs``.
    modules: dict[str, str] = field(default_factory=dict)
    #: Plugin name to its ``.uplugin``.
    plugins: dict[str, str] = field(default_factory=dict)
    #: Reflected type name (``AHero``) to the headers declaring it.
    types: dict[str, list[str]] = field(default_factory=dict)
    #: ``(project folder, mount point)`` to a ``Content`` folder. ``Game`` is the project's own.
    mounts: dict[tuple[str, str], str] = field(default_factory=dict)


def _tables_in(value: Any) -> list[dict[str, Any]]:
    return [v for v in value if isinstance(v, dict)] if isinstance(value, list) else []


def _json(files: SourceFiles, path: str) -> dict[str, Any]:
    """A descriptor as a table. Some tools write them with a byte-order mark."""
    try:
        data = json.loads((files.text(path) or "").lstrip("﻿"))
    except ValueError:
        return {}
    return data if isinstance(data, dict) else {}


def _folder(path: str) -> str:
    return path.rpartition("/")[0]


def _stem(path: str, suffix: str) -> str:
    return path.rsplit("/", 1)[-1][: -len(suffix)]


def _under(folder: str, relative: str) -> str:
    return "/".join(part for part in (folder, relative) if part)


def _inside(path: str, folder: str) -> bool:
    return not folder or path.startswith(folder + "/")


def _line_of(lines: list[str], needle: str) -> int | None:
    return next((n for n, line in enumerate(lines, start=1) if needle in line), None)


def descriptors(files: SourceFiles) -> list[Descriptor]:
    out = []
    for path in files.with_suffix(".uproject", ".uplugin"):
        plugin = path.lower().endswith(".uplugin")
        name = _stem(path, ".uplugin" if plugin else ".uproject")
        out.append(Descriptor(path, _folder(path), name, plugin, _json(files, path)))
    return out


def _owner(path: str, found: list[Descriptor], plugin: bool | None = None) -> Descriptor | None:
    """The nearest descriptor above a file: a plugin's before the project's."""
    best: Descriptor | None = None
    for item in found:
        if plugin is not None and item.plugin != plugin:
            continue
        if _inside(path, item.folder) and (best is None or len(item.folder) > len(best.folder)):
            best = item
    return best


def module_files(files: SourceFiles) -> dict[str, str]:
    """Module name to its ``<Module>.Build.cs``. The file name is the module name."""
    out: dict[str, str] = {}
    for path in files.with_suffix(".build.cs"):
        out.setdefault(_stem(path, ".Build.cs"), path)
    return out


def reflected_types(files: SourceFiles) -> dict[str, list[str]]:
    """Types declared under ``UCLASS``, ``USTRUCT``, ``UENUM`` or ``UINTERFACE``, by name."""
    out: dict[str, list[str]] = {}
    for path in files.with_suffix(*_HEADERS):
        reach = 0
        for line in files.lines(path):
            if _REFLECTED.match(line):
                reach = _MACRO_REACH
            elif reach:
                reach -= 1
                if match := _TYPE.match(line):
                    out.setdefault(match.group(1), []).append(path)
                    reach = 0
    return out


def _mounts(files: SourceFiles, found: list[Descriptor]) -> dict[tuple[str, str], str]:
    """``/Game`` is a project's ``Content``. ``/<Plugin>`` is that plugin's ``Content``."""
    out: dict[tuple[str, str], str] = {}
    projects = [d for d in found if not d.plugin]
    for item in found:
        content = _under(item.folder, "Content")
        if not item.plugin:
            out[(item.folder, "Game")] = content
            continue
        owner = _owner(item.path, projects)
        out[(owner.folder if owner else item.folder, item.name)] = content
    return out


def tables(files: SourceFiles) -> Tables:
    found = descriptors(files)
    return Tables(
        descriptors=found,
        modules=module_files(files),
        plugins={d.name: d.path for d in found if d.plugin},
        types=reflected_types(files),
        mounts=_mounts(files, found),
    )


def _tables(index: RefIndex) -> Tables:
    if "unreal" not in index.cache:
        index.cache["unreal"] = tables(index.files)
    return index.cache["unreal"]


def _project_folder(origin: str, found: Tables) -> str | None:
    """The project (or lone plugin) a file belongs to, for its mount points."""
    roots = {root for root, _ in found.mounts}
    inside = [root for root in roots if _inside(origin, root)]
    if inside:
        return max(inside, key=len)
    return next(iter(roots)) if len(roots) == 1 else None


def asset_files(files: SourceFiles, found: Tables, origin: str, target: str) -> list[str]:
    """``/Game/Maps/Arena.Arena`` to ``Content/Maps/Arena.umap``. A folder gives its assets."""
    mount, _, rest = target.strip("/").partition("/")
    root = _project_folder(origin, found)
    content = found.mounts.get((root, mount)) if root is not None else None
    if content is None or not rest:
        return []
    base = _under(content, rest.rstrip("/"))
    known = set(files.files)
    exact = [base + suffix for suffix in _ASSETS if base + suffix in known]
    if exact:
        return exact
    below = [p for p in files.files if p.startswith(base + "/") and p.lower().endswith(_ASSETS)]
    return below if len(below) <= _FOLDER_LIMIT else []


def class_file(found: Tables, target: str) -> str | None:
    """``Module.Class`` to the header declaring ``AClass``, ``UClass``, ``FClass`` or ``Class``."""
    module, _, name = target.partition(".")
    name = name.removesuffix("_C")
    paths = sorted(
        {p for full, where in found.types.items() if name in (full, full[1:]) for p in where}
    )
    build = found.modules.get(module)
    if build:
        paths = [p for p in paths if _inside(p, _folder(build))]
    return paths[0] if len(paths) == 1 else None


@resolver("unreal-module")
def resolve_module(index: RefIndex, origin: str, target: str) -> str | None:
    """A bare name in a build script or descriptor: a module in the source, or a plugin."""
    found = _tables(index)
    return found.modules.get(target) or found.plugins.get(target)


@resolver("unreal-descriptor-name")
def resolve_descriptor_name(index: RefIndex, origin: str, target: str) -> str | None:
    """``"Name": "X"`` in a descriptor: one of its own modules, else a plugin, else a module."""
    found = _tables(index)
    module = found.modules.get(target)
    if module:
        owner = _owner(module, found.descriptors)
        if owner and owner.path == origin:
            return module
    return found.plugins.get(target) or module


@resolver("unreal-asset")
def resolve_asset(index: RefIndex, origin: str, target: str) -> list[str] | None:
    return asset_files(index.files, _tables(index), origin, target) or None


@resolver("unreal-class")
def resolve_class(index: RefIndex, origin: str, target: str) -> str | None:
    return class_file(_tables(index), target)


@resolver("unreal-level")
def resolve_level(index: RefIndex, origin: str, target: str) -> str | None:
    """``OpenLevel(this, "Arena")``: the one map with that name."""
    wanted = f"/{target.lower()}.umap"
    maps = [p for p in index.files.with_suffix(".umap") if ("/" + p.lower()).endswith(wanted)]
    return maps[0] if len(maps) == 1 else None


def global_names(files: SourceFiles) -> dict[str, str]:
    """Reflected type names, each usable by name wherever its module is visible."""
    return {name: where[0] for name, where in reflected_types(files).items() if len(where) == 1}


def _module_rows(rows: list[dict[str, Any]]) -> list[dict[str, str]]:
    """``Modules`` of a descriptor: name, type (Runtime, Editor, ...) and loading phase."""
    out = []
    for row in rows:
        if isinstance(row.get("Name"), str):
            out.append(
                {
                    "name": row["Name"],
                    "type": str(row.get("Type", "Runtime")),
                    "phase": str(row.get("LoadingPhase", "Default")),
                }
            )
    return out


def _content(files: SourceFiles, folder: str) -> dict[str, int]:
    """How many binary assets and maps a ``Content`` folder holds. They are never read."""
    content = _under(folder, "Content") + "/"
    below = [p.lower() for p in files.files if p.startswith(content)]
    return {
        "assets": sum(1 for p in below if p.endswith(".uasset")),
        "maps": sum(1 for p in below if p.endswith(".umap")),
    }


def _descriptor_units(files: SourceFiles, found: Findings, known: Tables) -> None:
    """One unit per ``.uproject`` and per ``.uplugin``, with the modules and plugins it lists."""
    for item in known.descriptors:
        lines = files.lines(item.path)
        modules = _module_rows(item.modules())
        detail: dict[str, Any] = {"modules": modules, "content": _content(files, item.folder)}
        if item.plugin:
            for key, name in (("VersionName", "version"), ("FriendlyName", "title")):
                if isinstance(item.data.get(key), str):
                    detail[name] = item.data[key]
        elif isinstance(item.data.get("EngineAssociation"), str):
            detail["engine"] = item.data["EngineAssociation"]
        kind = "unreal-plugin" if item.plugin else "unreal-project"
        found.units.append(
            Unit(kind, item.name, item.folder or ".", item.path, list(_TECH), detail)
        )
        for module in modules:
            line = _line_of(lines, f'"{module["name"]}"')
            found.dependencies.append(
                Dependency(item.name, module["name"], "module", item.path, line)
            )
        for row in item.plugins():
            name = row.get("Name")
            if isinstance(name, str) and row.get("Enabled", True) is not False:
                kind = "plugin" if name in known.plugins else "engine-plugin"
                line = _line_of(lines, f'"{name}"')
                found.dependencies.append(Dependency(item.name, name, kind, item.path, line))


def build_names(lines: list[str]) -> list[tuple[str, str, int]]:
    """``(list name, module name, line)`` for each module a build script adds to a list.

    A statement may span lines, so strings are collected until the ``;`` that ends it.
    """
    out: list[tuple[str, str, int]] = []
    current: str | None = None
    for number, raw in enumerate(lines, start=1):
        line = raw.split("//", 1)[0]
        start = 0
        if match := _DEPENDS.search(line):
            current, start = match.group(1), match.end()
        if current:
            out += [(current, name, number) for name in _STRING.findall(line[start:])]
            if ";" in line[start:]:
                current = None
    return out


def _layout(files: SourceFiles, folder: str) -> dict[str, int]:
    """Files under ``Public`` (what other modules may include) and under ``Private``."""
    out = {"public": 0, "private": 0}
    for path in files.files:
        for name in out:
            if path.startswith(f"{folder}/{name.capitalize()}/"):
                out[name] += 1
    return out


def _module_units(files: SourceFiles, found: Findings, known: Tables) -> None:
    """One unit per ``<Module>.Build.cs``, with the modules it depends on."""
    for name, manifest in sorted(known.modules.items()):
        folder = _folder(manifest)
        detail: dict[str, Any] = {"api_macro": f"{name.upper()}_API", **_layout(files, folder)}
        owner = _owner(manifest, known.descriptors)
        if owner:
            detail["owner"] = owner.name
            row = next((m for m in _module_rows(owner.modules()) if m["name"] == name), None)
            if row:
                detail["type"], detail["loading_phase"] = row["type"], row["phase"]
        names = build_names(files.lines(manifest))
        for key, wanted in (("public_deps", "Public"), ("private_deps", "Private")):
            listed = [n for kind, n, _ in names if kind == f"{wanted}DependencyModuleNames"]
            if listed:
                detail[key] = listed
        found.units.append(
            Unit("unreal-module", name, folder or ".", manifest, list(_TECH), detail)
        )
        for listed_in, on, line in names:
            kind = "module" if on in known.modules else "engine-module"
            found.dependencies.append(
                Dependency(name, on, kind, manifest, line, detail=_VISIBILITY.get(listed_in))
            )


def _target_units(files: SourceFiles, found: Findings, known: Tables) -> None:
    """One unit per ``*.Target.cs``: a Game, Editor, Server, Client or Program build."""
    for manifest in files.with_suffix(".target.cs"):
        name = _stem(manifest, ".Target.cs")
        lines = files.lines(manifest)
        detail: dict[str, Any] = {}
        for line in lines:
            if match := _TARGET_TYPE.search(line.split("//", 1)[0]):
                detail["type"] = match.group(1)
                break
        found.units.append(
            Unit("unreal-target", name, _folder(manifest) or ".", manifest, list(_TECH), detail)
        )
        for kind, on, line in build_names(lines):
            if kind == "ExtraModuleNames":
                found.dependencies.append(Dependency(name, on, "module", manifest, line))


def _start_target(files: SourceFiles, known: Tables, origin: str, value: str) -> str | None:
    """What a start key's value points at in the source: a header, a map or an asset."""
    value = value.strip("\"'")
    if value.startswith("/Script/"):
        return class_file(known, value.removeprefix("/Script/"))
    found = asset_files(files, known, origin, value.partition(".")[0])
    return found[0] if len(found) == 1 else None


def _start_entries(files: SourceFiles, found: Findings, known: Tables) -> None:
    """Where the config says the game starts: default map, game instance and game mode."""
    for path in files.with_suffix(".ini"):
        folder, _, base = path.rpartition("/")
        if not (folder == "Config" or folder.endswith("/Config")) or not base.startswith("Default"):
            continue
        for number, line in enumerate(files.lines(path), start=1):
            match = _START.match(line)
            if not match:
                continue
            what, trigger = _START_KEYS[match.group(1)]
            target = _start_target(files, known, path, match.group(2))
            name = f"{match.group(1)}={match.group(2)}"
            found.entry_points.append(
                EntryPoint(
                    what, name, path, number, trigger, trigger_kind="lifecycle", detail=target
                )
            )


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    known = tables(files)
    _descriptor_units(files, found, known)
    _module_units(files, found, known)
    _target_units(files, found, known)
    _start_entries(files, found, known)
    return found
