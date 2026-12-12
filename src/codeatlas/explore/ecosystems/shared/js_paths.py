"""Relative JavaScript and TypeScript imports, resolved the way Node and bundlers do."""

from __future__ import annotations

from ...refs import RefIndex

EXTENSIONS = (".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".astro", ".vue", ".svelte", ".json")


def resolve_relative(index: RefIndex, origin: str, target: str) -> str | None:
    """``./x`` seen from the importing file: the file, with an extension, or its index."""
    target = target.split("?", 1)[0]
    base = index.join(origin.rpartition("/")[0], target)
    stems = [base]
    for written in (".js", ".mjs", ".cjs", ".jsx"):  # TypeScript is imported by its output name
        if base.endswith(written):
            stems.append(base[: -len(written)])
    for stem in stems:
        if index.exists(stem):
            return stem
        for ext in EXTENSIONS:
            for candidate in (f"{stem}{ext}", f"{stem}/index{ext}"):
                if index.exists(candidate):
                    return candidate
    return None
