"""Runtime hints: how the running system names a thing, so live data can find it.

The atlas describes code. Monitoring describes processes, requests and log lines.
These hints join the two. The explorer writes them from what the code declares
(route decorators, logger names, service names), and ``codeatlas live`` reads
them to place each span, log line and error on the map. Nothing here is needed
to draw the map; an atlas without hints still gets live data placed by file
paths and module names, only with less precision.
"""

from __future__ import annotations

from pydantic import Field

from .common import AtlasModel, NonEmptyStr


class RuntimeHints(AtlasModel):
    """Names this thing goes by at runtime. Every list is matched as globs (`*`, `?`)."""

    service: NonEmptyStr | None = Field(
        default=None,
        description=(
            "`service.name` of the process this thing runs as. Usually on a repository or "
            "deployable."
        ),
    )
    routes: list[NonEmptyStr] = Field(
        default_factory=list,
        description="HTTP routes it serves, as `METHOD /path/{param}`, or `/path` for any method.",
    )
    loggers: list[NonEmptyStr] = Field(
        default_factory=list,
        description="Logger names or prefixes, such as `app.routes.games` or `MyApp.Games.*`.",
    )
    functions: list[NonEmptyStr] = Field(
        default_factory=list,
        description=(
            "Fully qualified function names or prefixes, as in `code.function.name` and stack "
            "frames."
        ),
    )
    spans: list[NonEmptyStr] = Field(
        default_factory=list, description="Span names it produces, such as `games.fetch_*`."
    )
    attributes: dict[str, NonEmptyStr] = Field(
        default_factory=dict,
        description=(
            "Any other attribute to match, name to glob, such as `messaging.destination.name`."
        ),
    )
    hosts: list[NonEmptyStr] = Field(
        default_factory=list,
        description=(
            "Hosts an outside service answers on, as globs such as `api.stripe.com` or "
            "`*.openai.com`. A client call whose `server.address` (or URL) matches lands here."
        ),
    )
