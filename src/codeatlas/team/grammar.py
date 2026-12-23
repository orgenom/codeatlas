"""The questions an atlas can be asked, read from ``questions.json``.

The same file feeds the viewer's Find box, so a question means the same thing in both. A new
way to ask something is one more pattern there; a new kind of question also needs an answerer
in :mod:`codeatlas.team.ask` and in ``viewer/src/team/ask.ts``.
"""

from __future__ import annotations

import json
import re
from functools import lru_cache
from importlib import resources
from typing import Any


@lru_cache(maxsize=1)
def grammar() -> dict[str, Any]:
    """The whole file: question patterns, and the words and link kinds the answers go by."""
    text = resources.files("codeatlas.team").joinpath("questions.json").read_text(encoding="utf-8")
    return json.loads(text)


@lru_cache(maxsize=1)
def _shapes() -> list[tuple[str, list[re.Pattern[str]]]]:
    return [
        (s["shape"], [re.compile(p.replace("(?<x>", "(?P<x>"), re.I) for p in s["patterns"]])
        for s in grammar()["shapes"]
    ]


def examples() -> list[str]:
    """One question of each kind, for help texts."""
    return [s["example"] for s in grammar()["shapes"]]


def parse(question: str) -> tuple[str, str]:
    """The question's shape and its subject. Anything else is a `where is` search."""
    text = question.strip().replace("\u2019", "'")
    for shape, patterns in _shapes():
        for pattern in patterns:
            if match := pattern.match(text):
                return shape, (match.groupdict().get("x") or "").strip()
    return "where", text.rstrip("?").strip()


def loses(question: str, subject: str) -> bool | None:
    """Whether a "what breaks" question is about losing a part (True) or changing it (False).

    None when the question does not say. The subject is left out of the look: "changelog" is
    not a change.
    """
    rest = re.sub(rf"(?<!\w){re.escape(subject)}(?!\w)", " ", question)
    if re.search(grammar()["changing"], rest, re.I):
        return False
    return True if re.search(grammar()["losing"], rest, re.I) else None
