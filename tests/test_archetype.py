"""Structural archetype detection, hysteresis, and carry-forward of layout hints."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from codeatlas.cli import main
from codeatlas.explore.archetype import assign_archetypes, classify_containers
from codeatlas.explore.rerun import carry_forward


def _base_entities(container_id: str, count: int) -> list[dict[str, Any]]:
    return [{"id": container_id, "kind": "package", "name": container_id}] + [
        {
            "id": f"{container_id}/m{i}",
            "kind": "module",
            "name": f"m{i}",
            "parent": container_id,
        }
        for i in range(count)
    ]


def test_classify_containers_detects_bands_grid_block_strip_and_flow() -> None:
    # 1. bands: >= 3 declared layer groups covering >= 55% of core
    bands_doc = {
        "entities": _base_entities("layered", 6),
        "groups": [
            {
                "id": "l0",
                "kind": "layer",
                "name": "Routes",
                "order": 0,
                "members": ["layered/m0", "layered/m1"],
            },
            {
                "id": "l1",
                "kind": "layer",
                "name": "Services",
                "order": 1,
                "members": ["layered/m2", "layered/m3"],
            },
            {
                "id": "l2",
                "kind": "layer",
                "name": "Store",
                "order": 2,
                "members": ["layered/m4", "layered/m5"],
            },
        ],
    }
    assert classify_containers(bands_doc) == {"layered": "bands"}

    # 2. grid: >= 70% isolated nodes
    grid_doc = {"entities": _base_entities("cat", 5), "relationships": []}
    assert classify_containers(grid_doc) == {"cat": "grid"}

    # 3. block: >= 5 nodes, dense symmetric SCC
    block_rels = [
        {"kind": "calls", "from": f"mesh/m{i}", "to": f"mesh/m{j}"}
        for i in range(5)
        for j in range(5)
        if i != j
    ]
    block_doc = {"entities": _base_entities("mesh", 5), "relationships": block_rels}
    assert classify_containers(block_doc) == {"mesh": "block"}

    # 4. strip: acyclic chain depth >= 4 with high depth/width
    strip_rels = [
        {"kind": "calls", "from": f"pipe/m{i}", "to": f"pipe/m{i + 1}"}
        for i in range(4)
    ]
    strip_doc = {"entities": _base_entities("pipe", 5), "relationships": strip_rels}
    assert classify_containers(strip_doc) == {"pipe": "strip"}


def test_hysteresis_keeps_previous_archetype_inside_margin_and_carry_forward() -> None:
    # Borderline catalog: 3 of 5 isolated (0.60 is in maybe zone 0.50..0.70).
    entities = _base_entities("cat", 5)
    rels = [{"kind": "calls", "from": "cat/m0", "to": "cat/m1"}]
    cur_doc: dict[str, Any] = {"entities": entities, "relationships": rels}

    assert classify_containers(cur_doc) == {"cat": "flow"}  # unsure -> flow without prior

    prev_doc: dict[str, Any] = {
        "layout": {"aspect": 1.3},
        "entities": [
            {
                "id": "cat",
                "kind": "package",
                "name": "cat",
                "layout": {"archetype": "grid", "rows": 2, "order": 3, "importance": 0.8},
                "source": [{"source": "s", "path": "cat"}],
            }
        ],
    }
    assert classify_containers(cur_doc, previous=prev_doc) == {"cat": "grid"}

    assign_archetypes(cur_doc, previous=prev_doc)
    assert cur_doc["entities"][0]["layout"]["archetype"] == "grid"

    # Carry-forward keeps top-level layout.aspect and missing entity layout hints.
    new_with_source = {
        "sources": [{"id": "s", "kind": "dir"}],
        "entities": [
            {
                "id": "cat",
                "kind": "package",
                "name": "cat",
                "layout": {"archetype": "grid"},
                "source": [{"source": "s", "path": "cat"}],
            }
        ],
    }
    carried, report = carry_forward(prev_doc, new_with_source)
    assert carried["layout"]["aspect"] == 1.3
    assert carried["entities"][0]["layout"]["rows"] == 2
    assert carried["entities"][0]["layout"]["order"] == 3
    assert "layout.aspect" in report.carried_fields


def test_assemble_assigns_archetypes_without_overwriting_arrangement(tmp_path: Path) -> None:
    code = tmp_path / "code"
    (code / "pkg").mkdir(parents=True)
    (code / "pkg" / "a.py").write_text("x = 1\n")
    work = tmp_path / "w"
    assert main(["init", str(work), "--root", f"app={code}", "--no-sim"]) == 0

    entities = [{"id": "app", "kind": "repository", "name": "app"}] + [
        {"id": f"app/m{i}", "kind": "module", "name": f"m{i}", "parent": "app"}
        for i in range(5)
    ]
    rels = [
        {"kind": "calls", "from": f"app/m{i}", "to": f"app/m{j}"}
        for i in range(5)
        for j in range(5)
        if i != j
    ]
    (work / "fragments" / "10-app.entities.json").write_text(
        json.dumps(
            {
                "entities": [
                    {**entities[0], "layout": {"arrangement": "row"}},
                    *entities[1:],
                ],
                "relationships": rels,
            }
        ),
        encoding="utf-8",
    )
    assert main(["assemble", str(work)]) == 0
    doc = json.loads((work / "atlas.json").read_text(encoding="utf-8"))
    root = next(e for e in doc["entities"] if e["id"] == "app")
    assert root["layout"]["arrangement"] == "row"
    assert root["layout"]["archetype"] == "block"


def test_a_rerun_carries_the_board_aspect_the_viewer_saved_beside_the_atlas(tmp_path: Path) -> None:
    previous = tmp_path / "shop.atlas.json"
    previous.write_text("{}", encoding="utf-8")
    (tmp_path / "shop.layout.json").write_text(
        json.dumps({"layout_version": 1, "positions": {}, "aspect": 2.0}), encoding="utf-8"
    )
    old: dict[str, Any] = {"entities": []}
    new: dict[str, Any] = {"entities": []}
    carried, report = carry_forward(old, new, previous=previous)
    assert carried["layout"]["aspect"] == 2.0
    assert "layout.aspect" in report.carried_fields
    # The atlas's own aspect wins over the sidecar's, and a broken sidecar is ignored.
    carried, _ = carry_forward({"layout": {"aspect": 1.3}, "entities": []}, new, previous=previous)
    assert carried["layout"]["aspect"] == 1.3
    (tmp_path / "shop.layout.json").write_text('{"aspect": "wide"}', encoding="utf-8")
    carried, _ = carry_forward(old, new, previous=previous)
    assert "aspect" not in (carried.get("layout") or {})
