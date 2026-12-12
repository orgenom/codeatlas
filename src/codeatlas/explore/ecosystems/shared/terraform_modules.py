"""Terraform and OpenTofu modules: which folders are modules, their sources and environments."""

from __future__ import annotations

from dataclasses import dataclass, field

from ...refs import RefIndex
from ...survey import SourceFiles
from .hcl import Block, folder_of, parse

MODULE_SUFFIXES = (".tf", ".tofu", ".tf.json", ".tofu.json")


#: How many files one folder reference may add.
FOLDER_LIMIT = 25


@dataclass
class Module:
    """One folder of ``.tf`` files. ``folder`` is ``""`` for the source root."""

    folder: str
    files: list[str] = field(default_factory=list)
    #: Top-level blocks with the file each is in.
    blocks: list[tuple[str, Block]] = field(default_factory=list)

    @property
    def path(self) -> str:
        return self.folder or "."

    def of(self, kind: str) -> list[tuple[str, Block]]:
        return [(path, block) for path, block in self.blocks if block.kind == kind]

    def declares(self, kind: str, name: str) -> str | None:
        """The file declaring ``variable "name"`` or ``output "name"``."""
        return next((p for p, b in self.of(kind) if b.labels[:1] == [name]), None)

    @property
    def manifest(self) -> tuple[str, int]:
        """The file to open first: where the ``terraform`` block is, else ``main.tf``."""
        for path, block in self.of("terraform"):
            return path, block.line
        main = [p for p in self.files if p.rsplit("/", 1)[-1].lower().startswith("main.")]
        return (main or sorted(self.files))[0], 1


def load(files: SourceFiles) -> dict[str, Module]:
    """Every module of a source, by folder."""
    modules: dict[str, Module] = {}
    for path in files.files:
        low = path.lower()
        if not low.endswith(MODULE_SUFFIXES):
            continue
        module = modules.setdefault(folder_of(path), Module(folder_of(path)))
        module.files.append(path)
        root = parse(files.text(path) or "", as_json=low.endswith(".json"))
        module.blocks += [(path, block) for block in root.blocks]
    return modules


def modules_of(index: RefIndex) -> dict[str, Module]:
    """The modules of a source, read once for all resolvers."""
    if "terraform" not in index.cache:
        index.cache["terraform"] = load(index.files)
    return index.cache["terraform"]


def is_local(source: str) -> bool:
    return source in (".", "..") or source.startswith(("./", "../"))


def source_kind(source: str) -> str:
    """What a module ``source`` that is not a local folder points at."""
    if source.startswith(("git::", "git@", "github.com/", "bitbucket.org/", "hg::")):
        return "git-module"
    if "::" in source or "://" in source:
        return "tfr-module" if source.startswith("tfr://") else "remote-module"
    return "registry-module"


_ENV_PARENTS = frozenset({"envs", "env", "environments", "environment", "live", "stages"})


#: ``test`` is left out: a ``test`` folder beside a module holds its tests, not an environment.
_ENV_NAMES = frozenset({"prod", "production", "prd", "staging", "stage", "stg", "dev", "development",
                        "qa", "uat", "sandbox", "preprod", "nonprod"})  # fmt: skip


def environment_of(folder: str) -> str | None:
    """The environment a folder path names: ``envs/prod/app`` and ``prod/app`` are ``prod``."""
    parts = folder.split("/")
    for parent, child in zip(parts, parts[1:], strict=False):
        if parent.lower() in _ENV_PARENTS:
            return child
    return next((p for p in parts if p.lower() in _ENV_NAMES), None)
