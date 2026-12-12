"""The behaviour gate: a cheap, honest sign that phase 6b was skipped."""

from __future__ import annotations

from pathlib import Path

from codeatlas.explore.gates import GateContext, Thresholds, behaviour
from codeatlas.model import Atlas
from codeatlas.validate import Report


def _atlas(**extra: object) -> Atlas:
    doc: dict[str, object] = {
        "atlas_version": "0.1.0",
        "meta": {"title": "t"},
        "entities": [
            {"id": "s", "kind": "repository", "name": "s"},
            {"id": "s/api", "kind": "interface", "name": "API", "parent": "s"},
            {"id": "s/core", "kind": "package", "name": "core", "parent": "s"},
            {"id": "s/db", "kind": "datastore", "name": "db", "parent": "s"},
        ],
        "relationships": [
            {"id": "s/api-core", "kind": "calls", "from": "s/api", "to": "s/core"},
            {"id": "s/core-db", "kind": "writes", "from": "s/core", "to": "s/db"},
        ],
        "flows": [{
            "id": "s/order", "name": "An order", "trigger": "A client posts an order.",
            "steps": [{"at": "s/api", "caption": "Arrives."},
                      {"at": "s/core", "via": "s/api-core", "caption": "Handled."}],
        }],
    }  # fmt: skip
    doc.update(extra)
    return Atlas.model_validate(doc)


def _run(atlas: Atlas, surveys: dict, roots: dict | None = None):
    ctx = GateContext(atlas, Report(), [], roots or {}, Thresholds(), surveys)
    return behaviour(ctx)


SURVEY = {
    "files": {"core/orders.py": 20, "tests/test_orders.py": 10},
    "literals": [
        {"kind": "table", "value": "orders", "path": "core/orders.py", "line": 3},
        {"kind": "table", "value": "items", "path": "core/orders.py", "line": 4},
    ],
    "entry_points": [],
}


def test_it_warns_with_what_it_saw_and_never_fails(tmp_path: Path) -> None:
    (tmp_path / "core").mkdir()
    (tmp_path / "core" / "orders.py").write_text("x = 1\nclass OrderStatus(Enum):\n    pass\n")
    result = _run(_atlas(), {"s": SURVEY}, {"s": tmp_path})
    assert result.passed and len(result.warnings) == 4
    text = "\n".join(result.warnings)
    assert "tests/test_orders.py" in text and "`verifies`" in text
    assert "orders, items" in text or "items, orders" in text
    assert "s/order" in text and "`actor`" in text
    assert "core/orders.py:2" in text and "`lifecycle`" in text


def test_recording_the_behaviour_quiets_it(tmp_path: Path) -> None:
    (tmp_path / "core").mkdir()
    (tmp_path / "core" / "orders.py").write_text("class OrderStatus(Enum):\n    pass\n")
    atlas = _atlas()
    doc = atlas.model_dump(by_alias=True, exclude_none=True)
    doc["entities"] += [
        {"id": "s/client", "kind": "actor", "name": "A client", "parent": "s"},
        {"id": "s/db/orders", "kind": "table", "name": "orders", "parent": "s/db"},
        {"id": "s/tests", "kind": "package", "name": "tests", "parent": "s", "tags": ["tests"]},
    ]
    doc["entities"][2]["lifecycle"] = {
        "of": "an order", "states": [{"id": "open", "name": "Open", "initial": True},
                                     {"id": "paid", "name": "Paid", "final": True}],
    }  # fmt: skip
    doc["relationships"].append({"kind": "verifies", "from": "s/tests", "to": "s/core"})
    result = _run(Atlas.model_validate(doc), {"s": SURVEY}, {"s": tmp_path})
    assert result.passed and result.warnings == []
    assert result.summary == "Nothing suggests phase 6b was skipped."


def test_without_a_survey_only_the_atlas_speaks() -> None:
    result = _run(_atlas(), {})
    assert [w.split(":")[0] for w in result.warnings] == ["Actors"]


def test_tables_a_file_defines_count_as_tables() -> None:
    # Packs report the tables a file defines as `tables` findings, not literals.
    survey = {
        "files": {"db/schema.sql": 9},
        "literals": [],
        "tables": [
            {"kind": "table", "name": "orders", "path": "db/schema.sql", "line": 1},
            {"kind": "collection", "name": "events", "path": "db/models.js", "line": 4},
        ],
        "entry_points": [],
    }
    tables = [w for w in _run(_atlas(), {"s": survey}).warnings if w.startswith("Tables")]
    assert len(tables) == 1 and "events, orders" in tables[0]
