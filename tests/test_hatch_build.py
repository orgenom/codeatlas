"""What the release carries of the built viewer: everything but the development pages."""

from __future__ import annotations

import importlib.util
import sys
import types
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parent.parent


def load_hook(monkeypatch: pytest.MonkeyPatch):
    # The hook needs hatchling only for its base class; the development environment may not have it.
    if importlib.util.find_spec("hatchling") is None:
        names = [
            "hatchling",
            "hatchling.builders",
            "hatchling.builders.hooks",
            "hatchling.builders.hooks.plugin",
        ]
        for name in names:
            monkeypatch.setitem(sys.modules, name, types.ModuleType(name))
        interface = types.ModuleType("hatchling.builders.hooks.plugin.interface")
        interface.BuildHookInterface = object  # type: ignore[attr-defined]
        monkeypatch.setitem(sys.modules, interface.__name__, interface)
    spec = importlib.util.spec_from_file_location("hatch_build_under_test", REPO / "hatch_build.py")
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    monkeypatch.setitem(sys.modules, spec.name, module)
    spec.loader.exec_module(module)
    return module


def test_the_release_leaves_the_development_pages_out(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    hook = load_hook(monkeypatch)
    for name in [
        "index.html",
        "tuner.html",
        "gallery.html",
        "assets/main-abc.js",
        "assets/main-abc.css",
        "assets/tuner-abc.js",
        "assets/tuner-abc.css",
        "assets/gallery-abc.js",
        "assets/shapes-abc.js",
        "examples/tiny.atlas.json",
        "one/index.html",
    ]:
        path = tmp_path / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text("x", encoding="utf-8")
    kept = {p.relative_to(tmp_path).as_posix() for p in hook.shipped(tmp_path)}
    assert kept == {
        "index.html",
        "assets/main-abc.js",
        "assets/main-abc.css",
        "assets/shapes-abc.js",
        "examples/tiny.atlas.json",
        "one/index.html",
    }


def test_missing_dev_page_reports_clear_error(tmp_path: Path) -> None:
    from codeatlas.viewer import ViewOptions, serve

    atlas = tmp_path / "a.atlas.json"
    atlas.write_text('{"atlas_version": "0.2.0", "meta": {"title": "a"}, "entities": []}')
    dist = tmp_path / "dist"
    dist.mkdir()
    (dist / "index.html").write_text("<html></html>")
    with pytest.raises(SystemExit, match="Development pages"):
        serve(ViewOptions(atlas=atlas, viewer_dir=dist, open_browser=False, page="tuner"))
