"""Dependency health against the shared fixtures.

The viewer checks the same files in ``viewer/tests/health.test.ts``, so the two
implementations cannot drift: each ``<name>.expected.json`` lists the findings
in a form neither language owns.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest

from codeatlas.health import check, finding_key
from codeatlas.model import Atlas

from .conftest import REPO

FIXTURES = REPO / "tests" / "fixtures" / "health"
CASES = sorted(p.name.removesuffix(".expected.json") for p in FIXTURES.glob("*.expected.json"))


def _atlas_of(name: str, expected: dict[str, Any]) -> Path:
    return REPO / expected["atlas"] if "atlas" in expected else FIXTURES / f"{name}.atlas.json"


def test_every_kind_of_case_is_covered() -> None:
    assert {
        "module-loop",
        "package-loop",
        "against-grain",
        "constraints",
        "clean",
        "tiny",
        "outside-services",
    } <= set(CASES)


@pytest.mark.parametrize("name", CASES)
def test_findings_match_the_fixture(name: str) -> None:
    expected = json.loads((FIXTURES / f"{name}.expected.json").read_text(encoding="utf-8"))
    atlas = Atlas.model_validate_json(_atlas_of(name, expected).read_text(encoding="utf-8"))
    found = [
        {
            "kind": f.kind,
            "entities": f.entities,
            "relationships": f.relationships,
            "constraint": f.constraint,
            "text": f.text,
        }
        for f in check(atlas).findings()
    ]
    assert found == expected["findings"]


def test_fixture_findings_are_in_the_shared_order() -> None:
    from codeatlas.health import Finding

    for name in CASES:
        listed = json.loads((FIXTURES / f"{name}.expected.json").read_text(encoding="utf-8"))
        keys = [
            finding_key(
                Finding(f["kind"], f["text"], f["entities"], f["relationships"], f["constraint"])
            )
            for f in listed["findings"]
        ]
        assert keys == sorted(keys), name


def test_selectors_of_every_kind_are_both_broken_and_kept() -> None:
    expected = json.loads((FIXTURES / "constraints.expected.json").read_text(encoding="utf-8"))
    atlas = json.loads((FIXTURES / "constraints.atlas.json").read_text(encoding="utf-8"))
    rules = {c["id"]: c for c in atlas["constraints"]}
    kinds = {
        key
        for rule in rules.values()
        for side in ("forbid_from", "forbid_to")
        for key in rule[side]
    }
    assert kinds == {"entity", "group", "kind", "tag"}
    broken = {f["constraint"] for f in expected["findings"]}
    assert broken == set(rules)
    # Each rule is broken by exactly one link, though more than one could match one side.
    assert len(expected["findings"]) == len(rules)


def test_outside_services_do_not_close_a_loop() -> None:
    doc = json.loads((FIXTURES / "outside-services.atlas.json").read_text(encoding="utf-8"))
    health = check(Atlas.model_validate(doc))
    assert [c.entities for c in health.cycles] == [["shop", "stock"]]
    # The same links between two codebases of our own are a loop.
    for entity in doc["entities"]:
        if entity["id"].startswith("outside"):
            entity.pop("origin", None)
            entity["kind"] = "module" if "/" in entity["id"] else "package"
    loops = {tuple(c.entities) for c in check(Atlas.model_validate(doc)).cycles}
    assert ("bot", "outside", "site") in loops
