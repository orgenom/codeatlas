"""Go: what ``go.mod`` and ``go.work`` declare, which folders build a program, and imports.

A Go import names a package, and a package is a folder. The resolver turns an
import path into that folder through the module path in ``go.mod`` and answers
with one file of the package, so the reference lands inside the right folder.
"""

from __future__ import annotations

import re
from collections.abc import Iterator

from ....paths import covers
from ...refs import RefIndex
from ...survey import Dependency, EntryPoint, Findings, SourceFiles, Unit
from .. import resolver, unit_of

_PACKAGE = re.compile(r"^package\s+(\w+)")
_MAIN = re.compile(r"^func\s+main\(\s*\)")
#: Files with this constraint are left out of every build and run by hand with ``go run``.
_BUILD_IGNORE = re.compile(r"^//\s*(?:go:build|\+build)\s+ignore\b")
_GENERATED = re.compile(r"^// Code generated .* DO NOT EDIT\.$")
_BLOCK = re.compile(r"^(\w+)\s*\(\s*(?://.*)?$")
_MAJOR = re.compile(r"v\d+")
#: How many files one ``//go:embed`` line may add as references. A folder of assets is one fact.
EMBED_LIMIT = 25

#: A module that is required directly proves the program talks to this kind of thing.
#: Prefixes of module paths. Only clients whose meaning is not in doubt.
CLIENTS = {
    "github.com/lib/pq": "postgres",
    "github.com/jackc/pgx": "postgres",
    "github.com/go-sql-driver/mysql": "mysql",
    "github.com/mattn/go-sqlite3": "sqlite",
    "modernc.org/sqlite": "sqlite",
    "go.mongodb.org/mongo-driver": "mongodb",
    "github.com/redis/go-redis": "redis",
    "github.com/go-redis/redis": "redis",
    "github.com/gomodule/redigo": "redis",
    "github.com/segmentio/kafka-go": "kafka",
    "github.com/IBM/sarama": "kafka",
    "github.com/Shopify/sarama": "kafka",
    "github.com/confluentinc/confluent-kafka-go": "kafka",
    "github.com/nats-io/nats.go": "nats",
    "github.com/rabbitmq/amqp091-go": "rabbitmq",
    "github.com/streadway/amqp": "rabbitmq",
    "github.com/elastic/go-elasticsearch": "elasticsearch",
    "go.etcd.io/etcd/client": "etcd",
    "github.com/ClickHouse/clickhouse-go": "clickhouse",
    "github.com/gocql/gocql": "cassandra",
}


def directives(lines: list[str]) -> Iterator[tuple[str, list[str], int]]:
    """``go.mod`` and ``go.work`` lines as ``(verb, words, line number)``.

    Both files share one shape: ``verb args`` on a line, or ``verb (`` followed by
    one ``args`` per line up to ``)``. A trailing ``// indirect`` stays as words.
    """
    block = ""
    for number, raw in enumerate(lines, start=1):
        line = raw.strip()
        if not line or line.startswith("//"):
            continue
        if block:
            if line.startswith(")"):
                block = ""
            else:
                yield block, line.split(), number
        elif match := _BLOCK.match(line):
            block = match.group(1)
        else:
            verb, _, rest = line.partition(" ")
            yield verb, rest.split(), number


def _folder(path: str) -> str:
    return path.rpartition("/")[0] or "."


def _join(folder: str, relative: str) -> str:
    """A path written in a manifest, seen from the manifest's folder. ``.`` is the root."""
    parts: list[str] = []
    for part in f"{folder}/{relative}".replace("\\", "/").split("/"):
        if part == ".." and parts:
            parts.pop()
        elif part not in ("", ".", ".."):
            parts.append(part)
    return "/".join(parts) or "."


def _unquote(word: str) -> str:
    return word.strip('"`')


class Module:
    """One ``go.mod``, as written."""

    def __init__(self, manifest: str, lines: list[str]) -> None:
        self.manifest = manifest
        self.folder = _folder(manifest)
        self.path = ""
        self.go: str | None = None
        #: ``(module path, line)`` for each direct requirement.
        self.requires: list[tuple[str, int]] = []
        #: Module path to a folder of this source, from ``replace x => ../local``.
        self.replaces: dict[str, str] = {}
        for verb, words, number in directives(lines):
            if verb == "module" and words:
                self.path = _unquote(words[0])
            elif verb == "go" and words:
                self.go = words[0]
            elif verb == "require" and words and "indirect" not in words:
                self.requires.append((_unquote(words[0]), number))
            elif verb == "replace" and "=>" in words:
                target = _unquote(words[words.index("=>") + 1])
                if target.startswith("."):  # a folder here, not another version
                    self.replaces[_unquote(words[0])] = _join(self.folder, target)


def modules(files: SourceFiles) -> list[Module]:
    found = [Module(m, files.lines(m)) for m in files.named("go.mod")]
    return [m for m in found if m.path]


def _header(lines: list[str]) -> tuple[str | None, bool, bool]:
    """What a Go file says before its code: ``(package name, build-ignored, generated)``."""
    ignored = generated = False
    for line in lines:
        if match := _PACKAGE.match(line):
            return match.group(1), ignored, generated
        ignored = ignored or bool(_BUILD_IGNORE.match(line))
        generated = generated or bool(_GENERATED.match(line))
    return None, ignored, generated


def _is_source(path: str) -> bool:
    """A file the compiler builds into a package: not a test, not a fixture under testdata."""
    return (
        path.endswith(".go")
        and not path.endswith("_test.go")
        and "testdata" not in path.split("/")[:-1]
    )


def _program_name(folder: str, by_folder: dict[str, Module], root_name: str) -> str:
    """What `go build` calls the binary: the folder, or the module's last element at its root."""
    module = by_folder.get(folder)
    if module:
        parts = [p for p in module.path.split("/") if p]
        if len(parts) > 1 and _MAJOR.fullmatch(parts[-1]):
            parts.pop()
        return parts[-1]
    return root_name if folder == "." else folder.rsplit("/", 1)[-1]


def _uses(module: Module) -> list[str]:
    """Stores and brokers the module's direct requirements prove a client for."""
    found = {
        kind
        for required, _ in module.requires
        for prefix, kind in CLIENTS.items()
        if required == prefix or required.startswith(prefix + "/")
    }
    return sorted(found)


def _module_units(mods: list[Module], generated: dict[str, int]) -> Iterator[Unit]:
    for module in mods:
        detail: dict[str, object] = {"module": module.path}
        if module.go:
            detail["go"] = module.go
        if module.replaces:
            detail["replaces"] = module.replaces
        if uses := _uses(module):
            detail["uses"] = uses
        if generated.get(module.folder):
            detail["generated_files"] = generated[module.folder]
        yield Unit("go-module", module.path, module.folder, module.manifest, ["go"], detail)


def _dependencies(mods: list[Module]) -> Iterator[Dependency]:
    local = {m.path for m in mods}
    for module in mods:
        for required, number in module.requires:
            kind = "project" if required in local or required in module.replaces else "package"
            yield Dependency(module.path, required, kind, module.manifest, number)


def _workspaces(files: SourceFiles) -> Iterator[Unit]:
    for manifest in files.named("go.work"):
        folder = _folder(manifest)
        use = [
            _join(folder, _unquote(words[0]))
            for verb, words, _ in directives(files.lines(manifest))
            if verb == "use" and words
        ]
        name = files.root.name if folder == "." else folder.rsplit("/", 1)[-1]
        yield Unit("go-workspace", name, folder, manifest, ["go"], {"use": use})


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    mods = modules(files)
    by_folder = {m.folder: m for m in mods}
    folders = list(by_folder)
    generated: dict[str, int] = {}
    mains: dict[str, tuple[str, int]] = {}
    for path in files.with_suffix(".go"):
        if not _is_source(path):
            continue
        lines = files.lines(path)
        package, ignored, is_generated = _header(lines)
        if is_generated:
            owner = unit_of(path, folders)
            generated[owner] = generated.get(owner, 0) + 1
        if package != "main":
            continue
        line = next((n for n, text in enumerate(lines, 1) if _MAIN.match(text)), None)
        if line is None:
            continue
        if ignored:
            found.entry_points.append(
                EntryPoint("script", path, path, line,
                           "Someone runs it with `go run` (a build constraint keeps it out of every build).")
            )  # fmt: skip
        else:
            mains.setdefault(_folder(path), (path, line))
    found.units.extend(_module_units(mods, generated))
    found.units.extend(_workspaces(files))
    found.dependencies.extend(_dependencies(mods))
    for folder, (path, line) in sorted(mains.items()):
        name = _program_name(folder, by_folder, files.root.name)
        owner = by_folder.get(unit_of(path, folders))
        detail = {"module": owner.path} if owner else {}
        # A program at a module's own folder is that module: it is folded into the module's
        # unit (`also`, `program`) and is not a second unit at the same path.
        at_root = folder in by_folder
        if at_root:
            detail = {"program": name}
        found.units.append(Unit("go-program", name, folder, path, ["go"], detail, refines=at_root))
        found.entry_points.append(EntryPoint("program", name, path, line, "The process starts."))
    return found


class _Layout:
    """Where import paths lead in one source: module paths, and one file per package folder."""

    def __init__(self, index: RefIndex) -> None:
        #: Module path to its folder (``""`` is the source root). Local replaces count too.
        self.roots: dict[str, str] = {}
        for manifest in sorted(f for f in index.all if f.rsplit("/", 1)[-1] == "go.mod"):
            module = Module(manifest, index.files.lines(manifest))
            if module.path:
                self.roots.setdefault(module.path, manifest.rpartition("/")[0])
            for replaced, folder in module.replaces.items():
                self.roots[replaced] = "" if folder == "." else folder
        packages: dict[str, list[str]] = {}
        for path in index.all:
            if _is_source(path):
                packages.setdefault(path.rpartition("/")[0], []).append(path)
        #: Package folder to the file that stands for it.
        self.face = {folder: _face(folder, paths) for folder, paths in packages.items()}

    def package(self, import_path: str) -> str | None:
        """The file standing for the package an import path names, if it is in this source."""
        best: str | None = None
        for root in self.roots:
            inside = import_path == root or import_path.startswith(root + "/")
            if inside and (best is None or len(root) > len(best)):
                best = root
        if best is None:
            return None
        rest = import_path[len(best) :].strip("/")
        return self.face.get("/".join(p for p in (self.roots[best], rest) if p))


def _face(folder: str, paths: list[str]) -> str:
    """The file that stands for a package: ``doc.go``, the file named like the folder, or the first."""
    names = {p.rsplit("/", 1)[-1]: p for p in paths}
    for name in ("doc.go", f"{folder.rsplit('/', 1)[-1]}.go"):
        if name in names:
            return names[name]
    return min(paths)


@resolver("go-import")
def resolve_import(index: RefIndex, origin: str, target: str) -> str | None:
    """An import path to one file of the package folder, when a module here owns the path."""
    if "go" not in index.cache:
        index.cache["go"] = _Layout(index)
    return index.cache["go"].package(target)


def _hidden(path: str, pattern: str) -> bool:
    """Go leaves files and folders starting with ``.`` or ``_`` out of an embedded folder."""
    below = path[len(pattern) :].strip("/").split("/") if path.startswith(pattern + "/") else []
    return any(part.startswith((".", "_")) for part in below)


@resolver("go-embed")
def resolve_embed(index: RefIndex, origin: str, target: str) -> list[str]:
    """``//go:embed a.txt static tmpl/*.html``: the files those patterns name, beside the source."""
    folder = origin.rpartition("/")[0]
    out: set[str] = set()
    for word in target.split():
        written = _unquote(word)
        everything = written.startswith("all:")
        pattern = index.join(folder, written.removeprefix("all:"))
        if not pattern:
            continue
        for path in index.all:
            if covers(pattern, path) and (everything or not _hidden(path, pattern)):
                out.add(path)
    out.discard(origin)
    return sorted(out)[:EMBED_LIMIT]
