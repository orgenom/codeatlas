"""Cargo manifests and workspaces: crates, targets, dependencies."""

from __future__ import annotations

import tomllib
from dataclasses import dataclass, field
from typing import Any

from ...survey import SourceFiles

_SECTIONS = ("dependencies", "dev-dependencies", "build-dependencies")


@dataclass
class Crate:
    """One ``[package]``: its manifest and the files Cargo compiles as targets."""

    name: str
    folder: str  # "" is the source root
    manifest: str
    data: dict[str, Any]
    lib: str | None = None
    bins: dict[str, str] = field(default_factory=dict)
    examples: dict[str, str] = field(default_factory=dict)
    benches: list[str] = field(default_factory=list)
    tests: list[str] = field(default_factory=list)
    build: str | None = None
    #: The name used in ``use``, to the crate in this source it means. Path dependencies only.
    local: dict[str, Crate] = field(default_factory=dict)

    def roots(self) -> set[str]:
        """Every file that is the root of a compiled target."""
        named = [*self.bins.values(), *self.examples.values(), *self.benches, *self.tests]
        return {p for p in (self.lib, self.build, *named) if p}

    @property
    def lib_name(self) -> str:
        return str(table_of(self.data, "lib").get("name") or self.name).replace("-", "_")


@dataclass
class Cargo:
    """Every manifest of a source, read once."""

    manifests: dict[str, dict[str, Any]] = field(default_factory=dict)  # folder -> parsed
    crates: dict[str, Crate] = field(default_factory=dict)  # folder -> crate

    def crate_of(self, path: str) -> Crate | None:
        """The crate a file belongs to: the nearest ``Cargo.toml`` with a ``[package]``."""
        folder = path.rpartition("/")[0]
        while True:
            if folder in self.crates:
                return self.crates[folder]
            if not folder:
                return None
            folder = folder.rpartition("/")[0]

    def workspace_of(self, folder: str) -> str | None:
        """The folder of the nearest manifest, at or above ``folder``, with ``[workspace]``."""
        while True:
            if "workspace" in self.manifests.get(folder, {}):
                return folder
            if not folder:
                return None
            folder = folder.rpartition("/")[0]


def table_of(data: dict[str, Any], key: str) -> dict[str, Any]:
    value = data.get(key)
    return value if isinstance(value, dict) else {}


def join_path(folder: str, relative: str) -> str:
    """``relative`` seen from ``folder``, with ``.`` and ``..`` worked out."""
    parts: list[str] = []
    for part in f"{folder}/{relative}".replace("\\", "/").split("/"):
        if part == ".." and parts:
            parts.pop()
        elif part not in ("", ".", ".."):
            parts.append(part)
    return "/".join(parts)


def _targets(crate: Crate, have: set[str]) -> None:
    """Cargo's target discovery: the conventional files, then the ``[[bin]]``-style tables."""
    package = table_of(crate.data, "package")
    at = crate.folder

    def roots(folder: str) -> dict[str, str]:
        """``folder/x.rs`` and ``folder/x/main.rs``, by target name."""
        base = join_path(at, folder) + "/"
        out: dict[str, str] = {}
        for path in sorted(have):
            if not path.startswith(base) or not path.endswith(".rs"):
                continue
            rest = path[len(base) :].split("/")
            if len(rest) == 1:
                out[rest[0][:-3]] = path
            elif len(rest) == 2 and rest[1] == "main.rs":
                out[rest[0]] = path
        return out

    lib = join_path(at, str(table_of(crate.data, "lib").get("path") or "src/lib.rs"))
    crate.lib = lib if lib in have else None
    if join_path(at, "src/main.rs") in have:
        crate.bins[crate.name] = join_path(at, "src/main.rs")
    crate.bins.update(roots("src/bin"))
    crate.examples = roots("examples")
    crate.benches = sorted(roots("benches").values())
    crate.tests = sorted(roots("tests").values())
    for key, into in (("bin", crate.bins), ("example", crate.examples)):
        rows = crate.data.get(key)
        for row in rows if isinstance(rows, list) else []:
            if not isinstance(row, dict) or not isinstance(row.get("name"), str):
                continue
            if isinstance(row.get("path"), str) or (key == "bin" and row["name"] not in into):
                # With no `path`, a `[[bin]]` of another name is `src/main.rs` renamed.
                path = join_path(at, row.get("path") or "src/main.rs")
                if path in have:
                    for name in [n for n, p in into.items() if p == path]:
                        del into[name]  # a declared name replaces the one read off the file
                    into[str(row["name"])] = path
    build = package.get("build", "build.rs")
    if isinstance(build, str) and join_path(at, build) in have:
        crate.build = join_path(at, build)


def dependency_specs(crate: Crate) -> list[tuple[str, str, Any]]:
    """``(section, name as written, spec)`` for every dependency, target-specific ones too."""
    tables = [
        crate.data,
        *(t for t in table_of(crate.data, "target").values() if isinstance(t, dict)),
    ]
    return [
        (section, key, spec)
        for table in tables
        for section in _SECTIONS
        for key, spec in table_of(table, section).items()
    ]


def resolve_dependency(cargo: Cargo, crate: Crate, key: str, spec: Any) -> tuple[str, Crate | None]:
    """The package a dependency names, and the crate in this source if it is one by path."""
    base = crate.folder
    if isinstance(spec, dict) and spec.get("workspace") is True:
        root = cargo.workspace_of(crate.folder)
        shared = table_of(
            table_of(cargo.manifests.get(root or "", {}), "workspace"), "dependencies"
        )
        spec, base = shared.get(key), root or ""
    if not isinstance(spec, dict):
        return key, None
    target = (
        cargo.crates.get(join_path(base, spec["path"]))
        if isinstance(spec.get("path"), str)
        else None
    )
    return (target.name if target else str(spec.get("package") or key)), target


def load(files: SourceFiles) -> Cargo:
    """Parse every ``Cargo.toml``. A manifest that is not valid TOML is skipped."""
    cargo = Cargo()
    have = set(files.files)
    for manifest in files.named("Cargo.toml"):
        try:
            data = tomllib.loads(files.text(manifest) or "")
        except tomllib.TOMLDecodeError:
            continue
        folder = manifest.rpartition("/")[0]
        cargo.manifests[folder] = data
        name = table_of(data, "package").get("name")
        if isinstance(name, str) and name:
            cargo.crates[folder] = Crate(name, folder, manifest, data)
    for crate in cargo.crates.values():
        _targets(crate, have)
        if crate.lib:
            crate.local[crate.lib_name] = crate  # a binary uses its own library by name
        for _, key, spec in dependency_specs(crate):
            _, target = resolve_dependency(cargo, crate, key, spec)
            if target:
                crate.local[key.replace("-", "_")] = target
    return cargo


def dependency_names(crate: Crate) -> set[str]:
    """Every package the crate depends on, by the name it is published under."""
    out: set[str] = set()
    for _, key, spec in dependency_specs(crate):
        out.add(key)
        if isinstance(spec, dict) and isinstance(spec.get("package"), str):
            out.add(spec["package"])
    return out


def crates_using(files: SourceFiles, *packages: str) -> list[tuple[Crate, list[str]]]:
    """Each crate that depends on one of ``packages``, with its ``.rs`` files.

    For the framework packs whose line patterns are only safe inside such a crate, because
    another well-known crate uses the same name (pest's ``Parser``, actix-web's ``App``).
    A table row runs on the whole source and cannot be limited to one crate.
    """
    cargo = load(files)
    owned: dict[str, list[str]] = {}
    for path in files.with_suffix(".rs"):
        crate = cargo.crate_of(path)
        if crate:
            owned.setdefault(crate.folder, []).append(path)
    return [
        (crate, owned.get(folder, []))
        for folder, crate in sorted(cargo.crates.items())
        if dependency_names(crate) & set(packages)
    ]
