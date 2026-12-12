"""Pass 3: kinds, aspects and shapes exist, and params fit their shape."""

from __future__ import annotations

import re
from collections.abc import Iterator
from typing import Any

from ...model import Binding, Entity
from ...style import ResolvedShape, Thing, read_path
from ...vocab import CORE, ParamDef, split_name
from ...vocab.registry import Section
from ..context import Context
from ..registry import check
from ..report import Diagnostic, error, warning

_HEX = re.compile(r"^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$")
_BIND_ROOTS = ("metrics.", "tech.", "tags.", "attrs.", "kind", "origin")
_NUMERIC_SCALES = ("linear", "log", "sqrt")


def _name(
    ctx: Context, section: Section, name: str, pointer: str, what: str
) -> Iterator[Diagnostic]:
    status = ctx.registry.status(section, name)
    if status == "found":
        return
    pack, _ = split_name(name)
    if status == "unknown_pack":
        yield warning(
            "W301",
            pointer,
            f"{what} '{name}' comes from pack '{pack}', which is not loaded. Not checked.",
            f"Load it with --pack <dir>, or install the pack that provides '{pack}'.",
        )
    else:
        known = ", ".join(sorted(ctx.registry.names(section)))
        yield error("E301", pointer, f"Unknown {what} '{name}'.", f"Known: {known}.")


@check("vocabulary")
def kinds_and_aspects(ctx: Context) -> Iterator[Diagnostic]:
    for i, entity in enumerate(ctx.atlas.entities):
        yield from _name(ctx, "entity_kinds", entity.kind, f"/entities/{i}/kind", "entity kind")
    for i, rel in enumerate(ctx.atlas.relationships):
        yield from _name(
            ctx, "relationship_kinds", rel.kind, f"/relationships/{i}/kind", "relationship kind"
        )
    for i, group in enumerate(ctx.atlas.groups):
        yield from _name(ctx, "group_kinds", group.kind, f"/groups/{i}/kind", "group kind")
    for pointer, note in ctx.notes():
        yield from _name(ctx, "aspects", note.aspect, f"{pointer}/aspect", "note aspect")
    for i, source in enumerate(ctx.atlas.sources):
        if source.depth:
            yield from _name(
                ctx, "entity_kinds", source.depth, f"/sources/{i}/depth", "entity kind"
            )


@check("vocabulary")
def declared_packs(ctx: Context) -> Iterator[Diagnostic]:
    declared = {use.pack for use in ctx.atlas.extensions} | {CORE}
    used: set[str] = set()
    for section in ("entities", "relationships", "groups"):
        used |= {split_name(t.kind)[0] for t in getattr(ctx.atlas, section)}
    for pack in sorted(used - declared):
        yield warning(
            "W302",
            "/extensions",
            f"Names from pack '{pack}' are used, but the pack is not listed in `extensions`.",
            f'Add {{"pack": "{pack}"}} to `extensions` so readers know what the atlas needs.',
        )


def _check_literal(ctx: Context, value: Any, param: ParamDef, pointer: str) -> Iterator[Diagnostic]:
    kind = param.type
    if kind in ("number", "integer"):
        ok = isinstance(value, int | float) and not isinstance(value, bool)
        if ok and kind == "integer" and float(value) != int(value):
            ok = False
        if not ok:
            yield error("E304", pointer, f"Expected a {kind}, got {value!r}.")
        elif (param.min is not None and value < param.min) or (
            param.max is not None and value > param.max
        ):
            yield error(
                "E305",
                pointer,
                f"{value} is outside the allowed range {param.min} to {param.max}.",
            )
    elif kind == "boolean":
        if not isinstance(value, bool):
            yield error("E304", pointer, f"Expected true or false, got {value!r}.")
    elif kind == "enum":
        if value not in (param.values or []):
            yield error(
                "E304",
                pointer,
                f"{value!r} is not one of the allowed values.",
                f"Allowed: {', '.join(param.values or [])}.",
            )
    elif kind == "color":
        yield from _check_color(ctx, value, pointer)
    elif not isinstance(value, str):
        yield error("E304", pointer, f"Expected text, got {value!r}.")


def _check_color(ctx: Context, value: Any, pointer: str) -> Iterator[Diagnostic]:
    tokens = ctx.registry.theme_tokens() | set(ctx.atlas.theme.tokens if ctx.atlas.theme else {})
    if not isinstance(value, str) or not (_HEX.match(value) or value in tokens):
        yield error(
            "E307",
            pointer,
            f"{value!r} is neither a hex colour nor a theme token.",
            f"Use #rrggbb or one of: {', '.join(sorted(tokens))}.",
        )


def _check_binding(
    ctx: Context, binding: Binding, param: ParamDef, pointer: str, things: list[Thing]
) -> Iterator[Diagnostic]:
    if not param.bindable:
        yield error("E306", pointer, "This param cannot be bound to data. Give it a fixed value.")
        return
    if not binding.bind.startswith(_BIND_ROOTS):
        yield error(
            "E306",
            f"{pointer}/bind",
            f"Cannot bind to '{binding.bind}'.",
            "Bind to metrics.<name>, tech.<n>, tags.<n>, attrs.<key>, kind or origin.",
        )
        return
    numeric_param = param.type in ("number", "integer")
    if numeric_param:
        if binding.scale not in _NUMERIC_SCALES or not binding.bind.startswith("metrics."):
            yield error(
                "E306",
                pointer,
                "A numeric param needs a linear, log or sqrt scale over a metric.",
                "Bind to metrics.<name>.",
            )
        rng = binding.range
        if rng is not None:
            if len(rng) != 2 or not all(isinstance(v, int | float) for v in rng):
                yield error("E306", f"{pointer}/range", "A numeric range is two numbers.")
            else:
                for v in rng:
                    yield from _check_literal(ctx, v, param, f"{pointer}/range")
    elif param.type == "color":
        for v in binding.range or []:
            yield from _check_color(ctx, v, f"{pointer}/range")
        if binding.scale in _NUMERIC_SCALES and len(binding.range or []) != 2:
            yield error(
                "E306",
                f"{pointer}/range",
                "A numeric colour scale needs a range of exactly two colours.",
            )
    if things and all(read_path(t, binding.bind) is None for t in things):
        yield warning(
            "W305",
            f"{pointer}/bind",
            f"Nothing this applies to has a value for '{binding.bind}', so the default is used.",
            "Record the metric on the entities, or drop the binding.",
        )


def _check_shape(
    ctx: Context, resolved: ResolvedShape, category: str, things: list[Thing], fallback_pointer: str
) -> Iterator[Diagnostic]:
    if resolved.shape is None:
        return
    pointer = resolved.shape_origin or fallback_pointer
    status = ctx.registry.status("shapes", resolved.shape)
    if status == "unknown_pack":
        yield warning(
            "W301",
            pointer,
            f"Shape '{resolved.shape}' comes from a pack that is not loaded. Not checked.",
        )
        return
    shape = ctx.registry.shape(resolved.shape)
    if shape is None:
        known = ", ".join(sorted(ctx.registry.names("shapes")))
        yield error("E302", pointer, f"Unknown shape '{resolved.shape}'.", f"Known: {known}.")
        return
    if shape.category != category:
        yield error(
            "E308",
            pointer,
            f"Shape '{resolved.shape}' is a {shape.category} shape, but a {category} shape "
            "is needed here.",
            "Entities take node shapes, relationships take connectors, groups and "
            "`expanded` take enclosures.",
        )
        return
    accepted = ctx.registry.shape_params(resolved.shape)
    for name, value in resolved.params.items():
        where = resolved.origins.get(name) or fallback_pointer
        param = accepted.get(name)
        if param is None:
            if ctx.registry.param_known_in_category(category, name):
                # A rule may style many shapes, so a param some of them lack is normal.
                # It is only worth a warning when the same layer chose the shape too.
                same_layer = (
                    resolved.shape_origin is not None
                    and where.rsplit("/params/", 1)[0]
                    == resolved.shape_origin.rsplit("/shape", 1)[0]
                )
                if same_layer:
                    yield warning(
                        "W304",
                        where,
                        f"Shape '{resolved.shape}' has no param '{name}', so it is ignored.",
                    )
            else:
                yield error(
                    "E303",
                    where,
                    f"No {category} shape has a param called '{name}'.",
                    f"'{resolved.shape}' accepts: {', '.join(sorted(accepted))}.",
                )
        elif isinstance(value, Binding):
            yield from _check_binding(ctx, value, param, where, things)
        else:
            yield from _check_literal(ctx, value, param, where)


@check("vocabulary")
def visuals(ctx: Context) -> Iterator[Diagnostic]:
    # Things each style rule applies to, so a binding is judged against its real audience.
    audience: dict[str, list[Thing]] = {
        f"/styles/{i}/visual": ctx.resolver.matched(rule) for i, rule in enumerate(ctx.atlas.styles)
    }

    def things_for(origin: str | None, own: Thing) -> list[Thing]:
        for prefix, things in audience.items():
            if origin and origin.startswith(prefix):
                return things
        return [own]

    plan = (("entities", "node"), ("relationships", "connector"), ("groups", "enclosure"))
    for section, category in plan:
        for i, thing in enumerate(getattr(ctx.atlas, section)):
            pointer = f"/{section}/{i}"
            resolved = ctx.resolver.resolve(thing, pointer)
            for shape, cat in ((resolved.main, category), (resolved.expanded, "enclosure")):
                if shape is None:
                    continue
                if cat == "enclosure" and category != "enclosure" and not isinstance(thing, Entity):
                    yield error(
                        "E308",
                        shape.shape_origin or pointer,
                        "`expanded` only applies to entities.",
                    )
                    continue
                for diagnostic in _check_shape(ctx, shape, cat, [thing], pointer):
                    origin = diagnostic.path
                    if diagnostic.code == "W305":
                        scope = things_for(origin, thing)
                        if any(read_path(t, _bind_of(shape, origin)) is not None for t in scope):
                            continue
                    yield diagnostic


def _bind_of(shape: ResolvedShape, pointer: str) -> str:
    for name, origin in shape.origins.items():
        value = shape.params.get(name)
        if origin and pointer.startswith(origin) and isinstance(value, Binding):
            return value.bind
    return ""


@check("vocabulary")
def explode_hint(ctx: Context) -> Iterator[Diagnostic]:
    layout = ctx.atlas.layout
    if layout is None or layout.explode is None:
        return
    by = layout.explode.by
    if by != "tier" and ctx.registry.status("group_kinds", by) == "unknown":
        yield error(
            "E301",
            "/layout/explode/by",
            f"Cannot explode by '{by}'.",
            "Use `tier` or a group kind such as `layer`.",
        )
