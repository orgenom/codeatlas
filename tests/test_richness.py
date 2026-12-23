"""Richness scorer, W482 trigger lint, and non-blocking richness gate."""

from __future__ import annotations

import json
from pathlib import Path

from codeatlas.cli import main
from codeatlas.evaluate import score_atlas
from codeatlas.evaluate.richness import EXPLANATION
from codeatlas.explore.check import run_check
from codeatlas.validate import validate


def _rich_atlas() -> dict:
    atlas = _plain_atlas()
    for entity in atlas["entities"]:
        entity["notes"] = [{"aspect": "why", "text": f"Why {entity['name']} is there."}]
    return atlas


def _plain_atlas() -> dict:
    return {
        "atlas_version": "0.2.0",
        "meta": {"title": "rich"},
        "sources": [{"id": "app", "kind": "dir"}],
        "entities": [
            {"id": "app", "kind": "repository", "name": "app"},
            {
                "id": "app/http",
                "kind": "interface",
                "name": "http",
                "parent": "app",
                "tags": ["entry-point", "role:gateway"],
                "attrs": {"trigger": "request", "protocol": "http"},
            },
            {
                "id": "app/service",
                "kind": "module",
                "name": "service",
                "parent": "app",
                "tags": ["role:core"],
            },
            {
                "id": "app/db",
                "kind": "datastore",
                "name": "db",
                "parent": "app",
                "tags": ["role:storage"],
                "attrs": {"engine": "postgresql", "family": "relational"},
            },
        ],
        "relationships": [
            {"id": "app/http-call", "kind": "calls", "from": "app/http", "to": "app/service"},
            {"id": "app/svc-write", "kind": "writes", "from": "app/service", "to": "app/db"},
        ],
        "groups": [
            {
                "id": "domain/core",
                "kind": "domain",
                "name": "Core",
                "members": ["app/http", "app/service"],
            },
        ],
        "flows": [
            {
                "id": "app/save",
                "name": "An item is saved",
                "trigger": "A client sends POST.",
                "steps": [
                    {"at": "app/http", "caption": "Request arrives."},
                    {
                        "at": "app/service",
                        "via": "app/http-call",
                        "caption": "Service validates.",
                        "why": "Apply business rules.",
                    },
                    {
                        "at": "app/db",
                        "via": "app/svc-write",
                        "caption": "Row written.",
                        "why": "Persist item durably.",
                    },
                ],
            }
        ],
    }


def test_score_atlas_perfect_and_partial_gaps() -> None:
    report = score_atlas(_rich_atlas())
    assert report.score == 1.0
    assert len(report.families) == 8
    assert not report.silent

    weak = _rich_atlas()
    del weak["entities"][1]["attrs"]["protocol"]
    del weak["entities"][1]["attrs"]["trigger"]
    del weak["entities"][3]["attrs"]["engine"]
    weak["entities"][2]["tags"] = []
    weak["flows"][0]["steps"][1].pop("why")
    for i in range(7):
        weak["entities"].append(
            {
                "id": f"app/extra-{i}",
                "kind": "module",
                "name": f"extra-{i}",
                "parent": "app",
                "tags": ["role:library"],
            }
        )

    weak_report = score_atlas(weak)
    by_name = {f.name: f for f in weak_report.families}
    assert weak_report.score < 0.6
    assert by_name["notes"].score == 4 / 11
    assert by_name["roles"].score < 1.0
    assert by_name["triggers"].score == 0.0
    assert by_name["stores"].score == 0.0
    assert by_name["interfaces"].score == 0.0
    assert by_name["flows"].score == 0.5
    assert by_name["regions"].score < 1.0


def test_w482_trigger_vocabulary_and_non_blocking_gate(tmp_path: Path, capsys) -> None:
    bad = _rich_atlas()
    bad["entities"][1]["attrs"]["trigger"] = "webhook-magic"
    codes = [d.code for d in validate(bad).diagnostics]
    assert "W482" in codes

    partial = _rich_atlas()
    del partial["entities"][3]["attrs"]["engine"]
    file = tmp_path / "partial.atlas.json"
    file.write_text(json.dumps(partial), encoding="utf-8")

    check = run_check(file)
    gate = next(g for g in check.gates if g.name == "richness")
    assert gate.passed is True
    assert gate.warnings and any("stores" in w for w in gate.warnings)

    capsys.readouterr()
    assert main(["score", str(file), "--format", "json"]) == 0
    out = json.loads(capsys.readouterr().out)
    assert out["score"] < 1.0
    assert main(["score", str(file), "--min-score", "0.99"]) == 1


def test_a_map_that_explains_nothing_scores_at_most_a_half_and_keeps_the_gate_open(
    tmp_path: Path,
) -> None:
    empty = _plain_atlas()
    empty["flows"] = []
    report = score_atlas(empty)
    assert report.structure == 1.0
    assert report.explanation == 0.0
    assert report.score == 0.5
    assert report.silent == list(EXPLANATION)
    assert "explanation 0%" in report.format()
    assert "no flow from any of its 1 entry points" in report.format()

    file = tmp_path / "empty.atlas.json"
    file.write_text(json.dumps(empty), encoding="utf-8")
    gate = next(g for g in run_check(file).gates if g.name == "richness")
    assert not gate.passed
    assert "no notes and no flows and no stories" in gate.summary

    # One or two flows need no story, and a family with nothing in it does not count as full.
    one_flow = score_atlas(_rich_atlas())
    assert next(f for f in one_flow.families if f.name == "stories").total == 0
    no_store = _rich_atlas()
    del no_store["entities"][3]["attrs"]
    no_store["entities"][3]["kind"] = "module"
    assert "none to score" in score_atlas(no_store).format()


def test_what_a_whole_atlas_lacks_is_one_warning_not_one_per_part() -> None:
    empty = _plain_atlas()
    empty["flows"] = []
    empty["entities"].append({**empty["entities"][1], "id": "app/cli", "name": "cli"})
    found = [d for d in validate(empty).diagnostics if d.code in ("W403", "W409")]
    assert [(d.code, d.path) for d in found] == [("W403", "/entities"), ("W409", "/flows")]
    some = _rich_atlas()
    del some["entities"][2]["notes"]
    assert [d.path for d in validate(some).diagnostics if d.code == "W403"] == ["/entities/2"]
