"""The determinism gaps the last runs left: region names, a store's region, `find` on a
word, group ids, references inside file patterns and the trigger list."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from codeatlas.cli import main
from codeatlas.explore.canonical import apply_canonical
from codeatlas.explore.cite import find_lines
from codeatlas.explore.lexical import in_glob, scan, syntax_of
from codeatlas.explore.regionnames import names_for, write_names
from codeatlas.explore.scaffold import build_scaffold, write_scaffold
from codeatlas.explore.workspace import Workspace

from .test_scaffold_evidence import _project


@pytest.fixture
def work(tmp_path: Path) -> Workspace:
    code = _project(tmp_path / "code")
    folder = tmp_path / "w"
    assert main(["init", str(folder), "--root", f"shop={code}", "--no-sim"]) == 0
    assert main(["survey", str(folder)]) == 0
    return Workspace.load(folder)


def _zones(work: Workspace) -> dict[str, list[str]]:
    report = json.loads((work.path / "scaffold.json").read_text())["shop"]
    return {k: v for k, v in report["regions"].items() if "/zone-" in k}


def test_the_person_names_regions_and_assemble_keeps_their_names(work: Workspace) -> None:
    write_scaffold(work, "shop")
    zone = sorted(_zones(work))[0]
    # A model's fragment renames the region: assemble puts the scaffold's name back.
    (work.fragments_dir / "20-shop.regions.json").write_text(json.dumps(
        {"entities": [{"id": zone, "kind": "cluster", "name": "Model's pick"}]}))
    assert main(["assemble", str(work.path)]) == 0
    atlas = json.loads((work.path / "atlas.json").read_text())
    names = {e["id"]: e.get("name") for e in atlas["entities"]}
    scaffolded = next(e for e in build_scaffold(work, "shop").entities if e["id"] == zone)
    assert names[zone] == scaffolded["name"] != "Model's pick"
    # The person's name wins, from the command.
    assert main(["regions", str(work.path), "--name", f"{zone}=Ordering"]) == 0
    assert main(["assemble", str(work.path)]) == 0
    atlas = json.loads((work.path / "atlas.json").read_text())
    assert {e["id"]: e.get("name") for e in atlas["entities"]}[zone] == "Ordering"
    # A scaffold made again shows it too.
    sc = build_scaffold(work, "shop")
    assert next(e for e in sc.entities if e["id"] == zone)["name"] == "Ordering"


def test_a_name_follows_its_members_not_the_number(work: Workspace) -> None:
    write_names(work, {"shop/zone-9": {"name": "Ordering", "members": ["a", "b", "c"]}})
    found = names_for(work, {"shop/zone-1": ["a", "b", "d"], "shop/zone-2": ["x", "y"]})
    assert found == {"shop/zone-1": "Ordering"}  # 2 of 4 shared: enough
    assert names_for(work, {"shop/zone-1": ["a", "x", "y", "z"]}) == {}  # 1 of 6: not


def test_an_earlier_atlas_lends_its_region_names(work: Workspace, tmp_path: Path) -> None:
    old = {"entities": [
        {"id": "shop/zone-4", "kind": "cluster", "name": "Storefront"},
        {"id": "shop/zone-5", "kind": "cluster", "name": "Zone 5 (around x)"},
        {"id": "a", "kind": "package", "parent": "shop/zone-4"},
        {"id": "b", "kind": "package", "parent": "shop/zone-4"},
        {"id": "x", "kind": "package", "parent": "shop/zone-5"},
    ]}  # fmt: skip
    previous = tmp_path / "old.json"
    previous.write_text(json.dumps(old))
    work.previous = previous
    assert names_for(work, {"shop/zone-1": ["a", "b"], "shop/zone-2": ["x"]}) == {
        "shop/zone-1": "Storefront"  # a placeholder name never carries over
    }


def test_a_store_one_region_uses_sits_in_it(work: Workspace) -> None:
    sc = build_scaffold(work, "shop")
    postgres = next(e for e in sc.entities if e["id"] == "shop/src/postgres")
    assert "/zone-" in postgres["parent"]  # only api uses it


def test_find_prefers_the_whole_word() -> None:
    text = "  web:\n    container_name: web\n  web-proxy:\n    container_name: web-proxy\n"
    assert find_lines(text, "container_name: web") == (2, 2)


def test_group_ids_are_made_valid() -> None:
    doc = {"entities": [{"id": "s", "kind": "repository", "name": "s"}], "relationships": [],
           "groups": [{"id": "s/frontendTests", "name": "x", "members": ["s"]},
                      {"id": "s/child", "name": "y", "members": [], "parent": "s/frontendTests"}]}
    groups = {g["id"]: g for g in apply_canonical(doc)["groups"]}
    assert "s/frontendtests" in groups and groups["s/child"]["parent"] == "s/frontendtests"


def test_a_name_inside_a_file_pattern_is_no_reference() -> None:
    line = "check('**/[!demo_pb2]*.py')"
    spans = scan([line], syntax_of("x.py"))[0]
    assert in_glob(line, spans, line.index("demo"))
    plain = "import demo_pb2"
    assert not in_glob(plain, scan([plain], syntax_of("x.py"))[0], plain.index("demo"))


def test_the_tag_list_names_only_valid_triggers() -> None:
    from codeatlas.explore import stylesheet

    text = Path(stylesheet.__file__).read_text()
    assert "lifecycle, data)" not in text


def test_stories_keep_the_order_they_were_written_in() -> None:
    from codeatlas.explore.canonical import canonical_order

    doc = {"entities": [], "relationships": [],
           "stories": [{"id": "s/zeta"}, {"id": "s/alpha"}, {"id": "s/mid"}],
           "flows": [{"id": "s/b"}, {"id": "s/a"}]}  # fmt: skip
    canonical_order(doc)
    assert [x["id"] for x in doc["stories"]] == ["s/zeta", "s/alpha", "s/mid"]
    assert [x["id"] for x in doc["flows"]] == ["s/a", "s/b"]  # flows are still sorted
