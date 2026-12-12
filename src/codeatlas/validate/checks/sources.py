"""Optional pass: do the referenced paths and lines exist on disk?

Runs only when asked for (``--check-sources``) and only for sources that were
given a local root. This is the cheapest defence against invented files.
"""

from __future__ import annotations

from collections.abc import Iterator
from functools import lru_cache
from pathlib import Path

from ...paths import glob_to_regex, is_glob, normalise
from ..context import Context
from ..registry import check
from ..report import Diagnostic, error, warning


@lru_cache(maxsize=64)
def _files(root: Path) -> tuple[str, ...]:
    skip = {".git", "node_modules", "__pycache__", ".venv"}
    out: list[str] = []
    stack = [root]
    while stack:
        current = stack.pop()
        try:
            entries = list(current.iterdir())
        except OSError:
            continue
        for entry in entries:
            if entry.is_dir():
                if entry.name not in skip:
                    stack.append(entry)
            else:
                out.append(entry.relative_to(root).as_posix())
    return tuple(out)


@check("sources")
def paths_exist(ctx: Context) -> Iterator[Diagnostic]:
    if not ctx.options.check_sources:
        return
    for i, source in enumerate(ctx.atlas.sources):
        if source.id not in ctx.options.roots:
            yield warning(
                "W501",
                f"/sources/{i}",
                f"No local folder was given for source '{source.id}'. Its paths were not checked.",
                f"Pass --root {source.id}=<path>.",
            )
    for pointer, ref in ctx.source_refs():
        root = ctx.options.roots.get(ref.source)
        if root is None:
            continue
        path = normalise(ref.path)
        if is_glob(path):
            regex = glob_to_regex(path)
            files = _files(root)
            hit = any(
                regex.fullmatch(f)
                or any(
                    regex.fullmatch("/".join(f.split("/")[:n])) for n in range(1, f.count("/") + 1)
                )
                for f in files
            )
            if not hit:
                yield error(
                    "E501",
                    f"{pointer}/path",
                    f"Glob '{ref.path}' matches nothing in '{ref.source}'.",
                )
            continue
        target = root / path if path not in ("", ".") else root
        if not target.exists():
            yield error(
                "E501",
                f"{pointer}/path",
                f"'{ref.path}' does not exist in source '{ref.source}'.",
                "Check the spelling and that the path is relative to the source root.",
            )
        elif ref.lines is not None and target.is_file():
            with target.open("rb") as handle:
                count = sum(1 for _ in handle)
            if ref.lines[1] > count:
                yield error(
                    "E502",
                    f"{pointer}/lines",
                    f"Line {ref.lines[1]} is past the end of '{ref.path}' ({count} lines).",
                )
