"""Deterministic atlas enrichment with ``x-prov`` provenance."""

from __future__ import annotations

import copy
from pathlib import Path
from typing import Any

from ..workspace import Workspace
from .rules import ProposeContext, run_proposers

#: Proposers that enrich metadata on existing items in place without inventing new entities.
ENRICH_PROPOSERS: tuple[str, ...] = ("names", "stores", "interfaces", "triggers", "roles")


def enrich_atlas(
    doc: dict[str, Any],
    *,
    workspace: Workspace | None = None,
    surveys: dict[str, dict[str, Any]] | None = None,
    roots: dict[str, Path] | None = None,
) -> tuple[dict[str, Any], dict[str, int]]:
    """Return an enriched copy of ``doc`` plus counts of deterministic updates by rule.

    Only fills missing canonical fields (a repository's ``name``, ``role:*`` tags, ``attrs.engine``,
    ``attrs.family``, ``attrs.protocol``, ``attrs.trigger``, ``attrs.schedule``)
    and normalises engine aliases, recording every change under ``x-prov``.
    Human-authored fields are never overwritten.
    """
    enriched = copy.deepcopy(doc)
    loaded_surveys = dict(surveys or {})
    loaded_roots = dict(roots or {})
    if workspace is not None:
        loaded_roots = {**workspace.roots, **loaded_roots}
        for sid in workspace.roots:
            if sid not in loaded_surveys and (s := workspace.read_survey(sid)) is not None:
                loaded_surveys[sid] = s
    ctx = ProposeContext(doc=enriched, surveys=loaded_surveys, roots=loaded_roots)
    result = run_proposers(ctx, only=ENRICH_PROPOSERS)
    return enriched, dict(result["applied"])
