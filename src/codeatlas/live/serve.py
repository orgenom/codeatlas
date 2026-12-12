"""Setting up the hub for ``codeatlas view --live``, and answering its HTTP calls.

Kept apart from ``viewer.py`` so the viewer only gains a few lines, and so the
live routes can be tested without a browser.
"""

from __future__ import annotations

import json
import queue
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs

from .config import ConfigError, LiveConfig, SourceConfig, config_path, load
from .hub import Hub

#: Seconds between keep-alive comments on the stream, so proxies and browsers keep it open.
PING = 15.0
MAX_DEPTH = 4


def read_atlas(path: Path) -> dict[str, Any]:
    data = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(data, dict):
        raise ConfigError(f"{path}: not an atlas")
    return data


def child_atlases(
    path: Path, atlas: dict[str, Any], prefix: str = "", depth: int = 0
) -> dict[str, dict[str, Any]]:
    """Child atlases on disk, by the id the viewer gives the entity they hang under."""
    found: dict[str, dict[str, Any]] = {}
    if depth >= MAX_DEPTH:
        return found
    for entity in atlas.get("entities", []):
        href = (entity.get("child_atlas") or {}).get("href")
        if not href or "://" in href:
            continue
        target = (path.parent / href).resolve()
        try:
            child = read_atlas(target)
        except (OSError, ValueError, ConfigError):
            continue
        under = prefix + entity["id"]
        found[under] = child
        found.update(child_atlases(target, child, f"{under}::", depth + 1))
    return found


def make_hub(
    atlas_path: Path,
    *,
    config: Path | None = None,
    demo: bool = False,
    otlp_port: int | None = None,
    atlas: dict[str, Any] | None = None,
) -> Hub:
    atlas = atlas if atlas is not None else read_atlas(atlas_path)
    path = config or config_path(atlas_path)
    if config is not None and not path.is_file():
        raise ConfigError(f"{path}: no such live file")
    live = load(path) if path.is_file() else LiveConfig(path=None)
    if demo:
        live.sources = [SourceConfig("demo", "demo", {})]
    if not live.sources:
        live.sources = [SourceConfig("otlp", "otlp", {})]
    if otlp_port is not None:
        for source in live.sources:
            if source.adapter == "otlp":
                source.options["port"] = otlp_port
    return Hub(atlas, live, base=path.parent, children=child_atlases(atlas_path, atlas))


def endpoints(token: str) -> dict[str, str]:
    """What the page is told in /api/config."""
    return {
        "stream": f"/api/live/stream?token={token}",
        "state": "/api/live/state",
        "unplaced": "/api/live/unplaced",
        "trace": "/api/live/trace",
        "flow": "/api/live/flow",
        "past": "/api/live/past",
        "otlp": "/v1/",
    }


def answer(hub: Hub, route: str, query: str) -> tuple[int, Any]:
    """The JSON calls under /api/live/. The caller has checked the token."""
    q = parse_qs(query)

    def one(key: str, default: str = "") -> str:
        return q.get(key, [default])[0]

    if route == "state":
        return 200, hub.state()
    if route == "unplaced":
        return 200, hub.unplaced(int(one("limit", "100") or 100))
    if route == "trace":
        found = hub.trace(one("id"))
        return (200, found) if found else (404, {"error": "that trace is not kept"})
    if route == "flow":
        return 200, hub.flow_traces(one("id"), int(one("limit", "20") or 20))
    if route == "past":
        try:
            at = float(one("at"))
        except ValueError:
            return 400, {"error": "at must be a unix time"}
        return 200, hub.past(at, int(float(one("window", "60") or 60)))
    if route == "history":
        return 200, {"times": hub.history_times()}
    return 404, {"error": "not a live call"}


def stream(hub: Hub, write: Any) -> None:
    """Server-sent events until the page goes away.

    ``write`` sends bytes and raises when it cannot.
    """
    sub = hub.subscribe()
    try:
        write(b"retry: 3000\n\n")
        write(b"event: state\ndata: " + json.dumps(hub.state()).encode() + b"\n\n")
        while True:
            try:
                message = sub.get(timeout=PING)
            except queue.Empty:
                write(b": ping\n\n")
                continue
            if message is None:
                return
            write(b"data: " + json.dumps(message).encode() + b"\n\n")
    except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError, OSError):
        return
    finally:
        hub.unsubscribe(sub)
