"""What the proposed file suggests that the team file does not say yet.

``codeatlas team diff <source root>`` prints each new or different proposal as TOML a
person can paste into ``team.toml``. Nothing is written: agreeing is a person's act,
made in a pull request like any other change to the repository.
"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Any

from . import teamfile
from .tomlout import table

#: The key that says two entries talk about the same thing, per section.
KEYS: dict[str, tuple[str, ...]] = {
    "team": ("id",),
    "owner": ("path", "entity", "group", "tag"),
    "link": ("url",),
    "command": ("does",),
    "home": ("id",),
    "term": ("term",),
    "lens": ("id",),
    "guide": ("id",),
    "decision": ("id",),
    "entity": ("id",),
}


@dataclass
class Change:
    section: str
    state: str  # "new" or "differs"
    item: dict[str, Any]

    def toml(self) -> str:
        note = "# new" if self.state == "new" else "# differs from what team.toml says"
        return f"{note}\n{table(self.section, self.item)}"


def _clean(value: Any) -> Any:
    if isinstance(value, dict):
        return {k: _clean(v) for k, v in value.items() if v not in ([], {}, None)}
    if isinstance(value, list):
        return [_clean(v) for v in value]
    return value


def _dump(model: Any) -> dict[str, Any]:
    data = _clean(model.model_dump(exclude_none=True, by_alias=True))
    data.pop("status", None)
    if data.get("team") and data.get("teams") == [data["team"]]:
        data.pop("teams")  # an owner entry fills `teams` from `team`
    return data


def _key(section: str, item: dict[str, Any]) -> tuple[Any, ...]:
    values = tuple(item.get(k) for k in KEYS[section])
    return tuple(v.lower() if isinstance(v, str) and section == "term" else v for v in values)


def compare(agreed: teamfile.TeamFile | None, proposed: teamfile.TeamFile) -> list[Change]:
    changes: list[Change] = []
    for section in KEYS:
        have = (
            {_key(section, _dump(x)): _dump(x) for x in getattr(agreed, section, [])}
            if agreed
            else {}
        )
        for entry in getattr(proposed, section):
            item = _dump(entry)
            known = have.get(_key(section, item))
            if known is None:
                changes.append(Change(section, "new", item))
            elif any(known.get(k) != v for k, v in item.items()):
                changes.append(Change(section, "differs", item))
    if proposed.needs and agreed is not None:
        extra = [n for n in proposed.needs if n not in agreed.needs]
        if extra:
            changes.insert(0, Change("needs", "new", {"needs": extra}))
    return changes


def diff(root: Path, proposed_file: Path | None = None) -> tuple[list[Change], str | None]:
    """Changes the proposed file holds for one source root, or a reason there are none.

    Proposals are read from ``proposed_file`` (a work folder's) when given, else from
    ``.codeatlas/team.proposed.toml`` in the root.
    """
    where = proposed_file or root / teamfile.PROPOSED
    try:
        proposed = teamfile.read_file(where, where.name)
        agreed = teamfile.read(root, teamfile.PATH)
    except teamfile.TeamFileError as exc:
        return [], str(exc)
    if proposed is None:
        return [], f"{where} does not exist. The Team phase of the skill writes it."
    return compare(agreed, proposed), None


def render(changes: list[Change]) -> str:
    parts = []
    for change in changes:
        if change.section == "needs":
            listed = ", ".join(f'"{n}"' for n in change.item["needs"])
            parts.append(
                f"# new: add these to `needs` at the top of team.toml\n# needs = [{listed}]"
            )
        else:
            parts.append(change.toml())
    return "\n\n".join(parts)
