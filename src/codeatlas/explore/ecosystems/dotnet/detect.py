""".NET: projects from ``*.csproj``. Line patterns live in ``pack.toml``."""

from __future__ import annotations

import re

from ...refs import RefIndex
from ...survey import Dependency, EntryPoint, Findings, SourceFiles, Unit
from .. import resolver

_TAG = r"<{0}>\s*([^<]+?)\s*</{0}>"
_REFERENCE = re.compile(r'<(ProjectReference|PackageReference)\s+Include="([^"]+)"')

_MAIN = re.compile(r"\bstatic\s+(?:async\s+)?(?:void|int|Task(?:<int>)?)\s+Main\s*\(")


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    for manifest in files.with_suffix(".csproj", ".fsproj", ".vbproj"):
        folder, _, file = manifest.rpartition("/")
        name = file.rsplit(".", 1)[0]
        text = files.text(manifest) or ""
        detail = {
            key: match.group(1)
            for key in ("OutputType", "TargetFramework", "TargetFrameworks")
            if (match := re.search(_TAG.format(key), text))
        }
        tech = ["csharp", "dotnet"] + (["wpf"] if "<UseWPF>true" in text else [])
        found.units.append(Unit("dotnet-project", name, folder or ".", manifest, tech, detail))
        for number, line in enumerate(text.splitlines(), start=1):
            for kind, include in _REFERENCE.findall(line):
                if kind == "ProjectReference":
                    target = include.replace("\\", "/").rsplit("/", 1)[-1].rsplit(".", 1)[0]
                    found.dependencies.append(Dependency(name, target, "project", manifest, number))
                else:
                    found.dependencies.append(
                        Dependency(name, include, "package", manifest, number)
                    )
    sources = files.with_suffix(".cs")
    for path in sources:
        # A Program.cs with a Main method is already found by the pattern table.
        if path.rsplit("/", 1)[-1] == "Program.cs" and not _MAIN.search(files.text(path) or ""):
            found.entry_points.append(EntryPoint("program", path, path, 1, "The process starts."))
    for path in files.named("app.xaml"):
        found.entry_points.append(
            EntryPoint("desktop-app", path, path, 1, "The user opens the app.")
        )
    return found


_NAMESPACE = re.compile(r"^\s*namespace\s+([\w.]+)")


@resolver("dotnet-namespace")
def resolve_namespace(index: RefIndex, origin: str, target: str) -> str | None:
    """A namespace is declared by many files, so the target is the folder they share."""
    if "dotnet" not in index.cache:
        declared: dict[str, list[str]] = {}
        for path in index.files.with_suffix(".cs"):
            for line in index.files.lines(path)[:60]:
                match = _NAMESPACE.match(line)
                if match:
                    declared.setdefault(match.group(1), []).append(path)
                    break
        folders: dict[str, str] = {}
        for name, paths in declared.items():
            shared = paths[0].split("/")[:-1]
            for path in paths[1:]:
                parts = path.split("/")[:-1]
                keep = 0
                while keep < min(len(shared), len(parts)) and shared[keep] == parts[keep]:
                    keep += 1
                shared = shared[:keep]
            if shared:
                folders[name] = "/".join(shared)
        index.cache["dotnet"] = folders
    folder = index.cache["dotnet"].get(target)
    if folder is None or origin.startswith(folder + "/"):
        return None
    return folder
