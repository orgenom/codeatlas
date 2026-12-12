"""Data stores that a file proves, and the rows other packs add for a declared provider.

A store is proposed only from a connection URL with a known scheme
(``postgresql://``, ``jdbc:mysql://``, ``sqlite:///``), or by another pack from a
declared provider (a Prisma datasource, a knexfile client). A variable named
``DATABASE_URL`` proves that a store exists and not which one, so it is a
literal (``datastore-env``) and not a store.

This pack owns every store that a connection URL proves, whatever file it is in.
A framework pack that reads the same line (Celery's ``broker=``, Spring's
``spring.datasource.url``) asks :func:`claims` first and adds a row only for
what this pack does not take, so one line never proves the same store twice.
``PRESENT`` is the content test of ``pack.toml``, kept here to be tested against it.

User names and passwords in URLs are never copied into the survey.
"""

from __future__ import annotations

import re

from ...survey import Findings, Literal, Runtime, SourceFiles
from ..shared.datastores import (
    STORE_URL,
    store_of_url,
)

#: The name a URL is assigned to on its own line: ``broker="redis://..."``, ``url: jdbc:...``.
_SETTING = re.compile(r"""([A-Za-z_][\w.\-]*)["']?\s*[:=]\s*[A-Za-z]?["'`]?$""")
#: A variable that carries a whole connection string. Split settings (DB_HOST, DB_NAME,
#: DB_PASSWORD) are left out: they are many, and none of them names one store.
_ENV = re.compile(
    r"\b((?:[A-Z][A-Z0-9]*_)*(?:DATABASE|DB|POSTGRES|POSTGRESQL|PG|MYSQL|MARIADB|MONGO|MONGODB"
    r"|REDIS|SQLITE|MSSQL|CLICKHOUSE)_(?:URL|URI|DSN|CONNECTION_STRING))\b"
)
#: What switches the pack on: a URL with a store scheme, or a variable that carries one.
#: ``pack.toml`` repeats this text once per file glob, because a table has no variables.
PRESENT = (
    r"\b(?:postgres|postgresql|cockroachdb|mysql|mariadb|sqlite|mssql|sqlserver|mongodb|rediss?"
    r"|clickhouse)(?:\+\w+)?://"
    r"|(?:\b|_)(?:DATABASE|DB|POSTGRES|POSTGRESQL|PG|MYSQL|MARIADB|MONGO|MONGODB|REDIS|SQLITE|MSSQL"
    r"|CLICKHOUSE)_(?:URL|URI|DSN|CONNECTION_STRING)\b"
)
#: The file globs of those rows: every suffix below, and env files.
PRESENT_FILES = (".env*", "*.env")
#: Where a connection string is written: code and configuration, not prose or data.
SUFFIXES = (
    ".py", ".js", ".ts", ".mjs", ".cjs", ".jsx", ".tsx", ".go", ".rs", ".java", ".kt", ".rb",
    ".php", ".cs", ".sh", ".ini", ".cfg", ".conf", ".toml", ".yaml", ".yml", ".json",
    ".properties", ".xml", ".tf",
)  # fmt: skip


def _is_env_file(path: str) -> bool:
    """``.env.example`` and ``deploy/app.env``. A real ``.env`` is rarely in the listing."""
    base = path.rsplit("/", 1)[-1].lower()
    return base.startswith(".env") or base.endswith(".env")


def _mentions(files: SourceFiles) -> tuple[list[Runtime], list[Literal]]:
    stores: dict[tuple[str, str | None], Runtime] = {}
    names: list[Literal] = []
    for path in files.files:
        if not (path.lower().endswith(SUFFIXES) or _is_env_file(path)):
            continue
        seen: set[str] = set()
        for number, line in enumerate(files.lines(path), start=1):
            variable = _ENV.search(line) if "_" in line else None
            if variable and variable.group(1) not in seen:
                seen.add(variable.group(1))
                names.append(Literal("datastore-env", variable.group(1), path, number))
            if "://" not in line:
                continue
            for match in STORE_URL.finditer(line):
                store = store_of_url(match)
                if store:
                    setting = _SETTING.search(line[: match.start()])
                    _add(stores, *store, path, number, variable, setting)
    return list(stores.values()), names


def _add(
    stores: dict[tuple[str, str | None], Runtime],
    engine: str,
    host: str | None,
    database: str | None,
    path: str,
    line: int,
    variable: re.Match[str] | None,
    setting: re.Match[str] | None,
) -> None:
    """One row per engine and database name, however many files repeat the URL.

    ``detail.setting`` is the name the URL is assigned to where it was first seen
    (``broker``, ``result_backend``, ``url``): often the only hint of what the store is for.
    """
    store = stores.get((engine, database))
    if store is None:
        detail = {"engine": engine, "database": database, "host": host, "proof": "connection url"}
        store = Runtime("datastore", database or engine, path, line, detail)
        store.detail.update(seen=0, files=[])
        stores[(engine, database)] = store
    store.detail["seen"] += 1
    if path not in store.detail["files"] and len(store.detail["files"]) < 5:
        store.detail["files"].append(path)
    if variable and "url_env" not in store.detail:
        store.detail["url_env"] = variable.group(1)
    elif setting and not variable and "setting" not in store.detail:
        store.detail["setting"] = setting.group(1)


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    found.runtime, found.literals = _mentions(files)
    return found


# -- for the packs that declare a store ------------------------------------------------------
# The migration-set helpers live in ``shared/migration_sets.py``. They are re-exported above
# for the packs that still import them from here.
