"""Containers: what Dockerfiles start and what compose files run."""

from __future__ import annotations

import re

from ...survey import EntryPoint, Findings, Runtime, SourceFiles

_START = re.compile(r"^\s*(CMD|ENTRYPOINT)\s+(.+)$")
_COMPOSE = ("docker-compose.yml", "docker-compose.yaml", "compose.yml", "compose.yaml")


def _value(text: str) -> str:
    """A scalar without its quotes or a trailing comment."""
    text = text.strip()
    if text[:1] in "'\"" and text[0] in text[1:]:
        return text[1 : text.index(text[0], 1)]
    return text.split(" #", 1)[0].strip()


def _services(lines: list[str]) -> list[tuple[str, int, dict[str, object]]]:
    """A small reader for the ``services:`` block, enough to name what runs."""
    out: list[tuple[str, int, dict[str, object]]] = []
    inside, indent = False, None
    current: dict[str, object] | None = None
    key = ""
    for number, raw in enumerate(lines, start=1):
        if not raw.strip() or raw.lstrip().startswith("#"):
            continue
        depth = len(raw) - len(raw.lstrip())
        text = raw.strip()
        if depth == 0:
            inside, indent = text.startswith("services:"), None
            continue
        if not inside:
            continue
        indent = depth if indent is None else indent
        if depth == indent and text.endswith(":"):
            current = {}
            out.append((text[:-1].strip("'\""), number, current))
        elif current is not None:
            name, sep, value = text.partition(":")
            if text.startswith("- ") and key:
                current.setdefault(key, [])
                items = current[key]
                if isinstance(items, list):
                    items.append(_value(text[2:]))
            elif sep and name in ("image", "build", "ports", "depends_on", "command", "profiles"):
                key = name
                if value.strip():
                    current[name] = _value(value)
            else:
                key = ""
    return out


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    for path in files.files:
        base = path.rsplit("/", 1)[-1].lower()
        if base == "dockerfile" or base.startswith("dockerfile."):
            # The image row itself is the dockerfile pack's, with stages and ports.
            continued = False
            # Only the last stage of a multi-stage file is what the image runs, and within a
            # stage a later CMD or ENTRYPOINT replaces an earlier one of the same kind.
            starts: dict[str, EntryPoint] = {}
            for number, line in enumerate(files.lines(path), start=1):
                if re.match(r"^\s*FROM\s", line, re.IGNORECASE):
                    starts = {}
                # A CMD on a continuation line belongs to a HEALTHCHECK, not to start-up.
                match = None if continued else _START.match(line)
                continued = line.rstrip().endswith("\\")
                if match:
                    starts[match.group(1)] = EntryPoint(
                        "container-start",
                        match.group(2)[:80],
                        path,
                        number,
                        "The container starts.",
                    )
            found.entry_points.extend(starts.values())
        elif base in _COMPOSE or (
            base.startswith("docker-compose.") and base.endswith((".yml", ".yaml"))
        ):
            for name, number, detail in _services(files.lines(path)):
                found.runtime.append(
                    Runtime("workload", name, path, number, {"platform": "compose", **detail})
                )
    return found
