"""Rust: what ``Cargo.toml`` says is built, and where a module path points.

Cargo's rules are fixed, so everything here is the same in every Rust project:
which files are targets, which crates a crate depends on by path, and which file
a ``mod`` or a ``use`` names. What a crate is *for* is left to the agent.
"""

from __future__ import annotations

import re
from typing import Any

from ....paths import glob_to_regex
from ...refs import RefIndex
from ...survey import Dependency, EntryPoint, Findings, SourceFiles, Unit
from .. import resolver
from ..shared.cargo import (
    Cargo,
    Crate,
    dependency_names,
    dependency_specs,
    join_path,
    load,
    resolve_dependency,
    table_of,
)

#: Dependencies worth naming in a unit's ``tech``: they decide which field guide applies.
FRAMEWORKS = ("axum", "actix-web", "rocket", "warp", "tonic", "clap", "tokio", "bevy")
#: Build dependencies that prove a boundary with C.
FFI_TOOLS = ("cbindgen", "bindgen", "cc", "cmake", "cxx-build", "pyo3-build-config", "napi-build")
#: Folders whose files are each a crate root of their own, beside the library.
_ROOT_FOLDERS = ("src/bin", "examples", "tests", "benches")

_MAIN = re.compile(r"^\s*(?:pub\s+)?(?:async\s+)?fn\s+main\s*\(")
_FN = re.compile(r"^\s*(?:pub\s+)?(?:async\s+)?fn\s+\w+")
#: ``#[tokio::main]``, ``#[actix_web::main]``, ``#[launch]``, ``#[cortex_m_rt::entry]``.
_RUNTIME = re.compile(r"^\s*#\[((?:\w+::)*(?:main|launch|entry))\b")
_EXTERN = re.compile(r'^\s*(?:unsafe\s+)?extern\s+"C"\s*\{')


def _members(cargo: Cargo, root: str) -> list[str]:
    """Names of the crates a ``[workspace]`` lists: ``members`` globs minus ``exclude``."""
    workspace = table_of(cargo.manifests[root], "workspace")

    def matcher(key: str) -> list[re.Pattern[str]]:
        globs = workspace.get(key)
        return [
            glob_to_regex(join_path(root, g))
            for g in (globs if isinstance(globs, list) else [])
            if isinstance(g, str)
        ]

    members, excluded = matcher("members"), matcher("exclude")
    return sorted(
        crate.name
        for folder, crate in cargo.crates.items()
        if any(rx.fullmatch(folder) for rx in members)
        and not any(rx.fullmatch(folder) for rx in excluded)
    )


def _line_of(lines: list[str], key: str) -> int | None:
    """Where a manifest writes a dependency: ``key = ...`` or ``[dependencies.key]``."""
    rx = re.compile(
        rf"^\s*(?:{re.escape(key)}\s*=|\[[\w.'\"()=\s-]*dependencies\.{re.escape(key)}\])"
    )
    return next((n for n, line in enumerate(lines, start=1) if rx.match(line)), None)


def _start(lines: list[str]) -> tuple[int, str | None]:
    """The line a program starts at, and the runtime attribute on it (``tokio::main``)."""
    attr: tuple[str, int] | None = None
    for number, line in enumerate(lines, start=1):
        if match := _RUNTIME.match(line):
            attr = (match.group(1), number)
            continue
        near = attr is not None and number - attr[1] <= 3
        if _MAIN.match(line):
            return number, attr[0] if attr and near else None
        if attr and near and _FN.match(line):  # `#[launch] fn rocket()` has no `fn main`
            return number, attr[0]
    return 1, None


def _ffi(crate: Crate, files: SourceFiles, sources: list[str]) -> list[str]:
    """Facts that prove a boundary with another language. Each is read off a file."""
    package, lib = table_of(crate.data, "package"), table_of(crate.data, "lib")
    facts: list[str] = []
    if crate.name.endswith("-sys"):
        facts.append("sys-crate")
    if isinstance(package.get("links"), str):
        facts.append(f"links={package['links']}")
    kinds = lib.get("crate-type") or lib.get("crate_type") or []
    facts += [k for k in ("cdylib", "staticlib") if isinstance(kinds, list) and k in kinds]
    tools = {key for section, key, _ in dependency_specs(crate) if section == "build-dependencies"}
    if join_path(crate.folder, "cbindgen.toml") in files.files:
        tools.add("cbindgen")
    facts += [tool for tool in FFI_TOOLS if tool in tools]
    if any(_EXTERN.match(line) for path in sources for line in files.lines(path)):
        facts.append('extern "C" block')
    return facts


def _detail(crate: Crate, files: SourceFiles, sources: list[str]) -> dict[str, Any]:
    lib = table_of(crate.data, "lib")
    targets: dict[str, Any] = {
        "lib": crate.lib,
        "bins": sorted(crate.bins),
        "examples": len(crate.examples),
        "benches": len(crate.benches),
        "tests": len(crate.tests),
        "build": crate.build,
    }
    detail: dict[str, Any] = {
        "targets": {k: v for k, v in targets.items() if v},
        "proc_macro": bool(lib.get("proc-macro") or lib.get("proc_macro")),
        "features": sorted(table_of(crate.data, "features")),
        "ffi": _ffi(crate, files, sources),
    }
    return {k: v for k, v in detail.items() if v}


def _kind(crate: Crate, detail: dict[str, Any]) -> str:
    if detail.get("proc_macro"):
        return "rust-proc-macro"
    return "rust-binary" if crate.bins else "rust-library"


def _entries(crate: Crate, files: SourceFiles) -> list[EntryPoint]:
    """One candidate per binary, one for the examples, one for the build script."""
    out: list[EntryPoint] = []
    for name, path in sorted(crate.bins.items()):
        line, runtime = _start(files.lines(path))
        how = f" The async runtime is set up by `#[{runtime}]`." if runtime else ""
        out.append(
            EntryPoint("program", name, path, line, f"The process starts.{how}",
                       trigger_kind="lifecycle")
        )  # fmt: skip
    if crate.examples:
        paths = sorted(crate.examples.values())
        name = next(iter(crate.examples)) if len(paths) == 1 else f"{len(paths)} examples"
        out.append(
            EntryPoint("example", name, paths[0], _start(files.lines(paths[0]))[0],
                       "Someone runs `cargo run --example`.", len(paths), "person")
        )  # fmt: skip
    if crate.build:
        out.append(
            EntryPoint("build-script", crate.name, crate.build, _start(files.lines(crate.build))[0],
                       "Cargo runs it before compiling the crate.", trigger_kind="pipeline")
        )  # fmt: skip
    return out


def _dependencies(cargo: Cargo, crate: Crate, files: SourceFiles) -> list[Dependency]:
    lines = files.lines(crate.manifest)
    seen: set[str] = set()
    out: list[Dependency] = []
    for _, key, spec in dependency_specs(crate):
        name, target = resolve_dependency(cargo, crate, key, spec)
        if name not in seen and name != crate.name:
            seen.add(name)
            kind = "project" if target else "package"
            out.append(Dependency(crate.name, name, kind, crate.manifest, _line_of(lines, key)))
    return out


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    cargo = load(files)
    owned: dict[str, list[str]] = {folder: [] for folder in cargo.crates}
    for path in files.with_suffix(".rs"):
        crate = cargo.crate_of(path)
        if crate:
            owned[crate.folder].append(path)
    for folder, data in sorted(cargo.manifests.items()):
        if folder not in cargo.crates and "workspace" in data:  # a virtual manifest
            name = folder.rsplit("/", 1)[-1] if folder else files.root.name
            found.units.append(
                Unit("cargo-workspace", name, folder or ".", join_path(folder, "Cargo.toml"), ["rust"],
                     {"members": _members(cargo, folder)})
            )  # fmt: skip
    for folder, crate in sorted(cargo.crates.items()):
        sources = owned[folder]
        detail = _detail(crate, files, sources)
        if "workspace" in crate.data:
            detail["workspace_members"] = _members(cargo, folder)
        names = dependency_names(crate)
        tech = ["rust", *(f for f in FRAMEWORKS if f in names)]
        found.units.append(
            Unit(_kind(crate, detail), crate.name, folder or ".", crate.manifest, tech, detail)
        )
        found.entry_points.extend(_entries(crate, files))
        found.dependencies.extend(_dependencies(cargo, crate, files))
    return found


# -- references ----------------------------------------------------------------------------


def _cargo(index: RefIndex) -> Cargo:
    if "rust" not in index.cache:
        index.cache["rust"] = load(index.files)
    return index.cache["rust"]


def _module_dir(origin: str) -> str:
    """The folder holding the child modules of the module a file is."""
    folder, _, base = origin.rpartition("/")
    if base in ("mod.rs", "lib.rs", "main.rs"):
        return folder
    return join_path(folder, base.removesuffix(".rs"))


def _module_file(index: RefIndex, base: str, segments: list[str]) -> str | None:
    """The deepest module file on a path: ``a::b::Item`` is ``a/b.rs``, ``a/b/mod.rs`` or ``a.rs``."""
    for n in range(len(segments), 0, -1):
        stem = join_path(base, "/".join(segments[:n]))
        for candidate in (f"{stem}.rs", f"{stem}/mod.rs"):
            if index.exists(candidate):
                return candidate
    return None


@resolver("rust-mod")
def resolve_mod(index: RefIndex, origin: str, target: str) -> str | None:
    """``mod foo;``: a child of this module, or (in a crate root like ``src/tool.rs``) a sibling."""
    return _module_file(index, _module_dir(origin), [target]) or _module_file(
        index, origin.rpartition("/")[0], [target]
    )


@resolver("rust-include")
def resolve_include(index: RefIndex, origin: str, target: str) -> str | None:
    """A file named relative to the one that names it: ``include_str!``, ``#[path]``, a proto."""
    path = index.join(origin.rpartition("/")[0], target)
    return path if index.exists(path) else None


def _split(text: str) -> list[str]:
    """Split a use list at the commas that are not inside braces."""
    out, depth, start = [], 0, 0
    for i, char in enumerate(text):
        if char == "{":
            depth += 1
        elif char == "}":
            depth -= 1
        elif char == "," and depth == 0:
            out.append(text[start:i])
            start = i + 1
    return [*out, text[start:]]


def use_paths(tree: str) -> list[list[str]]:
    """``a::{b::X, c::{self, Y as Z}}`` as ``[[a, b, X], [a, c], [a, c, Y]]``."""
    paths: list[list[str]] = []
    for item in _split(tree):
        head, brace, rest = item.partition("{")
        prefix = [s.strip() for s in head.split(" as ")[0].split("::")]
        prefix = [s for s in prefix if s and s != "*"]
        if not brace:
            paths.append(prefix)
            continue
        inner = rest[: rest.rfind("}")] if "}" in rest else rest
        paths += [prefix + tail for tail in use_paths(inner)] or [prefix]
    # `a::{self, B}` names `a` itself. A leading `self` is the current module and stays.
    trimmed = [p[:-1] if len(p) > 1 and p[-1] == "self" else p for p in paths]
    return [p for p in trimmed if p]


def _crate_base(crate: Crate, origin: str) -> str:
    """Where ``crate::`` starts for a file: the library's folder, or a binary's own."""
    inside = origin[len(crate.folder) :].lstrip("/")
    for folder in _ROOT_FOLDERS:
        if inside.startswith(folder + "/"):
            rest = inside[len(folder) + 1 :].split("/")
            return join_path(crate.folder, folder if len(rest) == 1 else f"{folder}/{rest[0]}")
    root = crate.lib or next(iter(crate.bins.values()), None)
    return root.rpartition("/")[0] if root else join_path(crate.folder, "src")


def _resolve_path(index: RefIndex, origin: str, path: list[str]) -> str | None:
    crate = _cargo(index).crate_of(origin)
    head, rest = path[0], path[1:]
    if head == "crate":
        return _module_file(index, _crate_base(crate, origin), rest) if crate and rest else None
    if head in ("self", "super"):
        base = _module_dir(origin)
        while rest and rest[0] == "super":
            base, rest = base.rpartition("/")[0], rest[1:]
        if head == "super":
            base = base.rpartition("/")[0]
        return _module_file(index, base, rest) if rest else None
    other = crate.local.get(head) if crate else None
    if other and other.lib:
        return _module_file(index, other.lib.rpartition("/")[0], rest) or other.lib
    # 2018 paths: `use shapes::Circle` beside `mod shapes;` names the child module. In a
    # crate root that is not `main.rs` (a `[[bin]]` at `src/tool.rs`), the child is the file beside it.
    # Never a sibling anywhere else: `use config::Config` next to `config.rs` is the
    # published `config` crate.
    if found := _module_file(index, _module_dir(origin), path):
        return found
    if crate and origin in crate.roots():
        return _module_file(index, origin.rpartition("/")[0], path)
    return None


@resolver("rust-use")
def resolve_use(index: RefIndex, origin: str, target: str) -> list[str]:
    """Every module file a ``use`` line (or a ``crate::`` path) names in this source."""
    found = {_resolve_path(index, origin, path) for path in use_paths(target.lstrip(":"))}
    return sorted(p for p in found if p)
