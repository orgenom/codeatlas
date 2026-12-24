"""Prints a change set of the tiny example, for the viewer's tests of changes on the map.

`npm run gen` (in viewer/) writes it to viewer/tests/fixtures/changes.json, so the viewer is
tested on what `codeatlas changes` really says.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

from codeatlas.changes.changeset import build
from codeatlas.changes.git import FileChange

REPO = Path(__file__).resolve().parent.parent

FILES = [
    FileChange("app/store.py", "changed", 12, 3, source="tinytodo"),
    FileChange("app/mailer.py", "changed", 4, 0, source="tinytodo"),
    FileChange("tools/release.sh", "added", 20, 0, source="tinytodo"),
]


def main() -> int:
    doc = json.loads((REPO / "examples/tiny/tiny.atlas.json").read_text(encoding="utf-8"))
    changes = build(doc, FILES, "On this branch")
    # ASCII and a fixed newline, so the file is the same whatever machine writes it.
    sys.stdout.write(json.dumps(changes.to_dict(), indent=1) + "\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
