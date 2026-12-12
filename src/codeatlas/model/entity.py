"""Entities: the things in the scene."""

from __future__ import annotations

from typing import Literal

from pydantic import Field

from .common import AtlasModel, Id, NonEmptyStr, Note, SourceRef, VocabName
from .knowledge import Stage
from .lifecycle import Lifecycle
from .runtime import RuntimeHints
from .team import Link, Ownership
from .visual import Attrs, EntityLayout, Visual

Origin = Literal["authored", "generated", "vendored", "external"]


class ChildAtlas(AtlasModel):
    href: NonEmptyStr = Field(description="Relative path or URL of a complete child atlas.")


class Entity(AtlasModel):
    id: Id
    kind: VocabName
    name: NonEmptyStr = Field(description="The label. Budget: 40 characters.")
    summary: str | None = Field(
        default=None, description="One sentence saying what this is. Budget: 160 characters."
    )
    notes: list[Note] = Field(default_factory=list)
    parent: Id | None = Field(default=None, description="Containment. Gives exactly one tree.")
    origin: Origin = "authored"
    tech: list[str] = Field(default_factory=list, description="Language, runtime, frameworks.")
    tags: list[str] = Field(default_factory=list)
    metrics: dict[str, float] = Field(default_factory=dict)
    attrs: Attrs = Field(default_factory=dict)
    source: list[SourceRef] = Field(default_factory=list)
    visual: Visual | None = None
    layout: EntityLayout | None = None
    child_atlas: ChildAtlas | None = None
    lifecycle: Lifecycle | None = Field(
        default=None, description="The states of the thing this entity looks after."
    )
    runtime: RuntimeHints | None = Field(
        default=None, description="How the running system names this, so live data can be placed."
    )
    owners: list[Ownership] = Field(
        default_factory=list,
        description="Written by codeatlas from CODEOWNERS and the team file. Not for hand edits.",
    )
    links: list[Link] = Field(default_factory=list)
    stage: Stage | None = Field(
        default=None, description="experimental, production or deprecated. Leave out if unsure."
    )
