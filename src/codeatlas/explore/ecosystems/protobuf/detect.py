"""Protocol Buffers: packages, gRPC services, buf modules, and who generates stubs.

``.proto`` files are read line by line. A ``service`` or ``rpc`` inside a
``/* ... */`` comment would be counted, and an ``rpc`` whose signature starts
on the next line is seen without its types.
"""

from __future__ import annotations

import re
from typing import Any

from ...refs import RefIndex
from ...survey import Dependency, EntryPoint, Findings, Literal, SourceFiles, Unit
from .. import resolver
from ..shared.contract_files import Item, folder_of, join_path, local_path, yaml_items
from ..shared.proto_files import read_proto

#: Go stubs stay in the listing, because Go imports resolve to the files of a package folder.
_GO_STUBS = (".pb.go", ".pb.gw.go")
_STUB = re.compile(
    r"(?:_pb2(?:_grpc)?\.pyi?|\.pb(?:\.gw)?\.go|_grpc\.pb\.go|(?:\.grpc)?\.pb\.(?:cc|h)"
    r"|_(?:grpc_web_|grpc_)?pb\.(?:js|ts|d\.ts)|\.pb\.ts"
    r"|\.pb(?:json|grpc|enum)?\.dart)$"
)


def _protos(files: SourceFiles) -> Findings:
    found = Findings()
    packages: dict[str, dict[str, Any]] = {}
    for path in files.with_suffix(".proto"):
        proto = read_proto(files.lines(path))
        prefix = f"{proto.package}." if proto.package else ""
        if proto.package:
            found.literals.append(Literal("proto-package", proto.package, path, proto.package_line))
            seen = packages.setdefault(proto.package, {"first": path, "files": 0, "services": []})
            seen["files"] += 1
            seen["services"] += [s.name for s in proto.services]
        for service in proto.services:
            full = prefix + service.name
            stream = f" {service.streaming} of them stream." if service.streaming else ""
            found.entry_points.append(
                EntryPoint("grpc-service", full, path, service.line,
                           f"A client calls one of the service's RPCs.{stream}",
                           count=max(1, len(service.rpcs)), trigger_kind="request")
            )  # fmt: skip
            found.literals.append(Literal("grpc-service", full, path, service.line))
            found.literals += [
                Literal("grpc-method", f"/{full}/{name}", path, line) for name, line in service.rpcs
            ]
    for name, seen in sorted(packages.items()):
        detail = {"files": seen["files"]}
        if seen["services"]:
            detail["services"] = seen["services"]
        found.units.append(
            Unit(
                "proto-package", name, folder_of(seen["first"]), seen["first"], ["protobuf"], detail
            )
        )
    return found


# -- buf ---------------------------------------------------------------------------------


def _under(items: list[Item], *prefix: str) -> list[Item]:
    return [i for i in items if i.path[: len(prefix)] == prefix and len(i.path) > len(prefix)]


def _buf_modules(files: SourceFiles) -> Findings:
    """``buf.yaml``: v1 is one module where it sits. v2 lists ``modules[].path``."""
    found = Findings()
    for manifest in files.named("buf.yaml"):
        folder = folder_of(manifest)
        items = yaml_items(files.lines(manifest))
        name = next((i.value for i in items if i.path == ("name",) and i.value), None)
        listed = [i for i in items if i.path == ("modules", "-", "path") and i.value]
        roots = [join_path(folder, i.value or "") or "." for i in listed] or [folder]
        for root in roots:
            label = name or (root.rsplit("/", 1)[-1] if root != "." else files.root.name)
            found.units.append(Unit("buf-module", label, root, manifest, ["protobuf", "buf"]))
        for dep in [i for i in items if i.path == ("deps", "-") and i.value]:
            found.dependencies.append(
                Dependency(name or folder, dep.value or "", "buf-module", manifest, dep.line)
            )
    return found


_PLUGIN_KEYS = ("remote", "local", "plugin", "name", "protoc_builtin")
_INPUT_KEYS = (
    "directory",
    "module",
    "git_repo",
    "proto_file",
    "tarball",
    "zip_archive",
    "binary_image",
)


def _buf_gen(files: SourceFiles) -> Findings:
    """``buf.gen.yaml``: each plugin and where it writes, and (v2) the inputs it reads."""
    found = Findings()
    for manifest in files.named("buf.gen.yaml"):
        folder = folder_of(manifest)
        items = yaml_items(files.lines(manifest))
        plugin = ""
        sources = [
            local_path(files, folder, i.value or "")
            for i in _under(items, "inputs", "-") if i.path[-1] in _INPUT_KEYS and i.value
        ]  # fmt: skip
        for item in _under(items, "plugins", "-"):
            key = item.path[-1]
            if len(item.path) != 3 or not item.value:
                continue
            if key in _PLUGIN_KEYS:
                plugin = item.value.rsplit("/", 1)[-1].removeprefix("protoc-gen-")
            elif key == "out":
                found.units.append(_stub_unit(files, join_path(folder, item.value) or ".", manifest,
                                              f"buf:{plugin}" if plugin else "buf", sources))  # fmt: skip
        for item in _under(items, "inputs", "-"):
            if item.path[-1] in _INPUT_KEYS and item.value:
                found.dependencies.append(
                    Dependency(folder, local_path(files, folder, item.value), "codegen:buf",
                               manifest, item.line)
                )  # fmt: skip
    return found


def _stub_unit(
    files: SourceFiles, folder: str, manifest: str, tool: str, sources: list[str]
) -> Unit:
    detail: dict[str, Any] = {"generated": True, "by": tool}
    if sources:
        detail["from"] = sources
    held = any(path.startswith(folder + "/") for path in files.generated)
    if folder not in files.folders and folder != "." and not held:
        detail["absent"] = True
    name = folder.rsplit("/", 1)[-1] if folder != "." else "."
    return Unit("generated-code", name, folder, manifest, [tool.split(":")[0]], detail)


# -- protoc, written as a command or in a project file ------------------------------------

_PROTOC = re.compile(r"\bprotoc\b|\bgrpc_tools\.protoc\b|\bgrpc_tools_node_protoc\b")
_OUT = re.compile(r"""--([\w-]+?)_out=(?:[^\s:"']*:)?["']?([^\s"'\\]+)""")
_PROTO_ARG = re.compile(r"""(?:^|[\s"'=])([\w./*${}()-]+\.proto)\b""")
_CSPROJ = re.compile(r'<Protobuf\s+Include="([^"]+)"(?:[^>]*\bGrpcServices="(\w+)")?')
_COMMAND_NAMES = ("package.json", "makefile", "justfile", "taskfile.yml", "taskfile.yaml")
_COMMAND_SUFFIXES = (".sh", ".ps1", ".mk", ".go")


_CD = re.compile(r"""^\s*(?:cd|pushd|Set-Location|Push-Location)\s+["']?([^\s"';|&]+)""")


def _moved(base: str, here: str, to: str) -> str:
    """Where a script stands after ``cd TO``. A folder named by a variable (``cd src/$1``)
    is not one folder, so what it writes there is left as a template and not marked."""
    if any(c in to for c in "$%`{"):
        return "${cwd}"
    if to.startswith("/") or to.startswith("~"):
        return "${cwd}"
    if "${cwd}" in here:
        return here
    return join_path(here, to) or "."


def _protoc_lines(files: SourceFiles) -> Findings:
    """``protoc`` runs in scripts, make rules, package scripts and ``go:generate`` lines."""
    found = Findings()
    for path in files.files:
        low = path.lower()
        named = low.rsplit("/", 1)[-1] in _COMMAND_NAMES
        workflow = low.startswith(".github/workflows/")
        if not (named or workflow or low.endswith(_COMMAND_SUFFIXES)):
            continue
        base = "." if workflow else folder_of(path)
        here = base  # where a script stands after its last `cd`
        shell = low.endswith((".sh", ".ps1"))
        for number, line in enumerate(files.lines(path), start=1):
            if shell and (moved := _CD.match(line)):
                here = _moved(base, here, moved.group(1))
            if not _PROTOC.search(line) or (low.endswith(".go") and "go:generate" not in line):
                continue
            sources = [local_path(files, base, m) for m in _PROTO_ARG.findall(line)]
            for source in sources:
                found.dependencies.append(
                    Dependency(folder_of(path), source, "codegen:protoc", path, number)
                )
            for plugin, out in _OUT.findall(line):
                if out.strip("./") == "":  # written beside the sources: no folder to mark
                    continue
                found.units.append(
                    _stub_unit(
                        files, join_path(here, out) or ".", path, f"protoc:{plugin}", sources
                    )
                )
    return found


def _csproj(files: SourceFiles) -> Findings:
    """``<Protobuf Include=... GrpcServices=...>``: Grpc.Tools compiles it at build."""
    found = Findings()
    for path in files.with_suffix(".csproj"):
        for number, line in enumerate(files.lines(path), start=1):
            if match := _CSPROJ.search(line):
                role = (match.group(2) or "Both").lower()
                source = local_path(files, folder_of(path), match.group(1))
                found.dependencies.append(
                    Dependency(folder_of(path), source, f"grpc-{role}", path, number)
                )
    return found


def _checked_in_stubs(files: SourceFiles) -> Findings:
    """Folders holding committed stubs: the ones the pack left out of the counts, and Go's."""
    found = Findings()
    folders: dict[str, list[str]] = {}
    kept = [path for path in files.files if path.endswith(_GO_STUBS)]  # listed, see pack.toml
    for path in [*files.generated, *kept]:
        if _STUB.search(path):
            folders.setdefault(folder_of(path), []).append(path)
    stems = _by_stem(set(files.files))
    written = [path for path in files.files if not path.endswith(_GO_STUBS)]
    for folder, paths in sorted(folders.items()):
        sources = sorted({
            stems[stem] for stem in (_STUB.sub("", p.rsplit("/", 1)[-1]) for p in paths) if stem in stems
        })  # fmt: skip
        unit = _stub_unit(files, folder, sorted(paths)[0], "protoc", sources)
        unit.detail.pop("absent", None)
        unit.detail["files"] = len(paths)
        if any(folder_of(path) == folder for path in written):  # beside hand-written files
            unit.detail["mixed"] = True
        found.units.append(unit)
    return found


def detect(files: SourceFiles) -> Findings:
    found = _protos(files)
    for part in (_buf_modules, _buf_gen, _protoc_lines, _csproj, _checked_in_stubs):
        found.extend(part(files))
    found.units = [u for u in _one_per_folder(found.units) if not _is_template(u)]
    return found


def _is_template(unit: Unit) -> bool:
    """A stub folder a script writes to ``src/$1`` or ``${OUT}``: no one folder to name."""
    return unit.kind == "generated-code" and any(c in unit.path for c in "$%`{")


def _one_per_folder(units: list[Unit]) -> list[Unit]:
    """A stub folder named by a config and found on disk is one unit, with both facts."""
    known: dict[str, Unit] = {}
    out: list[Unit] = []
    for unit in units:
        first = known.get(unit.path) if unit.kind == "generated-code" else None
        if first is None:
            out.append(unit)
            if unit.kind == "generated-code":
                known[unit.path] = unit
        elif "files" in unit.detail:  # the same folder, seen on disk
            first.detail.pop("absent", None)
            first.detail.update({k: unit.detail[k] for k in ("files", "mixed") if k in unit.detail})
            first.detail.setdefault("from", unit.detail.get("from") or [])
    return out


# -- resolvers ---------------------------------------------------------------------------


def _by_stem(paths: set[str]) -> dict[str, str]:
    """``orders`` -> ``proto/orders.proto``, for stems only one .proto file has."""
    seen: dict[str, list[str]] = {}
    for path in paths:
        if path.endswith(".proto"):
            seen.setdefault(path.rsplit("/", 1)[-1][: -len(".proto")], []).append(path)
    return {stem: where[0] for stem, where in seen.items() if len(where) == 1}


def _roots(index: RefIndex) -> list[str]:
    """Folders an import path may start from: the source, buf modules, folders named proto(s)."""
    if "proto-roots" not in index.cache:
        roots = {""}
        for path in index.all:
            folder = path.rpartition("/")[0]
            if path.rsplit("/", 1)[-1] in ("buf.yaml", "buf.gen.yaml", "buf.work.yaml"):
                roots.add(folder)
                for item in yaml_items(index.files.lines(path)):
                    if item.path[-2:] in (("-", "path"), ("directories", "-")) and item.value:
                        roots.add(index.join(folder, item.value))
            parts = path.split("/")[:-1]
            roots.update(
                "/".join(parts[: n + 1]) for n, part in enumerate(parts)
                if part in ("proto", "protos", "protobuf")
            )  # fmt: skip
        index.cache["proto-roots"] = sorted(roots)
    return index.cache["proto-roots"]


@resolver("proto-import")
def resolve_import(index: RefIndex, origin: str, target: str) -> str | None:
    """``import "a/b.proto"`` is relative to an include root, which no file states for certain.

    Tried in order: the roots buf names and the usual ``proto`` folders, the
    importing file's own folder, then any one file whose path ends with the import.
    """
    for root in [*_roots(index), origin.rpartition("/")[0]]:
        path = index.join(root, target)
        if index.exists(path):
            return path
    ending = [p for p in index.all if p.endswith("/" + target)]
    return ending[0] if len(ending) == 1 else None


@resolver("proto-relative")
def resolve_relative(index: RefIndex, origin: str, target: str) -> str | None:
    path = index.join(origin.rpartition("/")[0], target)
    return path if index.exists(path) else None


@resolver("proto-stub")
def resolve_stub(index: RefIndex, origin: str, target: str) -> str | None:
    """A generated stub's name to the one ``.proto`` with that stem."""
    if "proto-stems" not in index.cache:
        index.cache["proto-stems"] = _by_stem(index.all)
    return index.cache["proto-stems"].get(target)
