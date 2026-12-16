"""Running the exploration again over code that has moved on.

A second run should keep what the first one settled: each source's settings
(name, ignore, depth, commands), the ids of things that still exist, and the
citations that still point at the same code. Three helpers do that:

- :func:`seed_sources` carries an old atlas's source settings into the new
  ``00-sources.json``, with the revision and address read afresh.
- :func:`rename_map` proposes a source-prefixed id for every old id that lacks
  one (rule 4 of the skill came later than some atlases), and
  :func:`apply_renames` rewrites a fragment with it. ``assemble`` applies the
  work folder's ``renames.json`` to every fragment before merging.
- :func:`migrate_citations` re-anchors line citations whose code moved, by
  looking for the text they cited nearest the old lines.
"""

from __future__ import annotations

import copy
import json
import re
import subprocess
from collections.abc import Callable, Iterator
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from .cite import _all, _flatten, _norm, quote_still_there

#: Source fields that are the explorer's decisions, kept from the old atlas.
KEPT_SOURCE_FIELDS = ("name", "ignore", "depth", "commands", "needs", "links", "x-include")
#: Sections whose entries carry an id that a rename may change.
ID_SECTIONS = ("entities", "relationships", "groups", "flows", "stories", "constraints")
#: Fields that hold the id of an entity, relationship, group, flow or story.
ID_FIELDS = frozenset({
    "id", "parent", "from", "to", "at", "via", "of", "flow", "entity", "group", "relationship",
    "near",
})  # fmt: skip
#: Fields whose value is a list of ids.
ID_LISTS = frozenset({"members", "near"})
#: Subtrees whose ids are not atlas ids: a lifecycle's states and transitions.
NOT_IDS = frozenset({"lifecycle", "state"})
RENAMES_FILE = "renames.json"


def seed_sources(old: dict[str, Any], fresh: dict[str, dict[str, Any]]) -> list[dict[str, Any]]:
    """The new run's sources: each fresh entry, with the old atlas's settings for that id.

    ``fresh`` is what ``init`` would write for each source today (kind, revision, url).
    ``x-include`` goes back to ``include``, which is what a fragment uses.
    """
    previous = {s.get("id"): s for s in old.get("sources", [])}
    out: list[dict[str, Any]] = []
    for source_id, entry in fresh.items():
        merged = dict(entry)
        before = previous.get(source_id, {})
        for key in KEPT_SOURCE_FIELDS:
            if key in before:
                merged["include" if key == "x-include" else key] = before[key]
        out.append(merged)
    return out


def _home_source(entity: dict[str, Any], entities: dict[str, dict[str, Any]]) -> str | None:
    """The one source an entity's own references, or its nearest ancestor's, point into."""
    seen: set[str] = set()
    current: dict[str, Any] | None = entity
    while current is not None and current.get("id") not in seen:
        seen.add(str(current.get("id")))
        found = {r.get("source") for r in current.get("source", []) if r.get("source")}
        if len(found) == 1:
            return str(found.pop())
        if len(found) > 1:
            return None
        current = entities.get(str(current.get("parent")))
    return None


def rename_map(old: dict[str, Any]) -> dict[str, str]:
    """Old id to new id, for every id that does not start with a source id.

    An entity goes under the source its files are in (its own, or its nearest
    ancestor's). A relationship, flow or group follows the entity it starts
    from, a story its first flow, a constraint the entity its rule starts from.
    Anything whose source cannot be told is left alone, as is anything whose
    new id is taken.
    """
    sources = [str(s.get("id")) for s in old.get("sources", []) if s.get("id")]

    def prefixed(ident: str) -> bool:
        return any(ident == s or ident.startswith(s + "/") for s in sources)

    entities = {str(e.get("id")): e for e in old.get("entities", [])}
    home: dict[str, str | None] = {eid: _home_source(e, entities) for eid, e in entities.items()}
    taken = {
        str(x.get("id")) for section in ID_SECTIONS for x in old.get(section, []) if x.get("id")
    }
    out: dict[str, str] = {}

    def propose(ident: str | None, source: str | None) -> None:
        if not ident or not source or prefixed(ident) or ident in out:
            return
        new = f"{source}/{ident}"
        if new not in taken:
            out[ident] = new
            taken.add(new)

    for eid in entities:
        propose(eid, home[eid])
    for rel in old.get("relationships", []):
        propose(rel.get("id"), home.get(str(rel.get("from"))))
    for group in old.get("groups", []):
        members = group.get("members", [])
        propose(group.get("id"), home.get(str(members[0])) if members else None)
    flow_home: dict[str, str | None] = {}
    for flow in old.get("flows", []):
        steps = flow.get("steps", [])
        flow_home[str(flow.get("id"))] = home.get(str(steps[0].get("at"))) if steps else None
        propose(flow.get("id"), flow_home[str(flow.get("id"))])
    for story in old.get("stories", []):
        first = next(_beat_flows(story.get("beats", [])), None)
        propose(story.get("id"), flow_home.get(str(first)))
    for rule in old.get("constraints", []):
        propose(rule.get("id"), home.get(str(rule.get("forbid_from", {}).get("entity"))))
    return out


def _beat_flows(beats: list[Any]) -> Iterator[str]:
    for beat in beats:
        if isinstance(beat, dict):
            if beat.get("flow"):
                yield str(beat["flow"])
            for key in ("beats", "branches", "tracks"):
                yield from _beat_flows(beat.get(key, []))


def apply_renames(node: Any, renames: dict[str, str]) -> Any:
    """A copy of a fragment (or any part of one) with every id in ``renames`` replaced."""
    if not renames:
        return node
    if isinstance(node, list):
        return [apply_renames(item, renames) for item in node]
    if not isinstance(node, dict):
        return node
    out: dict[str, Any] = {}
    for key, value in node.items():
        if key in NOT_IDS and isinstance(value, dict) and key != "state":
            out[key] = value
        elif key == "state" and isinstance(value, dict):
            # A step's state: `of` names an entity, `to` names a state.
            out[key] = {**value, **({"of": renames.get(value["of"], value["of"])}
                                    if isinstance(value.get("of"), str) else {})}  # fmt: skip
        elif key in ID_FIELDS and isinstance(value, str):
            out[key] = renames.get(value, value)
        elif key in ID_LISTS and isinstance(value, list):
            out[key] = [renames.get(v, v) if isinstance(v, str) else v for v in value]
        else:
            out[key] = apply_renames(value, renames)
    return out


# ------------------------------------------------------------------ moving citations

#: Reads a file as it was at a revision: ``(source, revision, path) -> text or None``.
OldReader = Callable[[str, str, str], "str | None"]
_SPACE = re.compile(r"\s+")


def git_reader(roots: dict[str, Path]) -> OldReader:
    """Reads old file versions with ``git show``. None when git or the revision is missing."""
    cache: dict[tuple[str, str, str], str | None] = {}

    def read(source: str, revision: str, path: str) -> str | None:
        key = (source, revision, path)
        if key not in cache:
            root = roots.get(source)
            text = None
            if root is not None:
                try:
                    done = subprocess.run(
                        ["git", "-C", str(root), "show", f"{revision}:{path}"],
                        capture_output=True, check=False,
                    )  # fmt: skip
                    if done.returncode == 0:
                        text = done.stdout.decode("utf-8", errors="replace")
                except OSError:
                    text = None
            cache[key] = text
        return cache[key]

    return read


@dataclass
class Moved:
    where: str
    path: str
    old: tuple[int, int]
    new: tuple[int, int] | None
    #: ``moved``, ``lost`` (the text is not in the file any more) or ``unknown`` (no old text).
    what: str

    def format(self) -> str:
        if self.new is None:
            return f"{self.what:<7} {self.where}: {self.path} {self.old[0]}-{self.old[1]}"
        return (
            f"{self.what:<7} {self.where}: {self.path} {self.old[0]}-{self.old[1]} -> "
            f"{self.new[0]}-{self.new[1]}"
        )


@dataclass
class Migration:
    changes: list[Moved] = field(default_factory=list)
    unchanged: int = 0

    @property
    def moved(self) -> list[Moved]:
        return [c for c in self.changes if c.what == "moved"]


def _flat(lines: list[str]) -> str:
    return _SPACE.sub(" ", " ".join(lines)).strip()


def _nearest(current: list[str], wanted: list[str], near: int) -> tuple[int, int] | None:
    """Where a block of lines appears in ``current``, the occurrence nearest line ``near``."""
    size = len(wanted)
    target = _flat(wanted)
    if not target:
        return None
    hits = [
        start
        for start in range(0, max(len(current) - size + 1, 0))
        if _flat(current[start : start + size]) == target
    ]
    if not hits:
        return None
    best = min(hits, key=lambda s: (abs(s + 1 - near), s))
    return best + 1, best + size


def migrate_citations(
    fragments: list[tuple[str, dict[str, Any]]],
    revisions: dict[str, str],
    roots: dict[str, Path],
    read_old: OldReader,
) -> Migration:
    """Re-anchor every line citation in the fragments, in place.

    The old text of a citation is its ``x-quote`` when it has one, else the
    cited lines of the file at the old atlas's revision of that source. The
    citation moves to where that text now is, nearest its old place. A
    citation made with ``find`` is left alone: assembling finds it anyway.
    """
    result = Migration()
    texts: dict[Path, list[str] | None] = {}

    def current(source: str, path: str) -> list[str] | None:
        root = roots.get(source)
        if root is None:
            return None
        file = root / path
        if file not in texts:
            try:
                texts[file] = file.read_text(encoding="utf-8", errors="replace").splitlines()
            except OSError:
                texts[file] = None
        return texts[file]

    def visit(node: Any, where: str) -> None:
        if isinstance(node, list):
            for i, item in enumerate(node):
                visit(item, f"{where}/{i}")
            return
        if not isinstance(node, dict):
            return
        lines, source, path = node.get("lines"), node.get("source"), node.get("path")
        if (
            isinstance(lines, list) and len(lines) == 2 and isinstance(source, str)
            and isinstance(path, str) and "find" not in node
        ):  # fmt: skip
            _migrate_one(node, where, (int(lines[0]), int(lines[1])), source, path)
        for key, value in node.items():
            visit(value, f"{where}/{key}")

    def _migrate_one(node: dict[str, Any], where: str, old: tuple[int, int], source: str,
                     path: str) -> None:  # fmt: skip
        now = current(source, path)
        if now is None:
            return
        quote = node.get("x-quote")
        if isinstance(quote, str) and quote.strip():
            text = "\n".join(now)
            if quote_still_there(text, quote, old):
                result.unchanged += 1
                return
            flat = _flatten(text)
            hits = [flat.line_of[at] for at in _all(flat.text, _norm(quote))]
            if hits:
                start = min(hits, key=lambda n: (abs(n - old[0]), n))
                found: tuple[int, int] | None = (start, start + old[1] - old[0])
            else:
                found = None
        else:
            revision = revisions.get(source)
            text = read_old(source, revision, path) if revision else None
            if text is None:
                result.changes.append(Moved(where, path, old, None, "unknown"))
                return
            wanted = text.splitlines()[old[0] - 1 : old[1]]
            if now[old[0] - 1 : old[1]] == wanted:
                result.unchanged += 1
                return
            found = _nearest(now, wanted, old[0])
        if found is None:
            result.changes.append(Moved(where, path, old, None, "lost"))
            return
        if found == old:
            result.unchanged += 1
            return
        node["lines"] = [found[0], found[1]]
        result.changes.append(Moved(where, path, old, found, "moved"))

    for name, fragment in fragments:
        visit(fragment, name)
    return result


# ------------------------------------------------------------------ carry-forward


@dataclass
class CarryReport:
    """Summary of ids and metadata carried forward from an earlier atlas."""

    kept: dict[str, str] = field(default_factory=dict)
    proposed_renames: dict[str, str] = field(default_factory=dict)
    carried_fields: list[str] = field(default_factory=list)
    dropped: list[str] = field(default_factory=list)

    def lines(self) -> list[str]:
        out: list[str] = []
        if self.kept:
            out.append(f"kept {len(self.kept)} matching entity id(s) from previous atlas")
        elif self.proposed_renames:
            out.append(
                f"{len(self.proposed_renames)} entity id(s) share sources with previous atlas "
                "(wrote renames.proposed.json; pass --keep-ids to preserve old ids)"
            )
        if self.carried_fields:
            out.append(f"carried forward {len(self.carried_fields)} metadata field(s)")
        return out


def _source_signature(entity: dict[str, Any]) -> tuple[tuple[str, str], ...]:
    from ..paths import normalise

    refs = [
        (str(r.get("source", "")), normalise(str(r.get("path", ""))))
        for r in entity.get("source", []) or []
        if r.get("lines") is None and r.get("source") and r.get("path")
    ]
    cleaned = tuple(sorted({p for p in refs if p[1] not in ("", ".")}))
    return cleaned


def path_id_matches(old_doc: dict[str, Any], new_doc: dict[str, Any]) -> dict[str, str]:
    """Return a 1-to-1 map ``new_id -> old_id`` for entities whose source paths uniquely match."""
    old_entities = old_doc.get("entities", [])
    new_entities = new_doc.get("entities", [])
    old_ids = {str(e.get("id")) for e in old_entities if e.get("id")}
    new_ids = {str(e.get("id")) for e in new_entities if e.get("id")}

    old_by_sig: dict[tuple[tuple[str, str], ...], list[str]] = {}
    for e in old_entities:
        sig = _source_signature(e)
        eid = str(e.get("id") or "")
        if sig and eid and eid not in new_ids:
            old_by_sig.setdefault(sig, []).append(eid)

    new_by_sig: dict[tuple[tuple[str, str], ...], list[str]] = {}
    for e in new_entities:
        sig = _source_signature(e)
        eid = str(e.get("id") or "")
        if sig and eid and eid not in old_ids:
            new_by_sig.setdefault(sig, []).append(eid)

    matches: dict[str, str] = {}
    for sig, new_list in new_by_sig.items():
        old_list = old_by_sig.get(sig, [])
        if len(new_list) == 1 and len(old_list) == 1:
            matches[new_list[0]] = old_list[0]
    return matches


def sidecar_aspect(previous: Path | None) -> float | None:
    """The board aspect the viewer's band guard chose for the previous atlas, from its sidecar.

    The viewer writes it into ``<name>.layout.json`` beside the atlas when it had to step away from
    its default to keep the board readable. Anything missing or malformed gives None.
    """
    if previous is None:
        return None
    from ..viewer import sidecar_path

    try:
        data = json.loads(sidecar_path(previous).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    aspect = data.get("aspect") if isinstance(data, dict) else None
    if isinstance(aspect, bool) or not isinstance(aspect, int | float) or not 0.2 <= aspect <= 6:
        return None
    return float(aspect)


def carry_forward(
    old_doc: dict[str, Any],
    new_doc: dict[str, Any],
    *,
    keep_ids: bool = False,
    previous: Path | None = None,
) -> tuple[dict[str, Any], CarryReport]:
    """Carry stable annotations from ``old_doc`` onto ``new_doc`` without clobbering new edits.

    When ``keep_ids`` is True, entities whose source paths match an old entity uniquely
    are renamed back to the old entity's id. Otherwise ``report.proposed_renames`` records
    those ``new_id -> old_id`` matches so ``assemble`` can write ``renames.proposed.json``.
    ``previous`` is the old atlas's path: the board aspect saved in its sidecar is carried when
    the old atlas itself holds none.
    """
    report = CarryReport()
    matches = path_id_matches(old_doc, new_doc)
    report.proposed_renames = dict(matches)
    out = apply_renames(new_doc, matches) if keep_ids and matches else copy.deepcopy(new_doc)
    if keep_ids and matches:
        report.kept = {old_id: old_id for old_id in matches.values()}

    old_by_id = {str(e["id"]): e for e in old_doc.get("entities", []) if e.get("id")}
    for entity in out.get("entities", []):
        eid = str(entity.get("id") or "")
        prev = old_by_id.get(eid) or old_by_id.get(matches.get(eid, ""))
        if not prev:
            continue
        if "layout" not in entity and "layout" in prev:
            entity["layout"] = copy.deepcopy(prev["layout"])
            report.carried_fields.append(f"{eid}.layout")
        elif "layout" in entity and isinstance(prev.get("layout"), dict):
            ent_layout = entity["layout"]
            for lkey in ("order", "rows", "importance"):
                if lkey not in ent_layout and lkey in prev["layout"]:
                    ent_layout[lkey] = prev["layout"][lkey]
                    report.carried_fields.append(f"{eid}.layout.{lkey}")
        prev_roles = [
            t for t in prev.get("tags", []) if isinstance(t, str) and t.startswith("role:")
        ]
        cur_tags = list(entity.get("tags", []))
        if prev_roles and not any(isinstance(t, str) and t.startswith("role:") for t in cur_tags):
            entity["tags"] = [*cur_tags, prev_roles[0]]
            report.carried_fields.append(f"{eid}.tags")
        for key, value in (prev.get("attrs") or {}).items():
            attrs = entity.setdefault("attrs", {})
            if key not in attrs:
                attrs[key] = value
                report.carried_fields.append(f"{eid}.attrs.{key}")
            if not entity.get("attrs"):
                entity.pop("attrs", None)

    old_aspect = (old_doc.get("layout") or {}).get("aspect") or sidecar_aspect(previous)
    if old_aspect is not None and "aspect" not in (out.get("layout") or {}):
        out.setdefault("layout", {})["aspect"] = old_aspect
        report.carried_fields.append("layout.aspect")

    new_ids = {str(e.get("id")) for e in out.get("entities", []) if e.get("id")}
    kept_old_ids = set(matches.values())
    report.dropped = sorted(
        eid for eid in old_by_id if eid not in new_ids and eid not in kept_old_ids
    )
    return out, report
