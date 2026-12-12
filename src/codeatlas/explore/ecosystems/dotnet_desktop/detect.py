""".NET desktop: which projects are apps and in which UI framework, and XAML to class links.

The UI framework is a property or package inside a ``.csproj``, so it is read here. Line
patterns live in ``pack.toml``.
"""

from __future__ import annotations

import re

from ...refs import RefIndex
from ...survey import Findings, SourceFiles, Unit
from .. import resolver

_TAG = r"<{0}>\s*([^<]+?)\s*</{0}>"
#: ``(what a project file contains, the UI framework it proves)``. Old and new project styles.
_PROOFS = [
    (re.compile(r"<UseWPF>\s*true", re.I), "wpf"),
    (re.compile(r'<Reference\s+Include="PresentationFramework\b'), "wpf"),
    (re.compile(r"<UseWindowsForms>\s*true", re.I), "winforms"),
    (re.compile(r'<Reference\s+Include="System\.Windows\.Forms\b'), "winforms"),
    (re.compile(r"<UseWinUI>\s*true", re.I), "winui"),
    (re.compile(r'<PackageReference\s+Include="Microsoft\.WindowsAppSDK"'), "winui"),
    (re.compile(r"<UseMaui>\s*true", re.I), "maui"),
    (re.compile(r'<PackageReference\s+Include="Avalonia(?:\.Desktop)?"'), "avalonia"),
    (re.compile(r'<Reference\s+Include="System\.ServiceProcess\b'), "windows-service"),
    (re.compile(r'<PackageReference\s+Include="System\.ServiceProcess\.ServiceController"'), "windows-service"),
]  # fmt: skip
#: A MAUI project adds its Windows target in a second, conditional element.
_TARGETS = re.compile(r"<TargetFrameworks\b[^>]*>([^<]+)<")
_CLASS = re.compile(
    r"^\s*(?:(?:public|internal|private|protected|sealed|abstract|static|partial|file)\s+)*"
    r"(?:class|record|struct|interface)\s+(\w+)"
)
_PREFIX = re.compile(
    r"^(?:pack://application:,,,|avares://[^/]+|ms-appx://)?(?:/[^/;]+;component)?"
)


def frameworks(text: str) -> list[str]:
    """The UI frameworks a project file proves, in the order of the table above."""
    out: list[str] = []
    for pattern, name in _PROOFS:
        if name not in out and pattern.search(text):
            out.append(name)
    return out


def _unit(files: SourceFiles, manifest: str) -> Unit | None:
    text = files.text(manifest) or ""
    found = frameworks(text)
    if not found:
        return None
    folder, _, file = manifest.rpartition("/")
    output = re.search(_TAG.format("OutputType"), text)
    runs = bool(output and output.group(1).lower() in ("exe", "winexe", "appcontainerexe"))
    detail: dict[str, object] = {"ui": found}
    targets = ";".join(_TARGETS.findall(text))
    if targets and "maui" in found:
        # One MAUI project is built once per platform. The suffix is the platform.
        detail["platforms"] = sorted(
            {t.partition("-")[2].rstrip("0123456789.") for t in targets.split(";")} - {""}
        )
    kind = "dotnet-desktop-app" if runs else "dotnet-desktop-library"
    if found == ["windows-service"]:
        kind = "windows-service" if runs else "dotnet-desktop-library"
    name = file.rsplit(".", 1)[0]
    # The same project the dotnet pack lists: this one is folded into it, not a second unit.
    tech = ["csharp", "dotnet", *found]
    return Unit(kind, name, folder or ".", manifest, tech, detail, refines=True)


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    for manifest in files.with_suffix(".csproj", ".fsproj", ".vbproj"):
        unit = _unit(files, manifest)
        if unit:
            found.units.append(unit)
    return found


def class_files(index: RefIndex) -> dict[str, list[str]]:
    """Type name to the ``.cs`` files that declare it. Shared by the .NET packs through the cache."""
    if "dotnet-classes" not in index.cache:
        declared: dict[str, list[str]] = {}
        for path in index.files.with_suffix(".cs"):
            for line in index.files.lines(path):
                match = _CLASS.match(line)
                if match and path not in declared.setdefault(match.group(1), []):
                    declared[match.group(1)].append(path)
        index.cache["dotnet-classes"] = declared
    return index.cache["dotnet-classes"]


def _project_root(index: RefIndex, path: str) -> str:
    """The folder of the nearest project file above a file. ``""`` is the source root."""
    if "dotnet-project-folders" not in index.cache:
        index.cache["dotnet-project-folders"] = [
            f.rpartition("/")[0] for f in index.all if f.endswith((".csproj", ".fsproj", ".vbproj"))
        ]
    best = ""
    for folder in index.cache["dotnet-project-folders"]:
        if folder and path.startswith(folder + "/") and len(folder) > len(best):
            best = folder
    return best


@resolver("xaml-class")
def resolve_code_behind(index: RefIndex, origin: str, target: str) -> str | None:
    """``x:Class`` to the code-behind: the sibling ``.cs`` first, then the one file declaring it."""
    sibling = origin + ".cs"
    if index.exists(sibling):
        return sibling
    paths = class_files(index).get(target.rsplit(".", 1)[-1], [])
    return paths[0] if len(paths) == 1 else None


@resolver("xaml-source")
def resolve_source(index: RefIndex, origin: str, target: str) -> str | None:
    """A XAML path: relative to the file, or from the project root when it starts with ``/``."""
    rest = _PREFIX.sub("", target, count=1)
    rooted = rest.startswith("/") or rest != target
    base = _project_root(index, origin) if rooted else origin.rpartition("/")[0]
    path = index.join(base, rest)
    return path if index.exists(path) else None


@resolver("xaml-type")
def resolve_type(index: RefIndex, origin: str, target: str) -> str | None:
    """A class used in markup. A view's class points at its XAML, where the view is defined."""
    paths = class_files(index).get(target, [])
    behind = [p for p in paths if p.lower().endswith((".xaml.cs", ".axaml.cs"))]
    pick = behind[0] if len(behind) == 1 else paths[0] if len(paths) == 1 else None
    if pick and pick in behind and index.exists(pick[: -len(".cs")]):
        return pick[: -len(".cs")]
    return pick
