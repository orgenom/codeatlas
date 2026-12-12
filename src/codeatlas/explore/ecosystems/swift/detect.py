"""Swift: what ``Package.swift`` declares, ``@main`` types, and imports between targets.

``Package.swift`` is Swift code, not data. It is read as text: comments are blanked, then each
``.target(...)``, ``.library(...)`` or ``.package(...)`` call is cut out by matching brackets
and its labelled string arguments are read. Targets built in a loop, names held in constants
and anything behind ``#if`` are not seen.
"""

from __future__ import annotations

import re
from collections.abc import Iterator
from typing import Any

from ...refs import RefIndex
from ...survey import Dependency, EntryPoint, Findings, SourceFiles, Unit
from .. import resolver
from ..shared.swift_source import (
    Package,
    packages,
    swift_modules,
)

_MAIN = re.compile(r"^\s*@main\b(.*)$")
_TYPE = re.compile(r"\b(?:struct|class|enum|actor)\s+(\w+)\s*(?::\s*([^{]*))?")
#: Conformances the swiftui_uikit pack reports as an app, a widget or an extension start.
_APP_TYPES = re.compile(
    r"\b(?:App|UIApplicationDelegate|NSApplicationDelegate|Widget|WidgetBundle|AppExtension)\b"
)
_COMMAND = re.compile(r"\b(?:Async)?ParsableCommand\b")


def _package_findings(package: Package, local_names: dict[str, str]) -> Findings:
    found = Findings()
    detail: dict[str, Any] = {"targets": [t.name for t in package.targets]}
    if package.products:
        detail["products"] = package.products
    if package.tools:
        detail["swift_tools"] = package.tools
    if package.binaries:
        detail["binary_targets"] = package.binaries
    found.units.append(
        Unit("swift-package", package.name, package.folder, package.manifest, ["swift", "swiftpm"], detail)
    )  # fmt: skip
    for name, line, local in package.packages:
        on = local_names.get(local, name) if local else name
        kind = "project" if local else "package"
        found.dependencies.append(Dependency(package.name, on, kind, package.manifest, line))
    own = {t.name for t in package.targets} | {name for name, _, local in package.packages if local}
    for target in package.targets:
        if target.path:
            found.units.append(
                Unit(target.kind, target.name, target.path, package.manifest, ["swift", "swiftpm"])
            )
        for on, source, line in target.needs:
            kind = "project" if {on, source} & own else "package"
            found.dependencies.append(Dependency(target.name, on, kind, package.manifest, line))
    return found


def _declared(lines: list[str], index: int) -> re.Match[str] | None:
    """The type declaration an ``@main`` on line ``index`` belongs to: that line or the next few."""
    rest = _MAIN.match(lines[index])
    for line in ([rest.group(1)] if rest else []) + lines[index + 1 : index + 4]:
        if match := _TYPE.search(line):
            return match
    return None


def main_types(files: SourceFiles) -> Iterator[EntryPoint]:
    """``@main`` types that are plain programs or command-line tools. Apps are another pack's."""
    for path in files.with_suffix(".swift"):
        if "@main" not in (files.text(path) or ""):
            continue
        lines = files.lines(path)
        for index, line in enumerate(lines):
            if not _MAIN.match(line):
                continue
            match = _declared(lines, index)
            inherits = (match.group(2) or "") if match else ""
            if _APP_TYPES.search(inherits):
                continue
            name = match.group(1) if match else path
            if _COMMAND.search(inherits):
                yield EntryPoint("cli", name, path, index + 1,
                                 "Someone runs the command with arguments.", trigger_kind="person")  # fmt: skip
            else:
                yield EntryPoint("program", name, path, index + 1,
                                 "The process starts and calls the type's static main().",
                                 trigger_kind="lifecycle")  # fmt: skip


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    all_packages = packages(files)
    local_names = {p.folder: p.name for p in all_packages}
    for package in all_packages:
        found.extend(_package_findings(package, local_names))
    found.entry_points.extend(main_types(files))
    return found


@resolver("swift-import")
def resolve_import(index: RefIndex, origin: str, target: str) -> str | None:
    """``import Module`` to one file of the target that builds the module, if it is in here."""
    return swift_modules(index).get(target)


@resolver("objc-import")
def resolve_objc_import(index: RefIndex, origin: str, target: str) -> str | None:
    """A quoted ``#import``: beside the file first, then the one header with that path ending."""
    beside = index.join(origin.rpartition("/")[0], target)
    if index.exists(beside):
        return beside
    if "objc-headers" not in index.cache:
        endings: dict[str, list[str]] = {}
        for path in index.all:
            if path.endswith(".h"):
                parts = path.split("/")
                for n in range(1, len(parts) + 1):
                    endings.setdefault("/".join(parts[-n:]), []).append(path)
        index.cache["objc-headers"] = endings
    found = index.cache["objc-headers"].get(index.join("", target), [])
    return found[0] if len(found) == 1 else None
