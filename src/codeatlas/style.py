"""Resolving what a thing looks like.

Looks come from three layers, later wins: the kind's default shape from the
vocabulary, the atlas's style rules in order, then the thing's own ``visual``.
Rules merge by param, so a later rule can change one param and keep the rest.

This module is the reference implementation a viewer should agree with.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

from .model import Atlas, Entity, Group, Match, Relationship, ShapeUse, StyleRule, Visual
from .vocab import KindDef, Registry

Thing = Entity | Relationship | Group


@dataclass
class ResolvedShape:
    """A final shape and params, with a JSON pointer saying where each came from."""

    shape: str | None = None
    shape_origin: str | None = None
    params: dict[str, Any] = field(default_factory=dict)
    origins: dict[str, str | None] = field(default_factory=dict)

    def apply(self, use: ShapeUse, pointer: str) -> None:
        if use.shape is not None:
            self.shape, self.shape_origin = use.shape, f"{pointer}/shape"
        for name, value in use.params.items():
            self.params[name] = value
            self.origins[name] = f"{pointer}/params/{name}"


@dataclass
class Resolved:
    main: ResolvedShape = field(default_factory=ResolvedShape)
    expanded: ResolvedShape | None = None


def _as_list(value: str | list[str] | None) -> list[str]:
    if value is None:
        return []
    return [value] if isinstance(value, str) else list(value)


class StyleResolver:
    """Applies the cascade for every entity, relationship and group in an atlas."""

    def __init__(self, atlas: Atlas, registry: Registry) -> None:
        self.atlas = atlas
        self.registry = registry
        self._groups_of: dict[str, set[str]] = {}
        for group in atlas.groups:
            for member in group.members:
                self._groups_of.setdefault(member, set()).add(group.id)
        self._has_children = {e.parent for e in atlas.entities if e.parent}

    # -- matching -----------------------------------------------------------------

    def matches(self, match: Match, thing: Thing) -> bool:
        def any_of(wanted: list[str], have: list[str] | set[str]) -> bool:
            return not wanted or any(w in have for w in wanted)

        if not any_of(_as_list(match.kind), [thing.kind]):
            return False
        if not any_of(_as_list(match.tags), thing.tags):
            return False
        entity_only = (match.origin, match.tech, match.group, match.source)
        if not isinstance(thing, Entity):
            return all(v is None for v in entity_only)
        return (
            any_of(_as_list(match.origin), [thing.origin])
            and any_of(_as_list(match.tech), thing.tech)
            and any_of(_as_list(match.group), self._groups_of.get(thing.id, set()))
            and any_of(_as_list(match.source), {ref.source for ref in thing.source})
        )

    def matched(self, rule: StyleRule) -> list[Thing]:
        pool: list[Thing] = list(
            {
                "entities": self.atlas.entities,
                "relationships": self.atlas.relationships,
                "groups": self.atlas.groups,
            }[rule.applies_to]
        )
        return [t for t in pool if self.matches(rule.match, t)]

    # -- resolving ----------------------------------------------------------------

    def _kind_def(self, thing: Thing) -> KindDef | None:
        if isinstance(thing, Entity):
            return self.registry.entity_kind(thing.kind)
        if isinstance(thing, Relationship):
            return self.registry.relationship_kind(thing.kind)
        return self.registry.group_kind(thing.kind)

    def resolve(self, thing: Thing, pointer: str) -> Resolved:
        section = {Entity: "entities", Relationship: "relationships", Group: "groups"}[type(thing)]
        resolved = Resolved()
        kind = self._kind_def(thing)
        if kind is not None:
            resolved.main.shape = kind.default_shape
            for name, value in kind.default_params.items():
                resolved.main.params[name] = value
                resolved.main.origins[name] = None
        if isinstance(thing, Entity) and thing.id in self._has_children:
            resolved.expanded = ResolvedShape(shape="plate")

        layers: list[tuple[Visual, str]] = [
            (rule.visual, f"/styles/{i}/visual")
            for i, rule in enumerate(self.atlas.styles)
            if rule.applies_to == section and self.matches(rule.match, thing)
        ]
        if thing.visual is not None:
            layers.append((thing.visual, f"{pointer}/visual"))
        for visual, where in layers:
            resolved.main.apply(visual, where)
            if visual.expanded is not None:
                if resolved.expanded is None:
                    resolved.expanded = ResolvedShape()
                resolved.expanded.apply(visual.expanded, f"{where}/expanded")
        return resolved


def read_path(thing: Thing, path: str) -> Any:
    """Read a binding path such as ``metrics.loc`` or ``tech.0``. Missing gives None."""
    value: Any = thing
    for part in path.split("."):
        if isinstance(value, dict):
            value = value.get(part)
        elif isinstance(value, list):
            value = value[int(part)] if part.isdigit() and int(part) < len(value) else None
        else:
            value = getattr(value, part, None) if not part.startswith("_") else None
        if value is None:
            return None
    return value
