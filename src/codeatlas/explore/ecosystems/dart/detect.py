"""Dart: what each ``pubspec.yaml`` declares, which files start a program, and import URIs.

A Dart import names a file by URI. ``package:name/x.dart`` is ``lib/x.dart`` of the package
whose pubspec says ``name: name``, wherever that pubspec is in the source. Anything else is a
path relative to the importing file.
"""

from __future__ import annotations

import re
from collections.abc import Iterator
from typing import Any

from ...refs import RefIndex
from ...survey import Dependency, EntryPoint, Findings, SourceFiles, Unit
from .. import resolver, unit_of
from ..shared.pubspec import ITEM, Item, Pubspec, folder_of, join_path, pubspecs, yaml_items

#: What build_runner and protoc write next to the source. Mirrors the globs in pack.toml.
GENERATED = (
    ".g.dart", ".freezed.dart", ".gr.dart", ".mocks.dart",
    ".pb.dart", ".pbenum.dart", ".pbgrpc.dart", ".pbjson.dart",
)  # fmt: skip
#: Folders whose ``main`` functions are run by a test runner, not by anyone starting a program.
TEST_FOLDERS = {"test", "integration_test", "test_driver", "testing"}

#: A top-level ``main``: column 0, with or without a return type.
_MAIN = re.compile(r"^(?:[\w<>?]+\s+)?main\s*\(")
#: A Flutter app start. Those files belong to the flutter pack's `flutter-app` entry.
_RUN_APP = re.compile(r"\brunApp\(")
_NAME = re.compile(r"^name:\s*['\"]?([\w.-]+)")


def _inside(path: str, folder: str) -> str:
    """``path`` relative to a unit folder (``.`` is the source root)."""
    return path if folder == "." else path[len(folder) + 1 :]


def is_test(relative: str) -> bool:
    """A file a test runner starts: under ``test/`` and friends, or named ``*_test.dart``."""
    parts = relative.split("/")
    return relative.endswith("_test.dart") or bool(TEST_FOLDERS & set(parts[:-1]))


def _main_line(lines: list[str]) -> int | None:
    return next((n for n, text in enumerate(lines, 1) if _MAIN.match(text)), None)


def _program(path: str, relative: str, line: int) -> EntryPoint:
    top = relative.split("/", 1)[0]
    stem = path.rsplit("/", 1)[-1].removesuffix(".dart")
    if top == "tool":
        return EntryPoint("script", path, path, line, "Someone runs it with `dart run tool/...`.",
                          trigger_kind="person")  # fmt: skip
    if top == "bin":
        return EntryPoint("program", stem, path, line,
                          "Someone or a supervisor runs the executable (`dart run`, or a compiled binary).",
                          trigger_kind="lifecycle")  # fmt: skip
    return EntryPoint("program", path, path, line, "The Dart program starts.",
                      trigger_kind="lifecycle")  # fmt: skip


def _unit(spec: Pubspec, mains: list[str], generated: int, melos: list[str] | None) -> Unit:
    members = spec.listed("workspace")
    kind = "dart-workspace" if members else "dart-app" if mains else "dart-package"
    detail: dict[str, Any] = {}
    for key, path in (("version", ("version",)), ("publish_to", ("publish_to",)),
                      ("sdk", ("environment", "sdk")), ("resolution", ("resolution",))):  # fmt: skip
        if value := spec.value(*path):
            detail[key] = value
    if spec.sdks:
        detail["sdks"] = spec.sdks
    if members:
        detail["workspace"] = [join_path(spec.folder, m) for m in members]
    if melos is not None or spec.has("melos"):
        detail["melos"] = melos or spec.listed("melos", "packages") or True
    executables = sorted(
        {i.path[1] for i in spec.items if len(i.path) == 2 and i.path[0] == "executables"}
    )
    if executables:
        detail["executables"] = executables
    if mains:
        detail["mains"] = mains
    if generated:
        detail["generated_files"] = generated
    tech = ["dart", *spec.sdks]
    return Unit(kind, spec.name, spec.folder, spec.manifest, tech, detail)


def _dependencies(specs: list[Pubspec]) -> Iterator[Dependency]:
    """``project`` for a ``path:`` dependency or a package of this source, else ``package``.

    A Melos or workspace repository writes a sibling as a version (`core: ^1.0.0`) and links it
    locally, so a name that a pubspec here owns is a project link even without ``path:``.
    """
    local = {s.name for s in specs}
    by_folder = {s.folder: s.name for s in specs}
    for spec in specs:
        for dep in spec.deps:
            is_local = dep.path is not None or (dep.name in local and dep.name != spec.name)
            on = by_folder.get(dep.path, dep.name) if dep.path else dep.name
            kind = "project" if is_local else "package"
            yield Dependency(spec.name, on, kind, spec.manifest, dep.line)


def _melos(files: SourceFiles) -> dict[str, tuple[str, list[Item]]]:
    """Folder to ``(melos.yaml path, items)``. Melos 7 keeps its settings in the pubspec instead."""
    return {folder_of(p): (p, yaml_items(files.lines(p))) for p in files.named("melos.yaml")}


def _melos_packages(items: list[Item]) -> list[str]:
    return [i.value for i in items if i.path == ("packages", ITEM) and i.value]


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    specs = pubspecs(files)
    folders = [s.folder for s in specs]
    mains: dict[str, list[str]] = {}
    generated: dict[str, int] = {}
    for path in files.with_suffix(".dart"):
        owner = unit_of(path, folders)
        if path.endswith(GENERATED):
            generated[owner] = generated.get(owner, 0) + 1
            continue
        relative = _inside(path, owner)
        if is_test(relative):
            continue
        lines = files.lines(path)
        line = _main_line(lines)
        if line is None:
            continue
        mains.setdefault(owner, []).append(relative)
        if not any(_RUN_APP.search(text) for text in lines):
            found.entry_points.append(_program(path, relative, line))
    melos = _melos(files)
    for spec in specs:
        packages = _melos_packages(melos[spec.folder][1]) if spec.folder in melos else None
        own = sorted(mains.get(spec.folder, []))
        found.units.append(_unit(spec, own, generated.get(spec.folder, 0), packages))
        runner = next((d for d in spec.deps if d.name == "build_runner"), None)
        if runner:
            found.entry_points.append(
                EntryPoint("codegen", spec.name, spec.manifest, runner.line,
                           "Someone or CI runs `dart run build_runner build` (or `watch`).",
                           trigger_kind="pipeline")
            )  # fmt: skip
    for folder, (path, items) in sorted(melos.items()):
        if folder in folders:
            continue  # the pubspec beside it is the unit, and carries `melos` in its detail
        name = next((i.value for i in items if i.path == ("name",) and i.value), None)
        fallback = files.root.name if folder == "." else folder.rsplit("/", 1)[-1]
        detail = {"melos": _melos_packages(items)}
        found.units.append(
            Unit("dart-workspace", name or fallback, folder, path, ["dart", "melos"], detail)
        )
    found.dependencies.extend(_dependencies(specs))
    return found


def package_roots(index: RefIndex) -> dict[str, str]:
    """Package name to the folder of its pubspec (``""`` is the source root)."""
    if "dart" not in index.cache:
        roots: dict[str, str] = {}
        for manifest in sorted(f for f in index.all if f.rsplit("/", 1)[-1] == "pubspec.yaml"):
            for line in index.files.lines(manifest):
                if match := _NAME.match(line):
                    roots.setdefault(match.group(1), manifest.rpartition("/")[0])
                    break
        index.cache["dart"] = roots
    return index.cache["dart"]


@resolver("dart-uri")
def resolve_uri(index: RefIndex, origin: str, target: str) -> str | None:
    """An import, export or part URI to a file, when a package of this source owns it."""
    if target.startswith("dart:"):
        return None
    if target.startswith("package:"):
        name, _, rest = target.removeprefix("package:").partition("/")
        root = package_roots(index).get(name)
        if root is None or not rest:
            return None
        path = index.join(root, f"lib/{rest}")
    else:
        path = index.join(origin.rpartition("/")[0], target)
    return path if index.exists(path) else None
