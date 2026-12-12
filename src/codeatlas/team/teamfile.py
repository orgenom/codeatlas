"""The team file: what people decide, kept in the repository it describes.

``.codeatlas/team.toml`` sits in a source's root and is reviewed in pull
requests like code. CodeAtlas reads it and never writes it; the skill writes
proposals to ``team.proposed.toml`` beside it instead.

::

    [[team]]                 id, name, summary, contact, handles, links
    [[owner]]                path | entity | group | tag, and team or teams
    [[link]]                 on (an entity or group id) or path, and kind, url, label
    [[command]]              does, cmd, cwd, note
    needs = ["python>=3.11"]   (put plain keys first: in TOML a key after a [[table]]
                                belongs to that table)

CODEOWNERS is read first. The team file fills the gaps it leaves.
"""

from __future__ import annotations

import tomllib
from pathlib import Path

from pydantic import Field, ValidationError, model_validator

from ..model.common import AtlasModel, Id, NonEmptyStr
from ..model.team import Command, Link, Team

#: Where the file lives, relative to a source root.
PATH = ".codeatlas/team.toml"
PROPOSED = ".codeatlas/team.proposed.toml"


class OwnerEntry(AtlasModel):
    path: str | None = Field(default=None, description="A CODEOWNERS-style pattern.")
    entity: Id | None = None
    group: Id | None = None
    tag: str | None = None
    team: Id | None = None
    teams: list[Id] = Field(default_factory=list)

    @model_validator(mode="after")
    def _check(self) -> OwnerEntry:
        if not (self.path or self.entity or self.group or self.tag):
            raise ValueError("an owner entry needs one of path, entity, group or tag")
        if self.team:
            self.teams = [self.team, *[t for t in self.teams if t != self.team]]
        return self


class LinkEntry(Link):
    on: Id | None = Field(default=None, description="The entity or group the link belongs to.")
    path: str | None = Field(
        default=None, description="Or a path: the deepest entity covering it gets the link."
    )

    @model_validator(mode="after")
    def _placed(self) -> LinkEntry:
        if not (self.on or self.path):
            raise ValueError("a link needs `on` (an entity or group id) or `path`")
        return self


class TeamFile(AtlasModel):
    version: int = 1
    team: list[Team] = Field(default_factory=list)
    owner: list[OwnerEntry] = Field(default_factory=list)
    link: list[LinkEntry] = Field(default_factory=list)
    command: list[Command] = Field(default_factory=list)
    needs: list[NonEmptyStr] = Field(default_factory=list)


class TeamFileError(Exception):
    pass


def parse(text: str, name: str = PATH) -> TeamFile:
    try:
        data = tomllib.loads(text)
    except tomllib.TOMLDecodeError as exc:
        raise TeamFileError(f"{name}: not valid TOML: {exc}") from exc
    try:
        return TeamFile.model_validate(data)
    except ValidationError as exc:
        lines = [
            f"{name}: {'.'.join(str(p) for p in err['loc']) or '(top)'}: {err['msg']}"
            for err in exc.errors()
        ]
        raise TeamFileError("\n".join(lines)) from exc


def read(root: Path, name: str = PATH) -> TeamFile | None:
    path = root / name
    if not path.is_file():
        return None
    return parse(path.read_text(encoding="utf-8"), name)
