"""Hands the tools to the Model Context Protocol. The only module that needs the ``mcp`` extra."""

from __future__ import annotations

import functools
import inspect
import typing
from collections.abc import Callable

from mcp.server import MCPServer
from mcp.types import ToolAnnotations

from .. import __version__
from .atlas import AtlasFile
from .tools import TOOLS

INSTRUCTIONS = """\
A map of the codebase '{title}': its parts, what uses what, how things happen step by step, who \
owns them, and the rules and risks people wrote down. It is made from the code and answers in one \
call what would take many searches. Start with atlas_overview in code you do not know, atlas_part \
before you edit a part, and atlas_impact with the paths you change. The map can be behind the \
code: read the file before you rely on a detail."""


def bind(tool: Callable[..., str], atlas: AtlasFile) -> Callable[..., str]:
    """A tool without its first argument, which the agent must not see."""
    signature = inspect.signature(tool)
    hints = typing.get_type_hints(tool)
    first, *rest = signature.parameters.values()

    @functools.wraps(tool)
    def call(*args: object, **kwargs: object) -> str:
        return tool(atlas, *args, **kwargs)

    # The protocol library reads these, and would follow `__wrapped__` back to the tool.
    del call.__wrapped__
    call.__annotations__ = {k: v for k, v in hints.items() if k != first.name}
    call.__signature__ = signature.replace(  # type: ignore[attr-defined]
        parameters=[p.replace(annotation=hints.get(p.name, p.annotation)) for p in rest],
        return_annotation=str,
    )
    return call


def build(atlas: AtlasFile) -> MCPServer:
    server = MCPServer(
        "codeatlas",
        title=f"CodeAtlas: {atlas.title}",
        instructions=INSTRUCTIONS.format(title=atlas.title),
        version=__version__,
        # Standard error is the client's log. It only needs what went wrong.
        log_level="WARNING",
    )
    for name, tool in TOOLS.items():
        server.tool(
            name=name,
            description=" ".join((inspect.getdoc(tool) or "").split()),
            annotations=ToolAnnotations(
                read_only_hint=True, idempotent_hint=True, open_world_hint=False
            ),
            structured_output=False,
        )(bind(tool, atlas))
    return server


def serve(atlas: AtlasFile) -> None:
    build(atlas).run("stdio")
