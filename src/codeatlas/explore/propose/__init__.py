"""Tier-0 deterministic proposers and atlas enrichment.

Zero-LLM heuristics inspect surveys, fragments, and source files to:

- propose split candidates, datastores, tables, interfaces, triggers, jobs, roles,
  providers, and candidate links (``codeatlas propose``), and
- deterministically enrich existing fragments or assembled atlases with canonical
  metadata and ``x-prov`` provenance (``codeatlas enrich``).
"""

from __future__ import annotations

from . import builtin as builtin  # noqa: F401 -- registers built-in proposers
from . import words as words  # noqa: F401 -- registers `names` and `words`
from .builtin import propose_workspace
from .enrich import enrich_atlas
from .rules import (
    ENGINE_ALIASES,
    ENGINE_FAMILY,
    PROPOSERS,
    PROTOCOLS,
    PROVIDER_SDKS,
    ROLE_TAGS,
    TRIGGERS,
    ProposeContext,
    Proposer,
    engine_family,
    normalize_engine,
    proposer,
    proposers,
    run_proposers,
    set_prov,
)

__all__ = [
    "ENGINE_ALIASES",
    "ENGINE_FAMILY",
    "PROPOSERS",
    "PROTOCOLS",
    "PROVIDER_SDKS",
    "ROLE_TAGS",
    "TRIGGERS",
    "ProposeContext",
    "Proposer",
    "enrich_atlas",
    "engine_family",
    "normalize_engine",
    "propose_workspace",
    "proposer",
    "proposers",
    "run_proposers",
    "set_prov",
]
