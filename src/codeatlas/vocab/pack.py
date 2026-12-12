"""Packs: folders of vocabulary definitions.

A pack is a directory holding ``pack.json``, an optional ``kinds.json`` and
``tags.json``, and any number of ``shapes/*.shape.json`` and ``lenses/*.lens.json``
files. The built-in vocabulary is the pack
named ``core`` and is loaded by this same code.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

from ..model.knowledge import Lens

ShapeCategory = Literal["node", "connector", "enclosure"]
ParamType = Literal["number", "integer", "color", "enum", "boolean", "string"]


class _Def(BaseModel):
    model_config = ConfigDict(extra="forbid")


class ParamDef(_Def):
    type: ParamType
    default: Any = None
    min: float | None = None
    max: float | None = None
    values: list[str] | None = None
    bindable: bool = False
    description: str | None = None


class ShapeDef(_Def):
    name: str
    category: ShapeCategory
    version: str = "0.1"
    meaning: str
    good_for: list[str] = Field(default_factory=list)
    fallback: str | None = None
    params: dict[str, ParamDef] = Field(default_factory=dict)


class KindDef(_Def):
    meaning: str
    tier: int | None = None
    default_shape: str | None = None
    default_params: dict[str, Any] = Field(default_factory=dict)


class AspectDef(_Def):
    meaning: str


class TagDef(_Def):
    meaning: str
    family: str | None = Field(
        default=None, description="Tags in one family form one facet, such as `sensitivity`."
    )
    rank: int | None = Field(
        default=None, description="Within a family, lower ranks win when a thing has several."
    )


class Pack(_Def):
    name: str
    version: str = "0.1"
    description: str | None = None
    theme_tokens: list[str] = Field(default_factory=list)
    common_params: dict[ShapeCategory, dict[str, ParamDef]] = Field(default_factory=dict)
    entity_kinds: dict[str, KindDef] = Field(default_factory=dict)
    relationship_kinds: dict[str, KindDef] = Field(default_factory=dict)
    group_kinds: dict[str, KindDef] = Field(default_factory=dict)
    aspects: dict[str, AspectDef] = Field(default_factory=dict)
    shapes: dict[str, ShapeDef] = Field(default_factory=dict)
    tags: dict[str, TagDef] = Field(default_factory=dict)
    lenses: dict[str, Lens] = Field(default_factory=dict)


class PackError(ValueError):
    """A pack folder could not be loaded."""


def _read_json(path: Path) -> Any:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise PackError(f"{path}: {exc}") from exc


def load_pack(directory: str | Path) -> Pack:
    """Load one pack from a directory."""
    root = Path(directory)
    manifest = root / "pack.json"
    if not manifest.is_file():
        raise PackError(f"{root}: no pack.json found")
    data: dict[str, Any] = dict(_read_json(manifest))
    kinds = root / "kinds.json"
    if kinds.is_file():
        data.update(_read_json(kinds))
    shapes: dict[str, Any] = {}
    for shape_file in sorted((root / "shapes").glob("*.shape.json")):
        shape = _read_json(shape_file)
        shapes[shape.get("name", shape_file.name)] = shape
    data["shapes"] = shapes
    tags = root / "tags.json"
    if tags.is_file():
        data.update(_read_json(tags))
    lenses: dict[str, Any] = {}
    for lens_file in sorted((root / "lenses").glob("*.lens.json")):
        lens = _read_json(lens_file)
        lenses[lens.get("id", lens_file.name)] = lens
    data["lenses"] = lenses
    try:
        return Pack.model_validate(data)
    except ValueError as exc:
        raise PackError(f"{root}: {exc}") from exc
