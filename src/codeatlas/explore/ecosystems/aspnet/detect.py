"""ASP.NET Core: which projects are web or worker hosts, and what no single line can say.

A framework is a line inside a ``.csproj`` (an ``Sdk=`` attribute, a framework or package
reference), so the project kind is read here. Line patterns live in ``pack.toml``.
"""

from __future__ import annotations

import re

from ...refs import RefIndex
from ...survey import Dependency, EntryPoint, Findings, SourceFiles, Unit
from .. import resolver

_SDK = re.compile(r'<(?:Project|Sdk)\b[^>]*\b(?:Sdk|Name)="([\w.]+)')
_PACKAGE = re.compile(r'<(?:PackageReference|FrameworkReference)\s+Include="([^"]+)"')
_PROTOBUF = re.compile(r'<Protobuf\s+Include="([^"]+)"([^>]*)')
_GRPC_SIDE = re.compile(r'GrpcServices="(\w+)"')

#: What the project's SDK says it is. The first one found wins.
_KIND_OF_SDK = {
    "Microsoft.NET.Sdk.Web": "aspnet-app",
    "Microsoft.NET.Sdk.BlazorWebAssembly": "blazor-wasm-app",
    "Microsoft.NET.Sdk.Worker": "dotnet-worker",
    "Microsoft.NET.Sdk.Razor": "razor-library",
}
#: A package whose name starts with the key adds the tech tag.
_TECH_OF_PACKAGE = {
    "Grpc.AspNetCore": "grpc",
    "Grpc.Net.Client": "grpc",
    "Microsoft.AspNetCore.SignalR": "signalr",
    "Microsoft.AspNetCore.Components": "blazor",
    "Microsoft.AspNetCore.OpenApi": "openapi",
    "Swashbuckle.AspNetCore": "openapi",
    "Microsoft.Extensions.Hosting.WindowsServices": "windows-service",
    "Microsoft.Extensions.Hosting.Systemd": "systemd",
}

_CONTROLLER = re.compile(
    r"\bclass\s+(\w+)\s*(?:\([^)]*\))?\s*:\s*[^{]*\b(?:Controller|ControllerBase|ODataController)\b"
)
#: The lines the dotnet pack already reports as ``http-routes``.
_VERB = re.compile(
    r"^\s*\[Http(?:Get|Post|Put|Patch|Delete)\b|\.Map(?:Get|Post|Put|Patch|Delete)\("
)
_ACTION = re.compile(
    r"^\s*public\s+(?:async\s+|virtual\s+|override\s+)*[\w<>\[\]?., ]+?\s+(\w+)\s*\("
)
_CLASS = re.compile(
    r"^\s*(?:(?:public|internal|private|protected|sealed|abstract|static|partial|file)\s+)*"
    r"(?:class|record|struct|interface)\s+(\w+)"
)


def project_kind(text: str) -> tuple[str, str] | None:
    """``(unit kind, the line that proves it)`` for a project file, or None if it is not a host."""
    for sdk in _SDK.findall(text):
        if sdk in _KIND_OF_SDK:
            return _KIND_OF_SDK[sdk], sdk
    if "Microsoft.AspNetCore.App" in _PACKAGE.findall(text):
        return "aspnet-library", "FrameworkReference Microsoft.AspNetCore.App"
    return None


def _tech(kind: str, packages: list[str], has_proto: bool) -> list[str]:
    tech = ["csharp", "dotnet"] + ([] if kind == "dotnet-worker" else ["aspnet"])
    if kind == "blazor-wasm-app":
        tech.append("blazor")
    for package in packages:
        for prefix, tag in _TECH_OF_PACKAGE.items():
            if package.startswith(prefix) and tag not in tech:
                tech.append(tag)
    if has_proto and "grpc" not in tech:
        tech.append("grpc")
    return tech


def _project(files: SourceFiles, manifest: str, found: Findings) -> None:
    text = files.text(manifest) or ""
    kind = project_kind(text)
    if kind is None:
        return
    folder, _, file = manifest.rpartition("/")
    name = file.rsplit(".", 1)[0]
    protos = _PROTOBUF.findall(text)
    tech = _tech(kind[0], _PACKAGE.findall(text), bool(protos))
    # The same project the dotnet pack lists: this one is folded into it, not a second unit.
    detail = {"proof": kind[1]}
    found.units.append(Unit(kind[0], name, folder or ".", manifest, tech, detail, refines=True))
    for number, line in enumerate(text.splitlines(), start=1):
        for include, rest in _PROTOBUF.findall(line):
            side = _GRPC_SIDE.search(rest)
            role = side.group(1).lower() if side else "both"
            path = "/".join(p for p in (folder, include.replace("\\", "/")) if p)
            found.dependencies.append(Dependency(name, path, f"grpc-{role}", manifest, number))


def _controller(files: SourceFiles, path: str) -> EntryPoint | None:
    """A controller routed by convention: no verb attribute, so the dotnet pack sees nothing."""
    lines = files.lines(path)
    first = next(
        ((n, m.group(1)) for n, line in enumerate(lines, 1) if (m := _CONTROLLER.search(line))),
        None,
    )
    if first is None or any(_VERB.search(line) for line in lines):
        return None
    number, name = first
    actions = [m.group(1) for line in lines if (m := _ACTION.match(line))]
    count = sum(1 for action in actions if action != name)
    if not count:
        return None
    trigger = "A client sends a request. A route template elsewhere picks the action by name."
    return EntryPoint("http-routes", name, path, number, trigger, count, "request")


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    for manifest in files.with_suffix(".csproj", ".fsproj", ".vbproj"):
        _project(files, manifest, found)
    for path in files.with_suffix("controller.cs"):
        entry = _controller(files, path)
        if entry:
            found.entry_points.append(entry)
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


@resolver("aspnet-type")
def resolve_type(index: RefIndex, origin: str, target: str) -> str | None:
    """The one file declaring a class named in a composition line. Ambiguous names give nothing."""
    paths = class_files(index).get(target, [])
    return paths[0] if len(paths) == 1 else None
