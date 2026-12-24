"""``codeatlas demo``: the bundled showcase atlas, unpacked and served with nothing to pass."""

from __future__ import annotations

import json
import threading
import urllib.request
from pathlib import Path

import pytest

from codeatlas import demo
from codeatlas.cli import build_parser, cmd_demo, main
from codeatlas.validate import Options, validate_file
from codeatlas.validate.overlay import validate_overlay_file
from codeatlas.viewer import ViewOptions, make_server


def _errors(report) -> list:
    return list(report.of("error"))


def test_showcase_ships_in_the_package() -> None:
    folder = demo.showcase_folder()
    assert (folder / demo.SHOWCASE_ATLAS).is_file()
    assert folder.parent.name == "codeatlas"


def test_showcase_atlas_and_overlays_are_valid(registry) -> None:
    folder = demo.showcase_folder()
    for atlas in sorted(folder.glob("*.atlas.json")):
        assert not _errors(validate_file(atlas, registry=registry, options=Options())), atlas
    overlays = sorted(folder.glob("codeatlas.*overlay.json"))
    for overlay in overlays:
        assert not _errors(validate_overlay_file(overlay)), overlay
    # Every JSON file is an atlas or an overlay of the showcase, so it gets loaded.
    names = {p.name for p in folder.glob("*.json")}
    assert names == {p.name for p in folder.glob("*.atlas.json")} | {p.name for p in overlays}


def test_unpack_refreshes_the_showcase_and_keeps_dragged_positions(tmp_path: Path) -> None:
    target = tmp_path / "demo"
    target.mkdir()
    (target / "codeatlas.layout.json").write_text("{}", encoding="utf-8")
    (target / "codeatlas.old.overlay.json").write_text("{}", encoding="utf-8")
    (target / demo.SHOWCASE_ATLAS).write_text("{}", encoding="utf-8")
    atlas = demo.unpack_showcase(target)
    assert atlas == target / demo.SHOWCASE_ATLAS
    assert atlas.read_bytes() == (demo.showcase_folder() / demo.SHOWCASE_ATLAS).read_bytes()
    assert (target / "codeatlas.layout.json").read_text(encoding="utf-8") == "{}"
    assert not (target / "codeatlas.old.overlay.json").exists()
    shipped = {p.name for p in demo.showcase_folder().glob("*.json")}
    assert {p.name for p in target.glob("*.json")} == shipped | {"codeatlas.layout.json"}


def test_a_missing_showcase_is_explained(tmp_path: Path) -> None:
    with pytest.raises(SystemExit, match="showcase atlas is missing"):
        demo.unpack_showcase(tmp_path / "out", folder=tmp_path)


def test_roots_are_found_where_the_cited_files_are(tmp_path: Path) -> None:
    atlas = {
        "sources": [{"id": "app"}, {"id": "lib"}, {"id": "docs"}],
        "entities": [
            {"id": "a", "source": [{"source": "app", "path": "src/main.py"}]},
            {"id": "b", "source": [{"source": "app", "path": "src"}]},
            {
                "id": "c",
                "source": [{"source": "lib", "path": "*.py"}, {"source": "app", "path": "."}],
                "notes": [{"evidence": [{"source": "lib", "path": "lib/core.py"}]}],
            },
        ],
    }
    wrong, right = tmp_path / "wrong", tmp_path / "right"
    for folder in (wrong, right):
        (folder / "src").mkdir(parents=True)
    (right / "src" / "main.py").write_text("", encoding="utf-8")
    (right / "lib").mkdir()
    (right / "lib" / "core.py").write_text("", encoding="utf-8")
    assert demo.guess_roots(atlas, [wrong, right]) == {"app": right, "lib": right}
    assert demo.guess_roots(atlas, []) == {}


def test_in_a_checkout_the_showcase_sources_are_found() -> None:
    folder = demo.showcase_folder()
    doc = json.loads((folder / demo.SHOWCASE_ATLAS).read_text(encoding="utf-8"))
    candidates = demo.source_candidates()
    assert candidates, "the tests run from a source checkout"
    roots = demo.guess_roots(doc, candidates)
    for source in doc["sources"]:
        sample = demo._cited_paths(doc, source["id"])[: demo.SAMPLE]
        holders = [c for c in candidates if sample and all((c / p).is_file() for p in sample)]
        assert roots.get(source["id"]) == (holders[0] if holders else None)


@pytest.fixture
def viewer_build(tmp_path: Path) -> Path:
    viewer = tmp_path / "dist"
    viewer.mkdir()
    (viewer / "index.html").write_text("<!doctype html><title>viewer</title>", encoding="utf-8")
    return viewer


def test_demo_works_without_any_source(
    tmp_path: Path, viewer_build: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Installed from a wheel: no source folder, live demo traffic on, the map still served."""
    # Outside a checkout: started in one of CodeAtlas, the viewer finds the source by itself.
    monkeypatch.chdir(tmp_path)
    atlas = demo.unpack_showcase(tmp_path / "work")
    options = demo.demo_options(atlas, candidates=[], open_browser=False, viewer_dir=viewer_build)
    assert options.roots == {} and options.demo and not options.keep_layout
    server, app = make_server(options)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    base = f"http://127.0.0.1:{server.server_address[1]}"

    def get(path: str):
        with urllib.request.urlopen(base + path, timeout=5) as response:
            return json.loads(response.read())

    try:
        config = get("/api/config")
        assert config["roots"] == [] and "live" in config
        assert config["diagnostics"]["counts"]["error"] == 0
        kinds = {
            p.name[len("codeatlas.") : -len(".json")] for p in atlas.parent.glob("*overlay.json")
        }
        assert set(config["overlays"]) == kinds
        assert get(config["atlas"])["atlas_version"]
        source = get(f"/api/source?token={app.token}&source=any&path=a.py&start=1&end=2")
        assert "No local folder" in source["error"]
    finally:
        server.shutdown()
        server.server_close()
        if app.hub is not None:
            app.hub.stop()


def test_cli_demo_unpacks_into_the_cache_and_serves(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    seen: list[ViewOptions] = []
    monkeypatch.setattr(demo, "work_folder", lambda: tmp_path / "cache")
    monkeypatch.setattr(demo, "serve", lambda options: seen.append(options) or 0)
    assert main(["demo", "--no-open", "--port", "0", "--root", "x=somewhere"]) == 0
    (options,) = seen
    assert options.atlas == tmp_path / "cache" / demo.SHOWCASE_ATLAS and options.atlas.is_file()
    assert options.demo and not options.open_browser
    assert options.roots["x"] == Path("somewhere")

    assert main(["demo", "--no-live"]) == 0
    assert not seen[-1].demo and seen[-1].open_browser


def test_cli_demo_falls_back_to_a_temporary_folder(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    blocked = tmp_path / "file"
    blocked.write_text("", encoding="utf-8")
    seen: list[Path] = []
    monkeypatch.setattr(demo, "work_folder", lambda: blocked / "demo")
    monkeypatch.setattr(demo, "serve", lambda options: seen.append(options.atlas) or 0)
    args = build_parser().parse_args(["demo", "--no-open"])
    assert args.func is cmd_demo and cmd_demo(args) == 0
    assert seen[0].name == demo.SHOWCASE_ATLAS and not seen[0].exists()  # cleaned up


def test_work_folder_is_per_user(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    monkeypatch.setenv("XDG_CACHE_HOME", str(tmp_path))
    monkeypatch.setenv("LOCALAPPDATA", str(tmp_path))
    folder = demo.work_folder()
    assert folder.parts[-2:] == ("codeatlas", "demo")
