"""Format versions of a document, and reading a file from a newer release.

Every document CodeAtlas defines (the atlas, the overlay beside it) names its format as
``MAJOR.MINOR.PATCH``, and the number says what an older release may do with it:

* A **patch** only adds what a reader can do without: an optional field, a word in the
  vocabulary. An older release opens the file, leaves out what it does not know, and says so.
* A **minor** or **major** changes what a reader has to know. An older release refuses it.

So an unknown field is a mistake in a file of a format this release knows, and news in a file
of a later patch. :class:`VersionedModel` tells the two apart, for every caller of
``model_validate``.
"""

from __future__ import annotations

import re
from collections import Counter
from typing import Any, ClassVar

from pydantic import ModelWrapValidatorHandler, PrivateAttr, model_validator

from .common import LEFT_OUT, AtlasModel


def version_key(version: str) -> tuple[int, int, int] | None:
    """``"0.2.1"`` as numbers, or None if it is not a version."""
    match = re.fullmatch(r"(\d+)\.(\d+)\.(\d+)", version)
    return (int(match[1]), int(match[2]), int(match[3])) if match else None


def is_later_patch(version: object, ours: str) -> bool:
    """True if ``version`` is a later patch of the same minor as ``ours``."""
    theirs, mine = version_key(str(version)), version_key(ours)
    return theirs is not None and mine is not None and theirs[:2] == mine[:2] and theirs > mine


class VersionedModel(AtlasModel):
    """A whole document, with the field that names its format and the format this release writes."""

    version_field: ClassVar[str]
    current_version: ClassVar[str]

    #: What a later patch added and this release does not know: ``Step.asks`` and how often.
    _left_out: Counter[str] = PrivateAttr(default_factory=Counter)

    @property
    def left_out(self) -> Counter[str]:
        return self._left_out

    @model_validator(mode="wrap")
    @classmethod
    def _read_later_patch(cls, data: Any, handler: ModelWrapValidatorHandler[Any]) -> Any:
        version = data.get(cls.version_field) if isinstance(data, dict) else None
        if not is_later_patch(version, cls.current_version):
            return handler(data)
        found: Counter[str] = Counter()
        token = LEFT_OUT.set(found)
        try:
            document = handler(data)
        finally:
            LEFT_OUT.reset(token)
        document._left_out = found
        return document


def describe_left_out(left_out: Counter[str]) -> str:
    """```asks` (Step, 12 times), `gives` (Step, 3 times)`` for a message."""
    parts = []
    for name, count in sorted(left_out.items()):
        model, _, field = name.partition(".")
        parts.append(f"`{field}` ({model}, {count} time{'' if count == 1 else 's'})")
    return ", ".join(parts)
