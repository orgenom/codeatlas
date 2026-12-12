"""Lifecycles: the states one thing moves through, and what moves it.

Flows say what the code does. A lifecycle says what can happen to a thing the
code looks after: an order, a job, a connection. It hangs on the entity that
owns that thing, and flow steps can name the state they leave it in.
"""

from __future__ import annotations

from pydantic import Field

from .common import AtlasModel, Id, NonEmptyStr, Note, SourceRef


class State(AtlasModel):
    id: Id = Field(description="Unique within this lifecycle.")
    name: NonEmptyStr = Field(description="The label. Budget: 40 characters.")
    summary: str | None = Field(default=None, description="What being in this state means.")
    initial: bool = Field(default=False, description="Where the thing starts.")
    final: bool = Field(default=False, description="Nothing leaves this state.")
    notes: list[Note] = Field(default_factory=list)


class Transition(AtlasModel):
    from_: Id = Field(alias="from")
    to: Id
    trigger: NonEmptyStr = Field(description="What causes the move. Budget: 120 characters.")
    guard: str | None = Field(default=None, description="A condition that must also hold.")
    notes: list[Note] = Field(default_factory=list)
    evidence: list[SourceRef] = Field(default_factory=list)


class Lifecycle(AtlasModel):
    """A small state machine for the thing an entity looks after."""

    of: NonEmptyStr = Field(description="What has these states: 'an order', 'a connection'.")
    states: list[State] = Field(min_length=2)
    transitions: list[Transition] = Field(default_factory=list)
