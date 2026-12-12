"""Made-up traffic along the atlas's own flows, for trying the live map, tests and screenshots.

Kept for the name: the traffic is made by :class:`codeatlas.live.sim.Simulator`,
from a profile written from the atlas when none is given. See ``live/sim.py``.
"""

from __future__ import annotations

from .sim import Simulator as DemoTraffic

__all__ = ["DemoTraffic"]
