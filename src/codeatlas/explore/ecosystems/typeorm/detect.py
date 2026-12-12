"""TypeORM: the engine a data source names, and the migration classes it lists."""

from __future__ import annotations

import re

from ....paths import glob_to_regex
from ...survey import Findings, SourceFiles
from ..shared.datastores import declared
from ..shared.migration_sets import JS_SUFFIXES, join, migration_set

#: ``type: "postgres"`` in a DataSource, or ``"type": "postgres"`` in ormconfig.json.
#: Only words that are engines count, so an unrelated ``type:`` key gives nothing.
_TYPE = r"""["']?type["']?\s*:\s*['"]([\w-]+)['"]"""
_MIGRATIONS = re.compile(r"""["']?migrations["']?\s*:\s*\[\s*['"]([^'"]+)['"]""")
_TRIGGER = "Someone or the deploy runs `typeorm migration:run`, or the app does at start."


_INLINE = re.compile(r"\bnew\s+DataSource\(|\bTypeOrmModule\.forRoot(?:Async)?\(")


def _is_data_source(files: SourceFiles, path: str) -> bool:
    """By name (``ormconfig.*``, ``data-source.ts``) or by what a code file constructs."""
    base = path.rsplit("/", 1)[-1].lower()
    if base.startswith("ormconfig.") or base.endswith(("data-source.ts", "data-source.js")):
        return True
    if not base.endswith(JS_SUFFIXES) or base.endswith(".d.ts"):
        return False
    return bool(_INLINE.search(files.text(path) or ""))


def _members(files: SourceFiles, here: str, pattern: str) -> tuple[str, list[str]]:
    """The folder a migrations glob starts in, and the scripts in the source that match it.

    The glob may point at build output (``dist/migrations/*.js``). Then nothing matches,
    and the survey says nothing instead of guessing where the sources are.
    """
    pattern = pattern.replace("__dirname", ".").replace("{.ts,.js}", ".*").replace("{ts,js}", "*")
    literal = pattern.split("*", 1)[0].rpartition("/")[0]
    folder = join(here, literal)
    rx = glob_to_regex(join(here, pattern))
    members = [
        f for f in files.files
        if rx.fullmatch(f) and f.lower().endswith(JS_SUFFIXES) and not f.lower().endswith(".d.ts")
    ]  # fmt: skip
    return folder, members


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    for source in (f for f in files.files if _is_data_source(files, f)):
        found.runtime += declared(files, source, _TYPE, "typeorm type")
        here = source.rpartition("/")[0] or "."
        for line in files.lines(source):
            listed = _MIGRATIONS.search(line)
            if listed:
                folder, members = _members(files, here, listed.group(1))
                found.extend(
                    migration_set(files, "typeorm-migrations", folder, source, members,
                                  "typeorm", _TRIGGER)
                )  # fmt: skip
    return found
