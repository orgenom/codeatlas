"""Expectations: what a good atlas of one codebase should contain.

An expectations file is TOML, written by a person who knows the codebase. It
names things by **path** and by **name pattern**, never by the ids an agent
chose, because ids differ from run to run. See ``docs/skill-eval.md``.
"""

from __future__ import annotations

import tomllib
from pathlib import Path
from typing import Any

from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator, model_validator


class ExpectError(Exception):
    pass


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)


def _listed(value: Any) -> Any:
    return [value] if isinstance(value, str) else value


class Target(_Strict):
    """The codebase the expectations are about, pinned so that runs compare."""

    repo: str | None = None
    commit: str | None = None
    #: The source id the skill run should use. Paths below are relative to its root.
    source: str | None = None
    #: How to get it, in one line, for the person running the evaluation.
    fetch: str | None = None


class Thing(_Strict):
    """Picks entities. Fields combine with AND.

    ``path`` is a file, folder or glob relative to the source root. An entity
    is at a path when one of its source references names that path, a folder
    above it, or something inside it. ``system`` and ``repository`` entities
    are never at a path: they hold everything.
    """

    path: str | None = None
    #: A regular expression, searched (case-insensitive) in the entity's name and id.
    name: str | None = None
    kind: list[str] = Field(default_factory=list)
    source: str | None = None

    _kind = field_validator("kind", mode="before")(_listed)

    @model_validator(mode="after")
    def _not_empty(self) -> Thing:
        if not (self.path or self.name or self.kind):
            raise ValueError("needs at least one of path, name or kind")
        return self


class EntryPoint(_Strict):
    path: str
    #: The survey's trigger kind: person, request, timer, event, lifecycle, pipeline or data.
    #: Used to break recall down by kind.
    trigger_kind: str | None = None
    #: A regular expression a flow starting at this entry point must match (trigger or name).
    flow: str | None = None
    source: str | None = None
    why: str | None = None


class EntryPoints(_Strict):
    expect: list[EntryPoint] = Field(default_factory=list)
    #: Entry points the atlas may mark without being wrong. Paths or globs.
    also_ok: list[str] = Field(default_factory=list)
    #: True when ``expect`` plus ``also_ok`` is every entry point there is: precision is scored.
    exhaustive: bool = False


class Link(_Strict):
    from_: Thing = Field(alias="from")
    to: Thing
    #: Accepted relationship kinds. Empty accepts any.
    kind: list[str] = Field(default_factory=list)
    why: str | None = None

    _kind = field_validator("kind", mode="before")(_listed)


class Links(_Strict):
    expect: list[Link] = Field(default_factory=list)


class External(_Strict):
    #: A regular expression, searched (case-insensitive) in the entity's name and id.
    name: str
    kind: list[str] = Field(default_factory=lambda: ["datastore", "external_service"])
    why: str | None = None

    _kind = field_validator("kind", mode="before")(_listed)


class Externals(_Strict):
    expect: list[External] = Field(default_factory=list)
    #: Name patterns of outside things the atlas may show without being wrong.
    also_ok: list[str] = Field(default_factory=list)
    exhaustive: bool = False


class FlowExpect(_Strict):
    #: A regular expression searched (case-insensitive) in the flow's trigger and name.
    trigger: str
    #: Paths the flow must pass through, in any order.
    visits: list[str] = Field(default_factory=list)
    why: str | None = None


class Flows(_Strict):
    expect: list[FlowExpect] = Field(default_factory=list)


class Forbidden(_Strict):
    #: No entity may account only for files under these globs (vendored code, build output).
    entity_paths: list[str] = Field(default_factory=list)
    #: No entity may be named like this.
    entity_names: list[str] = Field(default_factory=list)


class LifecycleExpect(_Strict):
    #: The file or folder of the entity whose code decides the moves.
    path: str
    #: A regular expression searched (case-insensitive) in the lifecycle's ``of``.
    of: str | None = None
    #: State names (regular expressions) the lifecycle must have.
    states: list[str] = Field(default_factory=list)
    why: str | None = None


class Behaviour(_Strict):
    """Phase 6b. Every list is optional; each item scores one point of recall."""

    #: Name patterns of the roles that start things. Matched against ``actor`` entities.
    actors: list[str] = Field(default_factory=list)
    #: Name patterns of tables. Matched against ``table`` entities.
    tables: list[str] = Field(default_factory=list)
    lifecycles: list[LifecycleExpect] = Field(default_factory=list)
    #: Test-to-subject links. The kind is always ``verifies``.
    verifies: list[Link] = Field(default_factory=list)


class Expectations(_Strict):
    name: str
    target: Target = Field(default_factory=Target)
    entry_points: EntryPoints = Field(default_factory=EntryPoints)
    links: Links = Field(default_factory=Links)
    externals: Externals = Field(default_factory=Externals)
    flows: Flows = Field(default_factory=Flows)
    forbidden: Forbidden = Field(default_factory=Forbidden)
    behaviour: Behaviour = Field(default_factory=Behaviour)
    #: Category weights for the overall score. A category left out weighs 1.
    weights: dict[str, float] = Field(default_factory=dict)
    #: Coverage at or above this counts as full marks for the coverage category.
    coverage_target: float = 90.0


def load_expectations(path: str | Path) -> Expectations:
    path = Path(path)
    try:
        data = tomllib.loads(path.read_text(encoding="utf-8"))
    except (OSError, tomllib.TOMLDecodeError) as exc:
        raise ExpectError(f"{path}: {exc}") from exc
    try:
        return Expectations.model_validate(data)
    except ValidationError as exc:
        raise ExpectError(f"{path}: {exc}") from exc
