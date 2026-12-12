"""Groups: named sets of entities that cut across the containment tree."""

from __future__ import annotations

from pydantic import Field

from .common import AtlasModel, Id, NonEmptyStr, Note, VocabName
from .team import Link
from .visual import Attrs, Visual


class Group(AtlasModel):
    id: Id
    kind: VocabName
    name: NonEmptyStr
    summary: str | None = None
    notes: list[Note] = Field(default_factory=list)
    members: list[Id] = Field(default_factory=list)
    parent: Id | None = Field(default=None, description="A containing group, not an entity.")
    order: int | None = Field(
        default=None, description="Position among sibling groups. What an exploded view sorts by."
    )
    tags: list[str] = Field(default_factory=list)
    metrics: dict[str, float] = Field(default_factory=dict)
    attrs: Attrs = Field(default_factory=dict)
    visual: Visual | None = None
    links: list[Link] = Field(default_factory=list)
