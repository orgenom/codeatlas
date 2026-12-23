"""Finding the part a phrase names: by id, path, name, the team's word for it, then by words.

The viewer's copy is ``viewer/src/team/find.ts``. ``npm run gen:check`` fails when the two
answer differently.
"""

from __future__ import annotations

import re
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any

from ..paths import covers, normalise
from .grammar import grammar

#: How many near misses to name.
MAX_OTHERS = 3


def split(text: str) -> list[str]:
    return [w for w in re.split(r"[^a-z0-9]+", text.lower()) if w]


def singular(word: str) -> str:
    return word[:-1] if len(word) > 3 and word.endswith("s") and not word.endswith("ss") else word


def words(text: str) -> set[str]:
    return {singular(w) for w in split(text)}


def root(word: str) -> str:
    """A word with its ending cut, so "placing" and "placed", "validation" and "validator" meet.

    One ending comes off, then a last "at" ("validat"), so what is left is short but the same.
    """
    for end in grammar()["endings"]:
        if word.endswith(end) and len(word) - len(end) >= 3 and not word.endswith("ss"):
            word = word[: -len(end)]
            break
    return word[:-2] if word.endswith("at") and len(word) > 5 else word


def roots(text: str) -> set[str]:
    return {root(w) for w in split(text) if w not in grammar()["small_words"]}


@dataclass
class Match:
    """What a phrase names. ``score`` is 1 for its own name, less when only some words fit."""

    id: str | None
    score: float = 0.0
    #: True for an id, a path, a full name or an agreed word; False for a guess by words.
    exact: bool = False
    #: Other parts the words fit as well, or the choices when nothing was picked.
    others: list[str] = field(default_factory=list)
    #: True when the phrase was a file or a folder.
    path: bool = False


def looks_like_path(subject: str) -> bool:
    return "/" in subject or bool(re.search(r"\w\.\w+$", subject))


def by_path(doc: dict[str, Any], path: str) -> list[str]:
    """The deepest entities whose source covers a file or folder, the code itself first."""
    path = normalise(path)
    code: list[str] = grammar()["code"]
    best: list[tuple[int, int, str]] = []
    for entity in doc.get("entities", []):
        for ref in entity.get("source", []):
            where = normalise(ref.get("path", ""))
            if where in ("", ".") or not covers(where, path):
                continue
            kind = entity.get("kind")
            rank = code.index(kind) if kind in code else len(code)
            best.append((-len(where), rank, entity["id"]))
            break
    best.sort()
    return [ident for depth, _, ident in best if depth == best[0][0]]


def match(doc: dict[str, Any], subject: str, least: float = 0.5) -> Match:
    """The entity a phrase names. ``least`` is the share of its words that must fit."""
    entities = doc.get("entities", [])
    by_id = {e["id"]: e for e in entities}
    if subject in by_id:
        return Match(subject, 1, True)
    low = subject.lower().strip()
    exact = [
        e["id"]
        for e in entities
        if (name := e.get("name", "").lower()) in (low, f"{low}.py")
        or name.rsplit(".", 1)[0] == low
    ] or [i for i in by_id if i.rsplit("/", 1)[-1].lower() == low]
    if exact:
        # The biggest thing with that name.
        exact.sort(key=lambda i: (_depth(by_id, i), i))
        return Match(exact[0], 1, True, exact[1 : 1 + MAX_OTHERS])
    if looks_like_path(subject):
        found = by_path(doc, subject)
        if found:
            return Match(found[0], 1, True, found[1 : 1 + MAX_OTHERS], True)
    for term in doc.get("terms", []):
        if any(n.lower() == low for n in [term["term"], *term.get("aliases", [])]):
            target = next((m for m in term.get("maps", []) if m in by_id), None)
            if target:
                return Match(target, 1, True)
    if named := _by_folder(entities, low):
        named.sort(key=lambda i: (_depth(by_id, i), i))
        return Match(named[0], 1, True, named[1 : 1 + MAX_OTHERS])
    want = words(subject) - {"the", "a", "an"}
    if not want:
        return Match(None)
    return (
        _by_words(entities, want, words, least)
        or _by_words(entities, roots(subject), roots, least)
        or _by_kind(entities, want)
    )


def _by_folder(entities: list[dict[str, Any]], low: str) -> list[str]:
    """The parts whose code is a folder of that name: "postgresql" for `src/postgresql`."""
    return [
        e["id"]
        for e in entities
        if any(
            normalise(r.get("path", "")).lower().split("/")[-1] == low for r in e.get("source", [])
        )
    ]


def _by_words(
    entities: list[dict[str, Any]], want: set[str], cut: Callable[[str], set[str]], least: float
) -> Match | None:
    scored: list[tuple[float, float, int, str]] = []
    for e in entities if want else []:
        names = [cut(e.get("name", "")), cut(e["id"].rsplit("/", 1)[-1])]
        have = names[0] | names[1] | cut(" ".join(e.get("tags", [])))
        score = len(want & have) / len(want)
        if score > 0 and score >= least:
            # "payment provider" is nearer to `payment` than to `image-provider`: none of its
            # name is left over.
            whole = max(len(want & n) / len(n) if n else 0 for n in names)
            scored.append((-score, -whole, len(e["id"]), e["id"]))
    if not scored:
        return None
    scored.sort()
    top = scored[0]
    close = [s[3] for s in scored[1:] if s[0] == top[0]]
    return Match(top[3], -top[0], False, close[:MAX_OTHERS])


def holds(doc: dict[str, Any], subject: str) -> str | None:
    """The part that holds things of this name: "service" is held by "Shop services"'s
    ``services``. The outermost, when several do."""
    want = words(subject)
    by_id = {e["id"]: e for e in doc.get("entities", [])}
    parents = {e.get("parent") for e in by_id.values()}
    fits = [
        i
        for i, e in by_id.items()
        if i in parents and want in (words(e.get("name", "")), words(i.rsplit("/", 1)[-1]))
    ]
    return min(fits, key=lambda i: (_depth(by_id, i), i)) if want and fits else None


def _by_kind(entities: list[dict[str, Any]], want: set[str]) -> Match:
    """No name fits: try what things are ("the database") and what they are built with."""
    same = {singular(k): v for k, v in grammar()["same_word"].items()}
    want = {same.get(w, w) for w in want}
    fits = [
        e["id"]
        for e in entities
        if want <= words(" ".join(e.get("tech", []))) | {e.get("kind", "")}
    ]
    if len(fits) == 1:
        return Match(fits[0], 0.5)
    return Match(None, others=sorted(fits, key=lambda i: (len(i), i))[:MAX_OTHERS])


def _depth(by_id: dict[str, dict[str, Any]], ident: str) -> int:
    n = 0
    while (ident := by_id.get(ident, {}).get("parent") or "") and n < 50:
        n += 1
    return n


def find_entity(doc: dict[str, Any], subject: str) -> str | None:
    return match(doc, subject).id
