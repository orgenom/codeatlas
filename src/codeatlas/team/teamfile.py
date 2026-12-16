"""The team file: what people decide, kept in the repository it describes.

``.codeatlas/team.toml`` sits in a source's root and is reviewed in pull
requests like code. CodeAtlas reads it and never writes it; the skill writes
proposals to ``team.proposed.toml`` beside it instead.

::

    [[team]]                 id, name, summary, contact, handles, links
    [[owner]]                path | entity | group | tag, and team or teams
    [[link]]                 on (an entity or group id) or path, and kind, url, label
    [[command]]              does, cmd, cwd, note
    [[home]]                 id, for, aliases, where, name, formats, limits, example...
    [[term]]                 term, means, aliases, maps
    [[lens]]                 id, from, name, labels, show, hide, colour, filter, questions...
    [[guide]]                id, kind (tour | recipe), name, for, beats
    [[decision]]             id, affects (pins an ADR to the parts it shaped), or a whole record
    [[entity]]               id, stage, tags: facts a person confirms about one entity
    needs = ["python>=3.11"]   (put plain keys first: in TOML a key after a [[table]]
                                belongs to that table)

CODEOWNERS is read first. The team file fills the gaps it leaves. In the team file
everything is ``agreed`` unless it says otherwise; in the proposed file, ``proposed``.
"""

from __future__ import annotations

import tomllib
from pathlib import Path
from typing import Any

from pydantic import Field, ValidationError, model_validator

from ..model.common import AtlasModel, Id, NonEmptyStr
from ..model.knowledge import Home, Lens, Stage, Status, Term
from ..model.story import Guide
from ..model.team import Command, Link, Team

#: Where the file lives, relative to a source root.
PATH = ".codeatlas/team.toml"
PROPOSED = ".codeatlas/team.proposed.toml"


def is_proposed(name: str) -> bool:
    """Proposals live in `team.proposed.toml`, or `<source>.proposed.toml` in a work folder."""
    return name.endswith(".proposed.toml")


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


class DecisionEntry(AtlasModel):
    """Pins a decision record to the parts it shaped, or adds one that has no file."""

    id: Id
    affects: list[Id] = Field(default_factory=list)
    title: str | None = None
    status: str | None = None
    date: str | None = None
    file: str | None = None


class EntityEntry(AtlasModel):
    """Facts a person confirms about one entity. Sensitivity tags belong here."""

    id: Id
    stage: Stage | None = None
    tags: list[NonEmptyStr] = Field(default_factory=list)


class TeamFile(AtlasModel):
    version: int = 1
    team: list[Team] = Field(default_factory=list)
    owner: list[OwnerEntry] = Field(default_factory=list)
    link: list[LinkEntry] = Field(default_factory=list)
    command: list[Command] = Field(default_factory=list)
    needs: list[NonEmptyStr] = Field(default_factory=list)
    home: list[Home] = Field(default_factory=list)
    term: list[Term] = Field(default_factory=list)
    lens: list[Lens] = Field(default_factory=list)
    guide: list[Guide] = Field(default_factory=list)
    decision: list[DecisionEntry] = Field(default_factory=list)
    entity: list[EntityEntry] = Field(default_factory=list)

    def default_status(self, status: Status) -> TeamFile:
        """Mark everything that did not say otherwise as agreed or proposed."""
        for item in (*self.home, *self.term, *self.guide):
            if "status" not in item.model_fields_set:
                item.status = status
        return self


class TeamFileError(Exception):
    pass


def parse(
    text: str,
    name: str = PATH,
    roots: dict[str, Path] | None = None,
    renames: dict[str, str] | None = None,
) -> TeamFile:
    """Read a team file.

    With ``roots``, a guide's ``show = { ..., find = "..." }`` is cited by quote. With
    ``renames`` (old id to new), every value that is exactly an old id is read as the new
    one: proposals written before ``assemble`` settled the ids still land.
    """
    try:
        data = tomllib.loads(text)
    except tomllib.TOMLDecodeError as exc:
        raise TeamFileError(f"{name}: not valid TOML: {exc}") from exc
    if renames:
        data = _renamed(data, renames)
    _quotes(data, roots or {}, name)
    try:
        found = TeamFile.model_validate(data)
        return found.default_status("proposed" if is_proposed(name) else "agreed")
    except ValidationError as exc:
        lines = [
            f"{name}: {'.'.join(str(p) for p in err['loc']) or '(top)'}: {err['msg']}"
            for err in exc.errors()
        ]
        raise TeamFileError("\n".join(lines)) from exc


def _renamed(value: Any, renames: dict[str, str]) -> Any:
    if isinstance(value, str):
        return renames.get(value, value)
    if isinstance(value, list):
        return [_renamed(v, renames) for v in value]
    if isinstance(value, dict):
        return {k: _renamed(v, renames) for k, v in value.items()}
    return value


def _quotes(data: dict[str, Any], roots: dict[str, Path], name: str) -> None:
    """Cite ``find = "..."`` refs by quote where the source's folder is known.

    Where it is not (``team diff``, or a source with no local folder), the phrase is kept
    as ``x-find`` so the file still reads, and written back as ``find`` when shown.
    """
    from ..explore.cite import KEYS, _refs, resolve_quotes

    for _, ref in _refs(data):
        if str(ref.get("source")) not in roots:
            for key in KEYS:
                if key in ref:
                    ref[f"x-{key}"] = ref.pop(key)
    problems = resolve_quotes(data, roots)
    if problems:
        raise TeamFileError("\n".join(f"{name}: {p}" for p in problems))


def read(root: Path, name: str = PATH, roots: dict[str, Path] | None = None) -> TeamFile | None:
    return read_file(root / name, name, roots)


def read_file(
    path: Path,
    label: str | None = None,
    roots: dict[str, Path] | None = None,
    renames: dict[str, str] | None = None,
) -> TeamFile | None:
    """A team file at any path. ``label`` names it in messages and decides agreed or proposed."""
    if not path.is_file():
        return None
    return parse(path.read_text(encoding="utf-8"), label or path.name, roots, renames)
