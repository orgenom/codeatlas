"""Prisma: the datasource, the models and the migrations of each schema."""

from __future__ import annotations

import re
from dataclasses import dataclass, field

from ...survey import EntryPoint, Findings, Literal, Runtime, SourceFiles, Table, Unit
from ..shared.datastores import engine_of
from ..shared.migration_sets import in_order, set_name

_BLOCK = re.compile(r"^(datasource|generator|model)\s+(\w+)\s*\{")
_PROVIDER = re.compile(r'^\s*provider\s*=\s*"([^"]+)"')
_ENV = re.compile(r'^\s*(?:url|directUrl|shadowDatabaseUrl)\s*=\s*env\("(\w+)"\)')
_MAP = re.compile(r'^\s*@@map\(\s*(?:name\s*:\s*)?"([^"]+)"')
_TRIGGER = "Someone or the deploy runs `prisma migrate deploy`."


@dataclass
class Schema:
    """What the ``.prisma`` files of one folder say."""

    folder: str
    manifest: str = ""
    line: int = 1
    provider: str | None = None
    variables: list[tuple[str, str, int]] = field(default_factory=list)
    generators: list[str] = field(default_factory=list)
    #: ``(table name, path, line)``. The name is ``@@map`` if the model has one.
    models: list[tuple[str, str, int]] = field(default_factory=list)


def _read(files: SourceFiles, path: str, schema: Schema) -> None:
    kind, current = "", -1
    for number, line in enumerate(files.lines(path), start=1):
        block = _BLOCK.match(line)
        if block:
            kind = block.group(1)
            if kind == "model":
                schema.models.append((block.group(2), path, number))
                current = len(schema.models) - 1
            elif kind == "datasource" and not schema.manifest:
                schema.manifest, schema.line = path, number
        elif line.startswith("}"):
            kind = ""
        elif kind == "datasource":
            provider, variable = _PROVIDER.match(line), _ENV.match(line)
            if provider:
                schema.provider = provider.group(1)
            if variable:
                schema.variables.append((variable.group(1), path, number))
        elif kind == "generator":
            provider = _PROVIDER.match(line)
            if provider:
                schema.generators.append(provider.group(1))
        elif kind == "model":
            mapped = _MAP.match(line)
            if mapped:
                schema.models[current] = (mapped.group(1), path, schema.models[current][2])


def _schemas(files: SourceFiles) -> list[Schema]:
    """One schema per folder that holds a datasource. Files below it add their models."""
    paths = files.with_suffix(".prisma")
    roots = sorted(
        {p.rpartition("/")[0] or "." for p in paths if any(
            line.startswith("datasource ") for line in files.lines(p))},
        key=len, reverse=True,
    )  # fmt: skip
    schemas = {root: Schema(root) for root in roots}
    for path in paths:
        folder = path.rpartition("/")[0] or "."
        root = next(
            (r for r in roots if r == "." or folder == r or folder.startswith(r + "/")), None
        )
        if root is not None:
            _read(files, path, schemas[root])
    return [schemas[root] for root in sorted(schemas)]


def _migrations(files: SourceFiles, schema: Schema) -> tuple[str, list[str]]:
    """``migrations/<timestamp>_<name>/migration.sql`` beside the schema, or one folder up."""
    parent = schema.folder.rpartition("/")[0]
    for base in (schema.folder, parent or "."):
        folder = "migrations" if base == "." else f"{base}/migrations"
        members = [
            f for f in files.files
            if f.startswith(folder + "/") and f.endswith("/migration.sql")
        ]  # fmt: skip
        if members:
            return folder, members
    return "", []


def _unit(files: SourceFiles, schema: Schema, engine: str | None) -> Findings:
    """The schema folder as a unit, and its migrations as one entry candidate."""
    found = Findings()
    folder, members = _migrations(files, schema)
    detail: dict[str, object] = {
        "engine": engine,
        "models": len(schema.models),
        "client": schema.generators,
        "migrations": len(members),
    }
    if members:
        ordered, ordering = in_order([m.removeprefix(folder + "/") for m in members])
        detail.update(migrations_in=folder, ordering=ordering, first=ordered[0], last=ordered[-1])
        name = f"{len(ordered)} prisma migrations in {folder}"
        found.entry_points.append(
            EntryPoint("migration", name, f"{folder}/{ordered[0]}", 1, _TRIGGER, len(ordered),
                       "pipeline")
        )  # fmt: skip
    tech = ["prisma", engine] if engine else ["prisma"]
    found.units.append(
        Unit("prisma-schema", set_name(schema.folder, files), schema.folder, schema.manifest,
             tech, detail)
    )  # fmt: skip
    return found


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    for schema in _schemas(files):
        engine = engine_of(schema.provider or "")
        if engine:
            detail = {"engine": engine, "proof": "prisma datasource", "models": len(schema.models)}
            if schema.variables:
                detail["url_env"] = schema.variables[0][0]
            found.runtime.append(Runtime("datastore", engine, schema.manifest, schema.line, detail))
        for name, path, line in schema.variables:
            found.literals.append(Literal("datastore-env", name, path, line))
        kind = "collection" if engine == "mongodb" else "table"
        for name, path, line in schema.models:
            found.tables.append(Table(kind, name, path, line, engine or None))
        found.extend(_unit(files, schema, engine))
    return found
