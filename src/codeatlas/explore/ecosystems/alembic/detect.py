"""Alembic: where the migration environment is, and the order of its revisions."""

from __future__ import annotations

import configparser
import re
import tomllib
from dataclasses import dataclass

from ...refs import RefIndex
from ...survey import EntryPoint, Findings, SourceFiles, Table, Unit
from .. import resolver
from ..shared.migration_sets import join, set_name

_REVISION = re.compile(r"^revision\b[^=\n]*=\s*['\"]([^'\"]+)['\"]", re.MULTILINE)
_DOWN = re.compile(r"^down_revision\b[^=\n]*=\s*(.+)$", re.MULTILINE)
_ID = re.compile(r"['\"]([^'\"]+)['\"]")
#: How many file names the unit lists in order before it says how many more there are.
ORDER_LIMIT = 40


@dataclass(frozen=True)
class Revision:
    id: str
    path: str
    down: tuple[str, ...]


def _revisions(files: SourceFiles, paths: list[str]) -> dict[str, Revision]:
    """Every revision the given files declare, by id."""
    out: dict[str, Revision] = {}
    for path in paths:
        text = files.text(path) or ""
        declared = _REVISION.search(text)
        if not declared:
            continue
        down = _DOWN.search(text)
        ids = tuple(_ID.findall(down.group(1).split("#", 1)[0])) if down else ()
        out[declared.group(1)] = Revision(declared.group(1), path, ids)
    return out


def _ordered(revisions: dict[str, Revision]) -> list[Revision]:
    """Oldest first: a revision comes after everything it builds on."""
    done: list[Revision] = []
    placed: set[str] = set()
    waiting = sorted(revisions.values(), key=lambda r: r.path)
    while waiting:
        ready = [
            r for r in waiting if all(d in placed or d not in revisions for d in r.down)
        ] or waiting[:1]  # a cycle is a broken chain: keep going, in name order
        done += ready
        placed.update(r.id for r in ready)
        waiting = [r for r in waiting if r.id not in placed]
    return done


def _location(files: SourceFiles, config: str) -> str | None:
    """``script_location`` as the config file states it. None when the file configures nothing."""
    text = files.text(config) or ""
    if config.endswith(".toml"):
        try:
            table = tomllib.loads(text).get("tool", {}).get("alembic")
        except tomllib.TOMLDecodeError:
            return None
        if not isinstance(table, dict):
            return None
        return str(table.get("script_location", ""))
    parser = configparser.ConfigParser(interpolation=None, strict=False)
    try:
        parser.read_string(text)
        return parser.get("alembic", "script_location", fallback="")
    except configparser.Error:
        return ""


def _script_folder(files: SourceFiles, ini: str, location: str) -> str | None:
    """The folder holding ``env.py``, from ``script_location`` or by looking beside the config."""
    here = ini.rpartition("/")[0] or "."
    listed = set(files.files)
    candidates = [join(here, location.replace("%(here)s", ".").strip())] if location else []
    candidates.append(here)  # Flask-Migrate keeps alembic.ini inside the migrations folder
    for folder in candidates:
        if join(folder, "env.py") in listed:
            return folder
    # A package path (``app:migrations``) cannot be followed. Take the one env.py with versions.
    found = [
        f.rpartition("/")[0] for f in files.named("env.py")
        if any(p.startswith(f.rpartition("/")[0] + "/versions/") for p in listed)
    ]  # fmt: skip
    return found[0] if len(found) == 1 else None


def _unit(files: SourceFiles, ini: str, folder: str) -> Unit:
    prefix = "" if folder == "." else folder + "/"
    paths = [f for f in files.with_suffix(".py") if f.startswith(prefix + "versions/")]
    revisions = _revisions(files, paths)
    ordered = _ordered(revisions)
    built_on = {d for r in ordered for d in r.down}
    names = [r.path.rsplit("/", 1)[-1] for r in ordered]
    heads = [r.id for r in ordered if r.id not in built_on]
    detail: dict[str, object] = {
        "env": join(folder, "env.py"),
        "revisions": len(ordered),
        "heads": heads,
        "bases": [r.id for r in ordered if not r.down],
        "order": names[:ORDER_LIMIT],
        "order_more": max(0, len(names) - ORDER_LIMIT),
    }
    if len(heads) > 1:
        detail["branches"] = True
    return Unit("alembic-migrations", set_name(folder, files), folder, ini, ["alembic"], detail)


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    seen: set[str] = set()
    configs = files.named("alembic.ini") + files.named("pyproject.toml")
    for config in configs:
        location = _location(files, config)
        if location is None:
            continue
        folder = _script_folder(files, config, location)
        if folder is None or folder in seen:
            continue  # alembic.ini is listed first, so it wins where both configure one folder
        seen.add(folder)
        found.units.append(_unit(files, config, folder))
        if config.endswith(".toml"):  # the python pack names only alembic.ini as the entry
            found.entry_points.append(
                EntryPoint("migration", "alembic", config, _line(files, config),
                           "Someone runs a database migration.", trigger_kind="pipeline")
            )  # fmt: skip
    found.tables += _split_create_tables(files)
    return found


#: ``op.create_table(`` closing its line, the name on the next: how ruff and black format it.
_OPEN = re.compile(r"\bop\.create_table\(\s*$")
_NAME = re.compile(r"""^\s*['"](\w+)['"]\s*,""")


def _split_create_tables(files: SourceFiles) -> list[Table]:
    """Tables a migration creates when the name is on the line after ``op.create_table(``.
    The one-line form is the pack.toml row."""
    out: list[Table] = []
    for path in files.with_suffix(".py"):
        text = files.text(path) or ""
        if "op.create_table(" not in text:
            continue
        lines = text.splitlines()
        for number, line in enumerate(lines[:-1], start=1):
            if _OPEN.search(line) and (name := _NAME.match(lines[number])):
                out.append(Table("table", name.group(1), path, number + 1))
    return out


def _line(files: SourceFiles, config: str) -> int:
    lines = files.lines(config)
    return next((n for n, text in enumerate(lines, 1) if text.startswith("[tool.alembic]")), 1)


def _by_id(index: RefIndex) -> dict[str, str]:
    """Revision id to the file that declares it, for every revision file in the source."""
    if "alembic" not in index.cache:
        paths = [
            f for f in index.files.with_suffix(".py")
            if "down_revision" in (index.files.text(f) or "")
        ]  # fmt: skip
        index.cache["alembic"] = {r.id: r.path for r in _revisions(index.files, paths).values()}
    return index.cache["alembic"]


@resolver("alembic-revision")
def resolve_revision(index: RefIndex, origin: str, target: str) -> list[str]:
    """``down_revision = 'a1b2'`` or a tuple of ids: the files that declare those revisions."""
    known = _by_id(index)
    ids = _ID.findall(target.split("#", 1)[0])
    return sorted({known[i] for i in ids if i in known})
