"""``codeatlas live snapshot``: freeze a window of live data into a file beside the atlas.

The file, ``<name>.runtime.json``, holds the same numbers the live map shows,
so the viewer can draw a past window without any server: open the atlas and
the snapshot is found beside it like the history overlay. Each entity's
numbers are also written as overlay metrics (``live_rate`` and the rest), so
they can colour, size and filter the map like any other metric.
"""

from __future__ import annotations

import time
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from ..model.overlay import OVERLAY_VERSION, Overlay
from .hub import Hub, Ingestor


def snapshot_path(atlas: Path) -> Path:
    name = atlas.name
    for suffix in (".atlas.json", ".json"):
        if name.endswith(suffix):
            name = name[: -len(suffix)]
            break
    return atlas.with_name(f"{name}.runtime.json")


def take(hub: Hub, start: float, end: float, *, listen: float = 0.0) -> dict[str, Any]:
    """Read ``[start, end]`` from every source that can read the past, plus ``listen`` seconds of
    pushed data.
    """
    ingestor = Ingestor(hub.resolver, hub.config)
    errors: list[str] = []
    for adapter in hub.adapters:
        if not adapter.can_backfill:
            continue
        try:
            events = adapter.backfill(start, end)
        except Exception as exc:  # noqa: BLE001
            errors.append(f"{adapter.id}: {exc}")
            continue
        for event in events:
            event.source = event.source or adapter.id
        ingestor.ingest(sorted(events, key=lambda e: e.time), end)
    if listen > 0:
        hub.ingestor = ingestor
        hub.start()
        time.sleep(listen)
        hub.stop()
        end = time.time()
    ingestor.flush(end + 10)
    snap = ingestor.snapshot(end)
    for edge in snap["edges"]:
        edge["drawn"] = hub.drawn(edge["a"], edge["b"])
    window = max(1, int(end - start))
    metrics: dict[str, dict[str, dict[str, float]]] = {}
    pick = 2 if window > 300 else (1 if window > 60 else 0)
    for ident, entry in snap["entities"].items():
        m: dict[str, float] = {}
        if entry.get("w"):
            count, errs, _p50, p95, _mean = entry["w"][pick]
            span = (60, 300, 900)[pick]
            m["live_rate"] = round(count / span, 3)
            m["live_errors"] = round(errs / count, 4) if count else 0.0
            if p95 is not None:
                m["live_p95"] = p95
        if entry.get("logs"):
            m["live_logs"] = sum(entry["logs"][pick])
        if entry.get("level") is not None:
            m["live_level"] = entry["level"]
        if m:
            metrics[ident] = {"metrics": m}
    doc: dict[str, Any] = {
        "overlay_version": OVERLAY_VERSION,
        "kind": "runtime",
        "generated_at": datetime.now(UTC).isoformat(timespec="seconds"),
        "window": {"start": round(start, 3), "end": round(end, 3)},
        "sources": hub.sources(),
        "errors": errors,
        "metric_defs": {
            "live_rate": {
                "label": "Requests",
                "unit": "a second",
                "description": "Requests arriving here, from live data.",
            },
            "live_errors": {
                "label": "Errors",
                "description": "Share of requests here that failed, 0 to 1.",
            },
            "live_p95": {
                "label": "Slowest 5%",
                "unit": "ms",
                "description": "95th percentile time spent here.",
            },
            "live_logs": {
                "label": "Log lines",
                "unit": "lines",
                "description": "Log lines placed here in the window.",
            },
            "live_level": {
                "label": "How full",
                "description": "Used over limit, 0 to 1, from gauges.",
            },
        },
        "entities": metrics,
        "live": snap
        | {"unplaced": hub.resolver.unplaced_list(50), "revisions": hub.revision_check()},
    }
    # A snapshot is an overlay: the validator and the viewer read it with the same model.
    Overlay.model_validate(doc)
    return doc
