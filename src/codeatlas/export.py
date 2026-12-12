"""Read-only exports that keep other tools, such as the viewer, in step with this package."""

from __future__ import annotations

from typing import Any

from .model import Atlas
from .style import Resolved, ResolvedShape, StyleResolver
from .vocab import Registry


def vocab_bundle(registry: Registry) -> dict[str, Any]:
    """Every loaded pack as one JSON document. The viewer reads this instead of pack folders."""
    return {
        "vocab_version": 1,
        "packs": {
            name: pack.model_dump(exclude_none=True, by_alias=True)
            for name, pack in registry.packs.items()
        },
    }


def _shape(shape: ResolvedShape | None) -> dict[str, Any] | None:
    if shape is None:
        return None
    params = {
        name: value.model_dump(exclude_none=True) if hasattr(value, "model_dump") else value
        for name, value in shape.params.items()
    }
    return {"shape": shape.shape, "params": params}


def _look(resolved: Resolved) -> dict[str, Any]:
    out: dict[str, Any] = _shape(resolved.main) or {}
    if resolved.expanded is not None:
        out["expanded"] = _shape(resolved.expanded)
    return out


def resolved_looks(atlas: Atlas, registry: Registry) -> dict[str, Any]:
    """The style cascade's result for every thing, before bindings are evaluated.

    Entities and groups are keyed by id. Relationships are a list in file order.
    """
    resolver = StyleResolver(atlas, registry)
    return {
        "entities": {
            e.id: _look(resolver.resolve(e, f"/entities/{i}")) for i, e in enumerate(atlas.entities)
        },
        "relationships": [
            _look(resolver.resolve(r, f"/relationships/{i}"))
            for i, r in enumerate(atlas.relationships)
        ],
        "groups": {
            g.id: _look(resolver.resolve(g, f"/groups/{i}")) for i, g in enumerate(atlas.groups)
        },
    }
