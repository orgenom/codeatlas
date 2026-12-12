"""``demo``: made-up traffic along the atlas's flows. See ``live/demo.py``.

Options: ``rate`` (requests a second, default 4), ``seed``.
"""

from __future__ import annotations

import threading
import time

from ..demo import DemoTraffic
from .base import Adapter, AdapterError, Emit


class Demo(Adapter):
    name = "demo"
    signals = frozenset({"span", "log", "error", "metric"})
    mode = "push"
    interval = 0.25
    can_backfill = True

    def configure(self) -> None:
        atlas = self.context.get("atlas")
        if not isinstance(atlas, dict):
            raise AdapterError("the demo needs the atlas")
        self.traffic = DemoTraffic(
            atlas, rate=float(self.option("rate", 4.0)), seed=self.option("seed")
        )

    def run(self, emit: Emit, stop: threading.Event) -> None:
        last = time.time()
        self.status, self.message = "ok", "made-up traffic along the atlas's flows"
        while not stop.is_set():
            stop.wait(self.every)
            now = time.time()
            self._emit(emit, self.traffic.tick(last, now))
            last = now

    def poll(self, start: float, end: float) -> list:
        events = []
        t = start
        while t < end:
            events += self.traffic.tick(t, min(end, t + 1))
            t += 1
        return events
