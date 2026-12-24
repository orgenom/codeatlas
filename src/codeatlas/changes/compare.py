"""Which two points of the code to compare, from a few words.

==================  =====================================================================
``branch``          this branch since it left the default one, with what is not committed
``work``            what is not committed yet
``map``             what was committed since the map was made
``feature``         another branch, since it left the default one
``v1.2``, ``main``  a point this code already contains, up to the files as they are now
``a..b``            from ``a`` to ``b``; with three dots, from where ``b`` left ``a``
``#43``             a pull request, fetched from ``origin``; ``release...#43`` names its base
==================  =====================================================================

The first three are in :data:`COMPARISONS`: what the viewer offers by itself. An installed
package adds one through the ``codeatlas.comparisons`` entry point group:

    @COMPARISONS.register("week")
    def week(at: Checkout) -> Span | None: ...
"""

from __future__ import annotations

import re
from collections.abc import Callable
from dataclasses import dataclass
from functools import cached_property
from pathlib import Path
from typing import Any

from ..registry import Registry
from .git import ChangeError, Repo

_PULL = re.compile(r"(?:#|pr/|pull/)(\d+)", re.I)


@dataclass(frozen=True)
class Span:
    """From one commit to another, or to the files as they are now (``head`` None)."""

    base: str
    head: str | None
    title: str


@dataclass
class Checkout:
    """One source of the map, and where it is on this machine."""

    source: dict[str, Any]
    repo: Repo
    atlas: Path | None = None

    @cached_property
    def mapped(self) -> str | None:
        """The commit the map was made from.

        That commit can be gone (its branch was squashed or rebased). Then the commit that last
        saved the map stands in, when the map is kept in the same repository.
        """
        found = self.repo.commit(self.source.get("revision"))
        if found or self.atlas is None or self.repo.shallow:
            return found
        return self.repo.last_change(self.atlas.resolve())


#: Comparisons that need nothing typed, in the order they are offered. None when it has no
#: meaning here (on the default branch, nothing sets this branch apart).
COMPARISONS: Registry[Callable[[Checkout], Span | None]] = Registry(
    "comparison", group="codeatlas.comparisons", tolerant=True
)


@COMPARISONS.register("branch")
def branch(at: Checkout) -> Span | None:
    head, default = at.repo.head, at.repo.default
    base = at.repo.fork(default, head) if head and default else None
    if base is None or base == head:
        return None
    return Span(base, None, f"{at.repo.branch or 'This checkout'} since {_short(default)}")


@COMPARISONS.register("work")
def work(at: Checkout) -> Span | None:
    head = at.repo.head
    return Span(head, None, "Not committed yet") if head else None


@COMPARISONS.register("map")
def since_map(at: Checkout) -> Span | None:
    head, mapped = at.repo.head, at.mapped
    if head is None or mapped is None or at.repo.contains(head, mapped):
        return None
    return Span(mapped, head, "Since the map was made")


def span(at: Checkout, spec: str, *, fetch: bool = True) -> Span | None:
    """The two points a few words name, or None when this checkout does not know them.

    ``fetch`` False keeps to what is already on this machine.
    """
    if spec in COMPARISONS:
        return COMPARISONS.get(spec)(at)
    parts = re.fullmatch(r"(.*?)(\.{2,3})(.*)", spec)
    if parts:
        left, dots, right = parts.groups()
        a, b = _point(at, left or "HEAD", fetch), _point(at, right or "HEAD", fetch)
        if a is None or b is None:
            return None
        if dots == "...":
            return Span(_fork(at, a, b), b, f"{right or 'HEAD'} since {left or 'HEAD'}")
        return Span(a, b, f"{left or 'HEAD'} to {right or 'HEAD'}")
    point = _point(at, spec, fetch)
    head, default = at.repo.head, at.repo.default
    if point is None or head is None:
        return None
    if not _PULL.fullmatch(spec):
        if at.repo.contains(point, head):
            return Span(point, None, f"Since {_short(spec)}")
        if default and point == at.repo.commit(default):
            return Span(_fork(at, point, head), None, f"Since {_short(spec)}")
    into = at.repo.commit(default) or head
    # A pull request says by itself what it goes into.
    title = _pull(spec) or f"{_short(spec)} since {_short(default or 'HEAD')}"
    if at.repo.contains(point, into):
        base = at.repo.before_merge(point, into)
        return Span(base, point, f"{_pull(spec) or _short(spec)}, merged") if base else None
    return Span(_fork(at, into, point), point, title)


def _point(at: Checkout, name: str, fetch: bool) -> str | None:
    pull = _PULL.fullmatch(name)
    if pull and not fetch:
        raise ChangeError("A pull request has to be fetched first: check out its branch.")
    return at.repo.fetch_pull(int(pull[1])) if pull else at.repo.commit(name)


def _fork(at: Checkout, a: str, b: str) -> str:
    base = at.repo.fork(a, b)
    if base is None:
        more = " Fetch the rest first: git fetch --unshallow." if at.repo.shallow else ""
        raise ChangeError(f"{a[:7]} and {b[:7]} share no history here.{more}")
    return base


def _pull(spec: str) -> str | None:
    found = _PULL.fullmatch(spec)
    return f"Pull request #{found[1]}" if found else None


def _short(ref: str | None) -> str:
    return (ref or "").removeprefix("origin/")
