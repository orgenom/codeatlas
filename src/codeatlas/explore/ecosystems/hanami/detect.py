"""Hanami 2: an action key in the routes file, turned back into the action's file."""

from __future__ import annotations

from ...refs import RefIndex
from .. import resolver


@resolver("hanami-action")
def action(index: RefIndex, origin: str, target: str) -> str | None:
    """`books.show` -> `app/actions/books/show.rb`, else the one slice that has that action."""
    root = origin[: -len("config/routes.rb")]
    inner = f"actions/{target.replace('.', '/')}.rb"
    if index.exists(f"{root}app/{inner}"):
        return f"{root}app/{inner}"
    slices = [p for p in index.all if p.startswith(f"{root}slices/") and p.endswith(f"/{inner}")]
    return slices[0] if len(slices) == 1 else None
