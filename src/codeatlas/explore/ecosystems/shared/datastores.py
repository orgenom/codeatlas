"""Which data store a connection string, URL or driver names. Used by every data-layer pack."""

from __future__ import annotations

import re

from ...survey import Runtime, SourceFiles

#: Every spelling of an engine that a config file uses, to one name.
ENGINES: dict[str, str] = {
    "postgres": "postgresql", "postgresql": "postgresql", "pg": "postgresql",
    "pg-native": "postgresql", "cockroachdb": "cockroachdb",
    "mysql": "mysql", "mysql2": "mysql", "mariadb": "mariadb", "singlestore": "singlestore",
    "sqlite": "sqlite", "sqlite3": "sqlite", "better-sqlite3": "sqlite", "libsql": "sqlite",
    "turso": "sqlite", "mssql": "sqlserver", "sqlserver": "sqlserver",
    "oracle": "oracle", "oracledb": "oracle", "mongodb": "mongodb", "mongo": "mongodb",
    "redis": "redis", "rediss": "redis", "clickhouse": "clickhouse", "gel": "gel",
}  # fmt: skip


#: Schemes that mean a store when they start a URL. Short aliases (``pg``) are left out.
_SCHEMES = frozenset(
    "postgres postgresql cockroachdb mysql mariadb sqlite mssql sqlserver mongodb redis rediss "
    "clickhouse".split()
)


#: ``jdbc:`` and Celery's ``db+`` are prefixes of a URL, not schemes of their own.
STORE_URL = re.compile(r"\b(?:jdbc:|r2dbc:|db\+)?([a-z][a-z0-9]*)(?:\+\w+)?://([^\s'\"`<>,)\]]*)")


_PLAIN = re.compile(r"[\w.-]+")


_SQLSERVER_DB = re.compile(r"(?i);\s*database(?:Name)?=([\w.-]+)")


def claims(text: str) -> bool:
    """Whether this pack reports a store for a connection URL in ``text``.

    For the packs that read the same line with more knowledge: when this is true the
    store already has its row, and they add none.
    """
    return any(store_of_url(match) for match in STORE_URL.finditer(text))


def store_of_url(match: re.Match[str]) -> tuple[str, str | None, str | None] | None:
    """``(engine, host, database)`` of one URL match, or None when it is no store."""
    engine = engine_of(match.group(1)) if match.group(1) in _SCHEMES else None
    if engine is None:
        return None
    host, database = _parts(engine, match.group(2))
    if engine == "sqlite" and database is None:
        return None  # sqlite:// and :memory: are no store
    return engine, host, database


def engine_of(name: str) -> str | None:
    """The one name for an engine, or None when the word is not an engine."""
    return ENGINES.get(name.lower())


def _plain(text: str) -> str | None:
    """The text if it is a literal name, None if it is empty or a template (``${DB}``)."""
    return text if _PLAIN.fullmatch(text) else None


def _parts(engine: str, rest: str) -> tuple[str | None, str | None]:
    """``(host, database)`` of what follows ``scheme://``. Credentials are dropped here."""
    database = _SQLSERVER_DB.search(rest)
    rest = rest.rpartition("@")[2].split("?", 1)[0]  # the user and password end at the last @
    if engine == "sqlite":
        return None, _plain(rest.rsplit("/", 1)[-1])
    authority, _, path = rest.partition("/")
    host = _plain(authority.split(";", 1)[0].split(":", 1)[0])
    name = database.group(1) if database else _plain(path.split("/", 1)[0])
    if engine == "redis" or (name and name.isdigit()):
        name = None  # a redis database is a number, which names nothing
    return host, name


def declared(files: SourceFiles, path: str, pattern: str, proof: str) -> list[Runtime]:
    """Stores a config file declares by engine name. Group 1 of ``pattern`` is the engine.

    One row per engine: a knexfile with three environments on ``pg`` is one store.
    """
    rx = re.compile(pattern)
    out: dict[str, Runtime] = {}
    for number, line in enumerate(files.lines(path), start=1):
        for match in rx.finditer(line):
            engine = engine_of(match.group(1))
            if engine and engine not in out:
                detail = {"engine": engine, "proof": proof}
                out[engine] = Runtime("datastore", engine, path, number, detail)
    return list(out.values())
