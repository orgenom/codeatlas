"""The skill evaluation scorer. A skill run needs a model, so only the scorer is tested."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest

from codeatlas.cli import main
from codeatlas.evaluate import (
    ExpectError,
    categories,
    evaluate,
    load_expectations,
)
from codeatlas.explore.check import run_check
from codeatlas.model import Atlas

from .conftest import EXAMPLES

TINY = EXAMPLES / "tiny" / "tiny.atlas.json"
PROJECT = EXAMPLES / "tiny" / "project"
EXPECT = EXAMPLES / "eval" / "tiny.toml"


def _doc() -> dict[str, Any]:
    return json.loads(TINY.read_text())


def _score(
    doc: dict[str, Any], *, roots: bool = False, tmp: Path | None = None, target: float = 0
) -> Any:
    check = None
    if roots:
        assert tmp is not None
        file = tmp / "a.atlas.json"
        file.write_text(json.dumps(doc))
        mailer = TINY.with_name("mailer.atlas.json")  # a child atlas the tiny one links to
        (tmp / mailer.name).write_text(mailer.read_text())
        check = run_check(file, roots={"tinytodo": PROJECT})
    expect = load_expectations(EXPECT)
    if target:
        expect = expect.model_copy(update={"coverage_target": target})
    return evaluate(Atlas.model_validate(doc), expect, check=check)


def _cat(result: Any, name: str) -> Any:
    return next(c for c in result.categories if c.name == name)


def test_the_tiny_atlas_scores_full_marks(tmp_path: Path) -> None:
    result = _score(_doc(), roots=True, tmp=tmp_path)
    assert result.score == 1.0, result.format()
    assert {c.name for c in result.categories} == set(categories())
    entries = _cat(result, "entry_points")
    assert entries.recall == 1.0 and entries.precision == 1.0
    assert entries.detail["by_trigger_kind"] == {"person": "1/1", "request": "1/1"}


def test_ids_do_not_matter() -> None:
    text = TINY.read_text().replace("todo/server/", "s/").replace('"todo/', '"t/')
    renamed = json.loads(text)
    assert {e["id"] for e in renamed["entities"]} != {e["id"] for e in _doc()["entities"]}
    assert _score(renamed).score == _score(_doc()).score == 1.0


def test_a_missing_link_lowers_link_recall_and_names_it() -> None:
    doc = _doc()
    doc["relationships"] = [r for r in doc["relationships"] if r.get("id") != "mailer-mail"]
    doc["flows"] = [f for f in doc["flows"] if f["id"] != "add-todo"]
    doc["stories"] = []
    result = _score(doc)
    links = _cat(result, "links")
    assert links.matched == links.expected - 1
    assert any("app/mailer.py -> /mail/" in m for m in links.missed)
    flows = _cat(result, "flows")
    assert flows.recall == 0.5
    assert result.score < 1.0


def test_entry_points_count_recall_and_precision() -> None:
    doc = _doc()
    for entity in doc["entities"]:
        if entity["id"] == "todo/server/contract":
            entity["tags"] = []
        if entity["id"] == "todo/server/audit":
            entity["tags"] = ["entry-point"]
    entries = _cat(_score(doc), "entry_points")
    # The REST interface's own source is the contract, so the contract is still reached.
    assert entries.recall == 1.0
    assert entries.precision == 0.5
    assert entries.unexpected == ["todo/server/audit [module] (app/audit.py)"]


def test_an_interface_reaches_its_handler_in_one_hop() -> None:
    doc = _doc()
    http = next(e for e in doc["entities"] if e["id"] == "todo/server/http")
    http["source"] = []
    entries = _cat(_score(doc), "entry_points")
    assert "app/api.py (request): todo/server/http" in entries.found


def test_externals_precision_counts_inventions() -> None:
    doc = _doc()
    doc["entities"].append(
        {"id": "todo/redis", "kind": "datastore", "name": "Redis cache", "parent": "todo"}
    )
    ext = _cat(_score(doc), "externals")
    assert ext.recall == 1.0 and ext.precision == pytest.approx(2 / 3)


def test_forbidden_entities_zero_their_category() -> None:
    doc = _doc()
    doc["entities"].append({
        "id": "todo/server/cache", "kind": "package", "name": "pycache",
        "parent": "todo/server",
        "source": [{"source": "tinytodo", "path": "app/__pycache__/x.pyc"}],
    })  # fmt: skip
    forbidden = _cat(_score(doc), "forbidden")
    assert forbidden.score == 0.0 and "todo/server/cache" in forbidden.unexpected[0]


def test_gates_and_coverage_need_roots(tmp_path: Path) -> None:
    assert "gates" not in {c.name for c in _score(_doc()).categories}
    doc = _doc()
    doc["entities"] = [e for e in doc["entities"] if not e["id"].startswith("todo/server/tests")]
    doc["relationships"] = [r for r in doc["relationships"] if r["kind"] != "verifies"]
    next(e for e in doc["entities"] if e["id"] == "todo")["source"] = []  # "." covers it all
    # Full marks need the whole tree covered: the tests folder is now left out.
    result = _score(doc, roots=True, tmp=tmp_path, target=100.0)
    assert _cat(result, "coverage").detail["lowest_percent"] < 100
    assert _cat(result, "coverage").score < 1.0


def test_weights_shape_the_overall_score(tmp_path: Path) -> None:
    text = EXPECT.read_text() + "\n[weights]\nlinks = 0\nflows = 0\n"
    expect = tmp_path / "e.toml"
    expect.write_text(text)
    doc = _doc()
    doc["relationships"] = [r for r in doc["relationships"] if r.get("id") != "mailer-mail"]
    result = evaluate(Atlas.model_validate(doc), load_expectations(expect))
    assert result.score == 1.0


def test_bad_expectations_are_reported(tmp_path: Path) -> None:
    bad = tmp_path / "bad.toml"
    bad.write_text('name = "x"\n[[links.expect]]\nfrom = {}\nto = { path = "a" }\n')
    with pytest.raises(ExpectError, match="needs at least one of"):
        load_expectations(bad)
    bad.write_text('name = "x"\n[entry_points]\nexpcet = []\n')
    with pytest.raises(ExpectError, match="expcet"):
        load_expectations(bad)


def test_every_shipped_expectations_file_loads() -> None:
    files = sorted((EXAMPLES / "eval").glob("*.toml"))
    assert len(files) >= 3
    for file in files:
        expect = load_expectations(file)
        if file != EXPECT:
            assert expect.target.repo and expect.target.commit and len(expect.target.commit) == 40


def test_the_command(capsys) -> None:
    args = ["eval", str(TINY), "--expect", str(EXPECT), "--root", f"tinytodo={PROJECT}"]
    assert main(args) == 0
    text = capsys.readouterr().out
    assert text.startswith("# tinytodo: score 1.00")
    assert "entry_points  1.00  recall 2/2 (100%)" in text
    assert main([*args, "--format", "json"]) == 0
    data = json.loads(capsys.readouterr().out)
    assert data["score"] == 1.0 and data["target"]["source"] == "tinytodo"
    assert main(["eval", str(TINY), "--expect", str(EXPECT), "--min-score", "1.01"]) == 1


def test_only_an_interface_reaches_one_hop_along_calls() -> None:
    doc = _doc()
    http = next(e for e in doc["entities"] if e["id"] == "todo/server/http")
    http["source"] = []
    for rel in doc["relationships"]:
        if rel["from"] == "todo/server/http":
            rel["kind"] = "depends_on"
    entries = _cat(_score(doc), "entry_points")
    assert not any(line.endswith(": todo/server/http") for line in entries.found)


def test_behaviour_scores_actors_tables_lifecycles_and_verifies() -> None:
    assert _cat(_score(_doc()), "behaviour").score == 1.0
    doc = _doc()
    doc["entities"] = [e for e in doc["entities"] if e["kind"] != "actor"]
    doc["relationships"] = [
        r for r in doc["relationships"] if r["kind"] != "verifies" and r["from"] != "todo/client"
    ]
    for entity in doc["entities"]:
        if entity.get("lifecycle"):
            entity["lifecycle"]["states"] = [
                s for s in entity["lifecycle"]["states"] if s["id"] != "rejected"
            ]
    behaviour = _cat(_score(doc), "behaviour")
    assert behaviour.matched == 1 and behaviour.expected == 4
    assert {m.split(" ")[0] for m in behaviour.missed} == {"actor", "lifecycle", "verifies"}
