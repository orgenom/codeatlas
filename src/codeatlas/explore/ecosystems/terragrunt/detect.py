"""Terragrunt: which ``terragrunt.hcl`` is a unit, what module it applies and what it waits for.

A unit is a folder whose ``terragrunt.hcl`` is applied: it names a module with
``terraform { source = ... }`` (or holds the ``.tf`` files itself) and usually includes
a parent config. A parent config (the root ``terragrunt.hcl`` or ``root.hcl``) is only
included by others: it holds the shared ``remote_state`` and is never applied alone.

Read with ``shared/hcl.py``. Function calls are not evaluated, except the handful that
place a path: ``find_in_parent_folders``, ``get_repo_root`` (taken to be the source
root), ``get_terragrunt_dir`` and ``get_parent_terragrunt_dir``. Not read:
``terragrunt.stack.hcl``, ``locals`` (so a source built from ``local.x`` is unknown),
``generate`` blocks and ``dependency`` blocks inherited from an include.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field

from ...refs import RefIndex
from ...survey import Dependency, EntryPoint, Findings, SourceFiles, Unit
from .. import resolver
from ..shared.hcl import Block, folder_of, join, parse
from ..shared.terraform_modules import (
    FOLDER_LIMIT,
    Module,
    environment_of,
    is_local,
    modules_of,
    source_kind,
)

CONFIG = "terragrunt.hcl"
_PARENT = re.compile(r'find_in_parent_folders\(\s*(?:"([^"$]*)")?')
#: Path-placing functions at the start of a ``source``, and the text after them.
_PREFIX = re.compile(
    r"^\$\{(get_repo_root|get_terragrunt_dir|get_parent_terragrunt_dir|get_path_to_repo_root"
    r"|dirname\(\s*find_in_parent_folders)\(([^}]*)\}/?(.*)$"
)
_QUOTED = re.compile(r'"([^"$]+)"')
#: Backend settings worth showing. The key is nearly always computed per unit, so it is rare here.
_STATE = ("bucket", "key", "prefix", "region", "container_name", "storage_account_name",
          "dynamodb_table", "organization")  # fmt: skip


@dataclass
class Config:
    """One ``terragrunt.hcl`` (or a parent config) as read."""

    path: str
    root: Block
    includes: list[str] = field(default_factory=list)

    @property
    def folder(self) -> str:
        return folder_of(self.path)

    @property
    def source(self) -> str | None:
        terraform = self.root.first("terraform")
        attr = terraform.attrs.get("source") if terraform else None
        return attr.raw[1:-1] if attr and attr.raw[:1] == '"' and attr.raw[-1:] == '"' else None

    def waits_for(self) -> list[tuple[str, str, int]]:
        """``(name, folder as written, line)`` for each unit this one is applied after."""
        out: list[tuple[str, str, int]] = []
        for block in self.root.all("dependency"):
            path = block.attrs.get("config_path")
            if path and path.plain and block.labels:
                out.append((block.labels[0], path.plain, path.line))
        for block in self.root.all("dependencies"):
            paths = block.attrs.get("paths")
            for written in _QUOTED.findall(paths.raw) if paths else []:
                out.append(("", written, paths.line if paths else block.line))
        return out


def parent_file(known: set[str], folder: str, name: str | None) -> str | None:
    """What ``find_in_parent_folders(name)`` finds: the nearest such file in a folder above."""
    names = [name or CONFIG]
    while folder:
        folder = folder_of(folder)
        for candidate in names:
            path = join(folder, candidate)
            if path in known:
                return path
    return None


def _include_path(known: set[str], folder: str, raw: str) -> str | None:
    found = _PARENT.search(raw)
    if found:
        return parent_file(known, folder, found.group(1))
    plain = _QUOTED.fullmatch(raw)
    path = join(folder, plain.group(1)) if plain else None
    return path if path in known else None


def read(files: SourceFiles, known: set[str], path: str) -> Config:
    config = Config(path, parse(files.text(path) or ""))
    for block in config.root.all("include"):
        attr = block.attrs.get("path")
        parent = _include_path(known, config.folder, attr.raw) if attr else None
        if parent:
            config.includes.append(parent)
    return config


def local_source(known: set[str], config: Config, source: str) -> str | None:
    """The folder of this source a ``source`` names, or None when it is outside or computed."""
    source = source.split("?", 1)[0]
    placed = _PREFIX.match(source)
    if placed:
        function, rest = placed.group(1), placed.group(3)
        base = config.folder
        if function in ("get_repo_root", "get_path_to_repo_root"):
            base = ""
        elif function != "get_terragrunt_dir":
            name = _QUOTED.search(placed.group(2))
            parent = parent_file(known, config.folder, name.group(1) if name else None)
            if parent is None:
                return None
            base = folder_of(parent)
        return None if "${" in rest else join(base, rest.replace("//", "/"))
    if "${" in source or not is_local(source):
        return None
    return join(config.folder, source.replace("//", "/"))


def _state(configs: dict[str, Config], config: Config) -> dict[str, object] | None:
    """The ``remote_state`` block of a unit or of a config it includes."""
    for holder in [config, *(configs[p] for p in config.includes if p in configs)]:
        block = holder.root.first("remote_state")
        if block is None:
            continue
        settings = block.attrs.get("config")
        plain = {k: a.plain for k, a in (settings.items if settings else {}).items()
                 if k in _STATE and a.plain}  # fmt: skip
        return {"type": block.text("backend"), "declared_in": holder.path, **plain}
    return None


def _inputs(config: Config) -> list[str]:
    inputs = config.root.attrs.get("inputs")
    return sorted(inputs.items)[:30] if inputs else []


def _unit(configs: dict[str, Config], known: set[str], config: Config, root_name: str) -> Unit:
    detail: dict[str, object] = {}
    source = config.source
    module = local_source(known, config, source) if source else None
    if source:
        detail["source"] = source
    if module is not None:
        detail["module"] = module or "."
    if config.includes:
        detail["includes"] = config.includes
    waits = sorted({join(config.folder, written) or "." for _, written, _ in config.waits_for()})
    if waits:
        detail["waits_for"] = waits
    if _inputs(config):
        detail["inputs"] = _inputs(config)
    state = _state(configs, config)
    if state:
        detail["state"] = state
    if environment_of(config.folder):
        detail["environment"] = environment_of(config.folder)
    name = config.folder.rsplit("/", 1)[-1] if config.folder else root_name
    return Unit("terragrunt-unit", name, config.folder or ".", config.path, ["terragrunt"], detail)


def _dependencies(known: set[str], config: Config) -> list[Dependency]:
    unit = config.folder or "."
    out: list[Dependency] = []
    source = config.source
    if source:
        terraform = config.root.first("terraform")
        line = terraform.attrs["source"].line if terraform else 1
        module = local_source(known, config, source)
        if module is not None:
            out.append(Dependency(unit, module or ".", "module", config.path, line))
        elif "${" not in source:
            out.append(Dependency(unit, source, source_kind(source), config.path, line))
    for name, written, line in config.waits_for():
        target = join(config.folder, written) or "."
        out.append(
            Dependency(unit, target, "terragrunt-dependency", config.path, line, name or None)
        )
    return out


def load(files: SourceFiles, known: set[str]) -> dict[str, Config]:
    """Every ``terragrunt.hcl`` and every config one of them includes, by path."""
    configs = {path: read(files, known, path) for path in files.named(CONFIG)}
    for config in list(configs.values()):
        for parent in config.includes:
            if parent not in configs:
                configs[parent] = read(files, known, parent)
    return configs


def units(configs: dict[str, Config]) -> list[Config]:
    """The configs that are applied: not included by another, and naming something to apply."""
    parents = {parent for config in configs.values() for parent in config.includes}
    out = []
    for path, config in sorted(configs.items()):
        if path in parents or path.rsplit("/", 1)[-1].lower() != CONFIG:
            continue
        if config.includes or config.source or config.waits_for() or "inputs" in config.root.attrs:
            out.append(config)
    return out


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    known = set(files.files) | set(files.all_files)
    configs = load(files, known)
    for config in units(configs):
        found.units.append(_unit(configs, known, config, files.root.name))
        found.dependencies += _dependencies(known, config)
        found.entry_points.append(
            EntryPoint(
                "infra-apply", config.folder or ".", config.path, 1,
                "A person or a pipeline runs `terragrunt apply` here, or `terragrunt run-all apply` in a folder above.",
                trigger_kind="pipeline",
            )
        )  # fmt: skip
    return found


# -- references --------------------------------------------------------------------------------


def _config(index: RefIndex, path: str) -> Config:
    cache: dict[str, Config] = index.cache.setdefault("terragrunt", {})
    if path not in cache:
        cache[path] = read(index.files, index.all, path)
    return cache[path]


def _module_files(index: RefIndex, folder: str) -> list[str]:
    module = modules_of(index).get(folder)
    return sorted(module.files)[:FOLDER_LIMIT] if module else []


def _unit_file(index: RefIndex, origin: str, written: str) -> str | None:
    path = join(join(folder_of(origin), written), CONFIG)
    return path if index.exists(path) else None


@resolver("terragrunt-unit")
def unit_path(index: RefIndex, origin: str, target: str) -> str | None:
    """``config_path = "../vpc"``: that unit's ``terragrunt.hcl``."""
    return _unit_file(index, origin, target)


@resolver("terragrunt-units")
def unit_paths(index: RefIndex, origin: str, target: str) -> list[str]:
    """``paths = ["../vpc", "../db"]`` in a ``dependencies`` block."""
    found = (_unit_file(index, origin, written) for written in _QUOTED.findall(target))
    return [path for path in found if path]


@resolver("terragrunt-source")
def source_files(index: RefIndex, origin: str, target: str) -> list[str] | None:
    """``source = "../../modules//app"``: the files of that module, when it is in this source."""
    folder = local_source(index.all, _config(index, origin), target)
    if folder is None or folder == folder_of(origin):
        return None
    return _module_files(index, folder) or None


@resolver("terragrunt-parent")
def parent(index: RefIndex, origin: str, target: str) -> str | None:
    """``find_in_parent_folders("env.hcl")``: the nearest such file above."""
    name = "" if target.startswith("find_in_parent_folders") else target
    return parent_file(index.all, folder_of(origin), name or None)


def _applied(index: RefIndex, config: Config) -> Module | None:
    """The module a unit applies: its local ``source``, else the ``.tf`` files beside it."""
    source = config.source
    folder = local_source(index.all, config, source) if source else config.folder
    return modules_of(index).get(folder) if folder is not None else None


@resolver("terragrunt-output")
def output(index: RefIndex, origin: str, target: str) -> str | None:
    """``dependency.vpc.outputs.vpc_id``: the file declaring that output in the other unit's module."""
    name, _, wanted = target.partition(":")
    for label, written, _ in _config(index, origin).waits_for():
        other = _unit_file(index, origin, written) if label == name else None
        module = _applied(index, _config(index, other)) if other else None
        if module:
            return module.declares("output", wanted)
    return None
