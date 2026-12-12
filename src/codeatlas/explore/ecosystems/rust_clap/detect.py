"""clap: the derived parser, in the crates that depend on clap."""

from __future__ import annotations

from ...survey import Findings, SourceFiles
from .. import scan
from ..shared.cargo import crates_using

#: ``#[derive(Parser)]`` is also pest's and ``Subcommand`` is a common name, so these are
#: looked for only in a crate whose manifest names the package.
ROWS: dict[str, list[tuple[str, str, str | None, str | None]]] = {
    "clap": [(r"^\s*#\[derive\([^)]*\b(?:Parser|Subcommand)\b", "cli",
              "Someone runs the command with arguments.", "person")],
    "structopt": [(r"^\s*#\[derive\([^)]*\bStructOpt\b", "cli",
                   "Someone runs the command with arguments.", "person")],
}  # fmt: skip


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    for package, rows in ROWS.items():
        for _, sources in crates_using(files, package):
            found.entry_points.extend(scan(files, sources, rows))
    return found
