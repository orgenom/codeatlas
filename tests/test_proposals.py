"""Shape proposals: the staging pack is valid, stays out of the runtime, and promotes cleanly."""

from __future__ import annotations

import json
import shutil
from pathlib import Path

import pytest

from codeatlas import proposals
from codeatlas.vocab import load_registry
from codeatlas.vocab.pack import ShapeDef

from .conftest import REPO


def test_the_staged_proposals_are_valid() -> None:
    staging = proposals.load(REPO)
    assert staging.problems == []
    assert len(staging.proposals) >= 6
    assert len({p.replaces for p in staging.proposals}) >= 3


def test_the_gallery_copy_is_fresh() -> None:
    staging = proposals.load(REPO)
    current = (REPO / proposals.EXPORT).read_text(encoding="utf-8")
    assert current == proposals.export_text(staging), (
        "Run: uv run python -m codeatlas.proposals export"
    )


def test_the_runtime_never_loads_the_proposals_pack() -> None:
    registry = load_registry()
    assert proposals.PACK not in registry.packs
    assert not any("--" in name for name in registry.names("shapes"))
    # And the wheel does not carry it: only src/codeatlas is packaged.
    assert not (REPO / "src" / "codeatlas" / "packs" / proposals.PACK).exists()


def test_the_proposals_folder_still_loads_as_an_ordinary_pack() -> None:
    registry = load_registry([REPO / "proposals"], entry_points=False)
    shape = registry.shape("proposals:drum--platters")
    assert shape is not None and shape.fallback == "drum"


def _shape(**changes: object) -> ShapeDef:
    base = {
        "name": "drum--x",
        "category": "node",
        "meaning": "m",
        "fallback": "drum",
        # Every param today's drum has, so the unchanged candidate is a drop-in replacement.
        "params": json.loads(
            (REPO / "src/codeatlas/packs/core/shapes/drum.shape.json").read_text(encoding="utf-8")
        )["params"],
    }
    base.update(changes)
    return ShapeDef.model_validate(base)


@pytest.mark.parametrize(
    ("changes", "complaint"),
    [
        ({}, None),
        ({"fallback": "block"}, "fallback must be 'drum'"),
        ({"category": "enclosure"}, "category"),
        (
            {"params": {"radius": {"type": "number", "default": 1, "min": 0.2, "max": 10}}},
            "drops param 'height'",
        ),
        (
            {
                "params": {
                    "radius": {
                        "type": "number",
                        "default": 1,
                        "min": 0.5,
                        "max": 10,
                        "bindable": True,
                    },
                    "height": {
                        "type": "number",
                        "default": 1,
                        "min": 0.2,
                        "max": 20,
                        "bindable": True,
                    },
                    "bands": {
                        "type": "integer",
                        "default": 1,
                        "min": 1,
                        "max": 12,
                        "bindable": True,
                    },
                }
            },
            "narrows its minimum",
        ),
        (
            {
                "params": {
                    "radius": {
                        "type": "number",
                        "default": 1,
                        "min": 0.2,
                        "max": 10,
                        "bindable": True,
                    },
                    "height": {
                        "type": "number",
                        "default": 1,
                        "min": 0.2,
                        "max": 20,
                        "bindable": True,
                    },
                    "bands": {
                        "type": "integer",
                        "default": 1,
                        "min": 1,
                        "max": 12,
                        "bindable": True,
                    },
                    "shine": {"type": "number"},
                }
            },
            "needs a default",
        ),
    ],
)
def test_a_candidate_must_be_a_drop_in_replacement(changes: dict, complaint: str | None) -> None:
    current = load_registry(entry_points=False).shape("drum")
    assert current is not None
    problems = proposals.compatibility(current, _shape(**changes))
    if complaint is None:
        assert problems == []
    else:
        assert any(complaint in p for p in problems), problems


def test_promote_writes_the_core_definition_and_builder(tmp_path: Path) -> None:
    # Work on a copy of just the files promotion reads and writes.
    for rel in ("proposals", "viewer/src/proposals/builders", "src/codeatlas/packs/core/shapes"):
        shutil.copytree(REPO / rel, tmp_path / rel)
    (tmp_path / "viewer/src/shapes/core").mkdir(parents=True)
    staging = proposals.load(tmp_path)
    assert staging.problems == []
    assert proposals.main(["--root", str(tmp_path), "promote", "gate--portal", "--apply"]) == 0

    shape = json.loads((tmp_path / "src/codeatlas/packs/core/shapes/gate.shape.json").read_text())
    before = json.loads((REPO / "src/codeatlas/packs/core/shapes/gate.shape.json").read_text())
    assert shape["name"] == "gate" and shape["fallback"] == before["fallback"]
    assert shape["version"] != before["version"]
    assert set(before["params"]) <= set(shape["params"]) and "arched" in shape["params"]
    assert list(shape)[: len(before)] == [k for k in before if k in shape]

    builder = (tmp_path / "viewer/src/shapes/core/gate.ts").read_text()
    assert "export const gate: NodeShape" in builder
    assert "../../shapes/" not in builder and 'from "../kit"' in builder
    assert not builder.startswith("// Proposal")


def test_promote_without_apply_writes_nothing(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    before = (REPO / "src/codeatlas/packs/core/shapes/drum.shape.json").read_text()
    assert proposals.main(["--root", str(REPO), "promote", "drum--platters"]) == 0
    assert "would write src/codeatlas/packs/core/shapes/drum.shape.json" in capsys.readouterr().out
    assert (REPO / "src/codeatlas/packs/core/shapes/drum.shape.json").read_text() == before
