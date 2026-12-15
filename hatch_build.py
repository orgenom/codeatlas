"""Puts the built viewer into the wheel, so ``codeatlas view`` works without Node.

When ``viewer/dist/index.html`` exists at build time (run ``npm run build`` in
``viewer/`` first), the wheel carries ``viewer/dist`` as the package resource
``codeatlas/viewer_dist``, which ``codeatlas.viewer.find_viewer_dir`` looks for.
The sdist carries ``viewer/dist`` too, so a wheel built from the sdist (what
``uv build`` does) gets it as well. Without a build, both are made anyway and
the viewer is found in a source checkout instead. Editable installs skip it.

The development pages (the tuner and the shape gallery, ``DEV_PAGES``) and the
scripts only they load are left out: they are for working on the viewer from a
source checkout, not for a user's install.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

from hatchling.builders.hooks.plugin.interface import BuildHookInterface

#: Pages of the built viewer that stay in the source checkout. Vite names each page's own
#: script and stylesheet after it (``assets/tuner-<hash>.js``), so those are left out too.
DEV_PAGES = ("tuner", "gallery")


def shipped(dist: Path) -> list[Path]:
    """Every file of the built viewer that goes into a release: all but the development pages."""
    out: list[Path] = []
    for path in sorted(dist.rglob("*")):
        if not path.is_file():
            continue
        relative = path.relative_to(dist)
        if len(relative.parts) == 1 and relative.stem in DEV_PAGES and relative.suffix == ".html":
            continue
        if relative.parts[0] == "assets" and any(
            relative.name.startswith(f"{page}-") for page in DEV_PAGES
        ):
            continue
        out.append(path)
    return out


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
        for path in shipped(dist):
            build_data["force_include"][str(path)] = f"{target}/{path.relative_to(dist).as_posix()}"
