"""Constraints: dependency rules a machine can check.

A `rule` note says in prose what must hold. A constraint says the same thing
in a form `codeatlas health` and the viewer can test against the relationships.
"""

from __future__ import annotations

from pydantic import Field, model_validator

from .common import AtlasModel, Id, NonEmptyStr, Note, SourceRef, VocabName


class Selector(AtlasModel):
    """Picks entities. Fields combine with AND. An entity also matches through any ancestor."""

    entity: Id | None = Field(default=None, description="This entity and everything inside it.")
    group: Id | None = Field(default=None, description="Members of this group.")
    kind: VocabName | None = None
    tag: str | None = None

    @model_validator(mode="after")
    def _not_empty(self) -> Selector:
        if not (self.entity or self.group or self.kind or self.tag):
            raise ValueError("a selector needs at least one of entity, group, kind or tag")
        return self


class Allowance(AtlasModel):
    """Links a rule allows on purpose. Fields combine with AND; give at least one of
    ``relationship``, ``from`` and ``to``, and always ``why``."""

    relationship: Id | None = Field(default=None, description="This relationship, by its id.")
    from_: Selector | None = Field(
        default=None, alias="from", description="Links from something matching this..."
    )
    to: Selector | None = Field(default=None, description="...to something matching this.")
    why: NonEmptyStr = Field(description="Why the rule allows it. Budget: 240 characters.")
    evidence: list[SourceRef] = Field(
        default_factory=list, description="Where the exception is stated or shown."
    )

    @model_validator(mode="after")
    def _not_empty(self) -> Allowance:
        if not (self.relationship or self.from_ or self.to):
            raise ValueError("an exception needs at least one of relationship, from or to")
        return self


class Constraint(AtlasModel):
    id: Id
    text: NonEmptyStr = Field(description="The rule in one sentence. Budget: 160 characters.")
    forbid_from: Selector = Field(description="Nothing matching this...")
    forbid_to: Selector = Field(description="...may have a relationship to anything matching this.")
    kinds: list[VocabName] = Field(
        default_factory=list, description="Relationship kinds it covers. Empty means every kind."
    )
    except_: list[Allowance] = Field(
        default_factory=list,
        alias="except",
        description="Links the rule allows on purpose. `codeatlas health` does not report them.",
    )
    evidence: list[SourceRef] = Field(
        default_factory=list, description="Where the rule is written: a doc, a lint config."
    )
    notes: list[Note] = Field(default_factory=list)
