"""``codeatlas mcp``: serve an atlas to coding agents."""

from __future__ import annotations

import argparse
from importlib.util import find_spec
from pathlib import Path
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from ..commands import CliContext


#: The name codeatlas on PyPI is another project's, so none of these fetches it from there.
MISSING = """codeatlas mcp needs the 'mcp' package, which is not installed with codeatlas.
  uv tool:  run your uv tool install line again with  --with "mcp>=2,<3"
  pipx:     pipx inject codeatlas "mcp>=2,<3"
  pip:      pip install "mcp>=2,<3\""""


def register(sub: Any, ctx: CliContext) -> None:
    p = sub.add_parser(
        "mcp",
        help="Let coding agents ask the atlas: a Model Context Protocol server on standard input "
        "and output.",
    )
    p.add_argument(
        "file",
        type=Path,
        nargs="?",
        help="The atlas. Without it, the one *.atlas.json in the working folder.",
    )
    ctx.add_roots(p)
    p.set_defaults(func=lambda args: cmd_mcp(args, ctx))


def cmd_mcp(args: argparse.Namespace, ctx: CliContext) -> int:
    from .atlas import AtlasFile, find_atlas

    if find_spec("mcp") is None:
        raise SystemExit(MISSING)
    atlas = AtlasFile(args.file or find_atlas(Path.cwd()), ctx.work_roots(args))
    atlas.graph  # noqa: B018 - a bad file is refused now, not at the first question
    from .server import serve

    serve(atlas)
    return 0
