"""Building blocks shared by every part of the atlas model."""

from __future__ import annotations

from collections import Counter
from contextvars import ContextVar
from typing import Annotated, Any

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

ID_PATTERN = r"^[a-z0-9][a-z0-9._/-]*$"

#: A stable, path-like slug. Unique within its list in one atlas file.
Id = Annotated[str, StringConstraints(pattern=ID_PATTERN, min_length=1, max_length=200)]

#: A name from a vocabulary (a kind, a shape, an aspect). Pack names are prefixed: ``pack:name``.
VocabName = Annotated[
    str, StringConstraints(pattern=r"^([a-z0-9][a-z0-9_-]*:)?[a-z][a-z0-9_-]*$", max_length=80)
]

NonEmptyStr = Annotated[str, StringConstraints(min_length=1)]


#: Set while reading a file from a later patch of the format (see :mod:`.formats`): unknown
#: fields are counted here and left out, instead of being an error.
LEFT_OUT: ContextVar[Counter[str] | None] = ContextVar("left_out", default=None)


def _allow_x_keys(schema: dict[str, Any]) -> None:
    """Describe the ``x-`` extension rule in the exported JSON Schema."""
    schema["additionalProperties"] = False
    schema["patternProperties"] = {"^x-": {}}


class AtlasModel(BaseModel):
    """Base for every atlas object.

    Objects are closed, so a misspelt field is an error and not silently ignored.
    Only a file from a later patch of the format may hold fields this release does
    not know: they are left out and counted (:mod:`codeatlas.model.formats`).
    The one open door is any key that starts with ``x-``, which third parties may
    add anywhere and which readers must ignore.
    """

    model_config = ConfigDict(
        extra="allow",
        populate_by_name=True,
        json_schema_extra=_allow_x_keys,
    )

    @model_validator(mode="after")
    def _only_x_extras(self) -> AtlasModel:
        unknown = sorted(k for k in (self.model_extra or {}) if not k.startswith("x-"))
        later = LEFT_OUT.get()
        if unknown and later is not None and self.model_extra is not None:
            for name in unknown:
                del self.model_extra[name]
                later[f"{type(self).__name__}.{name}"] += 1
        elif unknown:
            raise ValueError(
                f"unknown field(s): {', '.join(unknown)}. Extension fields must start with 'x-'."
            )
        return self


class SourceRef(AtlasModel):
    """A pointer back into the code: the evidence for a claim."""

    source: Id = Field(description="Id of an entry in the atlas's `sources` list.")
    path: NonEmptyStr = Field(
        description="POSIX path relative to the source root. A file, a directory or a glob."
    )
    lines: tuple[int, int] | None = Field(
        default=None, description="Inclusive 1-based line range. Only valid for a single file."
    )
    note: str | None = Field(default=None, description="What this reference shows.")


class Note(AtlasModel):
    """One short, typed explanation attached to one thing in the scene."""

    aspect: VocabName = Field(description="What the note answers: why, how, when, rule, risk...")
    text: NonEmptyStr = Field(description="One statement. Budget: 240 characters.")
    evidence: list[SourceRef] = Field(
        default_factory=list,
        description="Where this was read. A note without evidence counts as inferred.",
    )
