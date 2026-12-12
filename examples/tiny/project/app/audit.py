"""Counts saved to-dos. Nothing calls this module: it listens."""

from . import service

saved_count = 0


def _count(todo) -> None:
    global saved_count
    saved_count += 1


service.on_added.append(_count)
