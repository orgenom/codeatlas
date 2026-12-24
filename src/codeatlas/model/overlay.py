"""The overlay file: facts that go stale faster than the atlas, kept beside it.

``<name>.overlay.json`` sits next to ``<name>.atlas.json``. The atlas says what
the code is; an overlay says what has been measured about it lately (how often
each part changes, who changes it, what changes together). Regenerating an
overlay never touches the atlas, and an atlas is complete without one.

These models are the overlay's source of truth, as the atlas models are the
atlas's: ``codeatlas history`` builds through them, ``codeatlas schema export``
writes ``schema/overlay/v<minor>/overlay.schema.json`` from them, the validator
checks overlay files against them, and the viewer's types and schema copy are
generated from that file.

How an overlay grows
--------------------

Every section is optional, so a producer writes only what it measured.

* A number per entity (coverage, error rate, open issues) needs no new section:
  put it in ``entities.<id>.metrics`` and describe it in ``metric_defs``. The
  viewer then offers it for colour, height, base and the filter like any metric.
* Anything else is a new optional field on :class:`Overlay` (a section) or on
  :class:`EntityFacts` (a fact per entity), with its own model and an empty
  default. A field that holds an entity id is declared with :func:`entity_ref`
  (a map keyed by entity id with :func:`entity_keys`). The mark is written into
  the JSON Schema, so the validator here and the viewer both check those ids
  against the atlas with no other change.

Three producers write overlays: ``codeatlas history`` (``kind: "history"``,
``<name>.overlay.json``), ``codeatlas metrics`` (``kind: "code"``,
``<name>.metrics.overlay.json``) and ``codeatlas live snapshot`` (``kind: "runtime"``,
``<name>.runtime.json``). Each fills its own sections.

A new optional section or fact is a new patch of ``overlay_version``: an older
release opens the file and leaves the section out. Anything a reader has to know
is a new minor, which an older release refuses. The atlas follows the same rule
(:mod:`codeatlas.model.formats`).
"""

from __future__ import annotations

from collections.abc import Iterator
from typing import Annotated, Any, ClassVar, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from .common import AtlasModel
from .formats import VersionedModel
from .visual import MetricDef

#: Version of the overlay format this package reads and writes. Independent of the atlas's.
OVERLAY_VERSION = "0.1.0"

#: Schema keyword on a string that holds an entity id ("value") or a map keyed by them ("keys").
ENTITY_REF = "x-entity-ref"

Version = Annotated[str, StringConstraints(pattern=r"^\d+\.\d+\.\d+$")]


def entity_ref(description: str) -> Any:
    """A field holding one entity id."""
    return Field(min_length=1, description=description, json_schema_extra={ENTITY_REF: "value"})


def entity_keys(description: str) -> Any:
    """A map whose keys are entity ids."""
    return Field(
        default_factory=dict, description=description, json_schema_extra={ENTITY_REF: "keys"}
    )


class FactDef(AtlasModel):
    """What a fact (a value that is a word, such as a main author) is called, and its source."""

    label: str = Field(min_length=1)
    description: str | None = None
    source: str | None = Field(
        default=None, description="Where the value comes from: `git`, `code` or a tool."
    )


class MeasuredSymbol(AtlasModel):
    """A function, class or type found in a file by its line pattern."""

    name: str = Field(min_length=1)
    kind: str = Field(min_length=1, description="function, class, type, method...")
    line: int = Field(ge=1, description="First line.")
    end: int = Field(default=0, ge=0, description="Last line, 0 when not known.")
    public: bool = False


class MeasuredFile(AtlasModel):
    """One file an entity owns directly, as `codeatlas metrics` read it."""

    path: str = Field(min_length=1, description="Path inside the source.")
    source: str = Field(min_length=1, description="Source id.")
    loc: int = Field(ge=0, description="Non-blank lines.")
    complexity: int = Field(default=0, ge=0)
    todos: int = Field(default=0, ge=0)
    test: bool = False
    symbols: list[MeasuredSymbol] = Field(default_factory=list)


class EntityFacts(AtlasModel):
    """What was measured about one entity."""

    metrics: dict[str, int | float] = Field(
        default_factory=dict,
        description="Numbers by metric name. Describe each in `metric_defs`. "
        "They join the atlas's own metrics in the viewer.",
    )
    facts: dict[str, str] = Field(
        default_factory=dict,
        description="Values that are words, by fact name, such as `owner`. Describe each in "
        "`fact_defs`.",
    )
    series: dict[str, list[int | float | None]] = Field(
        default_factory=dict,
        description="History: one list per metric, a value per `timeline` date, null where it "
        "did not exist yet.",
    )
    born: str | None = Field(
        default=None,
        description="History: the first commit that touched it, as an ISO 8601 date and time. "
        "Absent when it is as old as the log read.",
    )
    files: list[MeasuredFile] = Field(
        default_factory=list,
        description="Code: the files it owns directly, with their symbols, up to 80.",
    )


class Coupling(AtlasModel):
    """Two entities that keep changing in the same commits. Written by `codeatlas history`."""

    a: str = entity_ref("Entity id. `a` sorts before `b`.")
    b: str = entity_ref("Entity id.")
    shared: int = Field(ge=1, description="Commits that touched both.")
    degree: float = Field(
        ge=0, le=1, description="Share of the rarer one's commits that also touched the other."
    )
    linked: bool = Field(description="A relationship in the atlas already joins them.")
    expected: Literal["tests", "tooling", "generated"] | None = Field(
        default=None,
        description=(
            "Why they change together with no link, when the atlas already says so: one is"
            " tests, build or CI tooling, or a file generated or published from the other side."
        ),
    )
    since: str | None = Field(
        default=None, description="The first commit the pair shared, as an ISO 8601 date and time."
    )


class Timeline(AtlasModel):
    """History: the dates a series has a value for, oldest first, and commits per bucket."""

    dates: list[str] = Field(description="ISO 8601 dates and times; the last one is now.")
    commits: list[int] = Field(
        default_factory=list, description="Commits in the bucket that ends at each date."
    )


def entity_ref_or_none(description: str) -> Any:
    """A field holding one entity id, or null when nothing in the atlas was found."""
    return Field(default=None, description=description, json_schema_extra={ENTITY_REF: "value"})


class OpenFacts(BaseModel):
    """A record whose other keys follow the producer. Only the entity ids in it are checked."""

    model_config = ConfigDict(extra="allow")


class RuntimeWindow(AtlasModel):
    """The span of time a runtime snapshot sums, in seconds since 1970."""

    start: float
    end: float


class LiveEdge(OpenFacts):
    """Traffic seen between two entities. `drawn` says whether the atlas links them."""

    a: str = entity_ref("Entity id where the traffic starts.")
    b: str = entity_ref("Entity id where it arrives.")


class LiveIssue(OpenFacts):
    """An error seen in the window, grouped as the monitoring stack groups it."""

    entity: str | None = entity_ref_or_none("Entity id it was placed on, if any.")


class LiveRevision(OpenFacts):
    """Which revision a service was running, against the one the atlas was drawn from."""

    entity: str | None = entity_ref_or_none("Entity id of the service, if it was found.")


class LiveState(OpenFacts):
    """The live map's own numbers, as `codeatlas view --live` streams them to the viewer."""

    entities: dict[str, dict[str, Any]] = entity_keys(
        "Rolling sums, gauges and placing confidence per entity id."
    )
    edges: list[LiveEdge] = Field(default_factory=list)
    issues: list[LiveIssue] = Field(default_factory=list)
    revisions: list[LiveRevision] = Field(default_factory=list)


class Overlay(VersionedModel):
    """An overlay file. Only `overlay_version` and `kind` are required."""

    version_field: ClassVar[str] = "overlay_version"
    current_version: ClassVar[str] = OVERLAY_VERSION

    overlay_version: Version = Field(description="Overlay format version, `MAJOR.MINOR.PATCH`.")
    kind: str = Field(min_length=1, description="What wrote it, such as `history`.")
    atlas: str | None = Field(default=None, description="Title of the atlas it was measured for.")
    generated_at: str | None = Field(
        default=None, description="When it was written, as an ISO 8601 date and time."
    )
    metric_defs: dict[str, MetricDef] = Field(
        default_factory=dict, description="Labels and units for the metrics in `entities`."
    )
    entities: dict[str, EntityFacts] = entity_keys("Facts per entity, by entity id.")

    # -- history (`codeatlas history`) ---------------------------------------------------
    revisions: dict[str, str] = Field(
        default_factory=dict,
        description="History: the commit each source was read at, by source id.",
    )
    commits: dict[str, int] = Field(
        default_factory=dict, description="History: how many commits were read, by source id."
    )
    couplings: list[Coupling] = Field(
        default_factory=list,
        description="History: pairs of entities that keep changing in the same commits.",
    )

    fact_defs: dict[str, FactDef] = Field(
        default_factory=dict, description="Labels for the facts in `entities`."
    )
    timeline: Timeline | None = Field(
        default=None, description="History: the dates each entity's `series` runs over."
    )

    # -- code (`codeatlas metrics`, written as `<name>.metrics.overlay.json`) -------------
    files: dict[str, int] = Field(
        default_factory=dict, description="Code: how many files were measured, by source id."
    )

    # -- runtime (`codeatlas live snapshot`, written as `<name>.runtime.json`) -----------
    window: RuntimeWindow | None = Field(
        default=None, description="Runtime: the window of time the numbers sum."
    )
    sources: list[dict[str, Any]] = Field(
        default_factory=list,
        description="Runtime: each live source that was read, with its adapter and status.",
    )
    errors: list[str] = Field(
        default_factory=list, description="Runtime: sources that could not be read, and why."
    )
    live: LiveState | None = Field(
        default=None,
        description="Runtime: the live map's state for the window, drawn by the viewer's live "
        "layer. `entities` above carries the same numbers as metrics.",
    )

    def references(self) -> Iterator[tuple[str, str]]:
        """Every entity id the overlay names, with a JSON pointer to where."""
        return _walk(self, "")


def escape(key: str) -> str:
    """A key as one JSON pointer segment (RFC 6901). Entity ids contain slashes."""
    return key.replace("~", "~0").replace("/", "~1")


def _mark(model: BaseModel, name: str) -> str | None:
    extra = type(model).model_fields[name].json_schema_extra
    mark = extra.get(ENTITY_REF) if isinstance(extra, dict) else None
    return mark if isinstance(mark, str) else None


def _walk(value: Any, pointer: str) -> Iterator[tuple[str, str]]:
    """Entity ids in any section, found by the marks on its fields."""
    if isinstance(value, BaseModel):
        for name in type(value).model_fields:
            inner, at = getattr(value, name), f"{pointer}/{escape(name)}"
            mark = _mark(value, name)
            if mark == "value" and isinstance(inner, str):
                yield at, inner
            elif mark == "keys" and isinstance(inner, dict):
                yield from ((f"{at}/{escape(str(k))}", str(k)) for k in inner)
            yield from _walk(inner, at)
    elif isinstance(value, list):
        for i, item in enumerate(value):
            yield from _walk(item, f"{pointer}/{i}")
    elif isinstance(value, dict):
        for key, item in value.items():
            yield from _walk(item, f"{pointer}/{escape(str(key))}")
