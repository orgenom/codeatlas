"""Exporting the JSON Schemas from the pydantic models.

The models are the source of truth. The exported files are committed so that
non-Python tools, such as the viewer, have a contract to read, and a test fails
when a committed copy is stale.

Each document the package defines (the atlas, and the overlay beside it) is one
entry in :data:`DOCUMENTS`, exported the same way to
``schema/<name>/v<minor>/<name>.schema.json``, with ``fields.json`` beside it: the record of
which version added what (:mod:`codeatlas.schema_fields`).
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from pydantic import BaseModel

from . import ATLAS_VERSION
from .model import Atlas
from .model.overlay import OVERLAY_VERSION, Overlay
from .schema_fields import Record, render_record, schema_fields, update_record

SCHEMA_ID = "https://codeatlas.dev/schema/{name}/v{minor}/{name}.schema.json"


@dataclass(frozen=True)
class Document:
    """A JSON document the package defines, and the model that is its source of truth."""

    model: type[BaseModel]
    title: str
    version: str


DOCUMENTS: dict[str, Document] = {
    "atlas": Document(Atlas, "CodeAtlas atlas", ATLAS_VERSION),
    "overlay": Document(Overlay, "CodeAtlas overlay", OVERLAY_VERSION),
}


def schema_minor(name: str = "atlas") -> str:
    major, minor, _ = DOCUMENTS[name].version.split(".")
    return f"{major}.{minor}"


def schema_id(name: str = "atlas") -> str:
    """The ``$id`` of a document's current schema, which a file names in ``$schema``."""
    return SCHEMA_ID.format(name=name, minor=schema_minor(name))


def build_schema(name: str = "atlas") -> dict[str, Any]:
    document = DOCUMENTS[name]
    schema = document.model.model_json_schema(by_alias=True)
    return {
        "$schema": "https://json-schema.org/draft/2020-12/schema",
        "$id": schema_id(name),
        "title": document.title,
        "version": document.version,
        **{k: v for k, v in schema.items() if k != "title"},
    }


def render_schema(name: str = "atlas") -> str:
    return json.dumps(build_schema(name), indent=2, sort_keys=False) + "\n"


def default_path(repo_root: Path, name: str = "atlas") -> Path:
    return repo_root / "schema" / name / f"v{schema_minor(name)}" / f"{name}.schema.json"


def fields_path(repo_root: Path, name: str = "atlas") -> Path:
    return default_path(repo_root, name).with_name("fields.json")


def render_fields(repo_root: Path, name: str = "atlas") -> str:
    """The record beside the schema, brought up to date. Raises ``FormatRuleBroken``."""
    path = fields_path(repo_root, name)
    record: Record = json.loads(path.read_text(encoding="utf-8")) if path.is_file() else {}
    fields = schema_fields(build_schema(name))
    return render_record(update_record(record, fields, DOCUMENTS[name].version))
