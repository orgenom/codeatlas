"""Relationships: directed links between two entities."""

from __future__ import annotations

from pydantic import Field

from .common import AtlasModel, Id, Note, SourceRef, VocabName
from .visual import Attrs, Visual


class Relationship(AtlasModel):
    id: Id | None = Field(default=None, description="Needed only if a flow step refers to it.")
    kind: VocabName
    from_: Id = Field(alias="from")
    to: Id
    label: str | None = Field(default=None, description="Budget: 40 characters.")
    summary: str | None = None
    notes: list[Note] = Field(default_factory=list)
    directed: bool = True
    weight: float | None = Field(default=None, ge=0)
    tags: list[str] = Field(default_factory=list)
    metrics: dict[str, float] = Field(default_factory=dict)
    attrs: Attrs = Field(default_factory=dict)
    evidence: list[SourceRef] = Field(default_factory=list)
    visual: Visual | None = None
