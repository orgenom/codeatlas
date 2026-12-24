"""The overlay file: its model, its schema, `codeatlas history` and `codeatlas validate`."""

from __future__ import annotations

import json
from datetime import UTC, datetime
from pathlib import Path

import pytest
from pydantic import ValidationError

from codeatlas.cli import main
from codeatlas.history import Commit, build_overlay, overlay_path, render_overlay
from codeatlas.live.config import parse
from codeatlas.live.hub import Hub
from codeatlas.live.snapshot import snapshot_path, take
from codeatlas.model import Atlas
from codeatlas.model.overlay import OVERLAY_VERSION, Overlay
from codeatlas.schema_export import DOCUMENTS, default_path, render_schema
from codeatlas.validate import validate_file
from codeatlas.validate.overlay import validate_overlay, validate_overlay_file

from .conftest import EXAMPLES, REPO

TINY = EXAMPLES / "tiny" / "tiny.atlas.json"


def _history() -> Overlay:
    atlas = Atlas.model_validate_json(TINY.read_text(encoding="utf-8"))
    log = [
        Commit(f"c{n}", f"dev{n % 2}@x", datetime(2026, 12, 1 + n, tzinfo=UTC), files)
        for n, files in enumerate([["app/api.py", "app/mailer.py"]] * 4 + [["app/store.py"]])
    ]
    return build_overlay(atlas, {"tinytodo": log}, now=datetime(2026, 12, 12, tzinfo=UTC))


def _write(folder: Path, data: object, name: str = "tiny.overlay.json") -> Path:
    path = folder / name
    path.write_text(json.dumps(data), encoding="utf-8")
    return path


def test_committed_overlay_schema_is_current() -> None:
    assert default_path(REPO, "overlay").read_text() == render_schema("overlay"), (
        "Run: codeatlas schema export"
    )
    assert set(DOCUMENTS) == {"atlas", "overlay"}


def test_history_writes_what_the_model_reads_back() -> None:
    overlay = _history()
    text = render_overlay(overlay)
    again = Overlay.model_validate_json(text)
    assert again == overlay
    data = json.loads(text)
    assert data["overlay_version"] == OVERLAY_VERSION and data["kind"] == "history"
    # Counts stay whole numbers in the file.
    assert data["entities"]["todo/server/api"]["metrics"]["churn"] == 4
    assert "unit" not in data["metric_defs"]["hotspot"]


def test_only_version_and_kind_are_required() -> None:
    assert Overlay.model_validate({"overlay_version": "0.1.0", "kind": "coverage"})
    with pytest.raises(ValidationError):
        Overlay.model_validate({"kind": "history"})


def test_misspelt_fields_are_errors_and_x_keys_are_not() -> None:
    base = {"overlay_version": "0.1.0", "kind": "history"}
    assert Overlay.model_validate({**base, "x-tool": {"run": 3}})
    with pytest.raises(ValidationError, match="unknown field"):
        Overlay.model_validate({**base, "coupling": []})


def test_references_name_every_entity_with_a_pointer() -> None:
    overlay = _history()
    refs = dict(overlay.references())
    assert refs["/entities/todo~1server~1api"] == "todo/server/api"
    assert refs["/couplings/0/a"] == overlay.couplings[0].a


def test_a_good_overlay_validates_cleanly(tmp_path: Path) -> None:
    (tmp_path / "tiny.atlas.json").write_text(TINY.read_text(encoding="utf-8"), encoding="utf-8")
    path = tmp_path / "tiny.overlay.json"
    path.write_text(render_overlay(_history()), encoding="utf-8")
    report = validate_file(path)  # by its name
    assert report.diagnostics == []


def test_unknown_ids_are_warnings(tmp_path: Path) -> None:
    data = json.loads(render_overlay(_history()))
    data["entities"]["no/such/thing"] = {"metrics": {"churn": 1}}
    data["couplings"].append(
        {"a": "todo/server/api", "b": "gone", "shared": 3, "degree": 0.5, "linked": False}
    )
    report = validate_overlay(data, Atlas.model_validate_json(TINY.read_text(encoding="utf-8")))
    assert report.ok
    assert {(d.code, d.path) for d in report.warnings} == {
        ("W701", "/entities/no~1such~1thing"),
        ("W701", f"/couplings/{len(data['couplings']) - 1}/b"),
    }


def test_structure_and_version_are_errors() -> None:
    bad = validate_overlay(
        {
            "overlay_version": "0.1.0",
            "kind": "history",
            "entities": {"a": {"metrics": {"churn": "lots"}}},
            "couplings": [{"a": "a", "b": "b", "shared": 0, "degree": 2, "linked": True}],
        }
    )
    assert {(d.code, d.path) for d in bad.errors} == {
        ("E100", "/entities/a/metrics/churn"),
        ("E100", "/couplings/0/shared"),
        ("E100", "/couplings/0/degree"),
    }
    newer = validate_overlay({"overlay_version": "0.9.0", "kind": "history"})
    assert newer.codes() == {"E101"}


def test_a_later_patch_of_the_overlay_is_read_without_its_news() -> None:
    data = {"overlay_version": "0.1.99", "kind": "history", "mood": {"a": 1},
            "entities": {"a": {"mood": 3}}}  # fmt: skip
    (w104,) = validate_overlay(data).diagnostics
    assert w104.code == "W104" and "`mood` (Overlay" in w104.message
    assert validate_overlay({**data, "overlay_version": "0.1.0"}).codes() == {"E100"}


def test_metrics_without_a_definition_are_warnings() -> None:
    data = {
        "overlay_version": "0.1.0",
        "kind": "coverage",
        "entities": {"a": {"metrics": {"x": 1}}},
    }
    assert validate_overlay(data).codes() == {"W702"}


def test_without_its_atlas_ids_go_unchecked(tmp_path: Path) -> None:
    path = _write(tmp_path, {"overlay_version": "0.1.0", "kind": "history", "entities": {"a": {}}})
    assert validate_overlay_file(path).codes() == {"I701"}


def test_cli_validates_by_name_flag_and_atlas(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    data = {"overlay_version": "0.1.0", "kind": "history", "entities": {"nowhere": {}}}
    named = _write(tmp_path, data)
    other = _write(tmp_path, data, "measured.json")
    assert main(["validate", "-v", str(named)]) == 0
    assert "I701" in capsys.readouterr().out
    assert main(["validate", "--overlay", "--atlas", str(TINY), "--strict", str(other)]) == 2
    assert "W701" in capsys.readouterr().out
    # Without --overlay, the same file is read as an atlas and fails.
    assert main(["validate", str(other)]) == 1


def test_schema_check_covers_every_document(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.chdir(tmp_path)
    assert main(["schema", "export", "--check"]) == 1
    assert main(["schema", "export"]) == 0
    assert main(["schema", "export", "--check"]) == 0
    out = capsys.readouterr().out
    assert "overlay.schema.json is up to date" in out and "atlas.schema.json is up to date" in out
    target = tmp_path / "o.json"
    assert main(["schema", "export", "--document", "overlay", "--out", str(target)]) == 0
    assert json.loads(target.read_text())["title"] == "CodeAtlas overlay"


def test_overlay_sits_beside_the_atlas_and_back() -> None:
    from codeatlas.validate.overlay import atlas_beside

    assert atlas_beside(overlay_path(TINY)) == TINY


def test_the_shared_fixture_names_the_same_stale_ids_as_the_viewer() -> None:
    folder = REPO / "tests" / "fixtures" / "overlay"
    expected = json.loads((folder / "tiny.expected.json").read_text(encoding="utf-8"))
    report = validate_overlay_file(folder / "tiny.overlay.json", atlas=REPO / expected["atlas"])
    assert report.ok
    assert sorted(d.path for d in report.warnings) == [p for p, _ in expected["unknown"]]


def test_a_new_section_is_checked_by_its_marks_alone() -> None:
    from pydantic import Field

    from codeatlas.model.common import AtlasModel
    from codeatlas.model.overlay import entity_ref

    class Call(AtlasModel):
        caller: str = entity_ref("Entity id.")
        callee: str = entity_ref("Entity id.")
        count: int = 0

    class Traced(Overlay):
        traces: list[Call] = Field(default_factory=list)

    traced = Traced.model_validate(
        {"overlay_version": "0.1.0", "kind": "traces", "traces": [{"caller": "a", "callee": "b"}]}
    )
    assert list(traced.references()) == [("/traces/0/caller", "a"), ("/traces/0/callee", "b")]
    schema = Traced.model_json_schema()
    assert schema["$defs"]["Call"]["properties"]["caller"]["x-entity-ref"] == "value"


def test_a_live_snapshot_is_a_runtime_overlay(tmp_path: Path) -> None:
    atlas = json.loads(TINY.read_text(encoding="utf-8"))
    hub = Hub(atlas, parse({"sources": [{"adapter": "demo", "seed": 1, "rate": 10}]}))
    end = datetime.now(UTC).timestamp()
    snap = take(hub, end - 300, end)
    assert snap["kind"] == "runtime" and snap["overlay_version"] == OVERLAY_VERSION
    overlay = Overlay.model_validate(snap)
    assert overlay.live is not None and overlay.live.edges and overlay.window is not None
    # Every id it names is checked against the atlas, like any overlay's.
    pointers = [pointer for pointer, _ in overlay.references()]
    assert any(p.startswith("/live/entities/") for p in pointers)
    assert any(p.startswith("/live/edges/") for p in pointers)
    tiny = tmp_path / "tiny.atlas.json"
    tiny.write_text(TINY.read_text(encoding="utf-8"), encoding="utf-8")
    path = snapshot_path(tiny)
    path.write_text(json.dumps(snap), encoding="utf-8")
    assert validate_file(path).diagnostics == []
    snap["live"]["edges"][0]["a"] = "gone"
    path.write_text(json.dumps(snap), encoding="utf-8")
    report = validate_file(path)
    assert report.ok and report.codes() == {"W701"}


def test_history_and_code_overlays_check_against_the_atlas_beside_them() -> None:
    for name in ("tiny.overlay.json", "tiny.metrics.overlay.json"):
        report = validate_file(EXAMPLES / "tiny" / name)
        assert report.diagnostics == [], report.format()
    data = json.loads((EXAMPLES / "tiny" / "tiny.metrics.overlay.json").read_text("utf-8"))
    overlay = Overlay.model_validate(data)
    assert overlay.kind == "code" and overlay.files
    assert any(e.files for e in overlay.entities.values())
    history = Overlay.model_validate_json((EXAMPLES / "tiny" / "tiny.overlay.json").read_text())
    assert history.timeline is not None and history.couplings[0].since
    assert any(e.series for e in history.entities.values())
