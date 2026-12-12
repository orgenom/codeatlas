"""Sequelize: paths from ``.sequelizerc``, the dialect in the config, the migration folder."""

from __future__ import annotations

import re

from ...survey import Findings, Literal, SourceFiles
from ..shared.datastores import declared
from ..shared.migration_sets import JS_SUFFIXES, join, migration_set, under
from ..shared.node_packages import depending_on

_KEY = re.compile(r"""['"]?(config|migrations-path)['"]?\s*:\s*(.+)$""")
_STRING = re.compile(r"""['"]([^'"]+)['"]""")
_DIALECT = r"""["']?dialect["']?\s*:\s*['"]([\w-]+)['"]"""
_VARIABLE = re.compile(r"""["']?use_env_variable["']?\s*:\s*['"](\w+)['"]""")
_DEFAULTS = {"config": "config/config.json", "migrations-path": "migrations"}
_TRIGGER = "Someone or the deploy runs `sequelize-cli db:migrate`."


DEPENDENCIES = ("sequelize", "sequelize-cli", "sequelize-typescript")


def _projects(files: SourceFiles) -> list[str]:
    """Every ``.sequelizerc``, then the ``package.json`` of a package that depends on
    Sequelize and has no ``.sequelizerc`` beside it: the CLI then uses its default paths."""
    rcs = files.named(".sequelizerc")
    taken = {rc.rpartition("/")[0] for rc in rcs}
    manifests = [
        f"{folder}/package.json".lstrip("/")
        for folder in depending_on(files, DEPENDENCIES)
        if folder not in taken
    ]
    return rcs + manifests


def _paths(files: SourceFiles, rc: str) -> dict[str, str]:
    """``config`` and ``migrations-path``, from ``path.resolve('db', 'migrations')`` and the like.

    ``rc`` may be a ``package.json``: then only the defaults apply.
    """
    here = rc.rpartition("/")[0] or "."
    out = {key: join(here, value) for key, value in _DEFAULTS.items()}
    for line in files.lines(rc) if rc.endswith(".sequelizerc") else []:
        match = _KEY.search(line)
        parts = _STRING.findall(match.group(2)) if match else []
        if match and parts:
            out[match.group(1)] = join(here, "/".join(parts))
    return out


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    listed = set(files.files)
    for rc in _projects(files):
        paths = _paths(files, rc)
        config = paths["config"]
        if config in listed:
            found.runtime += declared(files, config, _DIALECT, "sequelize dialect")
            seen: set[str] = set()
            for number, line in enumerate(files.lines(config), start=1):
                variable = _VARIABLE.search(line)
                if variable and variable.group(1) not in seen:
                    seen.add(variable.group(1))
                    found.literals.append(
                        Literal("datastore-env", variable.group(1), config, number)
                    )
        folder = paths["migrations-path"]
        found.extend(
            migration_set(files, "sequelize-migrations", folder, rc,
                          under(files, folder, JS_SUFFIXES), "sequelize", _TRIGGER)
        )  # fmt: skip
    return found
