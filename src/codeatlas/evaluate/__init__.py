"""Skill evaluation: does a change to the instructions make atlases better?

A skill run writes an atlas. :func:`evaluate` scores it against an
expectations file written by someone who knows the codebase: the entry points,
links, outside services and flows a good atlas has, and the things it must not
have. Matching is by path and name, so runs that chose different ids compare.
"""

from __future__ import annotations

from .expect import Expectations, ExpectError, load_expectations
from .richness import FamilyScore, RichnessReport, score_atlas
from .score import Category, EvalContext, EvalResult, categories, category, evaluate

__all__ = [
    "Category",
    "EvalContext",
    "EvalResult",
    "ExpectError",
    "Expectations",
    "FamilyScore",
    "RichnessReport",
    "categories",
    "category",
    "evaluate",
    "load_expectations",
    "score_atlas",
]
