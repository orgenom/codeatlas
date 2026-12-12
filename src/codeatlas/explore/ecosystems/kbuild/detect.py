"""Linux kernel build files: which folder builds what, under which Kconfig switch."""

from __future__ import annotations

import re

from ...survey import Findings, SourceFiles, Unit

_OBJ = re.compile(r"^obj-(y|m|\$\((CONFIG_\w+)\))\s*[:+]?=\s*(.*)$")
_CONTINUED = re.compile(r"\\\n\s*")


def detect(files: SourceFiles) -> Findings:
    """One unit per folder whose ``Makefile`` or ``Kbuild`` has ``obj-`` lines."""
    found = Findings()
    for manifest in files.named("Makefile", "Kbuild"):
        text = files.text(manifest)
        if not text or "obj-" not in text:
            continue
        switches: list[str] = []
        objects = subdirs = 0
        for line in _CONTINUED.sub(" ", text).splitlines():
            if match := _OBJ.match(line.strip()):
                if match.group(2) and match.group(2) not in switches:
                    switches.append(match.group(2))
                names = match.group(3).split()
                subdirs += sum(1 for n in names if n.endswith("/"))
                objects += sum(1 for n in names if n.endswith(".o"))
        if not objects and not subdirs:
            continue
        folder = manifest.rpartition("/")[0] or "."
        detail = {"objects": objects, "subdirs": subdirs, "switches": switches[:20]}
        found.units.append(
            Unit(
                "kbuild-dir",
                folder.rpartition("/")[2] or folder,
                folder,
                manifest,
                ["c", "kbuild"],
                detail,
            )
        )
    return found
