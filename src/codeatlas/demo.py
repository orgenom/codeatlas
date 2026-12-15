"""``codeatlas demo``: open the bundled showcase atlas, with nothing to pass.

The showcase ships in the package (``codeatlas/showcase/``). Its files are
copied to a per-user cache folder (a temporary one if that cannot be written)
and served from there, so the viewer never writes into the installed package
and dragged positions last between runs. Made-up live traffic is on by default: the demo
adapter follows the atlas's own flows and evidence, so it needs no runtime
hints. Source preview works only where the cited files can be found, which is
a source checkout; installed from a wheel, the map works without it.
"""

from __future__ import annotations

import json
import os
import sys
import tempfile
from contextlib import ExitStack
from importlib import resources
from pathlib import Path
from typing import Any

from .paths import is_glob
from .viewer import ViewOptions, serve

SHOWCASE_ATLAS = "codeatlas.atlas.json"
#: How many cited files must all be found under a folder for it to count as a source's root.
SAMPLE = 5


def showcase_folder() -> Path:
    return Path(str(resources.files("codeatlas") / "showcase"))


def work_folder() -> Path:
    """Where the showcase is unpacked: this user's cache folder."""
    if os.name == "nt":
        base = Path(os.environ.get("LOCALAPPDATA") or Path.home() / "AppData" / "Local")
    elif sys.platform == "darwin":
        base = Path.home() / "Library" / "Caches"
    else:
        base = Path(os.environ.get("XDG_CACHE_HOME") or Path.home() / ".cache")
    return base / "codeatlas" / "demo"


def unpack_showcase(target: Path, folder: Path | None = None) -> Path:
    """Copy the showcase's JSON files into ``target``. Returns the atlas there.

    Files from an older showcase are removed; the dragged positions
    (``*.layout.json``) are kept.
    """
    folder = folder or showcase_folder()
    if not (folder / SHOWCASE_ATLAS).is_file():
        raise SystemExit(f"The showcase atlas is missing: {folder / SHOWCASE_ATLAS}")
    target.mkdir(parents=True, exist_ok=True)
    wanted = {p.name: p for p in folder.glob("*.json") if not p.name.endswith(".layout.json")}
    for old in target.glob("*.json"):
        if old.name not in wanted and not old.name.endswith(".layout.json"):
            old.unlink()
    for name, path in sorted(wanted.items()):
        (target / name).write_bytes(path.read_bytes())
    return target / SHOWCASE_ATLAS


def source_candidates() -> list[Path]:
    """Folders that may hold the showcase's sources: a source checkout, if this is one."""
    repo = Path(__file__).resolve().parents[2]
    if not ((repo / "pyproject.toml").is_file() and (repo / "src" / "codeatlas").is_dir()):
        return []
    return [repo, *sorted(p for p in (repo / "examples").glob("*/project") if p.is_dir())]


def _cited_paths(atlas: dict[str, Any], source: str) -> list[str]:
    """Plain file paths the atlas cites in ``source``: entity sources and note evidence."""
    refs: list[dict[str, Any]] = []
    for entity in atlas.get("entities", []):
        refs += entity.get("source") or []
        for note in entity.get("notes") or []:
            refs += note.get("evidence") or []
    found: list[str] = []
    for ref in refs:
        path = str(ref.get("path", ""))
        if ref.get("source") != source or path in ("", ".") or is_glob(path):
            continue
        if "." in path.rsplit("/", 1)[-1] and path not in found:
            found.append(path)
    return found


def guess_roots(atlas: dict[str, Any], candidates: list[Path]) -> dict[str, Path]:
    """For each source, the first candidate folder that holds the files the atlas cites."""
    roots: dict[str, Path] = {}
    for source in atlas.get("sources", []):
        ident = source.get("id")
        sample = _cited_paths(atlas, ident)[:SAMPLE] if ident else []
        if not sample:
            continue
        for folder in candidates:
            if all((folder / path).is_file() for path in sample):
                roots[ident] = folder
                break
    return roots


def demo_options(
    atlas: Path,
    *,
    roots: dict[str, Path] | None = None,
    candidates: list[Path] | None = None,
    port: int = 0,
    open_browser: bool = True,
    live: bool = True,
    viewer_dir: Path | None = None,
    allowed_hosts: list[str] | None = None,
) -> ViewOptions:
    """What ``codeatlas view`` gets for the showcase unpacked at ``atlas``."""
    doc = json.loads(atlas.read_text(encoding="utf-8"))
    found = guess_roots(doc, source_candidates() if candidates is None else candidates)
    return ViewOptions(
        atlas=atlas,
        roots={**found, **(roots or {})},
        port=port,
        open_browser=open_browser,
        viewer_dir=viewer_dir,
        demo=live,
        keep_layout=False,
        allowed_hosts=list(allowed_hosts or []),
    )


def run_demo(
    *,
    roots: dict[str, Path] | None = None,
    port: int = 0,
    open_browser: bool = True,
    live: bool = True,
    viewer_dir: Path | None = None,
    allowed_hosts: list[str] | None = None,
) -> int:
    with ExitStack() as stack:
        try:
            atlas = unpack_showcase(work_folder())
        except OSError:
            temporary = stack.enter_context(tempfile.TemporaryDirectory(prefix="codeatlas-demo-"))
            atlas = unpack_showcase(Path(temporary))
        options = demo_options(
            atlas,
            roots=roots,
            port=port,
            open_browser=open_browser,
            live=live,
            viewer_dir=viewer_dir,
            allowed_hosts=allowed_hosts,
        )
        print("CodeAtlas showcase: an example map to look around in.")
        if live:
            print("The moving lights are made-up traffic (--no-live turns them off).")
        if not options.roots:
            print("Source preview is off: no source files were found on this machine.")
        return serve(options)
