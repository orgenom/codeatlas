"""Folding CODEOWNERS and the team file into an atlas.

Works on the atlas as a plain dict, so ``assemble`` can call it before
validation and ``codeatlas team apply`` can call it on a finished atlas.
Ownership is worked out per file and summed per entity, so a repository
entity owned half by one team and half by another says so.
"""

from __future__ import annotations

import re
from collections import Counter
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from ..paths import covers, normalise
from . import codeowners, teamfile
from .codeowners import CodeOwners

ORIGIN_RANK = {"codeowners": 0, "team-file": 1, "proposed": 2}


@dataclass
class SourceReport:
    source: str
    codeowners: str | None = None
    team_file: str | None = None
    proposed: str | None = None
    skipped: list[str] = field(default_factory=list)
    files: int = 0
    owned: int = 0

    @property
    def share(self) -> float:
        return self.owned / self.files if self.files else 0.0


@dataclass
class TeamReport:
    sources: list[SourceReport] = field(default_factory=list)
    problems: list[str] = field(default_factory=list)
    #: Teams made from a CODEOWNERS handle no team file names.
    made_from_handles: list[str] = field(default_factory=list)
    #: One line per knowledge section: what was read and what is waiting for a person.
    notes: list[str] = field(default_factory=list)

    def lines(self) -> list[str]:
        out: list[str] = []
        for s in self.sources:
            where = (
                ", ".join(x for x in (s.codeowners, s.team_file, s.proposed) if x)
                or "no CODEOWNERS or team file"
            )
            out.append(f"{s.source}: {s.owned}/{s.files} files owned ({s.share:.0%}) from {where}")
            out += [f"  skipped {line}" for line in s.skipped]
        if self.made_from_handles:
            out.append("teams made from CODEOWNERS handles: " + ", ".join(self.made_from_handles))
        out += self.notes
        out += [f"problem: {p}" for p in self.problems]
        return out


def team_id_for(handle: str) -> str:
    """A team id from a CODEOWNERS owner: `@org/audio` becomes `org/audio`."""
    slug = re.sub(r"[^a-z0-9._/-]+", "-", handle.lower().lstrip("@")).strip("-./")
    return slug or "unknown"


@dataclass
class _Rule:
    origin: str
    source: str | None
    teams: list[str]
    path: str | None = None
    entity: str | None = None
    group: str | None = None
    tag: str | None = None
    file: str | None = None
    line: int | None = None

    def to_dict(self) -> dict[str, Any]:
        keys = ("origin", "source", "path", "entity", "group", "tag", "teams", "file", "line")
        return {k: getattr(self, k) for k in keys if getattr(self, k) not in (None, [])} | {
            "teams": self.teams
        }


class _Teams:
    def __init__(self, existing: list[dict[str, Any]]) -> None:
        self.by_id: dict[str, dict[str, Any]] = {}
        self.by_handle: dict[str, str] = {}
        self.made: list[str] = []
        self.problems: list[str] = []
        for team in existing:
            self.add(dict(team), "the atlas")

    def add(self, team: dict[str, Any], where: str) -> None:
        tid = team["id"]
        have = self.by_id.get(tid)
        if have is None:
            self.by_id[tid] = team
        else:
            for key in ("summary", "contact"):
                if team.get(key) and not have.get(key):
                    have[key] = team[key]
            if team.get("name") and have.get("name") != team["name"]:
                self.problems.append(
                    f"team '{tid}' is named '{have.get('name')}' and '{team['name']}' ({where})"
                )
            have["handles"] = list(dict.fromkeys(have.get("handles", []) + team.get("handles", [])))
            urls = {link["url"] for link in have.get("links", [])}
            have.setdefault("links", []).extend(
                link for link in team.get("links", []) if link["url"] not in urls
            )
        for handle in team.get("handles", []):
            self.by_handle[handle.lower()] = tid

    def for_handle(self, handle: str) -> str:
        tid = self.by_handle.get(handle.lower())
        if tid:
            return tid
        tid = team_id_for(handle)
        if tid not in self.by_id:
            self.by_id[tid] = {
                "id": tid,
                "name": handle[:40],
                "contact": handle,
                "handles": [handle],
            }
            self.made.append(tid)
        else:
            self.by_id[tid].setdefault("handles", []).append(handle)
        self.by_handle[handle.lower()] = tid
        return tid


def _entity_files(entity: dict[str, Any], files: dict[str, list[str]]) -> list[tuple[str, str]]:
    found: set[tuple[str, str]] = set()
    for ref in entity.get("source", []):
        src, path = ref.get("source"), ref.get("path", "")
        found.update((src, f) for f in files.get(src, []) if covers(path, f))
    return sorted(found)


def _ancestors(entity_id: str, parent: dict[str, str | None]) -> list[str]:
    out, seen = [entity_id], {entity_id}
    while (p := parent.get(out[-1])) and p not in seen:
        out.append(p)
        seen.add(p)
    return out


def _deepest_entity(entities: list[dict[str, Any]], source: str, path: str) -> str | None:
    best: tuple[int, str] | None = None
    for entity in entities:
        for ref in entity.get("source", []):
            if ref.get("source") == source and covers(ref.get("path", ""), path):
                depth = len(normalise(ref.get("path", "")))
                if best is None or depth > best[0]:
                    best = (depth, entity["id"])
    return best[1] if best else None


def apply(
    doc: dict[str, Any],
    roots: dict[str, Path],
    files: dict[str, list[str]],
    proposed: dict[str, Path] | None = None,
    renames: dict[str, str] | None = None,
) -> TeamReport:
    """Read each source's CODEOWNERS and team files and write team knowledge into ``doc``.

    ``renames`` (old id to new, from the canonical pass) applies to proposals only: a
    proposal written with an id ``assemble`` then renamed still finds its entity.

    ``files`` lists each source's files (POSIX, relative to its root). Proposals are read
    from ``proposed[source]`` when given (the skill keeps them in its work folder, since it
    never writes into the code it maps), else from ``.codeatlas/team.proposed.toml``.
    Rules the atlas already holds with origin ``proposed`` and no file are kept, at the
    lowest rank.
    """
    proposed = proposed or {}
    report = TeamReport()
    teams = _Teams(doc.get("teams", []))
    rules: list[_Rule] = [
        _Rule(**{k: v for k, v in r.items() if k in _Rule.__dataclass_fields__})
        for r in doc.get("owner_rules", [])
        if r.get("origin") == "proposed" and not r.get("file")
    ]
    owners_files: dict[str, CodeOwners] = {}
    loaded: list[tuple[str, teamfile.TeamFile, str]] = []
    entities = doc.get("entities", [])
    groups = {g["id"]: g for g in doc.get("groups", [])}
    entity_ids = {e["id"] for e in entities}

    for source in doc.get("sources", []):
        sid = source["id"]
        root = roots.get(sid)
        sr = SourceReport(sid)
        report.sources.append(sr)
        if root is None:
            continue
        elsewhere = proposed.get(sid)
        for name, origin in ((teamfile.PATH, "team-file"), (teamfile.PROPOSED, "proposed")):
            path = elsewhere if origin == "proposed" and elsewhere else root / name
            name = path.name if origin == "proposed" and elsewhere else name
            try:
                tf = teamfile.read_file(
                    path, name, roots, renames if origin == "proposed" else None
                )
            except teamfile.TeamFileError as exc:
                report.problems.append(f"{sid}: {exc}")
                tf = None
            if tf is None:
                continue
            loaded.append((sid, tf, name))
            if origin == "team-file":
                sr.team_file = name
            else:
                sr.proposed = name
            for team in tf.team:
                teams.add(
                    team.model_dump(exclude_none=True, exclude_defaults=True)
                    | {"id": team.id, "name": team.name},
                    f"{sid}/{name}",
                )
            for entry in tf.owner:
                rules.append(
                    _Rule(
                        origin,
                        sid,
                        list(entry.teams),
                        entry.path,
                        entry.entity,
                        entry.group,
                        entry.tag,
                        name,
                    )
                )
            for link in tf.link:
                target = link.on or _deepest_entity(entities, sid, link.path or "")
                item = link.model_dump(include={"kind", "url", "label"}, exclude_none=True)
                if target in entity_ids:
                    holder = next(e for e in entities if e["id"] == target)
                elif target in groups:
                    holder = groups[target]
                else:
                    report.problems.append(
                        f"{sid}/{name}: link to {link.url} has no place: "
                        f"'{link.on or link.path}' matches no entity or group"
                    )
                    continue
                if all(x.get("url") != item["url"] for x in holder.get("links", [])):
                    holder.setdefault("links", []).append(item)
            if tf.command and (origin == "team-file" or not source.get("commands")):
                mine = [c.model_dump(exclude_none=True) for c in tf.command]
                verbs = {c["does"] for c in mine}
                source["commands"] = mine + [
                    c for c in source.get("commands", []) if c.get("does") not in verbs
                ]
            if tf.needs:
                source["needs"] = list(dict.fromkeys(tf.needs + source.get("needs", [])))
        co = codeowners.read(root)
        if co is not None:
            owners_files[sid] = co
            sr.codeowners = co.file
            sr.skipped = [f"{co.file}:{n}: {why}" for n, why in co.skipped]
            for line in co.lines:
                rules.append(
                    _Rule(
                        "codeowners",
                        sid,
                        [teams.for_handle(h) for h in line.owners],
                        line.pattern,
                        file=co.file,
                        line=line.line,
                    )
                )

    for rule in rules:
        unknown = [t for t in rule.teams if t not in teams.by_id]
        if unknown:
            report.problems.append(
                f"owner rule in {rule.file or 'the atlas'} names unknown team(s): "
                + ", ".join(unknown)
            )
            rule.teams = [t for t in rule.teams if t in teams.by_id]

    # Per file: CODEOWNERS decides when any line matches; otherwise the team file, then proposals.
    path_rules = {o: [r for r in rules if r.path and r.origin == o] for o in ORIGIN_RANK}

    def file_owner(sid: str, path: str) -> tuple[list[str], str] | None:
        co = owners_files.get(sid)
        if co is not None:
            line, handles = co.owners_of(path)
            if line is not None:
                return ([teams.for_handle(h) for h in handles], "codeowners") if handles else None
        for origin in ("team-file", "proposed"):
            for rule in reversed(path_rules[origin]):
                if rule.source == sid and codeowners.matches(rule.path or "", path):
                    return (rule.teams, origin) if rule.teams else None
        return None

    cache: dict[tuple[str, str], tuple[list[str], str] | None] = {}
    for sr in report.sources:
        listed = files.get(sr.source, [])
        sr.files = len(listed)
        for f in listed:
            cache[(sr.source, f)] = file_owner(sr.source, f)
            sr.owned += cache[(sr.source, f)] is not None

    parent = {e["id"]: e.get("parent") for e in entities}
    member_of: dict[str, set[str]] = {}
    for g in doc.get("groups", []):
        for m in g.get("members", []):
            member_of.setdefault(m, set()).add(g["id"])
    entity_rules = [r for r in rules if not r.path]

    for entity in entities:
        entity.pop("owners", None)
        hits = _entity_files(entity, files)
        count: Counter[str] = Counter()
        won: dict[str, str] = {}
        for key in hits:
            got = cache.get(key) if key in cache else file_owner(*key)
            if got:
                for tid in got[0]:
                    count[tid] += 1
                    if ORIGIN_RANK[got[1]] < ORIGIN_RANK.get(won.get(tid, "proposed"), 9):
                        won[tid] = got[1]
                    won.setdefault(tid, got[1])
        if count:
            entity["owners"] = [
                {"team": t, "share": round(n / len(hits), 4), "origin": won[t]}
                for t, n in sorted(count.items(), key=lambda kv: (-kv[1], kv[0]))
            ]
            continue
        lineage = _ancestors(entity["id"], parent)
        chosen: _Rule | None = None
        for rule in sorted(entity_rules, key=lambda r: -ORIGIN_RANK[r.origin]):
            if (
                (rule.entity and rule.entity in lineage)
                or (rule.group and rule.group in member_of.get(entity["id"], set()))
                or (rule.tag and rule.tag in entity.get("tags", []))
            ):
                chosen = rule  # later and stronger rules overwrite earlier ones
        if chosen and chosen.teams:
            entity["owners"] = [
                {"team": t, "share": 1, "origin": chosen.origin} for t in chosen.teams
            ]

    report.made_from_handles = teams.made
    report.problems += teams.problems
    if teams.by_id:
        doc["teams"] = list(teams.by_id.values())
    if rules:
        doc["owner_rules"] = [r.to_dict() for r in rules]
    # Homes, terms, lenses, guides, decisions and entity facts: one section each.
    from .knowledge import Loaded, run_sections

    run_sections(Loaded(doc, roots, files, loaded, report))
    return report


@dataclass
class Answer:
    """Who looks after one thing, how to reach them, and which rule said so."""

    asked: str
    entity: str | None
    teams: list[dict[str, Any]]
    rule: dict[str, Any] | None = None

    def to_dict(self) -> dict[str, Any]:
        return {"asked": self.asked, "entity": self.entity, "teams": self.teams, "rule": self.rule}

    def text(self) -> str:
        head = f"{self.asked}" + (f" (in {self.entity})" if self.entity else "")
        if not self.teams:
            if self.rule and self.rule.get("file"):
                return f"{head}: nobody, by {self.rule['file']}:{self.rule.get('line', '?')}."
            return f"{head}: no owner known."
        lines = [f"{head}:"]
        for t in self.teams:
            share = f" {t['share']:.0%}" if t.get("share", 1) < 1 else ""
            contact = f", ask {t['contact']}" if t.get("contact") else ""
            lines.append(f"  {t['name']}{share}{contact} [{t.get('origin', '?')}]")
        if self.rule and self.rule.get("file"):
            where = (
                f"{self.rule['file']}:{self.rule['line']}"
                if self.rule.get("line")
                else self.rule["file"]
            )
            lines.append(
                f"  decided by {where}: {self.rule.get('path') or self.rule.get('entity')}"
            )
        return "\n".join(lines)


def who(doc: dict[str, Any], asked: str, source: str | None = None) -> Answer:
    """Owners of an entity id, or of a file path, answered from the atlas alone."""
    teams = {t["id"]: t for t in doc.get("teams", [])}
    entities = doc.get("entities", [])

    def described(owners: list[dict[str, Any]]) -> list[dict[str, Any]]:
        return [
            {**o, "name": teams.get(o["team"], {}).get("name", o["team"]),
             "contact": teams.get(o["team"], {}).get("contact")}
            for o in owners
        ]  # fmt: skip

    by_id = {e["id"]: e for e in entities}
    if asked in by_id:
        return Answer(asked, asked, described(by_id[asked].get("owners", [])))
    path = normalise(asked)
    sources = [source] if source else [s["id"] for s in doc.get("sources", [])]
    for sid in sources:
        entity = _deepest_entity(entities, sid, path)
        if entity is None:
            continue
        rules = [r for r in doc.get("owner_rules", []) if r.get("source") == sid and r.get("path")]
        by_origin = {o: [r for r in rules if r["origin"] == o] for o in ORIGIN_RANK}
        for origin in ORIGIN_RANK:
            for rule in reversed(by_origin[origin]):
                if matches_rule(rule, path):
                    owners = [{"team": t, "share": 1, "origin": origin} for t in rule["teams"]]
                    return Answer(asked, entity, described(owners), rule)
        return Answer(asked, entity, described(by_id[entity].get("owners", [])))
    return Answer(asked, None, [])


def matches_rule(rule: dict[str, Any], path: str) -> bool:
    return codeowners.matches(rule.get("path") or "", path)
