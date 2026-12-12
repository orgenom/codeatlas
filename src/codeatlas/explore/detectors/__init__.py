"""The old home of detectors. They now live in ecosystem packs.

Kept so that third-party detectors written against this module keep working:
``@detector("name")`` still registers one, as a pack that is only a detector.
New work should add a pack under :mod:`codeatlas.explore.ecosystems`.
"""

from __future__ import annotations

from ..ecosystems import Detector, detector, scan, unit_of
from ..ecosystems import ecosystems as _ecosystems
from ..ecosystems import run as _run
from ..survey import Findings, SourceFiles

__all__ = ["Detector", "detector", "detectors", "run_detectors", "scan", "unit_of"]


def detectors() -> dict[str, Detector]:
    return {name: pack.detect for name, pack in _ecosystems().items() if pack.detect}


def run_detectors(files: SourceFiles) -> Findings:
    return _run(files)[0]
