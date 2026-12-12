"""Sources: the roots of code an atlas describes."""

from __future__ import annotations

from typing import Literal

from pydantic import Field

from .common import AtlasModel, Id, NonEmptyStr, VocabName
from .team import Command, Link


class Source(AtlasModel):
    """One root of code, usually a repository.

    Absolute local paths never appear here. Tools take a local mapping at
    launch instead (``--root <id>=<path>``), which keeps atlases portable.
    """

    id: Id
    kind: Literal["git", "dir"] = "git"
    name: NonEmptyStr | None = None
    url: str | None = Field(default=None, description="Public home of the source, if any.")
    revision: str | None = Field(
        default=None, description="Commit that every line range in the atlas is pinned to."
    )
    url_template: str | None = Field(
        default=None,
        description="Link template using {url}, {revision}, {path}, {start} and {end}.",
    )
    ignore: list[str] = Field(
        default_factory=list,
        description="Globs left out of coverage: build output, dependencies, caches.",
    )
    depth: VocabName | None = Field(
        default=None, description="Deepest entity kind the explorer went to in this source."
    )
    commands: list[Command] = Field(
        default_factory=list, description="How to set up, build, test and run it."
    )
    needs: list[NonEmptyStr] = Field(
        default_factory=list, description="Tools it needs, with versions: `python>=3.11`."
    )
    links: list[Link] = Field(default_factory=list)
