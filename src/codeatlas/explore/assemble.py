"""Assembling fragments into one atlas."""

from __future__ import annotations

import json
import os
from datetime import UTC, datetime
from typing import Any

from .. import ATLAS_VERSION, __version__
from ..paths import covers
from ..schema_export import schema_id
from ..team import apply as apply_team
from .archetype import assign_archetypes
from .canonical import CanonReport, apply_canonical, canonical_order
from .cite import resolve_quotes
from .fragments import Clash, merge_fragments
from .rerun import CarryReport, carry_forward
from .stylesheet import default_styles
from .workspace import Workspace

SCHEMA_URL = schema_id()
DEFAULT_LAYOUT = {"strategy": "circuit", "seed": 7}
LOC_DEF = {"label": "Lines of code", "unit": "lines"}
#: Top-level keys in the order an atlas is written.
ORDER = (
    "$schema", "atlas_version", "meta", "extensions", "sources", "entities", "relationships",
    "groups", "flows", "stories", "constraints", "teams", "owner_rules", "metric_defs", "styles",
    "layout", "theme",
)  # fmt: skip


class AssembleError(Exception):
    """Fragments that cannot become an atlas. Holds one line per problem."""

    def __init__(self, problems: list[str], clashes: list[Clash] | None = None) -> None:
        self.problems = problems
        self.clashes = clashes or []
        super().__init__("\n".join(problems + [c.format() for c in self.clashes]))


def _parents_first(entities: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Keep the written order, but never list a child before its parent."""
    ids = {e.get("id") for e in entities}
    placed: set[Any] = set()
    out: list[dict[str, Any]] = []
    waiting = list(entities)
    while waiting:
        ready = [e for e in waiting if e.get("parent") in placed or e.get("parent") not in ids]
        if not ready:  # a parent cycle. Leave it for the validator to report.
            return out + waiting
        for entity in ready:
            placed.add(entity.get("id"))
        out += ready
        waiting = [e for e in waiting if e.get("id") not in placed]
    return out


def _for_source(
    fragments: list[tuple[str, dict[str, Any]]], source: str, all_sources: set[str]
) -> list[tuple[str, dict[str, Any]]]:
    """Leave out fragments named for another source (``NN-<source>.<what>.json``)."""
    others = all_sources - {source}

    def owner(name: str) -> str:
        return name.partition("-")[2].partition(".")[0]

    return [(name, data) for name, data in fragments if owner(name) not in others]


def _add_loc(doc: dict[str, Any], workspace: Workspace) -> None:
    """Give each entity the line count of the files its source references cover."""
    tables: dict[str, dict[str, int]] = {}
    for source in doc.get("sources", []):
        survey = workspace.read_survey(source.get("id", ""))
        if survey:
            tables[source["id"]] = survey.get("files", {})
    used = False
    for entity in doc.get("entities", []):
        if "loc" in entity.get("metrics", {}):
            used = True
            continue
        if entity.get("kind") == "asset_set":
            continue  # lines of an image or a sound mean nothing; assets get files and bytes
        counted: dict[tuple[str, str], int] = {}
        for ref in entity.get("source", []):
            if ref.get("lines") is not None:
                continue  # A citation of some lines, not the file's lines.
            for path, loc in tables.get(ref.get("source"), {}).items():
                if covers(ref.get("path", ""), path):
                    counted[(ref["source"], path)] = loc
        if sum(counted.values()):
            entity.setdefault("metrics", {})["loc"] = sum(counted.values())
            used = True
    if used:
        doc.setdefault("metric_defs", {}).setdefault("loc", dict(LOC_DEF))


def _add_team(
    doc: dict[str, Any],
    workspace: Workspace,
    out: list[str] | None,
    renames: dict[str, str] | None = None,
) -> None:
    """Teams and owners from CODEOWNERS and the team file, over the files coverage counts."""
    from ..coverage import source_files

    files: dict[str, list[str]] = {}
    for source in doc.get("sources", []):
        root = workspace.roots.get(source.get("id", ""))
        if root is not None and root.is_dir():
            files[source["id"]] = source_files(
                root, source.get("ignore", []), source.get("x-include", [])
            )
    from ..team.assets import apply_metrics

    apply_metrics(doc, workspace.roots, files)
    report = apply_team(doc, workspace.roots, files, workspace.proposed_files(), renames)
    if out is not None:
        out += report.lines()


def _build_time() -> datetime:
    """Now, or ``SOURCE_DATE_EPOCH`` when set, so a build can be reproduced byte for byte."""
    epoch = os.environ.get("SOURCE_DATE_EPOCH", "").strip()
    if epoch.isdigit():
        return datetime.fromtimestamp(int(epoch), UTC)
    return datetime.now(UTC)


def _read_previous(workspace: Workspace) -> dict[str, Any] | None:
    if workspace.previous is None or not workspace.previous.is_file():
        return None
    try:
        loaded = json.loads(workspace.previous.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    return loaded if isinstance(loaded, dict) else None


def _ids_of(doc: dict[str, Any] | None) -> set[str]:
    entities = (doc or {}).get("entities", [])
    return {str(e["id"]) for e in entities if isinstance(e, dict) and e.get("id")}


def assemble(
    workspace: Workspace,
    *,
    model: str | None = None,
    profile: str | None = None,
    default_stylesheet: bool = True,
    only_source: str | None = None,
    now: datetime | None = None,
    team_report: list[str] | None = None,
    keep_ids: bool = False,
    carry_report: CarryReport | None = None,
    ids: str | None = None,
    canon_report: CanonReport | None = None,
    enrich_report: dict[str, int] | None = None,
) -> dict[str, Any]:
    """Merge a work folder's fragments into one atlas document.

    Raises :class:`AssembleError` if a fragment cannot be read or two disagree.
    The result is not validated here. Run ``codeatlas check`` on it.

    Each source's CODEOWNERS and ``.codeatlas/team.toml`` are folded in. What they
    said is appended to ``team_report`` when one is given.

    ``ids`` overrules the work folder's id policy. Under ``canonical`` missing metadata
    is filled (``enrich``), kinds and ids are settled by rule (:mod:`.canonical`) and
    every section is sorted, so the same
    fragments always give the same file, whatever order they were written in. Ids an
    earlier atlas (``previous``) already holds are never renamed.
    """
    files = workspace.fragment_files()
    if not files:
        raise AssembleError([f"No fragments in {workspace.fragments_dir}."])
    fragments, problems = workspace.read_fragments()
    if only_source:
        fragments = _for_source(fragments, only_source, set(workspace.roots))
    doc, clashes = merge_fragments(fragments)
    if problems or clashes:
        raise AssembleError(problems, clashes)
    if only_source:
        doc["sources"] = [s for s in doc.get("sources", []) if s.get("id") == only_source]
    problems = resolve_quotes(doc, workspace.roots)
    if problems:
        raise AssembleError(problems)
    for source in doc.get("sources", []):
        # `include` is a note to the tools, not part of the atlas format.
        if "include" in source:
            source["x-include"] = source.pop("include")

    policy = ids or workspace.ids
    old_doc = _read_previous(workspace)
    if policy == "canonical":
        # Missing roles, triggers, engines and protocols are filled here, so the atlas
        # file is never edited after assembling and the next assemble keeps them.
        from .propose import enrich_atlas

        doc, filled = enrich_atlas(doc, workspace=workspace)
        if enrich_report is not None:
            enrich_report.update(filled)
        canon_report = canon_report if canon_report is not None else CanonReport()
        doc = apply_canonical(doc, ids=True, report=canon_report,
                              keep=_ids_of(old_doc))  # fmt: skip
    # Region names are the scaffold's or the person's (``codeatlas regions``), never a
    # fragment's: two runs named the same region three ways.
    from .regionnames import apply_names

    apply_names(doc, workspace)

    doc["$schema"] = SCHEMA_URL
    doc["atlas_version"] = ATLAS_VERSION
    meta = doc.setdefault("meta", {})
    meta.setdefault("title", workspace.title)
    meta["generated_at"] = (now or _build_time()).strftime("%Y-%m-%dT%H:%M:%SZ")
    generator = {"name": "codeatlas-skill", "version": __version__, **workspace.generator}
    if model:
        generator["model"] = model
    if profile:
        generator["profile"] = profile
    generator["x-ids"] = policy
    meta["generator"] = {**generator, **meta.get("generator", {})}
    doc.setdefault("extensions", [{"pack": "core", "version": "0.1"}])
    doc["entities"] = _parents_first(doc.get("entities", []))
    _add_loc(doc, workspace)
    _add_team(doc, workspace, team_report, canon_report.renamed if canon_report else None)
    if old_doc is not None:
        doc, report = carry_forward(
            old_doc, doc, keep_ids=keep_ids, previous=workspace.previous
        )
        if report.proposed_renames and not keep_ids:
            (workspace.path / "renames.proposed.json").write_text(
                json.dumps({"rename": report.proposed_renames}, indent=2) + "\n",
                encoding="utf-8",
            )
        if carry_report is not None:
            carry_report.kept.update(report.kept)
            carry_report.proposed_renames.update(report.proposed_renames)
            carry_report.carried_fields.extend(report.carried_fields)
            carry_report.dropped.extend(report.dropped)
    if policy == "canonical":
        canonical_order(doc, previous=old_doc)
    assign_archetypes(doc, previous=old_doc)
    if default_stylesheet:
        doc["styles"] = default_styles(doc) + doc.get("styles", [])
    doc["layout"] = {**DEFAULT_LAYOUT, **doc.get("layout", {})}
    return {key: doc[key] for key in ORDER if key in doc} | {
        key: value for key, value in doc.items() if key not in ORDER
    }
