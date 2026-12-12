"""Drizzle: the dialect in the kit config, and the migrations folder it writes to."""

from __future__ import annotations

import re

from ...survey import Findings, SourceFiles
from ..shared.datastores import declared
from ..shared.migration_sets import join, migration_set

#: ``dialect`` since drizzle-kit 0.21. ``driver: "pg"`` before that.
_ENGINE = r"""\b(?:dialect|driver)\s*:\s*['"]([\w-]+)['"]"""
_OUT = re.compile(r"""\bout\s*:\s*['"]([^'"]+)['"]""")
_TRIGGER = "Someone or the deploy runs `drizzle-kit migrate`, or the app calls migrate() at start."


def _is_config(path: str) -> bool:
    return path.rsplit("/", 1)[-1].lower().startswith("drizzle.config.")


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    for config in (f for f in files.files if _is_config(f)):
        found.runtime += declared(files, config, _ENGINE, "drizzle dialect")
        out = next((m.group(1) for line in files.lines(config) if (m := _OUT.search(line))), None)
        folder = join(config.rpartition("/")[0] or ".", out or "drizzle")
        members = [
            f
            for f in files.with_suffix(".sql")
            if f.startswith(folder + "/") and "/" not in f[len(folder) + 1 :]
        ]
        found.extend(
            migration_set(files, "drizzle-migrations", folder, config, members, "drizzle",
                          _TRIGGER)
        )  # fmt: skip
    return found
