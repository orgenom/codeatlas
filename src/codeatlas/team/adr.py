"""Architecture decision records, read as the team keeps them.

Finds ADR folders (the ``.adr-dir`` file adr-tools writes, or the usual places) and
reads each record's number, title, status and date from the two common layouts:

* adr-tools: ``# 1. Record architecture decisions``, a ``Date:`` line, ``## Status``
  followed by ``Accepted`` or ``Superseded by [5. ...](0005-....md)``.
* MADR: optional front matter (``status:``, ``date:``), or ``* Status: accepted`` lines.

It also reads **decision logs**: a Markdown file named like ``decisions.md`` or
``decision-log.md`` anywhere in the source, holding a table with a ``Decision`` column
(and often ``Date``, ``Decided by``, ``Why``). Each row is a record, numbered from the
oldest row up, so a log kept newest-first keeps its ids when rows are added on top.

Which parts of the code a decision shaped is meaning, not evidence: the model links
``affects`` in the Team phase, and a person can pin it in the team file.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from pathlib import Path, PurePosixPath
from typing import Any

#: Folders searched when there is no ``.adr-dir``, in order.
FOLDERS = (
    "docs/adr",
    "docs/adrs",
    "docs/decisions",
    "docs/architecture/decisions",
    "doc/adr",
    "doc/architecture/decisions",
    "adr",
    "adrs",
    "architecture/decisions",
    "decisions",
)
_NUMBERED = re.compile(r"^(\d{1,5})[-_ .](.+)\.(md|markdown|rst|txt)$", re.I)
_SUPERSEDED = re.compile(r"superseded\s+by\s+\[?[^\]\n]*?\]?\(?(?:[^)\s]*?/)?(\d{1,5})", re.I)


@dataclass
class Record:
    number: int
    title: str
    file: str
    status: str | None = None
    date: str | None = None
    superseded_by: int | None = None
    extra: dict[str, Any] = field(default_factory=dict)
    #: For a row of a decision log: the id's stem, ``<folder>-<file stem>``; None for an ADR.
    log: str | None = None

    def decision(self, source: str) -> dict[str, Any]:
        out: dict[str, Any] = {
            "id": (
                f"{source}/{self.log}-{self.number:03d}"
                if self.log
                else decision_id(source, self.number)
            ),
            "title": self.title[:120],
            "source": source,
            "file": self.file,
            "origin": "read",
        }
        if self.status:
            out["status"] = self.status
        if self.date:
            out["date"] = self.date
        if self.superseded_by is not None:
            out["superseded_by"] = decision_id(source, self.superseded_by)
        return out


def decision_id(source: str, number: int) -> str:
    """`app` and 7 give `app/adr-0007`: stable across re-runs, unique across sources."""
    return f"{source}/adr-{number:04d}"


def folders(root: Path, files: list[str]) -> list[str]:
    """ADR folders in a source, as POSIX paths relative to its root."""
    marker = root / ".adr-dir"
    if marker.is_file():
        try:
            named = marker.read_text(encoding="utf-8").strip().strip("/")
        except OSError:
            named = ""
        if named:
            return [named]
    present = {f.rsplit("/", 1)[0] for f in files if "/" in f}
    # Docs are often left out of coverage, so look on disk too.
    return [f for f in FOLDERS if f in present or (root / f).is_dir()]


def _front_matter(text: str) -> tuple[dict[str, str], str]:
    if not text.startswith("---"):
        return {}, text
    end = text.find("\n---", 3)
    if end < 0:
        return {}, text
    meta: dict[str, str] = {}
    for line in text[3:end].splitlines():
        key, sep, value = line.partition(":")
        if sep:
            meta[key.strip().lower()] = value.strip().strip("\"'")
    return meta, text[end + 4 :]


def parse(text: str, number: int, file: str, fallback_title: str) -> Record:
    meta, body = _front_matter(text)
    lines = body.splitlines()
    title = meta.get("title")
    if not title:
        heading = next((ln for ln in lines if ln.startswith("# ")), None)
        title = heading[2:].strip() if heading else fallback_title
    title = re.sub(r"^(?:ADR[-\s]?)?0*\d+[.:]?\s+", "", title, flags=re.I).strip() or fallback_title
    record = Record(number, title, file, meta.get("status"), meta.get("date"))
    for i, line in enumerate(lines):
        bare = line.strip().lstrip("*-").strip()
        lower = bare.lower()
        if record.status is None and lower.startswith("status:"):
            record.status = bare.split(":", 1)[1].strip()
        if record.date is None and lower.startswith("date:"):
            record.date = bare.split(":", 1)[1].strip()
        if record.status is None and re.match(r"^#{2,3}\s*status\s*$", line.strip(), re.I):
            following = next((ln.strip() for ln in lines[i + 1 :] if ln.strip()), "")
            record.status = following.lstrip("*-").strip()
    if record.status:
        hit = _SUPERSEDED.search(record.status)
        if hit:
            record.superseded_by = int(hit.group(1))
            record.status = "superseded"
        else:
            record.status = (
                re.sub(r"[*_`\[\]]", "", record.status).split()[0].lower()
                if record.status.split()
                else None
            )
    if record.date:
        found = re.search(r"\d{4}-\d{2}-\d{2}", record.date)
        record.date = found.group(0) if found else None
    return record


def read(root: Path, files: list[str]) -> list[Record]:
    """Every decision record in a source, by number."""
    records: list[Record] = []
    for folder in folders(root, files):
        listed = {f for f in files if f.rsplit("/", 1)[0] == folder}
        on_disk = (
            {f"{folder}/{p.name}" for p in (root / folder).glob("*") if p.is_file()}
            if (root / folder).is_dir()
            else set()
        )
        for path in sorted(listed | on_disk):
            name = path.rsplit("/", 1)[-1]
            match = _NUMBERED.match(name)
            if not match:
                continue
            try:
                text = (root / path).read_text(encoding="utf-8", errors="replace")
            except OSError:
                continue
            fallback = match.group(2).replace("-", " ").replace("_", " ").strip().capitalize()
            records.append(parse(text, int(match.group(1)), path, fallback))
    return records


LOG_NAMES = re.compile(
    r"^(?:decisions?|decision[-_ ]log|decision[-_ ]record)s?\.(?:md|markdown)$", re.I
)
_CELL = re.compile(r"(?<!\\)\|")


def _cells(line: str) -> list[str]:
    inner = line.strip().strip("|")
    return [c.strip().replace("\\|", "|") for c in _CELL.split(inner)]


def _clean(text: str) -> str:
    text = re.sub(r"\[([^\]]+)\]\([^)]*\)", r"\1", text)
    return re.sub(r"[*_`]", "", text).strip()


def _first_sentence(text: str, limit: int = 120) -> str:
    text = _clean(text)
    cut = re.search(r"(?<=[.!?])\s", text)
    if cut and cut.start() <= limit:
        text = text[: cut.start()]
    if len(text) > limit:
        text = text[: limit - 1].rsplit(" ", 1)[0] + "\u2026"
    return text


def read_log(text: str, file: str) -> list[Record]:
    """Rows of every table with a Decision column, oldest first, numbered from 1."""
    lines = text.splitlines()
    rows: list[dict[str, str]] = []
    i = 0
    while i < len(lines) - 1:
        head = lines[i]
        if head.lstrip().startswith("|") and re.match(r"^\s*\|?\s*:?-{3,}", lines[i + 1]):
            names = [c.lower() for c in _cells(head)]
            if any(n.startswith("decision") and "by" not in n for n in names):
                i += 2
                block: list[dict[str, str]] = []
                while i < len(lines) and lines[i].lstrip().startswith("|"):
                    block.append(dict(zip(names, _cells(lines[i]), strict=False)))
                    i += 1
                rows += block
                continue
        i += 1
    dated = [r for r in rows if re.search(r"\d{4}-\d{2}-\d{2}", r.get("date", ""))]
    # Newest first when the first dated row is later than the last one.
    if len(dated) >= 2 and dated[0]["date"] > dated[-1]["date"]:
        rows.reverse()
    folder = file.rsplit("/", 1)[0] if "/" in file else ""
    stem = PurePosixPath(file).stem.lower()
    log = re.sub(r"[^a-z0-9]+", "-", f"{PurePosixPath(folder).name}-{stem}".lower()).strip("-")
    out: list[Record] = []
    for n, row in enumerate(rows, start=1):
        key = next(k for k in row if k.startswith("decision") and "by" not in k)
        title = _first_sentence(row.get(key, ""))
        if not title:
            continue
        found = re.search(r"\d{4}-\d{2}-\d{2}", row.get("date", ""))
        record = Record(n, title, file, "accepted", found.group(0) if found else None, log=log)
        by = next((v for k, v in row.items() if "by" in k), None)
        if by:
            record.extra["decided_by"] = _clean(by)
        out.append(record)
    return out


def read_logs(root: Path, files: list[str]) -> list[Record]:
    """Every decision log in a source's file list."""
    records: list[Record] = []
    for path in sorted(f for f in files if LOG_NAMES.match(f.rsplit("/", 1)[-1])):
        try:
            text = (root / path).read_text(encoding="utf-8", errors="replace")
        except OSError:
            continue
        records += read_log(text, path)
    return records
