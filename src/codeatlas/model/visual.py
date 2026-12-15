"""Visual assignment: shapes, params, bindings and style rules."""

from __future__ import annotations

from typing import Any, Literal

from pydantic import Field

from .common import AtlasModel, Id, NonEmptyStr, VocabName

Scalar = bool | int | float | str


class Binding(AtlasModel):
    """A param value computed from a fact about the thing it styles."""

    bind: NonEmptyStr = Field(
        description="Field path to read, for example `metrics.loc`, `tech.0`, `kind`, `origin`."
    )
    scale: Literal["linear", "log", "sqrt", "categorical"] = "linear"
    range: list[float | str] | None = Field(
        default=None, description="Output range. Two numbers, or a list of colours."
    )
    domain: list[float | str] | None = Field(
        default=None,
        description="Input domain. Omit to let the viewer compute it across matched things.",
    )


ParamValue = Scalar | Binding


class ShapeUse(AtlasModel):
    """A shape name with its params."""

    shape: VocabName | None = None
    params: dict[str, ParamValue] = Field(default_factory=dict)


class Visual(ShapeUse):
    """How one thing looks. Every field is optional and merges over earlier layers."""

    expanded: ShapeUse | None = Field(
        default=None,
        description="Enclosure drawn when an entity with children is opened. Entities only.",
    )


OneOrMany = str | list[str]


class Match(AtlasModel):
    """Which things a style rule applies to. Fields combine with AND.

    A list inside one field means any of its values. An empty match selects everything.
    """

    kind: OneOrMany | None = None
    origin: OneOrMany | None = None
    tags: OneOrMany | None = None
    tech: OneOrMany | None = None
    group: OneOrMany | None = Field(default=None, description="Entity is a member of the group.")
    source: OneOrMany | None = Field(default=None, description="Entity has a reference into it.")


class StyleRule(AtlasModel):
    """An atlas-level rule mapping facts to looks. Rules apply in order, later wins."""

    applies_to: Literal["entities", "relationships", "groups"] = "entities"
    match: Match = Field(default_factory=Match)
    visual: Visual


class Theme(AtlasModel):
    name: str | None = None
    tokens: dict[str, str] = Field(
        default_factory=dict, description="Overrides for theme colour tokens, as hex values."
    )


class Explode(AtlasModel):
    """Deprecated since format 0.2.0. Still accepted, but no viewer reads it."""

    by: NonEmptyStr = Field(
        default="layer",
        description=(
            "Deprecated since 0.2.0 and ignored: the viewer's explode opens one more level per "
            "notch. Was: what an exploded view separates (`layer`, `tier` or a group kind)."
        ),
        json_schema_extra={"deprecated": True},
    )


class AtlasLayout(AtlasModel):
    """Scene-level layout hints. The viewer owns layout, so there are no coordinates."""

    strategy: str | None = Field(default=None, description="Name in the viewer's layout registry.")
    seed: int | None = Field(default=None, description="Makes a layout reproducible.")
    aspect: float | None = Field(
        default=None,
        gt=0,
        description="Stored board target aspect from the band guard, carried across re-runs.",
    )
    explode: Explode | None = Field(
        default=None,
        description="Deprecated since 0.2.0 and ignored. Validators report it as W103.",
        json_schema_extra={"deprecated": True},
    )


class EntityLayout(AtlasModel):
    """Per-entity layout hints."""

    arrangement: Literal["grid", "ring", "row", "layers", "free"] | None = Field(
        default=None, description="How this entity's children sit."
    )
    archetype: Literal["flow", "block", "bands", "strip", "grid"] | None = Field(
        default=None,
        description="Computed structural archetype (overridden by `arrangement`).",
    )
    order: int | None = Field(default=None, description="Position among siblings.")
    rows: int | None = Field(
        default=None,
        ge=1,
        description="Pinned row count for wrapped flow or strip containers.",
    )
    importance: float | None = Field(
        default=None, ge=0, le=1, description="Drives prominence and what is hidden first."
    )
    near: list[Id] = Field(default_factory=list, description="Entities this should sit close to.")


class MetricDef(AtlasModel):
    """Display metadata for a metric, so the viewer can show it as a gauge."""

    label: NonEmptyStr
    unit: str | None = None
    description: str | None = None
    better: Literal["low", "high"] | None = Field(
        default=None,
        description="Which way is good. The viewer colours the bad end warm. Absent: neither.",
    )
    kind: Literal["count", "ratio", "duration", "date"] | None = Field(
        default=None, description="What sort of number it is, for formatting."
    )
    source: str | None = Field(
        default=None,
        description="Where the number comes from: `code`, `git`, `runtime`, `derived` or a tool.",
    )
    formula: str | None = Field(
        default=None,
        description=(
            "Work the value out from other metrics, for example `churn * log2(complexity + 2)`. "
            "Operators + - * / and log10, log2, ln, sqrt, abs, min, max."
        ),
    )


Attrs = dict[str, Any]
