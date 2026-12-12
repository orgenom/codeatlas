"""Node bin: commands from ``bin`` in ``package.json``, and files with a node shebang.

The node pack reports ``scripts``. It does not report ``bin``, which is how a package
puts a command on the PATH of whoever installs it.
"""

from __future__ import annotations

import json
import re
from typing import Any

from ...refs import RefIndex
from ...survey import EntryPoint, Findings, SourceFiles
from ..shared.js_paths import resolve_relative

SUFFIXES = (".js", ".mjs", ".cjs", ".ts", ".mts", ".cts")
#: ``#!/usr/bin/env node``, also with ``-S``, and the runners that stand in for node.
_SHEBANG = re.compile(r"^#!.*\b(?:node|tsx|ts-node|bun|deno|zx)\b")
#: Where a manifest points when it means build output whose source is in ``src``.
OUTPUT_FOLDERS = ("dist", "build", "lib", "out")


def commands(data: dict[str, Any]) -> dict[str, str]:
    """``bin`` as command name to written path. A bare string is named after the package."""
    written = data.get("bin")
    if isinstance(written, str):
        name = data.get("name")
        return {name.rsplit("/", 1)[-1]: written} if isinstance(name, str) and name else {}
    if isinstance(written, dict):
        return {k: v for k, v in written.items() if isinstance(v, str)}
    return {}


def _source_of(index: RefIndex, manifest: str, written: str) -> str | None:
    """The file a ``bin`` path means: itself, or its source when it points at build output."""
    path = written.removeprefix("./")
    first, _, rest = path.partition("/")
    tries = [path, f"src/{rest}", rest] if rest and first in OUTPUT_FOLDERS else [path]
    for candidate in tries:
        hit = resolve_relative(index, manifest, f"./{candidate}")
        if isinstance(hit, str) and hit != manifest:
            return hit
    return None


def _line_of(lines: list[str], key: str) -> int | None:
    return next((i for i, text in enumerate(lines, 1) if f'"{key}"' in text), None)


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    index = RefIndex(files)
    targets: set[str] = set()
    for manifest in files.named("package.json"):
        try:
            data = json.loads(files.text(manifest) or "")
        except json.JSONDecodeError:
            continue
        if not isinstance(data, dict):
            continue
        lines = files.lines(manifest)
        for command, written in commands(data).items():
            source = _source_of(index, manifest, written)
            if source:
                targets.add(source)
            # Cited at the manifest: that line is the proof, and it exists even when the
            # target is built. The name carries the file to open.
            found.entry_points.append(
                EntryPoint("cli", f"{command} ({source or written})", manifest,
                           _line_of(lines, command) or _line_of(lines, "bin"),
                           f"Someone runs `{command}` after installing the package.", trigger_kind="person")
            )  # fmt: skip
    for path in files.with_suffix(*SUFFIXES):
        if path in targets:
            continue
        first = next(iter(files.lines(path)), "")
        if _SHEBANG.match(first):
            found.entry_points.append(
                EntryPoint("script", path, path, 1, "Someone runs the file directly.", trigger_kind="person")
            )  # fmt: skip
    return found
