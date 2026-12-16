"""What a team knows that the code does not say: homes, terms, lenses, decisions.

Each of these comes from one of three places, and says which:

* ``proposed``: a script or a model suggested it during a run.
* ``agreed``: a person wrote it in the team file (``.codeatlas/team.toml``).
* ``read``: it was read from a file the team already keeps, such as an ADR.

People write the team file. ``codeatlas`` reads it and the proposals beside it and
writes what it read into the atlas, so the viewer and every command answer from one
document. Fields marked "written by codeatlas" are worked out, never typed.
"""

from __future__ import annotations

from typing import Literal

from pydantic import Field

from .common import AtlasModel, Id, NonEmptyStr, VocabName
from .team import Link

#: Who stands behind a piece of team knowledge.
Status = Literal["proposed", "agreed", "read"]

#: How far along something is. Backstage uses the same three words.
Stage = Literal["experimental", "production", "deprecated"]


class HomeLimits(AtlasModel):
    max_kb: float | None = Field(default=None, gt=0, description="Largest allowed file, in KB.")


class HomeHealth(AtlasModel):
    """How well the files already there follow the home. Written by codeatlas."""

    files: int = Field(ge=0, description="Files in the home's folder with one of its formats.")
    follow: int = Field(ge=0, description="Of those, how many match the folder, name and limits.")
    outliers: list[str] = Field(
        default_factory=list, description="Paths that break it, at most 50, worst first."
    )
    why: dict[str, str] = Field(
        default_factory=dict, description="For each outlier: folder, name, format or size."
    )


class Home(AtlasModel):
    """Where one kind of thing lives, so anyone can put a new one in the right place.

    ``where`` and ``name`` are patterns: ``{word}`` stands for one folder or one part of a
    name, ``{nn}`` (any run of n's) for digits, and ``*`` and ``**`` work as in globs.
    """

    id: Id
    for_: NonEmptyStr = Field(
        alias="for", description="What lives here, in plain words: 'sound effect'. Budget: 40."
    )
    aliases: list[NonEmptyStr] = Field(
        default_factory=list, description="Other words people use for it: 'sfx', 'sound'."
    )
    source: Id | None = Field(default=None, description="The source the patterns are in.")
    where: NonEmptyStr = Field(description="Folder pattern, such as `assets/audio/sfx/{area}/`.")
    name: str | None = Field(
        default=None, description="File name pattern, such as `sfx_{area}_{thing}_{nn}.ogg`."
    )
    formats: list[NonEmptyStr] = Field(
        default_factory=list, description="File extensions without the dot: `ogg`, `wav`."
    )
    limits: HomeLimits | None = None
    summary: str | None = Field(
        default=None, description="Why it lives here, or what to watch for. Budget: 160."
    )
    example: str | None = Field(default=None, description="A file that follows it well.")
    template: str | None = Field(default=None, description="A file to copy to start a new one.")
    recipe: Id | None = Field(default=None, description="The guide that walks through adding one.")
    owner: Id | None = Field(default=None, description="The team to ask about it.")
    links: list[Link] = Field(default_factory=list)
    status: Status = "proposed"
    entity: Id | None = Field(
        default=None, description="Written by codeatlas: the deepest entity holding the folder."
    )
    health: HomeHealth | None = Field(default=None, description="Written by codeatlas.")


class Term(AtlasModel):
    """A word the team uses, what it means, and the parts of the map it points at."""

    term: NonEmptyStr = Field(description="The word as people say it. Budget: 40.")
    means: NonEmptyStr = Field(description="One sentence. Budget: 200.")
    aliases: list[NonEmptyStr] = Field(default_factory=list)
    maps: list[Id] = Field(default_factory=list, description="Entity or group ids it names.")
    status: Status = "proposed"


class LensLinks(AtlasModel):
    """Which relationship kinds a viewpoint draws at full strength and which it quiets.

    A viewpoint changes how strongly a link is drawn, never its pattern or route.
    """

    bright: list[VocabName] | None = Field(
        default=None, description="Kinds drawn at full strength."
    )
    dim: list[VocabName] | None = Field(default=None, description="Kinds drawn quieter.")


# Pack lenses folded into the seven question-led viewpoints in 0.5.0. An atlas lens that starts
# `from` one of these, a guide written `for` one, and a `role=` link still work through this map.
LENS_ALIASES: dict[str, str] = {
    "product": "newcomer",
    "support": "newcomer",
    "writer": "newcomer",
    "contributor": "programmer",
    "lead": "programmer",
    "artist": "designer",
}


class Lens(AtlasModel):
    """A viewpoint: one question asked of the same map.

    It carries its colour, emphasis, names and questions.

    Packs ship seven viewpoints. A team's lenses add to them or change them; ``from``
    starts a lens from another one, and only the fields given replace that lens's values.
    A viewpoint may change colour, which links are bright or quiet, which things are always
    named, layers, boundaries and the opening view; never a shape, a position, a size or a
    link's pattern, so switching viewpoint never moves anything.
    """

    id: Id
    name: str | None = Field(default=None, description="As shown in the picker. Budget: 40.")
    from_: Id | None = Field(default=None, alias="from", description="A lens to start from.")
    summary: str | None = Field(default=None, description="Who it is for. Budget: 120.")
    labels: Literal["code", "plain"] | None = Field(
        default=None, description="`plain` labels things by the glossary's terms where it can."
    )
    show: list[NonEmptyStr] | None = Field(default=None, description="Layers to switch on.")
    hide: list[NonEmptyStr] | None = Field(default=None, description="Layers to switch off.")
    colour: str | None = Field(default=None, description="The facet that colours the map.")
    height: str | None = Field(
        default=None,
        description=(
            "Ignored since 0.5.0: a viewpoint never changes sizes. Kept so older atlases load."
        ),
    )
    filter: str | None = Field(default=None, description="A filter in the viewer's grammar.")
    depth: int | None = Field(default=None, ge=0, description="How many levels to open.")
    links: LensLinks | None = Field(default=None, description="Link kinds drawn bright or quiet.")
    names: list[NonEmptyStr] | None = Field(
        default=None,
        description=(
            "Filters, in the viewer's grammar, for things always named; any one matching is enough."
        ),
    )
    bounds: list[VocabName] | None = Field(
        default=None, description="Group kinds whose boundaries are drawn, such as `process`."
    )
    empty: str | None = Field(
        default=None,
        description=(
            "Said when nothing in the map answers this viewpoint, "
            "such as 'This map has no datastores.'"
        ),
    )
    start: Id | None = Field(default=None, description="A guide to offer on first open.")
    questions: list[NonEmptyStr] | None = Field(
        default=None, description="One-click questions for this role, in the Ask grammar."
    )
    panels: list[VocabName] | None = Field(
        default=None, description="Panel sections to show first, in order."
    )


class Decision(AtlasModel):
    """An architecture decision record, pinned to the parts it shaped."""

    id: Id
    title: NonEmptyStr = Field(description="Budget: 120.")
    status: str | None = Field(
        default=None, description="As the record says: proposed, accepted, superseded..."
    )
    date: str | None = Field(default=None, description="ISO 8601 date, as the record says.")
    source: Id | None = None
    file: str | None = Field(default=None, description="The record's path in its source.")
    affects: list[Id] = Field(
        default_factory=list, description="Entity or group ids this decision shaped."
    )
    superseded_by: Id | None = None
    origin: Status = "read"
