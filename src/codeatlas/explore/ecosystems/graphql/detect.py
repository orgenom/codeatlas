"""GraphQL: schema files and their root fields, and the configs that say who reads the schema.

SDL is read line by line. That finds root types, their fields and the ``schema``
block. It does not understand a type whose opening brace is on the next line,
or descriptions that contain lines looking like fields outside ``\"\"\"`` blocks.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field

from ....paths import glob_to_regex, is_glob
from ...refs import RefIndex
from ...survey import Dependency, EntryPoint, Findings, Literal, SourceFiles, Unit
from .. import resolver
from ..shared.contract_files import folder_of, is_url, join_path, local_path

SDL = (".graphql", ".graphqls", ".gql")
ROOTS = {"Query": "query", "Mutation": "mutation", "Subscription": "subscription"}

_TYPE = re.compile(r"^(?:extend\s+)?type\s+(\w+)[^{]*\{")
_FIELD = re.compile(r"^\s+(\w+)\s*[(:]")
_SCHEMA_ROOT = re.compile(r"^\s+(query|mutation|subscription)\s*:\s*(\w+)")
_DEFINES = re.compile(
    r"^(?:extend\s+)?(?:type|input|interface|enum|union|scalar|directive|schema)\b"
)


@dataclass
class Root:
    """The fields one file adds to one root type."""

    role: str  # query, mutation or subscription
    name: str
    line: int
    fields: list[tuple[str, int]] = field(default_factory=list)


def root_names(files: SourceFiles) -> dict[str, str]:
    """Type name to role. The defaults, plus what any ``schema { query: X }`` block renames."""
    names = dict(ROOTS)
    for path in files.with_suffix(*SDL):
        inside = False
        for line in files.lines(path):
            if line.startswith(("schema", "extend schema")):
                inside = True
            elif inside and (match := _SCHEMA_ROOT.match(line)):
                names[match.group(2)] = match.group(1)
            elif inside and line.startswith("}"):
                inside = False
    return names


def read_roots(lines: list[str], names: dict[str, str]) -> list[Root]:
    """Root type blocks in one schema file, with the fields each declares."""
    out: list[Root] = []
    current: Root | None = None
    depth = 0  # open parentheses: a field's arguments may run over several lines
    quoted = False  # inside a triple-quoted description
    for number, line in enumerate(lines, start=1):
        if line.count('"""') % 2:
            quoted = not quoted
            continue
        if quoted or line.lstrip().startswith(("#", '"')):
            continue
        if current is None:
            match = _TYPE.match(line)
            if match and match.group(1) in names:
                current = Root(names[match.group(1)], match.group(1), number)
                out.append(current)
            continue
        if line.startswith("}"):
            current, depth = None, 0
            continue
        if depth == 0 and (match := _FIELD.match(line)):
            current.fields.append((match.group(1), number))
        depth = max(0, depth + line.count("(") - line.count(")"))
    return out


def _schema_files(files: SourceFiles) -> list[str]:
    return [
        path for path in files.with_suffix(*SDL)
        if any(_DEFINES.match(line) for line in files.lines(path))
    ]  # fmt: skip


def _schemas(files: SourceFiles) -> Findings:
    found = Findings()
    names = root_names(files)
    by_folder: dict[str, dict[str, int]] = {}
    first: dict[str, str] = {}
    for path in _schema_files(files):
        roots = read_roots(files.lines(path), names)
        counts = by_folder.setdefault(folder_of(path), {"files": 0})
        counts["files"] += 1
        if roots:
            first.setdefault(folder_of(path), path)
        for root in roots:
            counts[root.role] = counts.get(root.role, 0) + len(root.fields)
            found.literals += [
                Literal("graphql-field", f"{root.name}.{name}", path, line)
                for name, line in root.fields
            ]
        calls = [r for r in roots if r.role != "subscription" and r.fields]
        pushes = [r for r in roots if r.role == "subscription" and r.fields]
        if calls:
            found.entry_points.append(
                EntryPoint("graphql-operations", path, path, calls[0].line,
                           "A client sends a query or a mutation.",
                           count=sum(len(r.fields) for r in calls), trigger_kind="request")
            )  # fmt: skip
        if pushes:
            found.entry_points.append(
                EntryPoint("graphql-subscriptions", path, path, pushes[0].line,
                           "A client subscribes, then the server pushes on each event.",
                           count=sum(len(r.fields) for r in pushes), trigger_kind="event")
            )  # fmt: skip
    for folder, counts in sorted(by_folder.items()):
        if len(counts) > 1:  # a folder of schema files with at least one root type is a schema
            name = folder.rsplit("/", 1)[-1] if folder != "." else files.root.name
            found.units.append(
                Unit("graphql-schema", name, folder, first[folder], ["graphql"], dict(counts))
            )
    return found


# -- configs -----------------------------------------------------------------------------

#: Base names (lowercase, without the extension where it varies) and the tool each belongs to.
_TOOLS = {
    "codegen": "graphql-codegen",
    ".graphqlrc": "graphql-config",
    "graphql.config": "graphql-config",
    "apollo.config": "apollo",
    "relay.config": "relay-compiler",
    "gqlgen": "gqlgen",
}
_KEY = re.compile(r"""^(\s*)(?:-\s+)?["']?([\w./*-]+)["']?\s*:\s*(.*)$""")
_QUOTED = re.compile(r"""["'`]([^"'`]+)["'`]""")
#: Keys whose values are the schema, the operation documents, and what the tool writes.
#: Some mean that only in one tool's file: ``src`` is Relay's, ``filename`` is gqlgen's.
_READS = {"schema": None, "localschemafile": "apollo", "url": "apollo"}
_DOCUMENTS = {"documents": None, "includes": "apollo", "src": "relay-compiler"}
_WRITES = {"artifactdirectory": "relay-compiler", "filename": "gqlgen"}


def tool_of(path: str) -> str | None:
    base = path.rsplit("/", 1)[-1].lower()
    for stem, tool in _TOOLS.items():
        if base == stem or (base.startswith(stem + ".") and base.count(".") == stem.count(".") + 1):
            return tool
    return None


def _values(rest: str) -> list[str]:
    """What follows a key on its line: quoted strings, or one bare YAML scalar."""
    quoted = _QUOTED.findall(rest)
    if quoted:
        return quoted
    bare = rest.split(" #", 1)[0].strip().rstrip(",")
    return [bare] if bare and bare[0] not in "[{|>&*" else []


def _block(lines: list[str], start: int, indent: int) -> list[tuple[str, int, int]]:
    """The lines under a key: ``(text, indent, line number)`` until the indentation returns."""
    out: list[tuple[str, int, int]] = []
    for number in range(start + 1, min(start + 40, len(lines))):
        text = lines[number]
        depth = len(text) - len(text.lstrip())
        if not text.strip():
            continue
        if depth <= indent and not text.lstrip().startswith("- "):
            break
        if depth < indent:
            break
        out.append((text.strip(), depth, number + 1))
    return out


def _listed(lines: list[str], start: int, indent: int) -> list[str]:
    """Values written under a key: list items, or the quoted keys of an object of sources."""
    out: list[str] = []
    for text, _, _ in _block(lines, start, indent):
        if text.startswith("- "):
            out += _values(text[2:].split(": ")[0] if _KEY.match(text) else text[2:])
        elif match := _QUOTED.match(text):
            out.append(match.group(1))
    return out


def _children(lines: list[str], start: int, indent: int) -> list[str]:
    """The keys one level under ``generates:``: each is a path the tool writes."""
    block = _block(lines, start, indent)
    level = min((depth for _, depth, _ in block), default=0)
    return [m.group(2) for text, depth, _ in block if depth == level and (m := _KEY.match(text))]


@dataclass
class Config:
    tool: str
    path: str
    reads: list[tuple[str, int]] = field(default_factory=list)
    documents: list[tuple[str, int]] = field(default_factory=list)
    writes: list[str] = field(default_factory=list)


def read_config(files: SourceFiles, path: str, tool: str) -> Config:
    """``schema``, ``documents`` and outputs of a tooling config, in YAML, JSON or JS syntax."""
    config = Config(tool, path)
    lines = files.lines(path)
    for index, line in enumerate(lines):
        match = _KEY.match(line)
        if not match or line.lstrip().startswith(("//", "#", "*")):
            continue
        indent, key, rest = len(match.group(1)), match.group(2).lower(), match.group(3)
        if key == "generates":
            config.writes += _children(lines, index, indent)
            continue
        owner = {**_READS, **_DOCUMENTS, **_WRITES}.get(key, "")
        if owner not in (None, tool):
            continue
        values = _values(rest) or _listed(lines, index, indent)
        if key in _READS:
            config.reads += [(v, index + 1) for v in values if key != "url" or is_url(v)]
        elif key in _DOCUMENTS:
            config.documents += [(v, index + 1) for v in values]
        else:
            config.writes += values
    return config


def _configs(files: SourceFiles) -> Findings:
    found = Findings()
    for path in files.files:
        tool = tool_of(path)
        if not tool:
            continue
        config = read_config(files, path, tool)
        folder = folder_of(path)
        sources = [local_path(files, folder, value) for value, _ in config.reads]
        for (_, line), source in zip(config.reads, sources, strict=True):
            found.dependencies.append(Dependency(folder, source, f"codegen:{tool}", path, line))
        for value, line in config.documents:
            found.dependencies.append(Dependency(folder, value, "graphql-documents", path, line))
        for written in dict.fromkeys(config.writes):
            target = join_path(folder, written) or "."
            where = folder_of(target) if re.search(r"\.\w+$", target) else target
            detail = {"generated": True, "by": tool, "from": sources}
            if where != target:
                detail["file"] = target
            if where not in files.folders and target not in files.files:
                detail["absent"] = True
            found.units.append(
                Unit("generated-code", where.rsplit("/", 1)[-1], where, path, [tool], detail)
            )
    return found


def detect(files: SourceFiles) -> Findings:
    found = _schemas(files)
    found.extend(_configs(files))
    return found


@resolver("graphql-path")
def resolve_path(index: RefIndex, origin: str, target: str) -> str | list[str] | None:
    """A path or glob in a GraphQL file or config, relative to the file that names it."""
    if is_url(target):
        return None
    path = index.join(origin.rpartition("/")[0], target)
    if not is_glob(path):
        return path if index.exists(path) else None
    pattern = glob_to_regex(path)
    return sorted(f for f in index.all if pattern.fullmatch(f))
