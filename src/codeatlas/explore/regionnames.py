"""Region names are the person's call, not the model's.

``codeatlas scaffold`` groups the working parts into regions by their links and gives
each a placeholder name made by rule (``Zone 3 (around cart)``). Two runs of a model
named the same region three different ways, so the model no longer names them: the
person does, with ``codeatlas regions WORK --name ID=NAME``, and ``assemble`` writes
the scaffold's or the person's name over whatever a fragment says.

Names are kept in ``<work>/regions.json`` with the members the region had when it was
named. A later scaffold can number its regions differently, so a name follows the
region whose members it shares most (at least half, by Jaccard index), not the id.
An earlier atlas given to ``init --previous`` or ``--from`` lends its names the same way.
"""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

from .workspace import Workspace

#: The file the person's names live in, in the work folder.
FILE = "regions.json"
#: How much two member sets must share for a name to carry over.
MIN_OVERLAP = 0.5
#: How ``x-prov.name`` marks a name the scaffold made. Such a name says what is in the region
#: and never carries over from an earlier atlas.
RULE_NAMED = "rule:region-name"
#: The placeholder atlases made before 0.6 carry, which had no such mark.
PLACEHOLDER = re.compile(r"^Zone \d+\b")
#: The name of a region of parts that nothing links to.
NO_LINKS = "No links found"
#: The longest name a region gets by rule.
NAME_MAX = 40


def provisional_name(members: list[str]) -> str:
    """A name from the names of a region's parts, the most linked first.

    ``cart``, ``cart and checkout``, ``cart, checkout and 3 more``: it says what is inside
    until a person says what it is for.
    """
    if len(members) < 2:
        return "".join(members)[:NAME_MAX]
    first, second, more = members[0], members[1], len(members) - 2
    name = f"{first}, {second} and {more} more" if more else f"{first} and {second}"
    return name if len(name) <= NAME_MAX else f"{first[: NAME_MAX - 13]} and {more + 1} more"


def name_by_person(region: dict[str, Any], name: str) -> None:
    """Give a region the name a person chose, and say so."""
    region["name"] = name
    prov = region.setdefault("x-prov", {})
    prov.pop("name", None)
    prov.setdefault("entity", {"tier": "scaffold"})["source"] = "person:regions"


def _made_by_rule(region: dict[str, Any]) -> bool:
    prov = (region.get("x-prov") or {}).get("name") or {}
    return prov.get("source") == RULE_NAMED or bool(PLACEHOLDER.match(str(region.get("name"))))


def _jaccard(a: set[str], b: set[str]) -> float:
    return len(a & b) / len(a | b) if a or b else 0.0


def read_names(work: Workspace) -> dict[str, dict[str, Any]]:
    """``{region id: {"name": ..., "members": [...]}}`` from the work folder's file."""
    path = work.path / FILE
    if not path.is_file():
        return {}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    names = data.get("names") if isinstance(data, dict) else None
    return {
        str(k): v for k, v in (names or {}).items()
        if isinstance(v, dict) and isinstance(v.get("name"), str) and v["name"].strip()
    }  # fmt: skip


def write_names(work: Workspace, names: dict[str, dict[str, Any]]) -> Path:
    path = work.path / FILE
    body = {"names": {k: names[k] for k in sorted(names)}}
    path.write_text(json.dumps(body, indent=2) + "\n", encoding="utf-8")
    return path


def _previous_regions(work: Workspace) -> dict[str, dict[str, Any]]:
    """Named regions of the earlier atlas, as ``{id: {"name", "members"}}``."""
    if work.previous is None or not work.previous.is_file():
        return {}
    try:
        doc = json.loads(work.previous.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    entities = [e for e in doc.get("entities", []) if isinstance(e, dict) and e.get("id")]
    clusters = {e["id"]: e for e in entities if e.get("kind") == "cluster"}
    out: dict[str, dict[str, Any]] = {}
    for cid, cluster in clusters.items():
        name = str(cluster.get("name") or "")
        if not name or _made_by_rule(cluster):
            continue
        members = sorted(e["id"] for e in entities if e.get("parent") == cid)
        if members:
            out[cid] = {"name": name, "members": members}
    return out


def names_for(work: Workspace, regions: dict[str, list[str]]) -> dict[str, str]:
    """The person's name for each region of ``regions`` (id -> member ids) that has one.

    The same id with enough shared members wins; otherwise the best match by members.
    Each stored name goes to one region at most.
    """
    stored = read_names(work)
    out: dict[str, str] = {}
    for pool in (stored, _previous_regions(work)):
        used: set[str] = set()
        for rid in sorted(regions):
            if rid in out:
                continue
            members = set(regions[rid])
            scored = sorted(
                ((_jaccard(members, set(entry.get("members") or [])), key == rid, key)
                 for key, entry in pool.items() if key not in used),
                reverse=True,
            )  # fmt: skip
            if scored and scored[0][0] >= MIN_OVERLAP:
                best = scored[0][2]
                out[rid] = str(pool[best]["name"]).strip()
                used.add(best)
    return out


def apply_names(doc: dict[str, Any], work: Workspace) -> dict[str, str]:
    """Write the scaffold's or the person's name on each scaffold region of ``doc``.

    Returns ``{region id: name}`` for the regions whose name a fragment had changed.
    """
    report_file = work.path / "scaffold.json"
    if not report_file.is_file():
        return {}
    try:
        report = json.loads(report_file.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    changed: dict[str, str] = {}
    by_id = {e["id"]: e for e in doc.get("entities", []) if isinstance(e, dict) and e.get("id")}
    for source_report in report.values():
        if not isinstance(source_report, dict):
            continue
        regions = source_report.get("regions") or {}
        rule_names = source_report.get("region_names") or {}
        person = names_for(work, regions)
        for rid in regions:
            entity = by_id.get(rid)
            name = person.get(rid) or rule_names.get(rid)
            if entity is None or entity.get("kind") != "cluster" or not name:
                continue
            if entity.get("name") != name:
                changed[rid] = str(entity.get("name"))
                entity["name"] = name
            if rid in person:
                name_by_person(entity, name)
    return changed
