"""Flows: behaviour you can step through."""

from __future__ import annotations

from pydantic import Field

from .common import AtlasModel, Id, NonEmptyStr, Note, SourceRef


class StateChange(AtlasModel):
    """The state a step leaves something in. Ties a flow to a lifecycle."""

    of: Id | None = Field(
        default=None,
        description="The entity whose state changes. Defaults to the entity the step is at.",
    )
    to: Id = Field(description="Id of a state in that entity's `lifecycle`.")


class Fork(AtlasModel):
    """Says a flow is the same journey as another one up to a step, then takes a different turn."""

    flow: Id = Field(description="The flow this one branches off.")
    after: int = Field(ge=1, description="The last step (from 1) the two flows share.")
    when: NonEmptyStr = Field(description="The condition for taking this branch. Budget: 120.")


class Rejoin(AtlasModel):
    """Where a branch comes back to the flow it left."""

    flow: Id = Field(description="The flow this one runs back into.")
    at: int = Field(ge=1, description="The step (from 1) of that flow where it carries on.")


class Step(AtlasModel):
    at: Id = Field(description="The entity this step happens in.")
    via: Id | None = Field(default=None, description="Id of the relationship the step arrives by.")
    caption: NonEmptyStr = Field(
        description="The one line shown during playback. Budget: 120 characters."
    )
    why: str | None = Field(
        default=None,
        description="Why the journey comes here next: the reason for this hop, shown while "
        "playback travels to the step ('to ask the daemon to start recording'). Budget: 120.",
    )
    condition: str | None = Field(
        default=None, description="When this step happens, if not always."
    )
    carries: str | None = Field(
        default=None,
        description="What moves in this step: 'the new to-do', 'a signed token'. Budget: 40.",
    )
    asks: str | None = Field(
        default=None,
        description="What this place is asked for, as the thing wanted: 'the product list', "
        "'the card charged'. Playback shows it as a question at the part. A step with neither "
        "`asks` nor `gives` only passes the work along and is played thin and fast. Budget: 40.",
    )
    gives: str | None = Field(
        default=None,
        description="What this place gives back or leaves done: 'every product', 'transaction "
        "id', 'saved for 60 minutes'. Playback shows it as the answer. Budget: 40.",
    )
    state: StateChange | None = Field(
        default=None, description="The lifecycle state this step leaves something in."
    )
    notes: list[Note] = Field(default_factory=list)
    evidence: list[SourceRef] = Field(default_factory=list)


class Flow(AtlasModel):
    """A named scenario: a trigger, then ordered steps across the structure."""

    id: Id
    name: NonEmptyStr
    trigger: NonEmptyStr = Field(description="What sets the flow off. The 'when'.")
    summary: str | None = None
    steps: list[Step] = Field(min_length=1)
    forks: Fork | None = Field(
        default=None, description="Set when this flow is a branch of another flow."
    )
    rejoins: Rejoin | None = Field(
        default=None, description="Set when this flow ends by running back into another."
    )
    tags: list[str] = Field(default_factory=list)
