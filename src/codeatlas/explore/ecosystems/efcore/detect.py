"""EF Core: each ``DbContext`` as a database, with what the files prove about it.

Tables, provider, connection string name, the project that declares the context and the
project that holds its migrations. Connection string values are never read, only their names.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field

from ...refs import RefIndex
from ...survey import Dependency, Findings, Literal, Runtime, SourceFiles
from .. import resolver

_CONTEXT = re.compile(
    r"\bclass\s+(\w+)\s*(?:\([^)]*\))?\s*:\s*(?:[\w.]+\.)?"
    r"(?:DbContext|IdentityDbContext|IdentityUserContext|ApiAuthorizationDbContext)\b"
)
_DBSET = re.compile(r"\bDbSet<(?:[\w.]+\.)?(\w+)>\s+(\w+)")
_REGISTER = re.compile(r"\bAdd(?:Pooled)?DbContext(?:Pool|Factory)?<(?:[\w.]+\.)?(\w+)>")
#: .NET Aspire: ``builder.AddNpgsqlDbContext<AppDb>("name")`` names provider and connection at once.
_ASPIRE = re.compile(r'\bAdd(\w+?)DbContext<(?:[\w.]+\.)?(\w+)>\(\s*"([^"]+)"')
_PROVIDER = re.compile(
    r"\.Use(SqlServer|Npgsql|Sqlite|MySql|MySQL|Oracle|Cosmos|InMemoryDatabase)\("
)
_CONNECTION = re.compile(r'\.GetConnectionString\(\s*"([^"]+)"')
_SNAPSHOT = re.compile(r"\[DbContext\(typeof\((?:[\w.]+\.)?(\w+)\)\)\]")
_CLASS = re.compile(
    r"^\s*(?:(?:public|internal|private|protected|sealed|abstract|static|partial|file)\s+)*"
    r"(?:class|record|struct|interface)\s+(\w+)"
)
_STORE = {
    "sqlserver": "sqlserver", "npgsql": "postgresql", "sqlite": "sqlite", "mysql": "mysql",
    "oracle": "oracle", "cosmos": "cosmosdb", "inmemorydatabase": "in-memory",
}  # fmt: skip
#: How many lines after ``AddDbContext<X>(`` the options lambda is looked for.
_REACH = 8


@dataclass
class Context:
    """One ``DbContext`` class and what the source proves about its database."""

    name: str
    path: str
    line: int
    tables: list[str] = field(default_factory=list)
    entities: list[str] = field(default_factory=list)
    provider: str | None = None
    connection: str | None = None
    migrations: str | None = None
    migration_count: int = 0
    #: ``(project, path, line)`` for each place that registers the context.
    users: list[tuple[str, str, int]] = field(default_factory=list)


def _projects(files: SourceFiles) -> dict[str, str]:
    """Project folder to project name."""
    out: dict[str, str] = {}
    for manifest in files.with_suffix(".csproj", ".fsproj", ".vbproj"):
        folder, _, file = manifest.rpartition("/")
        out[folder] = file.rsplit(".", 1)[0]
    return out


def _project_of(path: str, projects: dict[str, str]) -> str | None:
    """The name of the nearest project above a file."""
    best: str | None = None
    for folder in projects:
        inside = folder == "" or path.startswith(folder + "/")
        if inside and (best is None or len(folder) > len(best)):
            best = folder
    return projects[best] if best is not None else None


def _contexts(files: SourceFiles, sources: list[str]) -> dict[str, Context]:
    """Every class deriving from a known context base, with the DbSets declared under it."""
    found: dict[str, Context] = {}
    for path in sources:
        current: Context | None = None
        lines = files.lines(path)
        for number, line in enumerate(lines, start=1):
            # The base list is often wrapped onto the next line, after a primary constructor.
            wrapped = "class " in line and number < len(lines)
            declared = f"{line} {lines[number].strip()}" if wrapped else line
            if match := _CONTEXT.search(declared):
                current = found.setdefault(match.group(1), Context(match.group(1), path, number))
            elif current and (match := _DBSET.search(line)):
                current.entities.append(match.group(1))
                current.tables.append(match.group(2))
            if current and current.path == path and (match := _PROVIDER.search(line)):
                current.provider = current.provider or _STORE[match.group(1).lower()]
    return found


def _registrations(
    files: SourceFiles, sources: list[str], found: dict[str, Context], projects: dict[str, str]
) -> None:
    """Read provider and connection name off the lines that register each context."""
    for path in sources:
        lines = files.lines(path)
        for number, line in enumerate(lines, start=1):
            aspire = _ASPIRE.search(line)
            match = _REGISTER.search(line)
            name = aspire.group(2) if aspire else match.group(1) if match else None
            context = found.get(name) if name else None
            if context is None:
                continue
            context.users.append((_project_of(path, projects) or "", path, number))
            if aspire:
                context.provider = context.provider or _STORE.get(aspire.group(1).lower())
                context.connection = context.connection or aspire.group(3)
                continue
            window = "\n".join(lines[number - 1 : number - 1 + _REACH])
            if provider := _PROVIDER.search(window):
                context.provider = context.provider or _STORE[provider.group(1).lower()]
            if connection := _CONNECTION.search(window):
                context.connection = context.connection or connection.group(1)


def _migrations(files: SourceFiles, sources: list[str], found: dict[str, Context]) -> None:
    """The model snapshot names its context, and sits in that context's Migrations folder."""
    for path in sources:
        if not path.lower().endswith("modelsnapshot.cs"):
            continue
        folder = path.rpartition("/")[0]
        for line in files.lines(path)[:40]:
            match = _SNAPSHOT.search(line)
            if match and match.group(1) in found:
                context = found[match.group(1)]
                context.migrations = folder
                context.migration_count = sum(
                    1 for p in sources
                    if p.rpartition("/")[0] == folder and p.rsplit("/", 1)[-1][:1].isdigit()
                )  # fmt: skip
                break


def _connection_names(files: SourceFiles) -> list[Literal]:
    """Keys of ``ConnectionStrings`` in appsettings files. Names only: the values are secrets."""
    out: list[Literal] = []
    for path in files.files:
        base = path.rsplit("/", 1)[-1].lower()
        if not (base.startswith("appsettings") and base.endswith(".json")):
            continue
        text = files.text(path) or ""
        try:
            section = json.loads(text).get("ConnectionStrings")
        except (ValueError, AttributeError):
            continue  # comments or a trailing comma: appsettings allows them, json does not
        if not isinstance(section, dict):
            continue
        lines = text.splitlines()
        for key in section:
            number = next((n for n, line in enumerate(lines, 1) if f'"{key}"' in line), None)
            out.append(Literal("efcore-connection", str(key), path, number))
    return out


def _runtime(context: Context, projects: dict[str, str]) -> Runtime:
    detail: dict[str, object] = {
        "tables": context.tables,
        "entities": context.entities,
        "project": _project_of(context.path, projects),
    }
    if context.provider:
        detail["engine"] = context.provider
    if context.connection:
        detail["connection"] = context.connection
    if context.migrations:
        detail["migrations"] = context.migrations
        detail["migrations_project"] = _project_of(context.migrations + "/x", projects)
        detail["migration_count"] = context.migration_count
    detail["proof"] = "efcore dbcontext"
    return Runtime("datastore", context.name, context.path, context.line, detail)


def detect(files: SourceFiles) -> Findings:
    out = Findings()
    sources = files.with_suffix(".cs")
    projects = _projects(files)
    found = _contexts(files, sources)
    _registrations(files, sources, found, projects)
    _migrations(files, sources, found)
    for context in found.values():
        out.runtime.append(_runtime(context, projects))
        for project, path, line in context.users:
            if project:
                out.dependencies.append(Dependency(project, context.name, "database", path, line))
    out.literals.extend(_connection_names(files))
    return out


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


@resolver("efcore-type")
def resolve_type(index: RefIndex, origin: str, target: str) -> str | None:
    """The one file declaring a context or entity class. Ambiguous names give nothing."""
    paths = class_files(index).get(target, [])
    return paths[0] if len(paths) == 1 else None
