"""Puts the built viewer into the wheel, so ``codeatlas view`` works without Node.

When ``viewer/dist/index.html`` exists at build time (run ``npm run build`` in
``viewer/`` first), the wheel carries ``viewer/dist`` as the package resource
``codeatlas/viewer_dist``, which ``codeatlas.viewer.find_viewer_dir`` looks for.
The sdist carries ``viewer/dist`` too, so a wheel built from the sdist (what
``uv build`` does) gets it as well. Without a build, both are made anyway and
the viewer is found in a source checkout instead. Editable installs skip it.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

from hatchling.builders.hooks.plugin.interface import BuildHookInterface


class ViewerBuildHook(BuildHookInterface):
    PLUGIN_NAME = "custom"

    def initialize(self, version: str, build_data: dict[str, Any]) -> None:
        if version == "editable":
            # `uv sync` and `pip install -e`: the source checkout's viewer/dist is found directly.
            return
        dist = Path(self.root) / "viewer" / "dist"
        if not (dist / "index.html").is_file():
            self.app.display_warning(
                "viewer/dist/index.html not found: building without the viewer. "
                "Run `npm ci && npm run build` in viewer/ first to include it."
            )
            return
        target = "codeatlas/viewer_dist" if self.target_name == "wheel" else "viewer/dist"
        build_data["force_include"][str(dist)] = target
