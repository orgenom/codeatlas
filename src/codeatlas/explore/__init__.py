"""Exploration support: the deterministic half of writing an atlas.

An agent judges what matters. This package measures what can be known for
certain (:mod:`survey`), merges what the agent writes (:mod:`fragments`,
:mod:`assemble`) and decides whether the result is finished (:mod:`gates`,
:mod:`check`).
"""

from __future__ import annotations

from .assemble import AssembleError, assemble
from .check import CheckResult, run_check
from .fragments import Clash, merge_fragments
from .survey import survey_source
from .workspace import Workspace

__all__ = [
    "AssembleError",
    "CheckResult",
    "Clash",
    "Workspace",
    "assemble",
    "merge_fragments",
    "run_check",
    "survey_source",
]
