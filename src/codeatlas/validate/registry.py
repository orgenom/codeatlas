"""The check registry.

A check is a function taking a :class:`Context` and returning diagnostics. It
joins a pass with the :func:`check` decorator. Third parties add checks by
exposing a module through the ``codeatlas.checks`` entry point group: importing
the module is enough, since the decorator does the registering.
"""

from __future__ import annotations

from collections.abc import Callable, Iterable
from importlib import metadata
from typing import Literal

from .context import Context
from .report import Diagnostic

PassName = Literal["references", "vocabulary", "lint", "sources"]
Check = Callable[[Context], Iterable[Diagnostic]]

#: Passes in the order they run. A pass is skipped if an earlier one found errors.
PASSES: tuple[PassName, ...] = ("references", "vocabulary", "lint", "sources")

_checks: dict[PassName, list[Check]] = {name: [] for name in PASSES}
_plugins_loaded = False


def check(pass_name: PassName) -> Callable[[Check], Check]:
    """Register a function as a check in the given pass."""

    def register(fn: Check) -> Check:
        if fn not in _checks[pass_name]:
            _checks[pass_name].append(fn)
        return fn

    return register


def checks_for(pass_name: PassName) -> list[Check]:
    global _plugins_loaded
    if not _plugins_loaded:
        _plugins_loaded = True
        from . import checks as _builtin  # noqa: F401  (importing registers them)

        for ep in metadata.entry_points(group="codeatlas.checks"):
            ep.load()
    return list(_checks[pass_name])
