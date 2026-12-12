"""Knex: the clients a knexfile names and the migration folder beside it."""

from __future__ import annotations

import re

from ...survey import Findings, SourceFiles
from ..shared.datastores import declared
from ..shared.migration_sets import JS_SUFFIXES, join, migration_set, under

_CLIENT = r"""\bclient\s*:\s*['"]([\w-]+)['"]"""
_BLOCK = re.compile(r"\b(migrations|seeds)\s*:")
_DIRECTORY = re.compile(r"""\bdirectory\s*:\s*['"]([^'"]+)['"]""")
_TRIGGER = "Someone or the deploy runs `knex migrate:latest`."


def _directories(lines: list[str]) -> list[str]:
    """``directory`` values that belong to ``migrations``, not to ``seeds``."""
    out: list[str] = []
    block = "migrations"
    for line in lines:
        named = _BLOCK.search(line)
        if named:
            block = named.group(1)
        found = _DIRECTORY.search(line)
        if found and block == "migrations" and found.group(1) not in out:
            out.append(found.group(1))
    return out


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    for knexfile in (
        f for f in files.files if f.rsplit("/", 1)[-1].lower().startswith("knexfile.")
    ):
        found.runtime += declared(files, knexfile, _CLIENT, "knex client")
        here = knexfile.rpartition("/")[0] or "."
        for directory in _directories(files.lines(knexfile)) or ["migrations"]:
            folder = join(here, directory)
            members = under(files, folder, JS_SUFFIXES)
            found.extend(
                migration_set(files, "knex-migrations", folder, knexfile, members, "knex",
                              _TRIGGER)
            )  # fmt: skip
    return found
