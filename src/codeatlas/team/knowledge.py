"""Team knowledge beyond ownership: homes, terms, lenses, guides, decisions, entity facts.

Each kind is one *section*: a function that reads what the team files say about it,
merges that with what the atlas already holds (from the skill's fragments), and writes
the result back. Sections run in the order they were registered, after ownership.
A plugin adds a kind of team knowledge by registering a section of its own::

    from codeatlas.team.knowledge import section

    @section("runbooks")
    def runbooks(ctx: Loaded) -> None: ...

Precedence is the same everywhere: what a person agreed in ``team.toml`` beats what
was read from the team's own files (ADRs, CodeTour), which beats what was proposed.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from ..paths import covers, normalise
from ..registry import Registry
from . import adr, homes, tours
from .teamfile import TeamFile, is_proposed

RANK = {"agreed": 0, "read": 1, "proposed": 2}


@dataclass
class Loaded:
    """What every section gets: the atlas, the source files, and the team files read."""

    doc: dict[str, Any]
    roots: dict[str, Path]
    files: dict[str, list[str]]
    #: (source id, team file, file name), the agreed file before the proposed one per source.
    team_files: list[tuple[str, TeamFile, str]]
    report: Any
    _index: dict[str, set[str]] | None = field(default=None, repr=False)
    _home_files: dict[str, list[str] | None] = field(default_factory=dict, repr=False)

    @property
    def known(self) -> set[str]:
        """Entity and group ids, for checking what team knowledge points at."""
        if self._index is None:
            self._index = {
                "ids": {e["id"] for e in self.doc.get("entities", [])}
                | {g["id"] for g in self.doc.get("groups", [])}
            }
        return self._index["ids"]

    def deepest(self, source: str, path: str) -> str | None:
        """The deepest entity whose source covers a path."""
        best: tuple[int, str] | None = None
        path = normalise(path).rstrip("/")
        for entity in self.doc.get("entities", []):
            for ref in entity.get("source", []):
                ref_path = ref.get("path", "")
                if ref.get("source") != source:
                    continue
                if (
                    covers(ref_path, path)
                    or covers(ref_path, path + "/x")
                    or ref_path.rstrip("/") == path
                ):
                    depth = len(normalise(ref_path))
                    if best is None or depth > best[0]:
                        best = (depth, entity["id"])
        return best[1] if best else None

    def home_files(self, source: str) -> list[str] | None:
        """Every file of a source, ignored ones included, for checking homes."""
        if source in self._home_files:
            return self._home_files[source]
        root = self.roots.get(source)
        found: list[str] | None = self.files.get(source)
        if root is not None and root.is_dir():
            from . import homes

            src = next((s for s in self.doc.get("sources", []) if s.get("id") == source), {})
            found = sorted(set(found or []) | set(homes.home_files(root, src)))
        self._home_files[source] = found
        return found

    def size_kb(self, source: str) -> Callable[[str], float | None]:
        root = self.roots.get(source)

        def size(path: str) -> float | None:
            if root is None:
                return None
            try:
                return (root / path).stat().st_size / 1024
            except OSError:
                return None

        return size

    def note(self, line: str) -> None:
        self.report.notes.append(line)

    def problem(self, line: str) -> None:
        self.report.problems.append(line)


Section = Callable[[Loaded], None]
#: What `team.toml` is read into, one table kind each. Plugins: ``codeatlas.team.sections``.
SECTIONS: Registry[Section] = Registry("team section", group="codeatlas.team.sections")


def section(name: str) -> Callable[[Section], Section]:
    return SECTIONS.register(name)


def run_sections(ctx: Loaded) -> None:
    for fn in SECTIONS.values():
        fn(ctx)


def _merge(
    existing: list[dict[str, Any]], incoming: list[dict[str, Any]], key: str = "id"
) -> list[dict[str, Any]]:
    """Merge by key; the stronger status wins, and a tie goes to the one read later."""
    out: dict[str, dict[str, Any]] = {}
    for item in [*existing, *incoming]:
        k = str(item[key]).lower() if key == "term" else item[key]
        have = out.get(k)
        if have is None or RANK.get(item.get("status", "proposed"), 3) <= RANK.get(
            have.get("status", "proposed"), 3
        ):
            out[k] = item
    return list(out.values())


def _dump(model: Any) -> dict[str, Any]:
    return model.model_dump(exclude_none=True, by_alias=True, exclude_defaults=False)


def _drop_empty(item: dict[str, Any]) -> dict[str, Any]:
    return {k: v for k, v in item.items() if v not in ([], {}, None)}


def _count(items: list[dict[str, Any]]) -> str:
    by: dict[str, int] = {}
    for item in items:
        by[item.get("status", "proposed")] = by.get(item.get("status", "proposed"), 0) + 1
    return ", ".join(f"{n} {s}" for s, n in sorted(by.items(), key=lambda kv: RANK.get(kv[0], 3)))


@section("homes")
def _homes(ctx: Loaded) -> None:
    incoming: list[dict[str, Any]] = []
    for sid, tf, _name in ctx.team_files:
        for home in tf.home:
            item = _drop_empty(_dump(home))
            item.setdefault("source", sid)
            item.pop("entity", None)
            item.pop("health", None)
            incoming.append(item)
    merged = _merge(ctx.doc.get("homes", []), incoming)
    sources = [s["id"] for s in ctx.doc.get("sources", [])]
    for home in merged:
        sid = home.get("source") or (sources[0] if len(sources) == 1 else None)
        if sid is None:
            ctx.problem(f"home '{home['id']}' names no source and the atlas has several")
            continue
        home["source"] = sid
        try:
            pattern = homes.compile_home(home)
        except Exception as exc:  # noqa: BLE001 - a bad pattern is the person's to fix
            ctx.problem(f"home '{home['id']}': its pattern does not compile: {exc}")
            continue
        entity = ctx.deepest(sid, pattern.base) if pattern.base else None
        if entity is None:
            entity = next(
                (e["id"] for e in ctx.doc.get("entities", []) if e.get("kind") == "repository"
                 and any(r.get("source") == sid for r in e.get("source", []))),
                None,
            )  # fmt: skip
        if entity:
            home["entity"] = entity
        else:
            home.pop("entity", None)
        listed = ctx.home_files(sid)
        if listed is not None:
            home["health"] = homes.check(home, listed, ctx.size_kb(sid))
        if home.get("owner") and home["owner"] not in {t["id"] for t in ctx.doc.get("teams", [])}:
            ctx.problem(f"home '{home['id']}' names unknown team '{home['owner']}'")
    if merged:
        ctx.doc["homes"] = merged
        breaks = sum(
            h.get("health", {}).get("files", 0) - h.get("health", {}).get("follow", 0)
            for h in merged
        )
        ctx.note(f"homes: {len(merged)} ({_count(merged)}); {breaks} files do not follow them")


@section("terms")
def _terms(ctx: Loaded) -> None:
    incoming = [_drop_empty(_dump(t)) for _sid, tf, _n in ctx.team_files for t in tf.term]
    merged = _merge(ctx.doc.get("terms", []), incoming, key="term")
    for term in merged:
        unknown = [m for m in term.get("maps", []) if m not in ctx.known]
        if unknown:
            ctx.problem(f"term '{term['term']}' maps to unknown ids: {', '.join(unknown)}")
    if merged:
        ctx.doc["terms"] = merged
        ctx.note(f"terms: {len(merged)} ({_count(merged)})")


@section("lenses")
def _lenses(ctx: Loaded) -> None:
    incoming = [
        {**_drop_empty(_dump(lens)), "status": "proposed" if is_proposed(name) else "agreed"}
        for _sid, tf, name in ctx.team_files
        for lens in tf.lens
    ]
    merged = _merge([{**x, "status": "proposed"} for x in ctx.doc.get("lenses", [])], incoming)
    for lens in merged:
        lens.pop("status", None)  # lenses carry no status in the atlas: a team chose to have them
    if merged:
        ctx.doc["lenses"] = merged
        ctx.note(f"lenses: {len(merged)} of the team's own")


@section("guides")
def _guides(ctx: Loaded) -> None:
    incoming: list[dict[str, Any]] = []
    for sid, root in ctx.roots.items():
        if sid not in ctx.files:
            continue
        read, problems = tours.read(root, ctx.files[sid], sid, lambda p, s=sid: ctx.deepest(s, p))
        incoming += read
        for line in problems:
            ctx.problem(f"{sid}: {line}")
    for _sid, tf, _name in ctx.team_files:
        incoming += [_drop_empty(_dump(g)) for g in tf.guide]
    merged = _merge(ctx.doc.get("guides", []), incoming)
    if merged:
        ctx.doc["guides"] = merged
        ctx.note(f"guides: {len(merged)} ({_count(merged)})")


@section("decisions")
def _decisions(ctx: Loaded) -> None:
    by_id: dict[str, dict[str, Any]] = {d["id"]: dict(d) for d in ctx.doc.get("decisions", [])}
    for sid, root in ctx.roots.items():
        if sid not in ctx.files:
            continue
        listed = ctx.home_files(sid) or ctx.files[sid]
        for record in adr.read(root, listed) + adr.read_logs(root, listed):
            read = record.decision(sid)
            have = by_id.get(read["id"], {})
            # The record's own words win; the links to code someone made are kept.
            by_id[read["id"]] = {**have, **read, "affects": have.get("affects", [])}
    for _sid, tf, name in ctx.team_files:
        agreed = not is_proposed(name)
        for entry in tf.decision:
            have = by_id.get(entry.id)
            given = _drop_empty(entry.model_dump(exclude_none=True))
            if have is None:
                if "title" not in given:
                    ctx.problem(
                        f"{name}: decision '{entry.id}' is not a record that was read, "
                        "and has no title"
                    )
                    continue
                have = by_id[entry.id] = {
                    "id": entry.id,
                    "origin": "agreed" if agreed else "proposed",
                }
            affects = given.pop("affects", [])
            for key, value in given.items():
                if key != "id" and (agreed or key not in have):
                    have[key] = value
            if agreed:
                have["affects"] = list(dict.fromkeys([*affects, *have.get("affects", [])]))
            else:
                have["affects"] = list(dict.fromkeys([*have.get("affects", []), *affects]))
    merged = [_drop_empty(d) for d in by_id.values()]
    for d in merged:
        unknown = [a for a in d.get("affects", []) if a not in ctx.known]
        if unknown:
            ctx.problem(f"decision '{d['id']}' affects unknown ids: {', '.join(unknown)}")
    if merged:
        ctx.doc["decisions"] = sorted(merged, key=lambda d: d["id"])
        unlinked = sum(1 for d in merged if not d.get("affects"))
        ctx.note(f"decisions: {len(merged)} ({unlinked} not yet linked to the code they shaped)")


@section("entities")
def _entities(ctx: Loaded) -> None:
    by_id = {e["id"]: e for e in ctx.doc.get("entities", [])}
    # Proposals first, so what a person agreed is applied last and wins.
    ordered = sorted(ctx.team_files, key=lambda t: 0 if is_proposed(t[2]) else 1)
    confirmed = 0
    for _sid, tf, name in ordered:
        for entry in tf.entity:
            entity = by_id.get(entry.id)
            if entity is None:
                ctx.problem(f"{name}: [[entity]] '{entry.id}' is not in the atlas")
                continue
            if entry.stage:
                entity["stage"] = entry.stage
            if entry.tags:
                entity["tags"] = list(dict.fromkeys([*entity.get("tags", []), *entry.tags]))
            confirmed += 1
    if confirmed:
        ctx.note(f"entity facts: {confirmed} applied from team files")
