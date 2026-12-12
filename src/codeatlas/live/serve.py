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

from .adapters.base import AdapterError
from .config import ConfigError, LiveConfig, SourceConfig, config_path, load
from .hub import Hub
from .sim import sim_path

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


def wants_hub(
    atlas_path: Path, *, live: bool, sim: bool, config: Path | None, profile: bool = True
) -> bool:
    """Whether ``codeatlas view`` runs live data at all: asked for, or a sim profile sits
    beside the atlas (unless ``profile`` is off)."""
    return live or sim or config is not None or (profile and sim_path(atlas_path).is_file())


def make_hub(
    atlas_path: Path,
    *,
    config: Path | None = None,
    demo: bool = False,
    sim: bool = False,
    live: bool = False,
    use_profile: bool = True,
    otlp_port: int | None = None,
    atlas: dict[str, Any] | None = None,
) -> Hub:
    """The hub for one atlas.

    Real sources come from the live file (or an OTLP receiver, with ``live`` and
    no file). The simulator runs from ``<name>.sim.json`` when it is there, or
    from a profile written from the atlas with ``sim`` (``demo`` is the old name).
    With both, the page switches between them; it starts on the simulator only
    when asked for, or when there is nothing real.
    """
    atlas = atlas if atlas is not None else read_atlas(atlas_path)
    sim = sim or demo
    path = config or config_path(atlas_path)
    if config is not None and not path.is_file():
        raise ConfigError(f"{path}: no such live file")
    settings = load(path) if path.is_file() else LiveConfig(path=None)
    real = [s for s in settings.sources if s.adapter not in ("sim", "demo")]
    simulated = [s for s in settings.sources if s.adapter in ("sim", "demo")]
    if not real and (live or (config is not None)):
        real = [SourceConfig("otlp", "otlp", {})]
    profile = sim_path(atlas_path)
    if not use_profile:
        simulated = []
    if not simulated and (sim or (use_profile and profile.is_file())):
        options: dict[str, Any] = {"profile": str(profile)} if profile.is_file() else {}
        # A new profile is saved beside the atlas when the reader asks to keep their tuning.
        options.setdefault("profile", str(profile))
        simulated = [SourceConfig("sim", "sim", options)]
    if not real and not simulated:
        real = [SourceConfig("otlp", "otlp", {})]
    settings.sources = real + simulated
    if otlp_port is not None:
        for source in settings.sources:
            if source.adapter == "otlp":
                source.options["port"] = otlp_port
    mode = "sim" if sim or not real else "live"
    return Hub(
        atlas,
        settings,
        base=path.parent,
        children=child_atlases(atlas_path, atlas),
        mode=mode,
    )


def endpoints(token: str) -> dict[str, str]:
    """What the page is told in /api/config."""
    return {
        "stream": f"/api/live/stream?token={token}",
        "state": "/api/live/state",
        "unplaced": "/api/live/unplaced",
        "trace": "/api/live/trace",
        "flow": "/api/live/flow",
        "past": "/api/live/past",
        "mode": "/api/live/mode",
        "tune": "/api/live/tune",
        "save": "/api/live/save",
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


def change(hub: Hub, route: str, body: Any) -> tuple[int, Any]:
    """The POST calls under /api/live/: switch mode, tune the simulator, keep the tuning.
    The caller has checked the token."""
    if not isinstance(body, dict):
        return 400, {"error": "expected a JSON object"}
    try:
        if route == "mode":
            return 200, {"mode": hub.set_mode(str(body.get("mode", "")))["mode"]}
        if route == "tune":
            return 200, hub.tune(body)
        if route == "save":
            return 200, {"saved": hub.save_sim()}
    except (ValueError, TypeError, AdapterError) as exc:
        return 400, {"error": str(exc)}
    except OSError as exc:
        return 500, {"error": f"could not write the profile: {exc}"}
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
