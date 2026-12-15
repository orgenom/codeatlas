"""The exports the viewer consumes, and the local server behind ``codeatlas view``."""

from __future__ import annotations

import json
import threading
import urllib.error
import urllib.request
from pathlib import Path

import pytest

from codeatlas.cli import main
from codeatlas.coverage import DEFAULT_IGNORE
from codeatlas.export import resolved_looks, vocab_bundle
from codeatlas.model import Atlas
from codeatlas.schema_export import default_path
from codeatlas.viewer import (
    ViewOptions,
    find_viewer_dir,
    host_allowed,
    inside,
    make_server,
    sidecar_path,
)
from codeatlas.vocab import load_registry

REPO = Path(__file__).resolve().parent.parent
TINY = REPO / "examples" / "tiny" / "tiny.atlas.json"


def test_astro_cache_is_never_counted() -> None:
    assert ".astro" in DEFAULT_IGNORE


def test_vocab_bundle_holds_every_pack_and_shape() -> None:
    registry = load_registry(entry_points=False)
    bundle = vocab_bundle(registry)
    assert set(bundle["packs"]) == {"core"}
    assert set(bundle["packs"]["core"]["shapes"]) == set(registry.names("shapes"))
    json.dumps(bundle)  # Must be plain JSON.


def test_viewer_copy_of_the_vocabulary_is_current() -> None:
    """The viewer builds the core vocabulary in. `npm run gen` rewrites it."""
    built_in = REPO / "viewer" / "src" / "vocab" / "core.vocab.json"
    if not built_in.is_file():
        pytest.skip("viewer sources are not present")
    expected = vocab_bundle(load_registry(entry_points=False))
    assert json.loads(built_in.read_text(encoding="utf-8")) == expected, "Run: npm run gen"


def test_viewer_copy_of_the_schema_is_current() -> None:
    copy = REPO / "viewer" / "src" / "atlas" / "atlas.schema.json"
    if not copy.is_file():
        pytest.skip("viewer sources are not present")
    source = default_path(REPO)
    assert json.loads(copy.read_text(encoding="utf-8")) == json.loads(
        source.read_text(encoding="utf-8")
    ), "Run: npm run gen"


def test_resolved_looks_cover_every_thing() -> None:
    atlas = Atlas.model_validate(json.loads(TINY.read_text(encoding="utf-8")))
    looks = resolved_looks(atlas, load_registry(entry_points=False))
    assert set(looks["entities"]) == {e.id for e in atlas.entities}
    assert len(looks["relationships"]) == len(atlas.relationships)
    assert looks["entities"]["todo/db"]["shape"] == "drum"
    # Bindings are left unevaluated: this export is the cascade, not the scales.
    assert looks["entities"]["todo/server/api"]["params"]["height"]["bind"] == "metrics.loc"
    assert looks["entities"]["todo/server"]["expanded"] == {
        "shape": "plate",
        "params": {"padding": 1},
    }


def test_cli_exports(capsys: pytest.CaptureFixture[str], tmp_path: Path) -> None:
    assert main(["resolve", str(TINY)]) == 0
    assert "todo/db" in json.loads(capsys.readouterr().out)["entities"]
    out = tmp_path / "v" / "vocab.json"
    assert main(["vocab", "export", "--out", str(out)]) == 0
    assert json.loads(out.read_text(encoding="utf-8"))["vocab_version"] == 1


def test_inside_refuses_to_leave_the_root(tmp_path: Path) -> None:
    (tmp_path / "a").mkdir()
    assert inside(tmp_path, "a") == (tmp_path / "a").resolve()
    assert inside(tmp_path, "../x") is None
    assert inside(tmp_path / "a", "../../etc/passwd") is None


def test_sidecar_sits_next_to_the_atlas() -> None:
    assert sidecar_path(Path("x/shop.atlas.json")).name == "shop.layout.json"
    assert sidecar_path(Path("x/plain.json")).name == "plain.layout.json"


def test_missing_viewer_build_is_explained(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.chdir(tmp_path)
    monkeypatch.setattr("codeatlas.viewer.__file__", str(tmp_path / "pkg" / "viewer.py"))
    with pytest.raises(SystemExit, match="npm run build"):
        find_viewer_dir(tmp_path / "nowhere")


@pytest.fixture
def served(tmp_path: Path):
    """A running server over a copy of the tiny atlas and a stand-in viewer build."""
    viewer = tmp_path / "dist"
    viewer.mkdir()
    (viewer / "index.html").write_text("<!doctype html><title>viewer</title>", encoding="utf-8")
    work = tmp_path / "work"
    work.mkdir()
    atlas = work / "tiny.atlas.json"
    atlas.write_text(TINY.read_text(encoding="utf-8"), encoding="utf-8")
    (work / "secret.txt").write_text("not json", encoding="utf-8")
    root = tmp_path / "project"
    (root / "app").mkdir(parents=True)
    (root / "app" / "api.py").write_text("x = 1\n", encoding="utf-8")
    server, app = make_server(
        ViewOptions(
            atlas=atlas,
            roots={"tinytodo": root},
            viewer_dir=viewer,
            open_browser=False,
            editor="surely-no-such-editor {path}:{line}",
        )
    )
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    base = f"http://127.0.0.1:{server.server_address[1]}"

    def call(
        path: str,
        method: str = "GET",
        body: object = None,
        token: str | None = None,
        host: str | None = None,
    ):
        request = urllib.request.Request(base + path, method=method)
        if host:
            request.add_header("Host", host)
        if body is not None:
            request.data = json.dumps(body).encode()
            request.add_header("Content-Type", "application/json")
        if token:
            request.add_header("X-CodeAtlas-Token", token)
        try:
            with urllib.request.urlopen(request, timeout=5) as response:
                return response.status, response.read()
        except urllib.error.HTTPError as error:
            return error.code, error.read()

    yield call, app
    server.shutdown()
    server.server_close()


def test_server_serves_viewer_atlas_and_vocab(served) -> None:
    call, app = served
    assert call("/")[0] == 200
    status, body = call("/api/config")
    config = json.loads(body)
    assert status == 200 and config["roots"] == ["tinytodo"] and config["token"] == app.token
    assert json.loads(call(config["atlas"])[1])["meta"]["title"] == "tinytodo"
    assert "core" in json.loads(call("/api/vocab")[1])["packs"]


def test_server_only_serves_json_from_the_atlas_folder(served) -> None:
    call, _ = served
    assert call("/atlas/secret.txt")[0] == 404
    assert call("/atlas/../project/app/api.py")[0] == 404
    assert call("/../work/tiny.atlas.json")[0] == 404


def test_layout_needs_the_token_and_round_trips(served) -> None:
    call, app = served
    sidecar = {"layout_version": 1, "positions": {"factory": {"todo/db": [1, 2, 3]}}}
    assert call("/api/layout", "PUT", sidecar)[0] == 403
    assert call("/api/layout", "PUT", sidecar, "wrong")[0] == 403
    assert not app.sidecar.exists()
    assert call("/api/layout", "PUT", sidecar, app.token)[0] == 200
    assert json.loads(app.sidecar.read_text(encoding="utf-8")) == sidecar
    assert json.loads(call("/api/layout")[1]) == sidecar
    assert call("/api/layout", "PUT", [1, 2], app.token)[0] == 400


def test_open_in_editor_is_confined_to_known_roots(served) -> None:
    call, app = served
    ok = {"source": "tinytodo", "path": "app/api.py", "line": 1}
    assert call("/api/open", "POST", ok)[0] == 403
    # The editor does not exist, so a valid request gets as far as that and no further.
    status, body = call("/api/open", "POST", ok, app.token)
    assert status == 400 and "not found" in json.loads(body)["error"]
    for bad in (
        {"source": "tinytodo", "path": "../work/secret.txt"},
        {"source": "unknown", "path": "app/api.py"},
        {"source": "tinytodo", "path": "app/missing.py"},
    ):
        status, body = call("/api/open", "POST", bad, app.token)
        assert status == 400 and "editor" not in json.loads(body)["error"].lower(), bad


def test_config_does_not_wait_long_for_the_check(served, monkeypatch: pytest.MonkeyPatch) -> None:
    """A slow check gives the page one I900 finding instead of holding it up."""
    import time

    from codeatlas import viewer

    _, app = served
    assert "I900" not in json.dumps(app.diagnostics())  # The tiny atlas is checked in time.
    release = threading.Event()
    real = viewer.validate_file

    def slow(*args, **kwargs):
        release.wait(5)
        return real(*args, **kwargs)

    monkeypatch.setattr(viewer, "validate_file", slow)
    monkeypatch.setattr(viewer, "CHECK_WAIT_SECONDS", 0.05)
    app.atlas.touch()
    time.sleep(0.01)
    assert [d["code"] for d in app.diagnostics()["diagnostics"]] == ["I900"]
    release.set()
    monkeypatch.setattr(viewer, "CHECK_WAIT_SECONDS", 5)
    assert "I900" not in json.dumps(app.diagnostics())


def test_host_allowed_only_names_this_server() -> None:
    assert host_allowed("127.0.0.1:8765", 8765)
    assert host_allowed("localhost:8765", 8765)
    assert host_allowed("LOCALHOST", 8765)
    assert host_allowed(None, 8765)
    assert not host_allowed("127.0.0.1:9999", 8765)
    assert not host_allowed("attacker.example:8765", 8765)
    assert not host_allowed("attacker.example", 8765)
    assert host_allowed("box.example:8765", 8765, ["box.example"])


def test_server_refuses_a_page_reached_by_another_name(served) -> None:
    """DNS rebinding: a page on another name must not read the token, source or layout."""
    call, app = served
    rebound = "attacker.example"
    for path in ("/", "/api/config", "/api/layout", "/api/source?source=tinytodo&path=app/api.py"):
        status, body = call(path, host=rebound)
        assert status == 403 and app.token.encode() not in body, path
    assert call("/api/layout", "PUT", {"layout_version": 1}, app.token, host=rebound)[0] == 403
    ok = {"source": "tinytodo", "path": "app/api.py", "line": 1}
    assert call("/api/open", "POST", ok, app.token, host=rebound)[0] == 403
    assert not app.sidecar.exists()
    assert call("/api/config", host="localhost")[0] == 200


def test_source_lines_need_the_token(served) -> None:
    call, app = served
    query = "/api/source?source=tinytodo&path=app/api.py&start=1&end=1"
    assert call(query)[0] == 403
    status, body = call(f"{query}&token={app.token}")
    assert status == 200 and json.loads(body)["lines"] == ["x = 1"]
