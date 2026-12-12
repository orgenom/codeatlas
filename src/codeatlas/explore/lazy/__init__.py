"""Lazy, budgeted exploration: what a model reads when a codebase is too big to read.

The full skill reads a codebase end to end. That stops being affordable somewhere
past a few hundred thousand lines. This package keeps the model's share small:

* a script-built skeleton atlas (folders, files, links) is the starting point,
  so the model never spends tokens finding out what exists;
* :mod:`interface` cuts each file down to what other code can see of it
  (signatures, tables of operations, exports), never the bodies;
* :mod:`facts` adds what build and ownership files already say about a folder;
* :mod:`rank` orders folders by how much the rest of the code leans on them, and
  :mod:`plan` spends a fixed token budget in that order;
* :mod:`pattern` finds folders built the same way, so one is read in full and
  its look-alikes only state what differs;
* :mod:`packet` writes the one prompt a folder costs, :mod:`store` remembers its
  fingerprint and the answer, so nothing unchanged is ever paid for twice;
* :mod:`cost` holds the price table and turns measured tokens into money.

Every step that needs no judgment is a script. The model is asked one small,
closed question per folder, and only when someone opens that folder or the plan
says it is worth the budget.
"""

from __future__ import annotations

from .interface import Digest, digest, digester
from .packet import Packet, build_packet
from .plan import Plan, Stop, make_plan
from .skeleton import Skeleton

__all__ = [
    "Digest",
    "Packet",
    "Plan",
    "Skeleton",
    "Stop",
    "build_packet",
    "digest",
    "digester",
    "make_plan",
]
