"""Bevy: the App and the plugins, in the crates that depend on bevy."""

from __future__ import annotations

import re

from ...survey import Findings, SourceFiles, Unit
from .. import scan
from ..shared.cargo import crates_using

#: ``App::new()`` is also actix-web's, so it is looked for only in a crate that names bevy.
ROWS: list[tuple[str, str, str | None, str | None]] = [
    (r"\bApp::new\(\)", "game-app",
     "The game starts: the App adds plugins and systems, then runs its loop.", "lifecycle"),
]  # fmt: skip
_PLUGIN = re.compile(r"^\s*impl\s+Plugin\s+for\s+(\w+)")


def detect(files: SourceFiles) -> Findings:
    """The App as an entry, and the crate's plugins as detail on the crate's own unit."""
    found = Findings()
    for crate, sources in crates_using(files, "bevy"):
        found.entry_points.extend(scan(files, sources, ROWS))
        plugins = sorted(
            {m.group(1) for p in sources for line in files.lines(p) if (m := _PLUGIN.match(line))}
        )
        if plugins:
            # The same crate the rust pack lists: folded into its unit, not a second one.
            found.units.append(
                Unit("bevy-game", crate.name, crate.folder or ".", crate.manifest, ["bevy"],
                     {"bevy_plugins": plugins}, refines=True)
            )  # fmt: skip
    return found
