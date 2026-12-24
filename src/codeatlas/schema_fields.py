"""The record of which format version added what, and the rule it holds the models to.

``schema/<document>/v<minor>/fields.json`` lists every field and closed-list value of a
document's schema under the version that added it. ``codeatlas schema export`` keeps it, and
stops when a change to the models breaks a promise made to releases already out:

* a new optional field needs a version that has not shipped yet: raise the patch;
* anything an older release cannot leave out (a field gone, one now required, a new value in a
  closed list) needs a new minor.

A version is open while the package version it was opened under is still the current one, and
closes by itself when the package version moves on, which is when it shipped.
"""

from __future__ import annotations

import json
from typing import Any

from . import __version__

Record = dict[str, dict[str, Any]]


class FormatRuleBroken(Exception):
    """A change to the models needs a new format version. Says which number to raise."""


def schema_fields(schema: dict[str, Any]) -> set[str]:
    """Every fact about the schema that a reader depends on.

    ``Step.at`` is a field, ``Step.at!`` says it is required, and ``Story.kind=tour`` is one
    value of a closed list.
    """
    out: set[str] = set()
    models = {str(schema.get("title", "")).split()[-1].capitalize(): schema}
    models |= schema.get("$defs", {})
    for model, node in models.items():
        out |= {f"{model}={value}" for value in node.get("enum", [])}
        for name, prop in node.get("properties", {}).items():
            out.add(f"{model}.{name}")
            out |= {f"{model}.{name}={value}" for value in _closed_values(prop)}
        out |= {f"{model}.{name}!" for name in node.get("required", [])}
    return out


def _closed_values(node: Any) -> set[str]:
    found: set[str] = set()
    if isinstance(node, dict):
        found |= {str(v) for v in node.get("enum", [])}
        if "const" in node:
            found.add(str(node["const"]))
        for key in ("anyOf", "oneOf", "allOf", "items", "additionalProperties", "prefixItems"):
            found |= _closed_values(node.get(key))
    elif isinstance(node, list):
        for item in node:
            found |= _closed_values(item)
    return found


def _names(facts: set[str]) -> str:
    shown = sorted(facts)
    more = len(shown) - 6
    return ", ".join(shown[:6]) + (f" and {more} more" if more > 0 else "")


def _known_before(fact: str, known: set[str]) -> bool:
    """True if the thing a requirement or value belongs to was there already."""
    if fact.endswith("!"):
        return any(k.startswith(fact.rsplit(".", 1)[0] + ".") for k in known)
    return "=" in fact and fact.split("=", 1)[0] in known | {k.split("=", 1)[0] for k in known}


def update_record(
    record: Record, fields: set[str], version: str, *, package: str = __version__
) -> Record:
    """``record`` brought up to ``fields``, or :class:`FormatRuleBroken` if ``version`` cannot
    hold the change.
    """
    closed = {v: entry for v, entry in record.items() if entry["opened_at"] != package}
    known = {fact for entry in closed.values() for fact in entry["adds"]}
    minor, patch = version.rsplit(".", 1)
    major_text, minor_text = minor.split(".")
    next_minor = f"{major_text}.{int(minor_text) + 1}.0"
    new = fields - known
    must_know = (known - fields) | {fact for fact in new if _known_before(fact, known)}
    if must_know:
        raise FormatRuleBroken(
            f"Format {minor} is out, and a release that reads it cannot leave this change out: "
            f"{_names(must_know)}. Raise the format version to {next_minor}, or keep the field "
            f"optional and the list as it was."
        )
    if new and version in closed:
        raise FormatRuleBroken(
            f"Format {version} shipped in a release, so it cannot gain {_names(new)}. "
            f"Raise the format version to {minor}.{int(patch) + 1}."
        )
    if version in closed:
        return dict(record)
    opened = record.get(version, {}).get("opened_at", package)
    return {**closed, version: {"opened_at": opened, "adds": sorted(new)}}


def render_record(record: Record) -> str:
    return json.dumps(record, indent=1) + "\n"
