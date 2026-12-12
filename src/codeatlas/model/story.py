"""Stories: what happens end to end, composed from flows.

A flow is one straight path through the code. A story is what someone lives
through: several flows in order, some repeated, some only sometimes, some at
the same time. It is a tree of beats, and the leaves point at flows.
"""

from __future__ import annotations

from typing import Annotated, Literal

from pydantic import Field

from .common import AtlasModel, Id, NonEmptyStr, Note


class BeatBase(AtlasModel):
    caption: str | None = Field(
        default=None,
        description="One line saying what this beat means in the story. Budget: 120 characters.",
    )
    notes: list[Note] = Field(default_factory=list)


class FlowBeat(BeatBase):
    """Play one flow from its first step to its last."""

    kind: Literal["flow"] = "flow"
    flow: Id = Field(description="Id of an entry in the atlas's `flows` list.")


class MomentBeat(BeatBase):
    """Something that happens outside the code: a person waits, plays, reads, decides."""

    kind: Literal["moment"] = "moment"
    caption: NonEmptyStr = Field(  # pyright: ignore[reportIncompatibleVariableOverride]
        description="What happens. Budget: 120 characters."
    )
    at: Id | None = Field(
        default=None, description="The entity it happens at or in front of, if any."
    )


class RepeatBeat(BeatBase):
    """The beats inside happen again and again."""

    kind: Literal["repeat"] = "repeat"
    label: NonEmptyStr = Field(description="What one pass is: 'once per game', 'every hour'.")
    times: int | None = Field(
        default=None,
        ge=1,
        description="A typical number of passes, for playback. Leave out when it is open-ended.",
    )
    beats: list[Beat] = Field(min_length=1)


class Branch(AtlasModel):
    when: NonEmptyStr = Field(description="The condition for taking this branch.")
    beats: list[Beat] = Field(
        default_factory=list, description="May be empty: 'otherwise nothing more happens'."
    )


class ChoiceBeat(BeatBase):
    """The story forks on a condition and rejoins. Exactly one branch is taken."""

    kind: Literal["choice"] = "choice"
    branches: list[Branch] = Field(min_length=2)


class Track(AtlasModel):
    label: str | None = Field(default=None, description="Who or what runs this track.")
    beats: list[Beat] = Field(min_length=1)


class TogetherBeat(BeatBase):
    """Several things happen at the same time. Every track runs."""

    kind: Literal["together"] = "together"
    tracks: list[Track] = Field(min_length=2)


Beat = Annotated[
    FlowBeat | MomentBeat | RepeatBeat | ChoiceBeat | TogetherBeat,
    Field(discriminator="kind"),
]


class Story(AtlasModel):
    """An end-to-end scenario: who does what, and every flow that sets off, in order."""

    id: Id
    name: NonEmptyStr
    actor: NonEmptyStr = Field(description="Who lives through it: 'a player', 'a developer'.")
    summary: str | None = None
    beats: list[Beat] = Field(min_length=1)
    tags: list[str] = Field(default_factory=list)


for _model in (RepeatBeat, Branch, ChoiceBeat, Track, TogetherBeat, Story):
    _model.model_rebuild()


def walk(beats: list[Beat], pointer: str):
    """Every beat under a list, depth first, with its JSON pointer."""
    for i, beat in enumerate(beats):
        here = f"{pointer}/{i}"
        yield here, beat
        if isinstance(beat, RepeatBeat):
            yield from walk(beat.beats, f"{here}/beats")
        elif isinstance(beat, ChoiceBeat):
            for j, branch in enumerate(beat.branches):
                yield from walk(branch.beats, f"{here}/branches/{j}/beats")
        elif isinstance(beat, TogetherBeat):
            for j, track in enumerate(beat.tracks):
                yield from walk(track.beats, f"{here}/tracks/{j}/beats")
