"""A compact text outline of an atlas: every id, in a few lines.

Used to keep ids stable between runs and to let a joining pass see what each
repository's pass produced without reading all of its JSON.
"""

from __future__ import annotations

from typing import Any


def outline(doc: dict[str, Any]) -> str:
    entities = doc.get("entities", [])
    children: dict[str | None, list[dict[str, Any]]] = {}
    ids = {e.get("id") for e in entities}
    for entity in entities:
        parent = entity.get("parent") if entity.get("parent") in ids else None
        children.setdefault(parent, []).append(entity)
    lines = [
        f"sources: {', '.join(s.get('id', '?') for s in doc.get('sources', [])) or '(none)'}",
        "",
    ]

    def walk(parent: str | None, depth: int) -> None:
        for entity in children.get(parent, []):
            tags = f"  #{' #'.join(entity['tags'])}" if entity.get("tags") else ""
            pad, kind = "  " * depth, entity.get("kind")
            lines.append(f"{pad}{entity.get('id')}  [{kind}]  {entity.get('name')}{tags}")
            walk(entity.get("id"), depth + 1)

    lines.append("entities:")
    walk(None, 1)
    lines += ["", "relationships:"]
    for rel in doc.get("relationships", []):
        ident = f"  ({rel['id']})" if rel.get("id") else ""
        lines.append(f"  {rel.get('from')} --{rel.get('kind')}--> {rel.get('to')}{ident}")
    lines += ["", "groups:"]
    for group in doc.get("groups", []):
        lines.append(
            f"  {group.get('id')}  [{group.get('kind')}]  {len(group.get('members', []))} members"
        )
    lines += ["", "flows:"]
    for flow in doc.get("flows", []):
        steps = " > ".join(s.get("at", "?") for s in flow.get("steps", []))
        lines.append(f"  {flow.get('id')}: {steps}")
    if doc.get("stories"):
        lines += ["", "stories:"]
        for story in doc["stories"]:
            lines.append(
                f"  {story.get('id')}  ({story.get('actor')}): {_beats(story.get('beats', []))}"
            )
    return "\n".join(lines) + "\n"


def _beats(beats: list[dict[str, Any]]) -> str:
    """A story's beats on one line: flows by id, loops in (), forks in [ | ], tracks in { & }."""
    parts: list[str] = []
    for beat in beats:
        kind = beat.get("kind", "flow")
        if kind == "flow":
            parts.append(str(beat.get("flow")))
        elif kind == "moment":
            parts.append("~")
        elif kind == "repeat":
            parts.append(f"({_beats(beat.get('beats', []))})*")
        elif kind == "choice":
            inner = " | ".join(_beats(b.get("beats", [])) or "-" for b in beat.get("branches", []))
            parts.append(f"[{inner}]")
        elif kind == "together":
            inner = " & ".join(_beats(t.get("beats", [])) for t in beat.get("tracks", []))
            parts.append(f"{{{inner}}}")
    return " > ".join(parts)
