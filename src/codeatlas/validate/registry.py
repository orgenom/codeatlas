"""The check registry.

A check is a function taking a :class:`Context` and returning diagnostics. It
joins a pass with the :func:`check` decorator. Third parties add checks by
exposing a module through the ``codeatlas.checks`` entry point group: importing
the module is enough, since the decorator does the registering.
"""

from __future__ import annotations

from collections.abc import Callable, Iterable
from typing import Literal

from ..registry import Registry
from .context import Context
from .report import Diagnostic

PassName = Literal["references", "vocabulary", "lint", "sources"]
Check = Callable[[Context], Iterable[Diagnostic]]

#: Passes in the order they run. A pass is skipped if an earlier one found errors.
PASSES: tuple[PassName, ...] = ("references", "vocabulary", "lint", "sources")


def _builtins() -> None:
    from . import checks as _builtin  # noqa: F401  (importing registers them)


#: Every check with its pass, by ``module.function``. Plugins: ``codeatlas.checks``.
CHECKS: Registry[tuple[PassName, Check]] = Registry(
    "check", group="codeatlas.checks", builtins=_builtins
)


def check(pass_name: PassName) -> Callable[[Check], Check]:
    """Register a function as a check in the given pass."""

    def register(fn: Check) -> Check:
        CHECKS.register(f"{fn.__module__}.{fn.__qualname__}", (pass_name, fn))
        return fn

    return register


def checks_for(pass_name: PassName) -> list[Check]:
    return [fn for in_pass, fn in CHECKS.values() if in_pass == pass_name]
