"""The groups of ``codeatlas`` subcommands, and what every command shares.

Every group adds its subcommands the same way, with a function ``register(sub, ctx)``. ``sub``
is argparse's subparsers object; ``ctx`` is a :class:`CliContext`, which reads ``--root``,
``--work`` and ``--pack`` the one way every command does, and adds those options.

The groups live in :data:`COMMANDS`, in the order ``codeatlas --help`` lists them. An installed
package adds a command of its own through the ``codeatlas.commands`` entry point group:

    [project.entry-points."codeatlas.commands"]
    mytool = "mypackage.cli:register"

    def register(sub, ctx):
        p = sub.add_parser("mytool", help="Do my thing to an atlas.")
        p.add_argument("file")
        ctx.add_roots(p)
        ctx.add_pack(p)
        p.set_defaults(func=lambda args: run(args.file, ctx.work_roots(args), ctx.registry(args)))

``func`` gets the parsed arguments and returns the exit code.
"""

from __future__ import annotations

import argparse
from collections.abc import Callable, Sequence
from pathlib import Path
from typing import Any

from .registry import Registry
from .vocab import PackError, load_registry
from .vocab import Registry as Vocabulary


class CliContext:
    """What every command group is given: the shared options, read and added one way."""

    def roots(self, pairs: Sequence[str]) -> dict[str, Path]:
        """``--root ID=PATH`` pairs, as source id to folder."""
        roots: dict[str, Path] = {}
        for pair in pairs:
            ident, sep, path = pair.partition("=")
            if not sep:
                raise SystemExit(f"--root expects <source-id>=<path>, got '{pair}'")
            roots[ident] = Path(path).expanduser()
        return roots

    def work_roots(self, args: argparse.Namespace) -> dict[str, Path]:
        """Roots from ``--work``'s work folder, overridden by any ``--root`` given directly."""
        roots: dict[str, Path] = {}
        if getattr(args, "work", None):
            from .explore.workspace import Workspace

            roots.update(Workspace.load(args.work).roots)
        roots.update(self.roots(getattr(args, "root", None) or []))
        return roots

    def registry(self, args: argparse.Namespace) -> Vocabulary:
        """The vocabulary: the built-in packs plus every ``--pack`` folder."""
        try:
            return load_registry(getattr(args, "pack", None) or [])
        except PackError as exc:
            raise SystemExit(f"Could not load pack: {exc}") from exc

    def add_roots(self, parser: argparse.ArgumentParser, *, work: bool = True) -> None:
        """``--root ID=PATH`` (repeatable) and, with ``work``, ``--work WORKDIR``."""
        parser.add_argument("--root", action="append", default=[], metavar="ID=PATH")
        if work:
            parser.add_argument(
                "--work", metavar="WORKDIR", help="Take local roots from a work folder."
            )

    def add_pack(self, parser: argparse.ArgumentParser) -> None:
        """``--pack DIR`` (repeatable), read by :meth:`registry`."""
        parser.add_argument(
            "--pack", action="append", metavar="DIR",
            help="Load an extra vocabulary pack folder (kinds, aspects, shapes).",
        )  # fmt: skip


#: The one context, since nothing in it varies between groups.
CONTEXT = CliContext()

Register = Callable[[Any, CliContext], None]


def _builtin_groups() -> None:
    for name, target in (
        ("map", "codeatlas.explore.instant:register"),
        ("core", "codeatlas.cli:register_core"),
        ("team", "codeatlas.team.cli:register"),
        ("changes", "codeatlas.changes.cli:register"),
        ("export", "codeatlas.cli:register_export"),
        ("explore", "codeatlas.explore.cli:register"),
        ("live", "codeatlas.live.cli:register"),
        ("skill", "codeatlas.skill.cli:register"),
        ("ecosystem", "codeatlas.explore.ecosystem_cli:register"),
        ("eval", "codeatlas.evaluate.cli:register"),
        ("mcp", "codeatlas.mcp.cli:register"),
    ):
        COMMANDS.register_lazy(name, target)


#: Groups of subcommands, by name, each a ``register(sub, ctx)``.
COMMANDS: Registry[Register] = Registry(
    "command group", group="codeatlas.commands", builtins=_builtin_groups, tolerant=True
)


def add_commands(sub: Any, ctx: CliContext = CONTEXT) -> None:
    """Add every group's subcommands to ``sub``, built-ins first."""
    for register in COMMANDS.values():
        register(sub, ctx)
