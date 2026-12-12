"""Unity: what the project, package and assembly files say is built, and where the game starts.

A Unity project keeps its structure in assets. A scene or prefab never names a
script by path: it names the GUID written in the script's ``.meta`` file. So
this module reads every ``.meta`` (the pack leaves them out of the counts) and
turns GUIDs back into paths, for the reference rows in ``pack.toml`` and for
the build scene list. Line patterns live in ``pack.toml``.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from typing import Any

from ...refs import RefIndex
from ...survey import Dependency, EntryPoint, Findings, SourceFiles, Unit
from .. import resolver

_META_GUID = re.compile(r"^guid:\s*([0-9a-f]{32})\b")
_VERSION = re.compile(r"^m_EditorVersion:\s*(\S+)")
_PRODUCT = re.compile(r"^\s*productName:\s*(.+?)\s*$")
_SCENE_ITEM = re.compile(r"^\s*-\s*enabled:\s*(\d)")
_SCENE_FIELD = re.compile(r"^\s*(path|guid):\s*(.*?)\s*$")
_ADDRESS_GUID = re.compile(r"^\s*-\s*m_GUID:\s*([0-9a-f]{32})\b")
_ADDRESS = re.compile(r"^\s*m_Address:\s*(\S.*?)\s*$")
_VERSION_FILE = "projectsettings/projectversion.txt"
#: Built into the editor. Thirty lines of these in a manifest say nothing about the project.
_MODULES = "com.unity.modules."
#: Compiled code a project carries in ``Assets/Plugins``.
_BINARIES = (".dll", ".so", ".dylib", ".a", ".aar", ".jar", ".bundle", ".framework")
_TECH = ["csharp", "unity"]


@dataclass
class BuildScene:
    """One row of the build scene list in ``EditorBuildSettings.asset``."""

    enabled: bool
    line: int
    path: str = ""
    guid: str = ""


@dataclass
class Tables:
    """Everything a resolver looks up, read once per source."""

    #: GUID to the file (or folder) its ``.meta`` describes.
    guids: dict[str, str] = field(default_factory=dict)
    #: Folders holding ``ProjectSettings``. ``""`` is the source root.
    roots: list[str] = field(default_factory=list)
    #: Assembly name to its ``.asmdef``.
    assemblies: dict[str, str] = field(default_factory=dict)
    #: Project root to its enabled build scenes, in build-index order.
    build: dict[str, list[str]] = field(default_factory=dict)
    #: Addressables address to the assets a group table gives it.
    addresses: dict[str, list[str]] = field(default_factory=dict)
    #: ``Resources.Load`` key (path under a ``Resources`` folder, no extension) to files.
    resources: dict[str, list[str]] = field(default_factory=dict)


def guid_table(files: SourceFiles) -> dict[str, str]:
    """GUIDs from ``.meta`` side files. The pack ignores them, so they are in ``generated``."""
    table: dict[str, str] = {}
    for meta in files.generated:
        if not meta.endswith(".meta"):
            continue
        for line in files.lines(meta)[:4]:
            if match := _META_GUID.match(line):
                table[match.group(1)] = meta[: -len(".meta")]
                break
    return table


def project_roots(files: SourceFiles) -> list[str]:
    return sorted(
        path[: -len(_VERSION_FILE)].rstrip("/")
        for path in files.named("ProjectVersion.txt")
        if path.lower().endswith(_VERSION_FILE)
    )


def _under(root: str, relative: str) -> str:
    return "/".join(part for part in (root, relative) if part)


def _project_of(path: str, roots: list[str]) -> str | None:
    """The nearest project folder above a file. None when the file is in no project."""
    best: str | None = None
    for root in roots:
        inside = not root or path.startswith(root + "/")
        if inside and (best is None or len(root) > len(best)):
            best = root
    return best if best is not None or len(roots) != 1 else roots[0]


def _json(files: SourceFiles, path: str) -> dict[str, Any]:
    """A JSON file as a table. Unity writes some with a byte-order mark."""
    try:
        data = json.loads((files.text(path) or "").lstrip("﻿"))
    except ValueError:
        return {}
    return data if isinstance(data, dict) else {}


def _strings(value: Any) -> list[str]:
    return [v for v in value if isinstance(v, str)] if isinstance(value, list) else []


def _line_of(lines: list[str], needle: str) -> int | None:
    return next((n for n, line in enumerate(lines, start=1) if needle in line), None)


def build_scenes(lines: list[str]) -> list[BuildScene]:
    """The rows under ``m_Scenes`` in ``EditorBuildSettings.asset``, in file order."""
    scenes: list[BuildScene] = []
    for number, line in enumerate(lines, start=1):
        if match := _SCENE_ITEM.match(line):
            scenes.append(BuildScene(match.group(1) == "1", number))
        elif scenes and (match := _SCENE_FIELD.match(line)):
            setattr(scenes[-1], match.group(1), match.group(2))
        elif scenes and not line.startswith("    "):
            break  # the list ended: `m_configObjects` and what follows are not scenes
    return scenes


def _scene_path(scene: BuildScene, root: str, guids: dict[str, str], known: set[str]) -> str:
    """Where a build scene is now. The GUID wins: the written path goes stale on a rename."""
    by_guid = guids.get(scene.guid)
    if by_guid and by_guid in known:
        return by_guid
    return _under(root, scene.path)


def _build_lists(
    files: SourceFiles, roots: list[str], guids: dict[str, str]
) -> dict[str, list[tuple[str, int]]]:
    """Per project: ``(scene path, line)`` for each enabled build scene, in build order."""
    known = set(files.files)
    out: dict[str, list[tuple[str, int]]] = {}
    for root in roots:
        settings = _under(root, "ProjectSettings/EditorBuildSettings.asset")
        scenes = build_scenes(files.lines(settings)) if settings in known else []
        out[root] = [
            (_scene_path(s, root, guids, known), s.line) for s in scenes if s.enabled and s.path
        ]
    return out


def _assemblies(files: SourceFiles) -> dict[str, str]:
    out: dict[str, str] = {}
    for path in files.with_suffix(".asmdef"):
        name = _json(files, path).get("name")
        if isinstance(name, str) and name:
            out.setdefault(name, path)
    return out


def _addresses(files: SourceFiles, guids: dict[str, str]) -> dict[str, list[str]]:
    """Addressables group tables: each entry is a ``m_GUID`` line, then its ``m_Address``."""
    out: dict[str, list[str]] = {}
    for path in files.with_suffix(".asset"):
        current: str | None = None
        for line in files.lines(path):
            if match := _ADDRESS_GUID.match(line):
                current = match.group(1)
            elif current and (match := _ADDRESS.match(line)):
                target = guids.get(current)
                if target and target not in out.setdefault(match.group(1), []):
                    out[match.group(1)].append(target)
                current = None
    return out


def _resources(files: SourceFiles) -> dict[str, list[str]]:
    """What ``Resources.Load`` can name: files under any ``Resources`` folder, then folders."""
    out: dict[str, list[str]] = {}
    for path in files.files:
        _, found, rest = ("/" + path).rpartition("/Resources/")
        if found and rest:
            out.setdefault(rest.rsplit(".", 1)[0] if "." in rest else rest, []).append(path)
    for folder in sorted(files.folders):
        _, found, rest = ("/" + folder).rpartition("/Resources/")
        if found and rest:
            out.setdefault(rest, [folder])  # `Resources.LoadAll("folder")`
    return out


def tables(files: SourceFiles) -> Tables:
    guids = guid_table(files)
    roots = project_roots(files)
    build = _build_lists(files, roots, guids)
    return Tables(
        guids=guids,
        roots=roots,
        assemblies=_assemblies(files),
        build={root: [path for path, _ in rows] for root, rows in build.items()},
        addresses=_addresses(files, guids),
        resources=_resources(files),
    )


def _tables(index: RefIndex) -> Tables:
    if "unity" not in index.cache:
        index.cache["unity"] = tables(index.files)
    return index.cache["unity"]


def _known(index: RefIndex, path: str | None) -> str | None:
    """A path only if the source really has it, as a file or as a folder."""
    if path and (index.exists(path) or path in index.files.folders):
        return path
    return None


@resolver("unity-guid")
def resolve_guid(index: RefIndex, origin: str, target: str) -> str | None:
    """A GUID is the one written in the target's ``.meta``."""
    return _known(index, _tables(index).guids.get(target))


@resolver("unity-assembly")
def resolve_assembly(index: RefIndex, origin: str, target: str) -> str | None:
    """An assembly reference: ``GUID:`` of an ``.asmdef``, or an assembly name."""
    found = _tables(index)
    if target.startswith("GUID:"):
        path = found.guids.get(target.removeprefix("GUID:"))
        return path if path and path.endswith(".asmdef") and index.exists(path) else None
    return found.assemblies.get(target)


@resolver("unity-resource")
def resolve_resource(index: RefIndex, origin: str, target: str) -> list[str] | None:
    """``Resources.Load("UI/Menu")`` is ``<any>/Resources/UI/Menu.<any extension>``."""
    return _tables(index).resources.get(target.strip("/")) or None


def _scenes_named(index: RefIndex, name: str, built: list[str]) -> list[str]:
    """Scenes a name or path can mean. Unity only loads the ones in the build list."""
    wanted = "/" + name.removesuffix(".unity").strip("/") + ".unity"
    scenes = [p for p in index.files.with_suffix(".unity") if ("/" + p).endswith(wanted)]
    return [p for p in scenes if p in built] or scenes


@resolver("unity-scene")
def resolve_scene(index: RefIndex, origin: str, target: str) -> str | list[str] | None:
    """``LoadScene("Level1")``, ``LoadScene("Assets/Scenes/Level1.unity")`` or ``LoadScene(1)``."""
    found = _tables(index)
    root = _project_of(origin, found.roots)
    built = found.build.get(root, []) if root is not None else []
    if target.isdigit():
        return built[int(target)] if int(target) < len(built) else None
    return _scenes_named(index, target, built) or None


@resolver("unity-address")
def resolve_address(index: RefIndex, origin: str, target: str) -> list[str] | None:
    """An Addressables address, through the group tables."""
    paths = [p for p in _tables(index).addresses.get(target, []) if _known(index, p)]
    return paths or None


def _project_units(files: SourceFiles, found: Findings, roots: list[str]) -> dict[str, str]:
    """One unit per project folder. Returns root -> unit name."""
    names: dict[str, str] = {}
    known = set(files.files)
    for root in roots:
        manifest = next(p for p in files.named("ProjectVersion.txt") if p.lower() == _under(root, _VERSION_FILE).lower())  # fmt: skip
        name = root.rsplit("/", 1)[-1] or files.root.name
        settings = _under(root, "ProjectSettings/ProjectSettings.asset")
        for line in files.lines(settings) if settings in known else []:
            if match := _PRODUCT.match(line):
                name = match.group(1).strip("'\"") or name
                break
        detail: dict[str, Any] = {}
        for line in files.lines(manifest):
            if match := _VERSION.match(line):
                detail["editor"] = match.group(1)
        names[root] = name
        found.units.append(Unit("unity-project", name, root or ".", manifest, list(_TECH), detail))
    return names


def _source_kind(written: str) -> str:
    if written.startswith("file:"):
        return "local-package"
    if written.startswith(("http", "git", "ssh")) or ".git" in written:
        return "git-package"
    return "package"


def _package_dependencies(
    files: SourceFiles, found: Findings, unit: str, manifest: str, detail: dict[str, Any]
) -> None:
    """``dependencies`` of a ``Packages/manifest.json`` or a package's ``package.json``."""
    dependencies = _json(files, manifest).get("dependencies")
    if not isinstance(dependencies, dict):
        return
    lines = files.lines(manifest)
    modules = 0
    for name, written in dependencies.items():
        if name.startswith(_MODULES):
            modules += 1
            continue
        kind = _source_kind(written) if isinstance(written, str) else "package"
        line = _line_of(lines, f'"{name}"')
        found.dependencies.append(Dependency(unit, name, kind, manifest, line))
    if modules:
        detail["engine_modules"] = modules


def _is_package(files: SourceFiles, manifest: str, roots: list[str], metas: set[str]) -> bool:
    """A ``package.json`` Unity imports: it has a ``.meta``, or sits in a project's ``Packages``."""
    if manifest + ".meta" in metas:
        return True
    folder = manifest.rpartition("/")[0]
    return any(folder.rpartition("/")[0] == _under(root, "Packages") for root in roots)


def _package_units(files: SourceFiles, found: Findings, roots: list[str]) -> None:
    metas = {p for p in files.generated if p.endswith(".meta")}
    for manifest in files.named("package.json"):
        if not _is_package(files, manifest, roots, metas):
            continue
        data = _json(files, manifest)
        folder = manifest.rpartition("/")[0]
        name = data.get("name") if isinstance(data.get("name"), str) else folder.rsplit("/", 1)[-1]
        detail: dict[str, Any] = {
            key: data[key] for key in ("version", "unity") if isinstance(data.get(key), str)
        }
        unit = Unit("unity-package", str(name), folder or ".", manifest, list(_TECH), detail)
        found.units.append(unit)
        _package_dependencies(files, found, unit.name, manifest, detail)


def _scope(data: dict[str, Any]) -> str:
    """``tests``, ``editor`` or ``runtime``: which build an assembly definition is part of."""
    tests = (
        "TestAssemblies" in _strings(data.get("optionalUnityReferences"))
        or "UNITY_INCLUDE_TESTS" in _strings(data.get("defineConstraints"))
        or "nunit.framework.dll" in _strings(data.get("precompiledReferences"))
    )
    if tests:
        return "tests"
    return "editor" if _strings(data.get("includePlatforms")) == ["Editor"] else "runtime"


def _assembly_units(files: SourceFiles, found: Findings, guids: dict[str, str]) -> list[str]:
    """One unit per ``.asmdef``, with what it may use. Returns the folders they govern."""
    by_path = {path: name for name, path in _assemblies(files).items()}
    folders: list[str] = []
    for manifest in files.with_suffix(".asmdef"):
        data = _json(files, manifest)
        folder = manifest.rpartition("/")[0]
        name = by_path.get(manifest) or manifest.rsplit("/", 1)[-1].rsplit(".", 1)[0]
        detail: dict[str, Any] = {"scope": _scope(data)}
        if platforms := _strings(data.get("includePlatforms")):
            detail["platforms"] = platforms
        found.units.append(
            Unit("unity-assembly", name, folder or ".", manifest, list(_TECH), detail)
        )
        folders.append(folder)
        lines = files.lines(manifest)
        for written in _strings(data.get("references")):
            target = (
                guids.get(written.removeprefix("GUID:"), "") if written.startswith("GUID:") else ""
            )
            on = by_path.get(target, written)
            found.dependencies.append(
                Dependency(name, on, "assembly", manifest, _line_of(lines, f'"{written}"'))
            )
    # An `.asmref` puts its folder's scripts into an assembly defined somewhere else.
    folders += [path.rpartition("/")[0] for path in files.with_suffix(".asmref")]
    return folders


def _governed(path: str, folders: list[str]) -> bool:
    return any(not folder or path.startswith(folder + "/") for folder in folders)


def _editor_folder(path: str) -> str | None:
    """The top-most folder named ``Editor`` above a file. Unity keeps it out of player builds."""
    parts = path.split("/")[:-1]
    return "/".join(parts[: parts.index("Editor") + 1]) if "Editor" in parts else None


def _predefined_units(
    files: SourceFiles, found: Findings, roots: list[str], governed: list[str]
) -> None:
    """Scripts no ``.asmdef`` governs: ``Editor`` folders and ``Assets/Plugins`` build apart."""
    loose = [p for p in files.with_suffix(".cs") if not _governed(p, governed)]
    for folder in sorted({f for p in loose if (f := _editor_folder(p))}):
        scripts = sum(1 for p in loose if p.startswith(folder + "/"))
        found.units.append(
            Unit("unity-editor-folder", folder, folder, folder, list(_TECH),
                 {"assembly": "Assembly-CSharp-Editor", "scope": "editor", "scripts": scripts})
        )  # fmt: skip
    for root in roots:
        folder = _under(root, "Assets/Plugins")
        inside = [p for p in files.files if p.startswith(folder + "/")]
        if not inside:
            continue
        detail: dict[str, Any] = {}
        if any(p in loose and not _editor_folder(p) for p in inside):
            detail["assembly"] = "Assembly-CSharp-firstpass"
        binaries = sorted({p for p in inside if p.lower().endswith(_BINARIES)})
        found.units.append(Unit("unity-plugins", folder, folder, folder, ["unity"], detail))
        for path in binaries:
            found.dependencies.append(Dependency(folder, path.rsplit("/", 1)[-1], "library", path))


def _scene_entries(
    files: SourceFiles, found: Findings, roots: list[str], guids: dict[str, str]
) -> None:
    """The build scene list. Scene 0 is where the player starts, the rest are loaded by code."""
    for root, rows in _build_lists(files, roots, guids).items():
        if not rows:
            continue
        settings = _under(root, "ProjectSettings/EditorBuildSettings.asset")
        scene, line = rows[0]
        found.entry_points.append(
            EntryPoint("first-scene", scene, settings, line,
                       "The player starts. The engine loads the first enabled scene of the build list.",
                       trigger_kind="lifecycle")
        )  # fmt: skip
        if len(rows) > 1:
            found.entry_points.append(
                EntryPoint("build-scenes", f"{len(rows) - 1} more in the build list", settings,
                           rows[1][1], "A script loads the scene by name or by build index.",
                           count=len(rows) - 1, trigger_kind="event")
            )  # fmt: skip


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    guids = guid_table(files)
    roots = project_roots(files)
    names = _project_units(files, found, roots)
    for root in roots:
        manifest = _under(root, "Packages/manifest.json")
        if manifest in set(files.files):
            detail = next(u.detail for u in found.units if u.path == (root or "."))
            _package_dependencies(files, found, names[root], manifest, detail)
    _package_units(files, found, roots)
    governed = _assembly_units(files, found, guids)
    _predefined_units(files, found, roots, governed)
    _scene_entries(files, found, roots, guids)
    return found
