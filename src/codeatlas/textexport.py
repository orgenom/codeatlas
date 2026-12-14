"""Text diagrams from an atlas, for places a 3D scene cannot go: a README, a pull request, a wiki.

Every exporter is an entry in ``EXPORTERS``. Each takes the atlas and the
options and returns text, so adding a format is one function.
"""

from __future__ import annotations

import re
from collections.abc import Callable
from dataclasses import dataclass

from .model import Atlas
from .registry import Registry


@dataclass
class ExportOptions:
    #: Draw entities down to this many levels below the roots.
    depth: int = 2
    flow: str | None = None
    entity: str | None = None


def _safe(ident: str) -> str:
    return "n_" + re.sub(r"[^A-Za-z0-9_]", "_", ident)


def _label(text: str) -> str:
    return text.replace('"', "'")


def _depths(atlas: Atlas) -> dict[str, int]:
    parents = {e.id: e.parent for e in atlas.entities}
    out: dict[str, int] = {}
    for entity in atlas.entities:
        d, at = 0, entity.parent
        while at and d < 64:
            d, at = d + 1, parents.get(at)
        out[entity.id] = d
    return out


def _lift(entity_id: str, shown: set[str], parents: dict[str, str | None]) -> str | None:
    at: str | None = entity_id
    while at and at not in shown:
        at = parents.get(at)
    return at


def mermaid_structure(atlas: Atlas, options: ExportOptions) -> str:
    """A flowchart: containers as subgraphs, relationships lifted to what is drawn."""
    depths = _depths(atlas)
    parents = {e.id: e.parent for e in atlas.entities}
    shown = {e.id for e in atlas.entities if depths[e.id] <= options.depth}
    children: dict[str | None, list[str]] = {}
    for entity in atlas.entities:
        if entity.id in shown:
            children.setdefault(entity.parent, []).append(entity.id)
    names = {e.id: e for e in atlas.entities}
    brackets = {
        "datastore": ('[("', '")]'),
        "actor": ('(["', '"])'),
        "external_service": ('(("', '"))'),
        "interface": ('{{"', '"}}'),
        "table": ('[("', '")]'),
    }
    lines = ["flowchart LR"]

    def emit(entity_id: str, indent: str) -> None:
        entity = names[entity_id]
        kids = children.get(entity_id, [])
        if kids:
            lines.append(f'{indent}subgraph {_safe(entity_id)}["{_label(entity.name)}"]')
            for kid in kids:
                emit(kid, indent + "  ")
            lines.append(f"{indent}end")
        else:
            left, right = brackets.get(entity.kind, ('["', '"]'))
            lines.append(f"{indent}{_safe(entity_id)}{left}{_label(entity.name)}{right}")

    for root in children.get(None, []):
        emit(root, "  ")
    seen: set[tuple[str, str, str]] = set()
    for rel in atlas.relationships:
        a, b = _lift(rel.from_, shown, parents), _lift(rel.to, shown, parents)
        if not a or not b or a == b or (a, b, rel.kind) in seen:
            continue
        seen.add((a, b, rel.kind))
        arrow = "-.->" if rel.kind in {"depends_on", "implements", "extends", "verifies"} else "-->"
        lines.append(f"  {_safe(a)} {arrow}|{rel.kind.replace('_', ' ')}| {_safe(b)}")
    return "\n".join(lines) + "\n"


def mermaid_flow(atlas: Atlas, options: ExportOptions) -> str:
    """A sequence diagram of one flow."""
    flow = next((f for f in atlas.flows if f.id == options.flow), None)
    if flow is None:
        known = ", ".join(f.id for f in atlas.flows) or "none"
        raise SystemExit(f"--flow must name a flow. This atlas has: {known}.")
    names = {e.id: e.name for e in atlas.entities}
    lines = ["sequenceDiagram", f"  title {_label(flow.name)}"]
    order: list[str] = []
    for step in flow.steps:
        if step.at not in order:
            order.append(step.at)
    for entity_id in order:
        lines.append(
            f"  participant {_safe(entity_id)} as {_label(names.get(entity_id, entity_id))}"
        )
    lines.append(f"  Note over {_safe(order[0])}: {_label(flow.trigger)}")
    previous = flow.steps[0].at
    for number, step in enumerate(flow.steps, start=1):
        text = f"{number}. {_label(step.caption)}"
        if step.condition:
            lines.append(f"  opt {_label(step.condition)}")
        if number == 1 or step.at == previous:
            lines.append(f"  Note over {_safe(step.at)}: {text}")
        else:
            lines.append(f"  {_safe(previous)}->>{_safe(step.at)}: {text}")
        if step.condition:
            lines.append("  end")
        previous = step.at
    return "\n".join(lines) + "\n"


def mermaid_lifecycle(atlas: Atlas, options: ExportOptions) -> str:
    """A state diagram of one entity's lifecycle."""
    entity = next((e for e in atlas.entities if e.id == options.entity), None)
    if entity is None or entity.lifecycle is None:
        known = ", ".join(e.id for e in atlas.entities if e.lifecycle) or "none"
        raise SystemExit(f"--entity must name an entity with a lifecycle. This atlas has: {known}.")
    lines = ["stateDiagram-v2"]
    for state in entity.lifecycle.states:
        lines.append(f'  state "{_label(state.name)}" as {_safe(state.id)}')
        if state.initial:
            lines.append(f"  [*] --> {_safe(state.id)}")
        if state.final:
            lines.append(f"  {_safe(state.id)} --> [*]")
    for move in entity.lifecycle.transitions:
        guard = f" [{_label(move.guard)}]" if move.guard else ""
        lines.append(f"  {_safe(move.from_)} --> {_safe(move.to)}: {_label(move.trigger)}{guard}")
    return "\n".join(lines) + "\n"


def structurizr(atlas: Atlas, options: ExportOptions) -> str:
    """Structurizr DSL: a C4 workspace with systems, containers and components."""
    depths = _depths(atlas)
    names = {e.id: e for e in atlas.entities}
    children: dict[str | None, list[str]] = {}
    for entity in atlas.entities:
        children.setdefault(entity.parent, []).append(entity.id)
    levels = ["softwareSystem", "container", "component"]
    lines = [f'workspace "{_label(atlas.meta.title)}" {{', "  model {"]
    declared: set[str] = set()

    def emit(entity_id: str, level: int, indent: str) -> None:
        entity = names[entity_id]
        named = f'"{_label(entity.name)}" "{_label(entity.summary or "")}"'
        if entity.kind == "actor":
            lines.append(f"{indent}{_safe(entity_id)} = person {named}")
            declared.add(entity_id)
            return
        if level >= len(levels):
            return
        declared.add(entity_id)
        head = f"{indent}{_safe(entity_id)} = {levels[level]} {named}"
        kids = [k for k in children.get(entity_id, []) if level + 1 < len(levels)]
        if not kids:
            lines.append(head)
            return
        lines.append(head + " {")
        for kid in kids:
            emit(kid, level + 1, indent + "  ")
        lines.append(indent + "}")

    def roots(entity_id: str) -> list[str]:
        """A lone wrapper (a `system` or `cluster` that only groups) is skipped.

        Its parts are then the systems.
        """
        kids = children.get(entity_id, [])
        entity = names[entity_id]
        if (
            entity.kind in {"system", "cluster"}
            and kids
            and depths[entity_id] == 0
            and len(children.get(None, [])) == 1
        ):
            return [
                r
                for kid in kids
                for r in ([kid] if names[kid].kind != "cluster" else children.get(kid, []))
            ]
        return [entity_id]

    for root in children.get(None, []):
        for top in roots(root):
            emit(top, 0, "    ")
    parents = {e.id: e.parent for e in atlas.entities}
    seen: set[tuple[str, str]] = set()
    for rel in atlas.relationships:
        a, b = _lift(rel.from_, declared, parents), _lift(rel.to, declared, parents)
        if not a or not b or a == b or (a, b) in seen:
            continue
        # The DSL refuses a relationship between a thing and what contains it.
        if a in _chain(b, parents) or b in _chain(a, parents):
            continue
        seen.add((a, b))
        lines.append(
            f'    {_safe(a)} -> {_safe(b)} "{_label(rel.label or rel.kind.replace("_", " "))}"'
        )
    lines += ["  }", "  views {", "    theme default", "  }", "}"]
    return "\n".join(lines) + "\n"


def _chain(entity_id: str, parents: dict[str, str | None]) -> set[str]:
    out: set[str] = set()
    at = parents.get(entity_id)
    while at and at not in out:
        out.add(at)
        at = parents.get(at)
    return out


Exporter = Callable[[Atlas, ExportOptions], str]
#: Text diagram formats for `codeatlas export --format`. Plugins: ``codeatlas.exporters``.
exporters: Registry[Exporter] = Registry("exporter", group="codeatlas.exporters")
exporters.register("mermaid", mermaid_structure)
exporters.register("mermaid-flow", mermaid_flow)
exporters.register("mermaid-lifecycle", mermaid_lifecycle)
exporters.register("structurizr", structurizr)


def __getattr__(name: str) -> object:
    """``EXPORTERS`` as before: a plain dict of every exporter, plugins included."""
    if name == "EXPORTERS":
        return exporters.as_dict()
    raise AttributeError(name)
