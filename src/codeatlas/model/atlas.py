"""The atlas document."""

from __future__ import annotations

from typing import Annotated, ClassVar

from pydantic import Field, StringConstraints

from .. import ATLAS_VERSION
from .common import AtlasModel, NonEmptyStr
from .constraint import Constraint
from .entity import Entity
from .flow import Flow
from .formats import VersionedModel
from .group import Group
from .knowledge import Decision, Home, Lens, Term
from .relationship import Relationship
from .source import Source
from .story import Guide, Story
from .team import OwnerRule, Team
from .visual import AtlasLayout, MetricDef, StyleRule, Theme

SemVer = Annotated[str, StringConstraints(pattern=r"^\d+\.\d+\.\d+$")]


class Generator(AtlasModel):
    name: NonEmptyStr
    version: str | None = None
    model: str | None = None
    profile: str | None = None


class Meta(AtlasModel):
    title: NonEmptyStr
    description: str | None = None
    generated_at: str | None = Field(default=None, description="ISO 8601 timestamp.")
    generator: Generator | None = None


class PackUse(AtlasModel):
    pack: NonEmptyStr
    version: str | None = None


class Atlas(VersionedModel):
    """A versioned description of one or more codebases, ready for a viewer to render."""

    version_field: ClassVar[str] = "atlas_version"
    current_version: ClassVar[str] = ATLAS_VERSION

    schema_: str | None = Field(default=None, alias="$schema")
    atlas_version: SemVer
    meta: Meta
    extensions: list[PackUse] = Field(default_factory=list)
    sources: list[Source] = Field(default_factory=list)
    entities: list[Entity] = Field(min_length=1)
    relationships: list[Relationship] = Field(default_factory=list)
    groups: list[Group] = Field(default_factory=list)
    flows: list[Flow] = Field(default_factory=list)
    stories: list[Story] = Field(default_factory=list)
    constraints: list[Constraint] = Field(default_factory=list)
    teams: list[Team] = Field(default_factory=list)
    owner_rules: list[OwnerRule] = Field(
        default_factory=list, description="The ownership rules that were read, in the order read."
    )
    homes: list[Home] = Field(default_factory=list, description="Where each kind of thing goes.")
    terms: list[Term] = Field(default_factory=list, description="The team's words.")
    lenses: list[Lens] = Field(
        default_factory=list, description="The team's own lenses, added to the packs' ones."
    )
    guides: list[Guide] = Field(default_factory=list, description="Tours and recipes.")
    decisions: list[Decision] = Field(default_factory=list)
    metric_defs: dict[str, MetricDef] = Field(default_factory=dict)
    styles: list[StyleRule] = Field(default_factory=list)
    layout: AtlasLayout | None = None
    theme: Theme | None = None
