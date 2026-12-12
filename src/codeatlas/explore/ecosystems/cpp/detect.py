"""C and C++: targets from ``CMakeLists.txt``, and where an include points."""

from __future__ import annotations

import re

from ...refs import RefIndex
from ...survey import Dependency, Findings, SourceFiles, Unit
from .. import resolver

_TARGET = re.compile(r"^\s*add_(executable|library)\s*\(\s*([\w.+-]+)", re.I)
_LINK = re.compile(r"^\s*target_link_libraries\s*\(\s*([\w.+-]+)([^)]*)", re.I)
_SCOPES = {"PUBLIC", "PRIVATE", "INTERFACE"}


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    links: list[tuple[str, str, str, int]] = []
    for manifest in files.named("CMakeLists.txt"):
        folder = manifest.rpartition("/")[0] or "."
        for number, line in enumerate(files.lines(manifest), start=1):
            if match := _TARGET.match(line):
                kind = (
                    "cmake-executable"
                    if match.group(1).lower() == "executable"
                    else "cmake-library"
                )
                found.units.append(Unit(kind, match.group(2), folder, manifest, ["cpp", "cmake"]))
            elif match := _LINK.match(line):
                for name in match.group(2).split():
                    if name not in _SCOPES and not name.startswith("$"):
                        links.append((match.group(1), name, manifest, number))
    targets = {u.name for u in found.units}
    for unit, on, manifest, number in links:
        if unit in targets:
            kind = "project" if on in targets else "package"
            found.dependencies.append(Dependency(unit, on, kind, manifest, number))
    return found


@resolver("cpp-include")
def resolve_include(index: RefIndex, origin: str, target: str) -> str | None:
    """A quoted include: beside the including file first, then a unique match by path ending."""
    beside = index.join(origin.rpartition("/")[0], target)
    if index.exists(beside):
        return beside
    if "cpp" not in index.cache:
        endings: dict[str, list[str]] = {}
        for path in index.all:
            if path.endswith((".h", ".hpp", ".hh", ".hxx", ".inl")):
                parts = path.split("/")
                for n in range(1, len(parts) + 1):
                    endings.setdefault("/".join(parts[-n:]), []).append(path)
        index.cache["cpp"] = endings
    wanted = index.join("", target)
    found = index.cache["cpp"].get(wanted, [])
    return found[0] if len(found) == 1 else None
