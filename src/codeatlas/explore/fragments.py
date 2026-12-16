"""Fragments: small pieces of an atlas, and the rules for merging them.

A fragment is a JSON object holding any subset of an atlas's sections. An
agent writes many small ones (one per repository and concern) because small
files are easier to get right, can be written in parallel, and let one
repository be redone alone.

Merge rules, applied in file-name order:

- Things with an identity are merged by it: sources, entities, groups, flows
  and stories by ``id``. A relationship by its ``id``, or by (kind, from, to) when
  it has none.
- When the same thing appears twice, its fields are combined. Lists are
  joined without duplicates, objects are merged key by key, and a plain value
  must be the same in both. A different value is a clash, reported with both
  files, never silently resolved.
- A flow's ``steps`` are ordered, so they are never joined. Two fragments
  giving the same flow different steps is a clash. The same holds for a
  story's ``beats``.
- ``styles`` are appended in order. ``meta``, ``layout``, ``theme`` and
  ``metric_defs`` are merged as objects.

This is why a later phase can add notes to an entity an earlier phase made:
it writes a fragment holding just ``{"id": ..., "notes": [...]}``.
"""

from __future__ import annotations

import json
from collections.abc import Callable, Hashable
from dataclasses import dataclass
from pathlib import Path
from typing import Any

#: Sections that are lists of identified things, with how each is keyed.
KEYED: dict[str, Callable[[dict[str, Any]], Hashable]] = {
    "sources": lambda x: x.get("id"),
    "entities": lambda x: x.get("id"),
    "groups": lambda x: x.get("id"),
    "flows": lambda x: x.get("id"),
    "stories": lambda x: x.get("id"),
    "constraints": lambda x: x.get("id"),
    "teams": lambda x: x.get("id"),
    "relationships": lambda x: (
        x["id"] if x.get("id") else (x.get("kind"), x.get("from"), x.get("to"))
    ),
}
APPENDED = ("styles", "extensions", "owner_rules")
OBJECTS = ("meta", "layout", "theme", "metric_defs")
SECTIONS = (*KEYED, *APPENDED, *OBJECTS)
#: List fields that keep their order and so cannot be joined.
ORDERED = {"steps", "beats", "branches", "tracks"}


@dataclass(frozen=True)
class Clash:
    """Two fragments that disagree about one value."""

    where: str
    first: str
    second: str
    detail: str

    def format(self) -> str:
        return f"{self.where}: {self.detail}\n    first in {self.first}\n    again in {self.second}"


def _canon(value: Any) -> str:
    return json.dumps(value, sort_keys=True)


def _setter(where: str, setters: dict[str, str], default: str) -> str:
    """The fragment that wrote the value at a path: the nearest recorded one above it."""
    while where:
        if where in setters:
            return setters[where]
        where = where.rpartition("/")[0]
    return default


#: Fragments a tool wrote as a proposal (``codeatlas scaffold``): their plain values
#: give way to a later fragment's instead of clashing.
PROPOSAL_SUFFIXES = (".scaffold.json",)


def is_proposal(fragment_name: str) -> bool:
    return fragment_name.endswith(PROPOSAL_SUFFIXES)


def _merge_value(
    old: Any,
    new: Any,
    where: str,
    origin: tuple[str, str],
    clashes: list[Clash],
    field: str,
    setters: dict[str, str],
) -> Any:
    if isinstance(old, dict) and isinstance(new, dict):
        out = dict(old)
        for key, value in new.items():
            if key in out:
                out[key] = _merge_value(
                    out[key], value, f"{where}/{key}", origin, clashes, key, setters
                )
            else:
                out[key] = value
                # A later fragment may add a field; a clash on it is with that fragment,
                # not with the one that first wrote the item.
                setters[f"{where}/{key}"] = origin[1]
        return out
    if isinstance(old, list) and isinstance(new, list) and field not in ORDERED:
        seen = {_canon(v) for v in old}
        return old + [v for v in new if _canon(v) not in seen]
    if _canon(old) != _canon(new):
        first = _setter(where, setters, origin[0])
        if is_proposal(first) and not is_proposal(origin[1]):
            # The scaffold proposes; a fragment the model wrote may overrule any plain
            # value (a region's name, a part's kind or parent). The scaffold gate lists
            # what changed and whether a note says why.
            setters[where] = origin[1]
            return new
        clashes.append(
            Clash(where, first, origin[1], f"{_canon(old)[:80]} is not {_canon(new)[:80]}")
        )
    return old


def merge_fragments(
    fragments: list[tuple[str, dict[str, Any]]],
) -> tuple[dict[str, Any], list[Clash]]:
    """Merge named fragments into one document. Returns it with any clashes."""
    out: dict[str, Any] = {}
    clashes: list[Clash] = []
    index: dict[str, dict[Hashable, int]] = {name: {} for name in KEYED}
    owner: dict[tuple[str, Hashable], str] = {}
    object_owner: dict[str, str] = {}
    setters: dict[str, str] = {}

    for name, fragment in fragments:
        unknown = sorted(k for k in fragment if k not in SECTIONS and not k.startswith(("x-", "$")))
        if unknown:
            clashes.append(Clash(f"/{unknown[0]}", name, name, "not a section of an atlas"))
        for section, key_of in KEYED.items():
            items = out.setdefault(section, []) if section in fragment else None
            for item in fragment.get(section, []):
                assert items is not None
                key = key_of(item)
                at = index[section].get(key)
                if key is None or at is None:
                    index[section][key] = len(items)
                    owner[(section, key)] = name
                    items.append(item)
                else:
                    label = ">".join(map(str, key)) if isinstance(key, tuple) else str(key)
                    where = f"/{section}/{label}"
                    origin = (owner[(section, key)], name)
                    items[at] = _merge_value(
                        items[at], item, where, origin, clashes, section, setters
                    )
        for section in APPENDED:
            if section in fragment:
                seen = {_canon(v) for v in out.setdefault(section, [])}
                out[section] += [v for v in fragment[section] if _canon(v) not in seen]
        for section in OBJECTS:
            if section in fragment:
                origin = (object_owner.setdefault(section, name), name)
                out[section] = _merge_value(
                    out.get(section, {}),
                    fragment[section],
                    f"/{section}",
                    origin,
                    clashes,
                    section,
                    setters,
                )
    return out, clashes


def read_fragments(files: list[Path]) -> tuple[list[tuple[str, dict[str, Any]]], list[str]]:
    """Read fragment files. Returns them with a message for each unreadable one."""
    fragments: list[tuple[str, dict[str, Any]]] = []
    problems: list[str] = []
    for file in files:
        try:
            data = json.loads(file.read_text(encoding="utf-8"))
        except json.JSONDecodeError as exc:
            problems.append(f"{file.name}: not valid JSON, {exc.msg} at line {exc.lineno}")
            continue
        if not isinstance(data, dict):
            problems.append(f"{file.name}: a fragment is a JSON object")
            continue
        fragments.append((file.name, data))
    return fragments, problems
