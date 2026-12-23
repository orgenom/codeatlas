"""Ecosystem packs: everything the tool knows about one stack, in one folder.

A pack is a folder holding ``pack.toml`` and, when a table is not enough,
``detect.py`` and ``guide.md``::

    ecosystems/godot/
      pack.toml    languages, markers, ignore, entry patterns, reference patterns
      detect.py    optional: ``detect(files) -> Findings`` for what needs parsing,
                   and named resolvers for reference patterns
      guide.md     optional: a short field guide for the agent, shown only when
                   the survey finds this ecosystem

Most additions are a line in a table. See ``docs/extending.md`` for the format.

Third parties add packs through the ``codeatlas.ecosystems`` entry point
group: the entry point names a package whose folder holds a ``pack.toml``.
The older ``codeatlas.detectors`` group and the :func:`detector` decorator
still work, and make a pack that is only a detector.

Scripts propose, the agent confirms. A pack states what the files say. It
never states what the architecture is.
"""

from __future__ import annotations

import importlib
import re
import tomllib
import weakref
from collections.abc import Callable, Iterator
from dataclasses import dataclass, field
from functools import lru_cache
from importlib import metadata
from pathlib import Path
from types import ModuleType
from typing import TYPE_CHECKING, Any

from ...paths import glob_to_regex
from ...registry import Registry, UnknownName

if TYPE_CHECKING:
    from ..refs import RefIndex
    from ..survey import EntryPoint, Findings, SourceFiles, Table, Unit

Detector = Callable[["SourceFiles"], "Findings"]
#: ``(index, citing file, captured text) -> a path in the source, several, or None``.
Resolver = Callable[["RefIndex", str, str], "str | list[str] | None"]

#: What a file is for. Only ``code`` counts as code in the survey's totals. ``generated`` is
#: given by a pack's ``generated`` globs, never written in a ``[languages]`` table.
ROLES = ("code", "data", "config", "docs", "markup", "scene", "generated")
#: What a ``[[tables]]`` row may say a file defines.
TABLE_KINDS = ("table", "collection", "view")

#: Literal kinds every pack shares, so two programs' ends can be paired. Any other kind starts
#: with its stack's prefix (see :func:`kind_is_known`). docs/extending.md says what each means.
LITERAL_KINDS = (
    "env", "secret", "config-key", "route", "route-prefix", "http-call", "operation-id",
    "grpc-service", "grpc-method", "queue", "topic", "channel", "job", "task-name", "schedule",
    "table", "collection", "bucket", "port", "image", "uri-scheme", "deploy-environment",
)  # fmt: skip
#: Runtime row kinds every pack shares. ``detail`` carries ``platform`` and ``role``.
RUNTIME_KINDS = (
    "workload", "endpoint", "datastore", "broker", "process", "image", "volume", "network",
    "external-service",
)  # fmt: skip
#: Prefixes that stand for a stack without being a pack's name: ``k8s-host`` is Kubernetes'.
STACK_ALIASES = {
    "k8s": "kubernetes", "proto": "protobuf", "apple": "swift", "discord": "discordpy",
    "cobra": "go_cobra", "signalr": "aspnet", "artisan": "laravel", "ngrx": "angular",
    "gitops": "argocd",
}  # fmt: skip


def kind_is_known(kind: str, shared: tuple[str, ...], packs: list[str] | None = None) -> bool:
    """A shared kind, or one prefixed with a stack: a pack's name (``_`` as ``-``), the first
    part of one (``aws-`` for ``aws_sam``), or an alias in :data:`STACK_ALIASES`."""
    if kind in shared:
        return True
    names = packs if packs is not None else list(ecosystems())
    prefixes = {
        *STACK_ALIASES,
        *(n.replace("_", "-") for n in names),
        *(n.split("_")[0] for n in names),
    }
    return any(kind.startswith(prefix + "-") and len(kind) > len(prefix) + 1 for prefix in prefixes)


@lru_cache(maxsize=4096)
def _glob(pattern: str) -> re.Pattern[str]:
    return glob_to_regex(pattern)


class PackError(Exception):
    """A pack that cannot be loaded. The message names the file and the field."""


@dataclass(frozen=True)
class Language:
    name: str
    role: str = "code"
    #: Wins over every claim of a pack without it, while this pack is present: `.cs` in an
    #: Unreal project is build rules, not a .NET program.
    override: bool = False


@dataclass(frozen=True)
class EntryRule:
    """Where work may start. One survey line per file and ``what``.

    With ``pattern``: lines in files with one of ``suffixes``. With ``files``
    and no pattern: the files matching that glob are themselves the starts
    (routes by file path, scenes, workflow files), one survey line per folder.
    """

    what: str
    pattern: str | None = None
    trigger: str | None = None
    suffixes: tuple[str, ...] = ()
    files: str | None = None
    #: person, request, timer, event, lifecycle, pipeline or data. Defaults from ``what``.
    trigger_kind: str | None = None
    #: Path globs (``**`` crosses folders). A file must match one of ``include``, if given,
    #: and none of ``exclude``. A glob with no ``/`` is tried against the file name alone.
    include: tuple[str, ...] = ()
    exclude: tuple[str, ...] = ()


@dataclass(frozen=True)
class UnitRule:
    """A manifest whose presence makes its folder a build unit. No parsing needed."""

    manifest: str
    kind: str
    tech: tuple[str, ...] = ()
    #: Fold into the unit another pack found in the same folder, instead of adding a second one.
    refines: bool = False


@dataclass(frozen=True)
class LiteralRule:
    """A value written in code that another program must agree on.

    A topic name, a route, an environment variable, a pipe name. The survey
    lists each value with where it appears, so the two ends can be paired.
    The value is the group named ``value``, else group 1. Every other named
    group is kept beside it (``(?P<method>GET|POST)``), as the literal's detail.
    """

    pattern: str
    kind: str
    suffixes: tuple[str, ...] = ()
    #: Path globs (``**`` crosses folders). A file must match one of ``include``, if given,
    #: and none of ``exclude``. A glob with no ``/`` is tried against the file name alone.
    include: tuple[str, ...] = ()
    exclude: tuple[str, ...] = ()
    #: Which end this is, when the pack knows: ``producer`` or ``consumer``.
    role: str | None = None


@dataclass(frozen=True)
class ReferenceRule:
    """A line in one file that names another file: an import, an include, a load."""

    pattern: str
    resolve: str
    suffixes: tuple[str, ...] = ()
    #: ``path`` when the line spells out where the target is, ``name`` when it is matched by name.
    basis: str = "path"
    #: Path globs (``**`` crosses folders). A file must match one of ``include``, if given,
    #: and none of ``exclude``. A glob with no ``/`` is tried against the file name alone.
    include: tuple[str, ...] = ()
    exclude: tuple[str, ...] = ()
    #: What the link is: ``import``, ``include``, ``mount``, ``loads``. A group named ``label``
    #: in the pattern is kept as the reference's label and is not passed to the resolver.
    kind: str | None = None


@dataclass(frozen=True)
class TableRule:
    """A line that defines a table or collection: ``CREATE TABLE``, ``__tablename__``.

    The name is the group named ``value``, else the first unnamed group. A group named ``store`` (or the
    row's ``store``) says which engine holds it; other named groups are kept as detail.
    """

    pattern: str
    kind: str = "table"
    suffixes: tuple[str, ...] = ()
    include: tuple[str, ...] = ()
    exclude: tuple[str, ...] = ()
    store: str | None = None


@dataclass(frozen=True)
class DeclarationRule:
    """A name one file declares and other files use without importing it."""

    declare: str
    suffixes: tuple[str, ...] = ()
    #: Lines starting with this are skipped when looking for uses.
    comment: str | None = None
    #: Path globs (``**`` crosses folders). A file must match one of ``include``, if given,
    #: and none of ``exclude``. A glob with no ``/`` is tried against the file name alone.
    include: tuple[str, ...] = ()
    exclude: tuple[str, ...] = ()


@dataclass(frozen=True)
class BesideRule:
    """Output folders that are output only next to a manifest: ``target`` beside ``Cargo.toml``."""

    manifest: str
    paths: tuple[str, ...] = ()


@dataclass(frozen=True)
class PresentRule:
    """``file`` (a name glob, or a path glob if it has a ``/``) whose text matches ``contains``."""

    file: str
    contains: str


#: A file's text by path, or None when it cannot be read.
Reader = Callable[[str], "str | None"]


class _Names(list[str]):
    """A file list many packs ask about: lowercased once, and grouped by file name."""

    def __init__(self, files: list[str]) -> None:
        super().__init__(files)
        self.low = [path.lower() for path in files]
        self.at: dict[str, list[int]] = {}
        for i, low in enumerate(self.low):
            self.at.setdefault(low.rsplit("/", 1)[-1], []).append(i)


def _named(files: list[str], globs: list[str]) -> list[str]:
    """The files a list of name globs (path globs, with a ``/``) picks out."""
    names = files if isinstance(files, _Names) else _Names(files)
    hits: set[int] = set()
    for glob in globs:
        rx = _glob(glob.lower())
        if "/" in glob:
            hits.update(i for i, low in enumerate(names.low) if rx.fullmatch(low))
        else:
            hits.update(i for base, at in names.at.items() if rx.fullmatch(base) for i in at)
    return [names[i] for i in sorted(hits)]


#: ``(pattern, text hash, text length)`` to whether it was found. One command lists the same
#: source several times, and each time every pack looks inside the same manifests.
_FOUND: dict[tuple[str, int, int], bool] = {}


def _says(pattern: str, text: str) -> bool:
    key = (pattern, hash(text), len(text))
    if key not in _FOUND:
        _FOUND[key] = re.search(pattern, text, re.MULTILINE) is not None
    return _FOUND[key]


def scoped(files: SourceFiles, rule: Any) -> list[str]:
    """The files a row applies to: its ``suffixes``, narrowed by ``include`` and ``exclude``."""
    suffixes = getattr(rule, "suffixes", ())
    paths = files.with_suffix(*suffixes) if suffixes else files.files
    include, exclude = getattr(rule, "include", ()), getattr(rule, "exclude", ())
    if include:
        keep = set(_named(paths, list(include)))
        paths = [p for p in paths if p in keep]
    if exclude:
        drop = set(_named(paths, list(exclude)))
        paths = [p for p in paths if p not in drop]
    return paths


def reader(root: Path) -> Reader:
    """Reads small text files under ``root``, each at most once. Enough for manifests."""

    def read(path: str) -> str | None:
        try:
            file = root / path
            if file.stat().st_size > 1_000_000:
                return None
            return file.read_text(encoding="utf-8", errors="replace")
        except OSError:
            return None

    return _cached(read)


def _cached(read: Reader) -> Reader:
    """``read``, asking for each path once. Content tests of many packs share one file."""
    if getattr(read, "cached", False):
        return read
    seen: dict[str, str | None] = {}

    def once(path: str) -> str | None:
        if path not in seen:
            seen[path] = read(path)
        return seen[path]

    once.cached = True  # type: ignore[attr-defined]
    return once


@dataclass(eq=False)
class Ecosystem:
    name: str
    description: str = ""
    #: Packs this one builds on. They count as present whenever this one is.
    requires: list[str] = field(default_factory=list)
    #: Globs over file names (or paths, if they contain ``/``) that show the ecosystem is here.
    #: Empty means: present when any of its languages is.
    markers: list[str] = field(default_factory=list)
    #: Globs for what this ecosystem generates. Applied only where it is present.
    ignore: list[str] = field(default_factory=list)
    #: Like ``ignore``, but only for folders beside a manifest.
    ignore_beside: list[BesideRule] = field(default_factory=list)
    #: ``.ext`` or a lowercase file-name glob, to the language it means.
    languages: dict[str, Language] = field(default_factory=dict)
    entries: list[EntryRule] = field(default_factory=list)
    references: list[ReferenceRule] = field(default_factory=list)
    declarations: list[DeclarationRule] = field(default_factory=list)
    units: list[UnitRule] = field(default_factory=list)
    literals: list[LiteralRule] = field(default_factory=list)
    #: Vocabulary packs (kinds, shapes) worth declaring in an atlas of this ecosystem.
    vocabulary: list[str] = field(default_factory=list)
    detect: Detector | None = None
    #: Names usable everywhere that no file declares in its own text (a singleton registered
    #: in a project file). ``files -> {name: path}``. Joins the first ``declarations`` rule.
    global_names: Callable[[SourceFiles], dict[str, str]] | None = None
    guide: Path | None = None
    #: Present in every source, whatever its files are.
    always: bool = False
    #: Content tests, for a framework that is only a line in a manifest. Any one is enough.
    #: With ``markers`` too, both must hold: a marker file and one of these.
    evidence: list[PresentRule] = field(default_factory=list)
    #: Globs (like ``ignore``) for files a tool writes and nobody edits. They stay listed, so
    #: references to and from them resolve, but they leave the code totals (role ``generated``)
    #: and the table rows for entries, literals and tables skip them.
    generated: list[str] = field(default_factory=list)
    tables: list[TableRule] = field(default_factory=list)

    def present(self, files: list[str], read: Reader | None = None) -> bool:
        """Whether this ecosystem is in ``files``. ``read`` gives a file's text, for ``evidence``;
        without it a content test cannot pass, so a pack that needs one counts as absent."""
        if self.always:
            return True
        if not self.markers and not self.evidence:
            return any(self.language_of(path) for path in files)
        if self.markers and not _named(files, self.markers):
            return False
        if not self.evidence:
            return True
        for rule in self.evidence:
            for path in _named(files, [rule.file]):
                text = read(path) if read else None
                if text and _says(rule.contains, text):
                    return True
        return False

    def claim(self, path: str) -> tuple[int, int, Language] | None:
        """This pack's language for ``path``, with how specific the claim is (lower wins).

        Tiers: 0 an ``override`` key, 1 a path glob (has a ``/``), 2 a file-name glob,
        3 a suffix (``.tf.json`` before ``.json``). Within a tier the longer key wins.
        """
        low = path.lower()
        base = low.rsplit("/", 1)[-1]
        best: tuple[int, int, Language] | None = None
        for key, language in self.languages.items():
            if key.startswith("."):
                hit = base.endswith(key) and len(base) > len(key)
                tier = 3
            elif "/" in key:
                hit = bool(_glob(key).fullmatch(low))
                tier = 1
            else:
                hit = bool(_glob(key).fullmatch(base))
                tier = 2
            if not hit:
                continue
            rank = (0 if language.override else tier, -len(key), language)
            if best is None or rank[:2] < best[:2]:
                best = rank
        return best

    def language_of(self, path: str) -> Language | None:
        claim = self.claim(path)
        return claim[2] if claim else None

    def is_generated(self, path: str) -> bool:
        return bool(self.generated) and _matches(self.generated, path)


def _builtin_packs() -> None:
    importlib.import_module(f"{__name__}.shared.generic")  # resolvers any pack.toml may name
    here = Path(__file__).parent
    for folder in sorted(p for p in here.iterdir() if (p / "pack.toml").is_file()):
        _load_package(f"{__name__}.{folder.name}")


def _local_packs() -> None:
    """Packs being written, named in CODEATLAS_ECOSYSTEMS or ``codeatlas --ecosystem``."""
    from .authoring import load_local

    load_local()


def _pack_entry(registry: Registry[Ecosystem], ep: metadata.EntryPoint) -> None:
    """An entry point names an importable package whose folder holds a ``pack.toml``."""
    _load_package(ep.value.partition(":")[0])


#: Every ecosystem pack, by name. Plugins: ``codeatlas.ecosystems`` (and the older
#: ``codeatlas.detectors``, whose modules register with ``@detector``).
ECOSYSTEMS: Registry[Ecosystem] = Registry(
    "ecosystem pack",
    group="codeatlas.ecosystems",
    builtins=_builtin_packs,
    on_entry_point=_pack_entry,
    after=_local_packs,
)
#: Functions that turn a ``[[references]]`` capture into paths, by the name a row's ``resolve``
#: gives. Registered by the packs' ``detect.py`` with ``@resolver``.
RESOLVERS: Registry[Resolver] = Registry("resolver")


def register(pack: Ecosystem) -> Ecosystem:
    return ECOSYSTEMS.register(pack.name, pack)


def detector(name: str) -> Callable[[Detector], Detector]:
    """Register a bare detector as a pack of its own. It runs on every source."""

    def wrap(fn: Detector) -> Detector:
        register(Ecosystem(name, detect=fn, always=True))
        return fn

    return wrap


def resolver(name: str) -> Callable[[Resolver], Resolver]:
    """Name a function that turns captured text into a path, for ``[[references]]`` rows."""

    return RESOLVERS.register(name)


def resolvers() -> dict[str, Resolver]:
    ecosystems()
    return RESOLVERS.as_dict()


def _strs(value: Any, where: str) -> list[str]:
    if not isinstance(value, list) or not all(isinstance(v, str) for v in value):
        raise PackError(f"{where} must be a list of strings.")
    return value


def _matches(globs: list[str], path: str) -> bool:
    from ...files import matching

    return matching(globs, path) is not None


def _rule(cls: type, row: Any, where: str, required: tuple[str, ...]) -> Any:
    if not isinstance(row, dict):
        raise PackError(f"{where} must be a table.")
    missing = [key for key in required if not isinstance(row.get(key), str)]
    if missing:
        raise PackError(f"{where} needs `{missing[0]}`.")
    known = set(cls.__dataclass_fields__)
    unknown = sorted(set(row) - known)
    if unknown:
        raise PackError(f"{where} has an unknown key `{unknown[0]}`. Known: {sorted(known)}.")
    values = dict(row)
    for key in ("suffixes", "tech"):
        if key in values:
            values[key] = tuple(s.lower() for s in _strs(values[key], f"{where}.{key}"))
    for key in ("include", "exclude", "paths"):
        if key in values:
            values[key] = tuple(_strs(values[key], f"{where}.{key}"))
    if "override" in values and not isinstance(values["override"], bool):
        raise PackError(f"{where}.override must be true or false.")
    for key in ("pattern", "declare"):
        if key in values:
            try:
                re.compile(values[key])
            except re.error as exc:
                raise PackError(f"{where}.{key} is not a valid pattern: {exc}") from exc
    return cls(**values)


def _entry(row: Any, where: str) -> EntryRule:
    from ..survey import TRIGGER_KINDS

    rule = _rule(EntryRule, row, where, ("what",))
    if rule.trigger_kind and rule.trigger_kind not in TRIGGER_KINDS:
        raise PackError(f"{where}.trigger_kind must be one of {TRIGGER_KINDS}.")
    if not rule.pattern and not rule.files:
        raise PackError(f"{where} needs `pattern` or `files`.")
    return rule


def load_pack(folder: Path, module: ModuleType | None = None) -> Ecosystem:
    """Read one pack folder. ``module`` is its ``detect`` module, if it has one."""
    file = folder / "pack.toml"
    try:
        data = tomllib.loads(file.read_text(encoding="utf-8"))
    except (OSError, tomllib.TOMLDecodeError) as exc:
        raise PackError(f"{file}: {exc}") from exc
    name = data.get("name")
    if not isinstance(name, str) or not name:
        raise PackError(f"{file}: `name` is required.")
    where = f"{file}"
    languages: dict[str, Language] = {}
    for key, value in (data.get("languages") or {}).items():
        spec = {"name": value} if isinstance(value, str) else value
        language = _rule(Language, spec, f"{where}: languages.{key}", ("name",))
        if language.role not in ROLES or language.role == "generated":
            raise PackError(f"{where}: languages.{key}.role must be one of {ROLES[:-1]}.")
        languages[key.lower()] = language
    guide = folder / "guide.md"
    return Ecosystem(
        name=name,
        description=str(data.get("description", "")),
        requires=_strs(data.get("requires", []), f"{where}: requires"),
        markers=_strs(data.get("markers", []), f"{where}: markers"),
        ignore=_strs(data.get("ignore", []), f"{where}: ignore"),
        languages=languages,
        entries=[
            _entry(row, f"{where}: entries[{i}]") for i, row in enumerate(data.get("entries", []))
        ],
        units=[
            _rule(UnitRule, row, f"{where}: units[{i}]", ("manifest", "kind"))
            for i, row in enumerate(data.get("units", []))
        ],
        literals=[
            _rule(LiteralRule, row, f"{where}: literals[{i}]", ("pattern", "kind"))
            for i, row in enumerate(data.get("literals", []))
        ],
        vocabulary=_strs(data.get("vocabulary", []), f"{where}: vocabulary"),
        references=[
            _rule(ReferenceRule, row, f"{where}: references[{i}]", ("pattern", "resolve"))
            for i, row in enumerate(data.get("references", []))
        ],
        declarations=[
            _rule(DeclarationRule, row, f"{where}: declarations[{i}]", ("declare",))
            for i, row in enumerate(data.get("declarations", []))
        ],
        detect=getattr(module, "detect", None),
        global_names=getattr(module, "global_names", None),
        guide=guide if guide.is_file() else None,
        always=bool(data.get("always", False)),
        ignore_beside=[
            _rule(BesideRule, row, f"{where}: ignore_beside[{i}]", ("manifest",))
            for i, row in enumerate(data.get("ignore_beside", []))
        ],
        evidence=[
            _rule(PresentRule, row, f"{where}: present[{i}]", ("file", "contains"))
            for i, row in enumerate(data.get("present", []))
        ],
        generated=_strs(data.get("generated", []), f"{where}: generated"),
        tables=[
            _table(row, f"{where}: tables[{i}]") for i, row in enumerate(data.get("tables", []))
        ],
    )


def _table(row: Any, where: str) -> TableRule:
    rule = _rule(TableRule, row, where, ("pattern",))
    if rule.kind not in TABLE_KINDS:
        raise PackError(f"{where}.kind must be one of {TABLE_KINDS}.")
    return rule


def _load_package(package: str) -> None:
    """Load the pack that lives in an importable package's folder."""
    root = importlib.import_module(package)
    folder = Path(next(iter(root.__path__)))
    module = None
    if (folder / "detect.py").is_file():
        module = importlib.import_module(f"{package}.detect")
    register(load_pack(folder, module))


def ecosystems() -> dict[str, Ecosystem]:
    """Every registered pack, by name. Built-in ones load on first use."""
    global _checked
    if not _checked:
        _checked = True
        for ep in metadata.entry_points(group="codeatlas.detectors"):
            ep.load()
        check_packs(ECOSYSTEMS.as_dict())
    return ECOSYSTEMS.as_dict()


_checked = False


def check_packs(packs: dict[str, Ecosystem]) -> None:
    """Raise :class:`PackError` for a pack that needs another one, or a resolver, not there."""
    for pack in packs.values():
        missing = [r for r in pack.requires if r not in packs]
        if missing:
            raise PackError(f"Pack '{pack.name}' requires '{missing[0]}', which is not installed.")
        for i, rule in enumerate(pack.references):
            # A misspelt resolver would quietly find nothing: say so when the packs load.
            try:
                RESOLVERS.get(rule.resolve)
            except UnknownName as exc:
                raise PackError(f"Pack '{pack.name}', references[{i}]: {exc}") from None


def present(files: list[str], read: Reader | None = None) -> list[Ecosystem]:
    """The packs whose ecosystem this file list shows, with the packs they require."""
    packs = ecosystems()
    names: set[str] = set()
    files = _Names(files)
    read = _cached(read) if read else None

    def add(name: str) -> None:
        if name not in names:
            names.add(name)
            for needed in packs[name].requires:
                add(needed)

    for pack in packs.values():
        if pack.present(files, read):
            add(pack.name)
    return [packs[name] for name in sorted(names)]


def pack_ignore(files: list[str], root: Path | None = None) -> list[tuple[str, str]]:
    """``(rule name, glob)`` for what the ecosystems present in ``files`` generate."""
    read = reader(root) if root else None
    files = _Names(files)
    out: list[tuple[str, str]] = []
    for pack in present(files, read):
        out += [(f"{pack.name} pack", glob) for glob in pack.ignore]
        for rule in pack.ignore_beside:
            for manifest in _named(files, [rule.manifest]):
                folder = manifest.rpartition("/")[0]
                out += [
                    (
                        f"{pack.name} pack, beside {rule.manifest}",
                        f"/{folder}/{path}".replace("//", "/"),
                    )
                    for path in rule.paths
                ]
    return out


def language_of(path: str, packs: list[Ecosystem] | None = None) -> Language | None:
    """The language of a file.

    With ``packs`` (the packs present in the source), only they may claim it, so `.m` is
    Objective-C only where an Apple pack is present. The most specific claim wins (see
    :meth:`Ecosystem.claim`), then pack name order with ``base`` last. A file one of the
    packs calls ``generated`` keeps its language's name with ``-generated`` and role
    ``generated``.
    """
    chosen = list(ecosystems().values()) if packs is None else packs
    return _language_of(path, tuple(chosen))


@lru_cache(maxsize=65536)
def _language_of(path: str, packs: tuple[Ecosystem, ...]) -> Language | None:
    best: tuple[Any, ...] | None = None
    for pack in packs:
        claim = pack.claim(path)
        if claim is None:
            continue
        rank = (claim[0], claim[1], pack.name == "base", pack.name, claim[2])
        if best is None or rank[:4] < best[:4]:
            best = rank
    language: Language | None = best[4] if best else None
    if any(pack.is_generated(path) for pack in packs):
        name = f"{language.name}-generated" if language else "generated"
        return Language(name, "generated")
    return language


_generated: weakref.WeakKeyDictionary[Any, frozenset[str]] = weakref.WeakKeyDictionary()


def generated_files(files: SourceFiles, packs: list[Ecosystem] | None = None) -> frozenset[str]:
    """The listed files a present pack's ``generated`` globs name."""
    if files not in _generated:
        here = packs if packs is not None else present(files.files, files.text)
        globs = [glob for pack in here for glob in pack.generated]
        _generated[files] = frozenset(p for p in files.files if globs and _matches(globs, p))
    return _generated[files]


def unit_of(path: str, unit_paths: list[str]) -> str:
    """The deepest unit folder containing a file. ``.`` is the source root."""
    best = "."
    for unit in unit_paths:
        if unit != "." and (path == unit or path.startswith(unit + "/")) and len(unit) > len(best):
            best = unit
    return best


def scan(
    files: SourceFiles,
    paths: list[str],
    patterns: list[tuple[str, str, str | None]] | list[tuple[str, str, str | None, str | None]],
) -> Iterator[EntryPoint]:
    """Find lines matching a table of patterns, one candidate per file and kind.

    Each pattern is ``(regex, what, trigger)``. Many matches in one file give
    one candidate at the first line, with ``count`` saying how many there are,
    so a file of forty routes is one line of survey and not forty.
    """
    from ..survey import EntryPoint

    compiled = [(re.compile(p[0]), p[1], p[2], p[3] if len(p) > 3 else None) for p in patterns]
    for path in paths:
        hits: dict[str, EntryPoint] = {}
        for number, line in enumerate(files.lines(path), start=1):
            for rx, what, trigger, kind in compiled:
                match = rx.search(line)
                if not match:
                    continue
                if what in hits:
                    hits[what].count += 1
                    _lines_of(hits[what]).add(number)
                else:
                    name = match.group(1) if match.groups() and match.group(1) else path
                    hit = EntryPoint(what, name, path, number, trigger, trigger_kind=kind)
                    _matched_lines[id(hit)] = (hit, {number})
                    hits[what] = hit
        if "cli" in hits:  # a command-line program is also a script. Say it once.
            hits.pop("script", None)
        yield from hits.values()


def _file_entries(files: SourceFiles, rule: EntryRule) -> Iterator[EntryPoint]:
    """One candidate per folder for an entry rule that matches files, not lines."""
    from ..survey import EntryPoint

    assert rule.files
    pattern = glob_to_regex(rule.files.lower())
    folders: dict[str, list[str]] = {}
    for path in scoped(files, rule):
        if pattern.fullmatch(path.lower()):
            folders.setdefault(path.rpartition("/")[0] or ".", []).append(path)
    for folder, paths in sorted(folders.items()):
        if len(paths) == 1:
            yield EntryPoint(
                rule.what, paths[0], paths[0], 1, rule.trigger, trigger_kind=rule.trigger_kind
            )
        else:
            name = f"{len(paths)} files in {folder}"
            yield EntryPoint(rule.what, name, sorted(paths)[0], 1, rule.trigger,
                             count=len(paths), trigger_kind=rule.trigger_kind)  # fmt: skip


def run(files: SourceFiles) -> tuple[Findings, list[Ecosystem]]:
    """Everything the present packs find in a source, and which packs those were."""
    here = present(files.files, files.text)
    return run_packs(files, here), here


def run_packs(files: SourceFiles, here: list[Ecosystem]) -> Findings:
    """Everything the packs ``here`` find in a source, whether or not their markers are there."""
    from ..survey import Findings, Literal, Unit

    found = Findings()
    made = generated_files(files, here)

    def authored(paths: list[str]) -> list[str]:
        return [p for p in paths if p not in made] if made else paths

    for pack in here:
        by_scope: dict[Any, tuple[EntryRule, list[tuple[str, str, str | None, str | None]]]] = {}
        for rule in pack.entries:
            if rule.pattern:
                key = (rule.suffixes, rule.include, rule.exclude)
                by_scope.setdefault(key, (rule, []))[1].append(
                    (rule.pattern, rule.what, rule.trigger, rule.trigger_kind)
                )
            else:
                found.entry_points.extend(_file_entries(files, rule))
        for rule, patterns in by_scope.values():
            found.entry_points.extend(scan(files, authored(scoped(files, rule)), patterns))
        for unit in pack.units:
            for manifest in files.named(unit.manifest):
                folder = manifest.rpartition("/")[0] or "."
                name = folder.rsplit("/", 1)[-1] if folder != "." else files.root.name
                found.units.append(
                    Unit(unit.kind, name, folder, manifest, list(unit.tech), refines=unit.refines)
                )
        for table in pack.tables:
            found.tables.extend(_tables(files, table, authored(scoped(files, table))))
        for literal in pack.literals:
            pattern = re.compile(literal.pattern)
            for path in authored(scoped(files, literal)):
                for number, line in enumerate(files.lines(path), start=1):
                    for match in pattern.finditer(line):
                        named = match.groupdict()
                        if "value" in named:
                            value = named.pop("value")
                        else:
                            value = match.group(1) if match.groups() else match.group(0)
                        if value:
                            detail = {k: v for k, v in named.items() if v}
                            found.literals.append(
                                Literal(literal.kind, value, path, number, literal.role, detail)
                            )
        if pack.detect:
            found.extend(pack.detect(files))
    found.units = _refine(found.units)
    from .shared.compose_files import fold_services

    found.runtime = fold_services(found.runtime)
    found.entry_points = _collapse(
        _one_surface(_once(found.entry_points, lambda e: (e.what, e.name, e.path, e.line)))
    )
    found.entry_points.sort(key=lambda e: (e.path, e.line or 0))
    found.literals = _once(found.literals, lambda x: (x.kind, x.value, x.path, x.line))
    found.tables = _once(found.tables, lambda t: (t.name, t.path, t.line))
    return found


def _one_surface(entries: list[EntryPoint]) -> list[EntryPoint]:
    """Two packs whose rows both name a file as the same kind of start (React's
    ``<RouterProvider`` and Vite's ``createRouter(``; chi's and net/http's route lines) found
    one surface: keep the first line, and count each matched line once (a candidate a
    detect.py made does not say its lines: then the larger count stands). Only file-level
    candidates (named by their path) fold; named ones stay apart."""
    first: dict[tuple[str, str], EntryPoint] = {}
    out: list[EntryPoint] = []
    for entry in entries:
        if entry.name != entry.path:
            out.append(entry)
            continue
        kept = first.get((entry.what, entry.path))
        if kept is None:
            first[(entry.what, entry.path)] = entry
            out.append(entry)
            continue
        if (entry.line or 0) < (kept.line or 0):
            kept.line, kept.trigger = entry.line, entry.trigger
        mine, theirs = _matched_lines.get(id(kept)), _matched_lines.get(id(entry))
        if mine and theirs and mine[0] is kept and theirs[0] is entry:
            mine[1].update(theirs[1])  # both packs counted lines: count each line once
            kept.count = len(mine[1])
        else:  # a detect.py candidate does not say which lines it counted
            kept.count = max(kept.count, entry.count)
    _matched_lines.clear()
    return out


#: The lines ``scan`` matched for each candidate it made, by ``id`` (the candidate is kept
#: beside it so a reused id cannot be mistaken), read by ``_one_surface`` and then dropped.
_matched_lines: dict[int, tuple[EntryPoint, set[int]]] = {}


def _lines_of(entry: EntryPoint) -> set[int]:
    held = _matched_lines.get(id(entry))
    if held is None or held[0] is not entry:
        held = _matched_lines[id(entry)] = (entry, set())
    return held[1]


def _first_unnamed(match: re.Match[str]) -> str | None:
    named = set(match.re.groupindex.values())
    return next((g for i, g in enumerate(match.groups(), 1) if i not in named and g), None)


def _tables(files: SourceFiles, rule: TableRule, paths: list[str]) -> Iterator[Table]:
    """One finding per table a line defines."""
    from ..survey import Table

    pattern = re.compile(rule.pattern)
    for path in paths:
        for number, line in enumerate(files.lines(path), start=1):
            for match in pattern.finditer(line):
                named = match.groupdict()
                value = named.pop("value", None) or _first_unnamed(match)
                if not value:
                    continue
                store = named.pop("store", None) or rule.store
                detail = {k: v for k, v in named.items() if v}
                yield Table(rule.kind, value, path, number, store, detail)


def _refine(units: list[Unit]) -> list[Unit]:
    """Fold each unit marked ``refines`` into the unit already found in its folder.

    A framework does not make a second build unit: a Next.js app is the Node package
    it lives in. The first unit keeps its kind and name, and gains the other's kind
    under ``detail["also"]``, its technologies and its detail.
    """
    plain = {unit.path: unit for unit in reversed(units) if not unit.refines}
    out: list[Unit] = []
    for unit in units:
        target = plain.get(unit.path) if unit.refines else None
        if target is None:
            out.append(unit)
            continue
        target.detail.setdefault("also", []).append(unit.kind)
        target.tech += [t for t in unit.tech if t not in target.tech]
        for key, value in unit.detail.items():
            target.detail.setdefault(key, value)
    return out


def _once(items: list[Any], key: Callable[[Any], Any]) -> list[Any]:
    """Two packs that find the same thing on the same line say it once. The first wins."""
    seen: dict[Any, Any] = {}
    for item in items:
        seen.setdefault(key(item), item)
    return list(seen.values())


#: More candidates of one kind than this in one folder become one survey line.
FOLDER_LIMIT = 5


def _collapse(entries: list[EntryPoint]) -> list[EntryPoint]:
    """Thirty test scripts in one folder are one line of survey, not thirty."""
    from ..survey import EntryPoint

    groups: dict[tuple[str, str], list[EntryPoint]] = {}
    for entry in entries:
        groups.setdefault((entry.what, entry.path.rpartition("/")[0]), []).append(entry)
    out: list[EntryPoint] = []
    for (what, folder), members in groups.items():
        if len(members) <= FOLDER_LIMIT:
            out += members
            continue
        first = min(members, key=lambda e: (e.path, e.line or 0))
        total = sum(e.count for e in members)
        paths = {e.path for e in members}
        if len(paths) == 1:  # one file declaring many: a script table, a route list
            name = f"{len(members)} in {first.path}"
        else:
            name = f"{len(paths)} files in {folder or '.'}"
        out.append(
            EntryPoint(what, name, first.path, first.line, first.trigger, total, first.trigger_kind)
        )
    return out
