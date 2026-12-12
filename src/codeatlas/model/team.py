"""Teams, ownership, links and run commands: what a shared team map adds.

Ownership is never typed into the atlas by hand. ``codeatlas`` reads the
repository's CODEOWNERS and the team file (``.codeatlas/team.toml``), keeps the
rules it read in ``owner_rules`` so every answer can say where it came from, and
writes the result onto each entity as ``owners``.
"""

from __future__ import annotations

from typing import Literal

from pydantic import Field, model_validator

from .common import AtlasModel, Id, NonEmptyStr, VocabName

#: Where an ownership fact came from, strongest first.
OwnerOrigin = Literal["codeowners", "team-file", "proposed"]


class Link(AtlasModel):
    """A way out of the map: docs, a design file, a runbook, a dashboard, a board, a chat."""

    kind: VocabName = Field(
        description="docs, design, runbook, dashboard, board, chat, repo, or a pack's own kind."
    )
    url: NonEmptyStr
    label: str | None = Field(default=None, description="Budget: 40 characters.")


class Team(AtlasModel):
    """A group of people who look after part of the code. Never one person's metrics."""

    id: Id
    name: NonEmptyStr = Field(description="Budget: 40 characters.")
    summary: str | None = Field(default=None, description="Budget: 160 characters.")
    contact: str | None = Field(
        default=None,
        description="Where to ask: a chat channel, a mailing list, an on-call alias. Shown on "
        "every answer that names this team.",
    )
    handles: list[NonEmptyStr] = Field(
        default_factory=list,
        description="CODEOWNERS owners this team stands for, such as `@org/audio`.",
    )
    links: list[Link] = Field(default_factory=list)


class OwnerRule(AtlasModel):
    """One rule that was read: a CODEOWNERS line or a team file entry.

    A rule picks files with ``path`` (CODEOWNERS pattern rules) or picks entities with
    ``entity``, ``group`` or ``tag``. An empty ``teams`` list means "nobody", as a CODEOWNERS
    line with no owners does.
    """

    origin: OwnerOrigin
    source: Id | None = Field(default=None, description="The source whose files `path` matches.")
    path: str | None = Field(default=None, description="A CODEOWNERS-style pattern.")
    entity: Id | None = Field(default=None, description="This entity and everything inside it.")
    group: Id | None = None
    tag: str | None = None
    teams: list[Id] = Field(default_factory=list)
    file: str | None = Field(default=None, description="The file the rule was read from.")
    line: int | None = Field(default=None, ge=1)

    @model_validator(mode="after")
    def _picks_something(self) -> OwnerRule:
        if not (self.path or self.entity or self.group or self.tag):
            raise ValueError("an owner rule needs one of path, entity, group or tag")
        if self.path and not self.source:
            raise ValueError("an owner rule with a path needs the source it belongs to")
        return self


class Ownership(AtlasModel):
    """Which team looks after an entity, and how much of it."""

    team: Id
    share: float = Field(
        gt=0, le=1, description="Fraction of the entity's files this team owns. 1 for all of it."
    )
    origin: OwnerOrigin


class Command(AtlasModel):
    """One command a person runs to work on a source: the run-it card."""

    does: VocabName = Field(description="setup, build, test, run, lint, deploy or another verb.")
    cmd: NonEmptyStr = Field(description="Exactly what to type.")
    cwd: str | None = Field(
        default=None, description="Folder to run it in, relative to the source root."
    )
    # The title keeps generated types from calling this `Note`, which is the note object's name.
    note: str | None = Field(
        default=None, title="Command note", description="Budget: 120 characters."
    )
