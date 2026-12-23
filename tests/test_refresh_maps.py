"""``scripts/refresh_maps.py``: making a shipped map again, and what its check notices."""

from __future__ import annotations

import importlib.util
import json
import sys
from pathlib import Path
from types import ModuleType

import pytest

REPO = Path(__file__).parent.parent


@pytest.fixture(scope="module")
def maps() -> ModuleType:
    spec = importlib.util.spec_from_file_location("refresh_maps", REPO / "scripts/refresh_maps.py")
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


def write(path: Path, data: object) -> None:
    path.write_text(json.dumps(data), encoding="utf-8")


@pytest.fixture
def shop(maps: ModuleType, tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    """A shipped map of two modules, one importing the other, already made."""
    monkeypatch.setattr(maps, "REPO", tmp_path)
    code, work = tmp_path / "code", tmp_path / "map/work"
    code.mkdir()
    work.mkdir(parents=True)
    (code / "pyproject.toml").write_text('[project]\nname = "shop"\n', encoding="utf-8")
    (code / "till.py").write_text("from prices import price\n\n\ndef sell(): ...\n", "utf-8")
    (code / "prices.py").write_text("def price(): ...\n", encoding="utf-8")
    cite = [{"source": "shop", "path": "till.py", "find": "def sell("}]
    write(work / "00-sources.json", {"sources": [{"id": "shop", "kind": "dir"}]})
    write(
        work / "05-system.json",
        {
            "meta": {"title": "Shop", "description": "Sells things."},
            "entities": [
                {"id": "shop", "kind": "repository", "name": "Shop"},
                *(
                    {
                        "id": f"shop/{name}",
                        "kind": "module",
                        "name": name,
                        "parent": "shop",
                        "source": [{"source": "shop", "path": f"{name}.py"}],
                    }
                    for name in ("till", "prices")
                ),
            ],
        },
    )
    write(
        work / "40-notes.json",
        {
            "entities": [
                {
                    "id": "shop/till",
                    "notes": [{"aspect": "how", "text": "Sells.", "evidence": cite}],
                }
            ]
        },
    )
    shipped = maps.ShippedMap(
        name="shop",
        atlas=tmp_path / "map/shop.atlas.json",
        fragments=work,
        source="shop",
        root=code,
        imports=True,
    )
    assert maps.refresh(shipped, code) == []
    return shipped


def change(path: Path, old: str, new: str) -> None:
    text = path.read_text(encoding="utf-8")
    assert old in text
    path.write_text(text.replace(old, new), encoding="utf-8")


def test_a_map_is_made_from_its_fragments_and_the_code(maps: ModuleType, shop) -> None:
    doc = json.loads(shop.atlas.read_text(encoding="utf-8"))
    till = next(e for e in doc["entities"] if e["id"] == "shop/till")
    assert till["notes"][0]["evidence"][0]["lines"] == [4, 4]
    assert [(r["from"], r["to"]) for r in doc["relationships"]] == [("shop/till", "shop/prices")]
    assert maps.check(shop, shop.root, lines=True) == []


def test_moved_code_is_fine_until_a_release(maps: ModuleType, shop) -> None:
    change(shop.root / "till.py", "def sell(", "# The till.\n\n\ndef sell(")
    assert maps.check(shop, shop.root) == []
    # A release asks for the right lines, and here a cited line is past the end.
    change(shop.root / "till.py", "from prices import price\n\n\n# The till.\n\n\n", "")
    assert maps.check(shop, shop.root) == []
    assert "E502" in "\n".join(maps.check(shop, shop.root, lines=True))


def test_a_quote_that_is_gone_names_the_file_and_the_way_out(maps: ModuleType, shop) -> None:
    change(shop.root / "till.py", "def sell(", "def checkout(")
    said = "\n".join(maps.check(shop, shop.root))
    assert "till.py" in said and "def sell(" in said
    assert "map/work" in said and "refresh_maps.py shop" in said


def test_a_changed_fragment_asks_for_the_map_to_be_made_again(maps: ModuleType, shop) -> None:
    change(shop.fragments / "40-notes.json", "Sells.", "Sells everything.")
    assert "shop/till" in "\n".join(maps.check(shop, shop.root))
    assert maps.refresh(shop, shop.root) == []
    assert maps.check(shop, shop.root) == []


def test_a_shipped_map_says_what_it_shows_and_quotes_its_code(maps: ModuleType, shop) -> None:
    before = shop.atlas.read_text(encoding="utf-8")
    change(shop.fragments / "05-system.json", ', "description": "Sells things."', "")
    change(shop.fragments / "40-notes.json", '"find": "def sell("', '"lines": [4, 4]')
    assert "Quote it" in "\n".join(maps.refresh(shop, shop.root))
    assert shop.atlas.read_text(encoding="utf-8") == before, "a map with problems is not written"
    change(shop.fragments / "40-notes.json", '"lines": [4, 4]', '"find": "def sell("')
    assert maps.refresh(shop, shop.root) == []
    assert "meta.description" in "\n".join(maps.check(shop, shop.root))


def test_every_shipped_map_is_where_the_table_says(maps: ModuleType) -> None:
    for shipped in maps.MAPS.values():
        assert shipped.atlas.is_file() and any(shipped.fragments.glob("*.json"))
