"""Step `asks` and `gives`, and the advisory `scenes` gate: stories short enough to watch."""

from __future__ import annotations

import json
from pathlib import Path

from codeatlas.explore.check import run_check
from codeatlas.validate import validate

REPO = Path(__file__).resolve().parent.parent
OTEL = REPO / "examples" / "otel-demo" / "otel-demo.atlas.json"


def _atlas(services: int = 3, scenes: int = 2, asks: bool = True) -> dict:
    """A shop of `services` services called one after another, and a story of `scenes` flows."""
    entities = [{"id": "shop", "kind": "repository", "name": "shop", "summary": "A shop."}]
    relationships = []
    steps = []
    for i in range(services):
        entities.append(
            {"id": f"shop/s{i}", "kind": "package", "name": f"s{i}", "parent": "shop",
             "summary": f"Service {i}.", "tags": ["entry-point"] if i == 0 else []}
        )
        step: dict = {"at": f"shop/s{i}", "caption": f"Service {i} does its part."}
        if i:
            relationships.append(
                {"id": f"shop/r{i}", "kind": "calls", "from": f"shop/s{i - 1}", "to": f"shop/s{i}"}
            )
            step["via"] = f"shop/r{i}"
            if asks:
                step["asks"] = "its part done"
                step["gives"] = "done"
        steps.append(step)
    flows = [
        {"id": f"shop/f{k}", "name": f"Flow {k}", "trigger": "Someone asks.", "steps": steps}
        for k in range(scenes)
    ]
    story = {
        "id": "shop/story", "name": "Someone shops", "actor": "someone",
        "beats": [{"kind": "moment", "caption": "They arrive."}]
        + [{"kind": "flow", "flow": f["id"]} for f in flows],
    }
    return {
        "atlas_version": "0.2.0", "meta": {"title": "shop"},
        "sources": [{"id": "shop", "kind": "dir"}],
        "entities": entities, "relationships": relationships, "flows": flows, "stories": [story],
    }


def _gate(tmp_path: Path, atlas: dict):
    file = tmp_path / "shop.atlas.json"
    file.write_text(json.dumps(atlas), encoding="utf-8")
    return next(g for g in run_check(file).gates if g.name == "scenes")


def test_asks_and_gives_are_read_and_kept_short() -> None:
    atlas = _atlas()
    assert not [d for d in validate(atlas).diagnostics if d.severity == "error"]
    atlas["flows"][0]["steps"][1]["asks"] = "x" * 41
    paths = [d.path for d in validate(atlas).diagnostics]
    assert "/flows/0/steps/1/asks" in paths


def test_a_short_explained_story_passes_quietly(tmp_path: Path) -> None:
    gate = _gate(tmp_path, _atlas())
    assert gate.passed is True
    assert gate.warnings == []


def test_long_stories_long_flows_and_unexplained_flows_are_listed_but_never_block(
    tmp_path: Path,
) -> None:
    gate = _gate(tmp_path, _atlas(services=11, scenes=9, asks=False))
    assert gate.passed is True
    text = "\n".join(gate.warnings)
    assert "shop/story: 9 scenes" in text
    assert "shop/f0: 10 hops between parts" in text
    assert "shop/f0: no step says what it `asks` and `gives`" in text


def test_the_demo_fits_its_budget() -> None:
    gate = next(g for g in run_check(OTEL).gates if g.name == "scenes")
    # One request that fans out through nine services is the one flow over the hop budget.
    assert [w.split(":")[0] for w in gate.warnings] == ["shop/order-placed"]
    atlas = json.loads(OTEL.read_text(encoding="utf-8"))
    for flow in atlas["flows"]:
        assert any("asks" in step for step in flow["steps"]), flow["id"]
