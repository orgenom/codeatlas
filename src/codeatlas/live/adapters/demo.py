"""``sim`` (also ``demo``): simulated traffic along the atlas's flows. See ``live/sim.py``.

Options:
  profile   the sim profile, relative to the live file (default: <name>.sim.json
            beside the atlas, or one written from the atlas when there is none)
  rate      requests a second, over the profile's own ``load``
  seed      the same traffic every run

It is simulated: the Live bar says so, and with real sources configured too the
page switches between the two (only one feeds the map at a time).
"""

from __future__ import annotations

import threading
import time
from pathlib import Path
from typing import Any

from ..events import Event
from ..sim import SimProfile, Simulator, load_profile, profile_from_atlas, save_profile
from .base import Adapter, AdapterError, Emit


class Demo(Adapter):
    name = "sim"
    signals = frozenset({"span", "log", "error", "metric"})
    mode = "push"
    interval = 0.25
    can_backfill = True
    #: Made-up data: the hub keeps it apart from real sources.
    simulated = True

    def configure(self) -> None:
        atlas = self.context.get("atlas")
        if not isinstance(atlas, dict):
            raise AdapterError("the simulator needs the atlas")
        self.path: Path | None = None
        given = self.option("profile")
        profile: SimProfile
        if given:
            base = self.context.get("base")
            self.path = Path(str(given))
            if not self.path.is_absolute() and isinstance(base, Path):
                self.path = base / self.path
        if self.path is not None and self.path.is_file():
            try:
                profile = load_profile(self.path)
            except (OSError, ValueError) as exc:
                raise AdapterError(f"{self.path}: {exc}") from exc
            self.origin = f"the profile {self.path.name}"
        else:
            profile = profile_from_atlas(atlas, seed=self.option("seed"))
            self.origin = "a profile written from the atlas's flows"
        if self.option("rate") is not None:
            profile.load = float(self.option("rate"))
        if self.option("seed") is not None:
            profile.seed = int(self.option("seed"))
        self.traffic = Simulator(atlas, profile)

    def run(self, emit: Emit, stop: threading.Event) -> None:
        last = time.time()
        self.status, self.message = "ok", f"simulated traffic from {self.origin}"
        while not stop.is_set():
            stop.wait(self.every)
            now = time.time()
            self._emit(emit, self.traffic.tick(last, now))
            last = now

    def poll(self, start: float, end: float) -> list[Event]:
        events: list[Event] = []
        t = start
        while t < end:
            events += self.traffic.tick(t, min(end, t + 1))
            t += 1
        return events

    # -- the Traffic controls ------------------------------------------------------------

    def tune(self, data: dict[str, Any]) -> dict[str, Any]:
        self.traffic.tune(data)
        return self.describe_sim()

    def describe_sim(self) -> dict[str, Any]:
        return self.traffic.describe() | {"path": self.path.name if self.path else None}

    def save(self, path: Path | None = None) -> Path:
        target = path or self.path
        if target is None:
            raise AdapterError("no profile file to save to")
        save_profile(self.traffic.profile, target)
        self.path = target
        self.origin = f"the profile {target.name}"
        return target
