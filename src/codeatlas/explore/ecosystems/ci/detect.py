"""CI: workflows and what sets each one off."""

from __future__ import annotations

import re

from ...survey import EntryPoint, Findings, SourceFiles

_EVENT = re.compile(r"^\s{2,4}([a-z_]+):")
_INLINE = re.compile(r"^on:\s*\[?([a-z_,\s]+)\]?\s*$")


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    for path in files.files:
        if not (path.startswith(".github/workflows/") and path.endswith((".yml", ".yaml"))):
            continue
        name, events, line_of_on, inside = path.rsplit("/", 1)[-1], [], 1, False
        for number, line in enumerate(files.lines(path), start=1):
            if line.startswith("name:"):
                name = line.partition(":")[2].strip().strip("'\"")
            elif line.startswith(("on:", '"on":', "'on':")):
                line_of_on, inside = number, True
                inline = _INLINE.match(line)
                if inline:
                    events = [e.strip() for e in inline.group(1).split(",") if e.strip()]
                    inside = False
            elif inside:
                if line and not line[0].isspace():
                    inside = False
                elif (match := _EVENT.match(line)) and len(line) - len(line.lstrip()) == 2:
                    events.append(match.group(1))
        trigger = "Triggered by: " + (", ".join(events) or "unknown") + "."
        found.entry_points.append(EntryPoint("ci-workflow", name, path, line_of_on, trigger))
    return found
