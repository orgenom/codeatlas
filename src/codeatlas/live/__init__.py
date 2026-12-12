"""Live data on the map: traces, metrics, logs and errors from a running system.

The atlas stays a static description of the code. Live data is a second layer,
keyed by atlas ids, that ``codeatlas view --live`` feeds to the page:

    adapters   one per monitoring stack, each turns what it reads into Events
    resolve    places each Event on an entity, with a confidence and a reason
    aggregate  rolls placed Events into windows: rates, errors, durations, logs
    hub        runs the adapters, owns the resolver and aggregator, streams to the page

Nothing here needs more than the standard library. Adapters that need a client
library say so and are skipped, with a message, when it is missing.
"""

from __future__ import annotations

from .events import Event, Frame

__all__ = ["Event", "Frame"]
