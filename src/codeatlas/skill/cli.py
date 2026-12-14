"""The ``codeatlas skill`` commands."""

from __future__ import annotations

import argparse
from pathlib import Path
from typing import TYPE_CHECKING, Any

from .profile import ProfileError, install, load_profile, profiles

if TYPE_CHECKING:
    from ..commands import CliContext


def register(sub: Any, ctx: CliContext) -> None:
    def cmd_skill(args: argparse.Namespace) -> int:
        if args.action == "list":
            for name, profile in sorted(profiles().items()):
                print(f"{name:<10} {profile.description}  (installs to {profile.default_target})")
            return 0
        try:
            profile = load_profile(args.profile)
            target = Path(args.target or profile.default_target)
            written = install(profile, target, cli=args.cli)
        except ProfileError as exc:
            raise SystemExit(str(exc)) from exc
        for path in written:
            print(f"Wrote {path}")
        return 0

    k = sub.add_parser("skill", help="Install the exploration skill for an agent host.")
    k.add_argument("action", choices=("install", "list"))
    k.add_argument("--profile", default="claude", help="A profile name or a profile folder.")
    k.add_argument("--target", help="Where to write. Defaults to the profile's own target.")
    k.add_argument(
        "--cli",
        default="codeatlas",
        help='How the agent should call this tool, for example "uv run codeatlas".',
    )
    k.set_defaults(func=cmd_skill)
