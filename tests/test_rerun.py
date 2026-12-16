"""Running the exploration again: keep the old settings, ids and citations."""

from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest

from codeatlas.cli import main
from codeatlas.explore import Workspace, assemble
from codeatlas.explore.rerun import apply_renames, migrate_citations, rename_map

OLD = {
    "atlas_version": "0.2.0",
    "meta": {"title": "Shop"},
    "sources": [
        {"id": "web", "kind": "git", "name": "Web shop", "ignore": ["docs"], "depth": "module",
         "x-include": ["vendor/keep"], "commands": [{"does": "test", "cmd": "make test"}],
         "revision": "0000000"},
    ],
    "entities": [
        {"id": "web", "kind": "repository", "name": "web",
         "source": [{"source": "web", "path": "."}]},
        {"id": "cart", "kind": "package", "name": "cart", "parent": "web",
         "source": [{"source": "web", "path": "cart"}]},
        {"id": "pay", "kind": "package", "name": "pay", "parent": "web"},
        {"id": "web/db", "kind": "datastore", "name": "db", "parent": "web"},
    ],
    "relationships": [{"id": "cart-pay", "kind": "calls", "from": "cart", "to": "pay"}],
    "flows": [{"id": "checkout", "name": "Checkout", "trigger": "A click.",
               "steps": [{"at": "cart", "caption": "c"}, {"at": "pay", "via": "cart-pay",
                          "caption": "p", "state": {"of": "cart", "to": "open"}}]}],
}  # fmt: skip


def test_ids_without_a_source_prefix_get_one() -> None:
    renames = rename_map(OLD)
    assert renames == {
        "cart": "web/cart", "pay": "web/pay", "cart-pay": "web/cart-pay",
        "checkout": "web/checkout",
    }, "pay has no files but its parent's; web and web/db already have the prefix"  # fmt: skip
    renamed = apply_renames(OLD, renames)
    assert [e["id"] for e in renamed["entities"]] == ["web", "web/cart", "web/pay", "web/db"]
    assert renamed["entities"][2]["parent"] == "web"
    step = renamed["flows"][0]["steps"][1]
    assert (step["at"], step["via"], step["state"]) == (
        "web/pay",
        "web/cart-pay",
        {"of": "web/cart", "to": "open"},
    ), "a state's `to` is a state, not an id"
    lifecycle = {"of": "cart", "states": [{"id": "cart"}], "transitions": [{"from": "cart"}]}
    assert apply_renames({"lifecycle": lifecycle}, renames) == {"lifecycle": lifecycle}


def test_init_from_an_old_atlas_keeps_its_source_settings(tmp_path: Path) -> None:
    old = tmp_path / "old.atlas.json"
    old.write_text(json.dumps(OLD))
    code = tmp_path / "code"
    (code / "cart").mkdir(parents=True)
    (code / "cart" / "a.py").write_text("x = 1\n")
    (code / "docs").mkdir()
    (code / "docs" / "n.md").write_text("# n\n")
    work = tmp_path / "w"
    argv = ["init", str(work), "--from", str(old), "--prefix-ids", "--root", f"web={code}"]
    assert main(argv) == 0
    (source,) = json.loads((work / "fragments" / "00-sources.json").read_text())["sources"]
    assert source["name"] == "Web shop" and source["ignore"] == ["docs"]
    assert source["depth"] == "module" and source["include"] == ["vendor/keep"]
    assert source["commands"] == [{"does": "test", "cmd": "make test"}]
    assert source["kind"] == "dir", "what can be measured again is measured again"
    ws = Workspace.load(work)
    assert ws.previous == old.resolve() and ws.title == "Shop"
    assert ws.renames()["cart"] == "web/cart"
    survey = ws.read_survey("web")
    assert survey is not None and "docs/n.md" not in survey["files"], "surveyed with the ignores"

    # Fragments may use either id: assemble renames the old ones.
    (ws.fragments_dir / "10-web.entities.json").write_text(json.dumps({"entities": [
        {"id": "web", "kind": "repository", "name": "web"},
        {"id": "cart", "kind": "package", "name": "cart", "parent": "web"},
        {"id": "web/cart", "summary": "The cart."},
    ]}))  # fmt: skip
    doc = assemble(ws)
    assert [(e["id"], e.get("summary")) for e in doc["entities"]] == [
        ("web", None),
        ("web/cart", "The cart."),
    ]


def _git(root: Path, *args: str) -> str:
    done = subprocess.run(
        ["git", "-C", str(root), "-c", "user.name=t", "-c", "user.email=t@x", *args],
        capture_output=True, text=True, check=True,
    )  # fmt: skip
    return done.stdout.strip()


@pytest.mark.skipif(shutil.which("git") is None, reason="needs git")
def test_cite_migrate_moves_line_citations_to_their_text(tmp_path: Path, capsys) -> None:
    code = tmp_path / "code"
    code.mkdir()
    (code / "app.py").write_text("import os\n\ndef run():\n    return 1\n\ndef stop():\n    pass\n")
    _git(code, "init", "-q")
    _git(code, "add", ".")
    _git(code, "commit", "-qm", "one")
    revision = _git(code, "rev-parse", "HEAD")
    (code / "app.py").write_text(
        "import os\nimport sys\n\n# Runs it.\ndef run():\n    return 1\n\ndef halt():\n    pass\n"
    )
    old = tmp_path / "old.atlas.json"
    old.write_text(json.dumps({**OLD, "sources": [{"id": "web", "revision": revision}]}))
    work = tmp_path / "w"
    assert main(["init", str(work), "--root", f"web={code}"]) == 0
    cite = {"source": "web", "path": "app.py"}
    fragment = {"relationships": [{"kind": "calls", "from": "a", "to": "b", "evidence": [
        {**cite, "lines": [3, 4]},               # def run(): moved down two lines
        {**cite, "lines": [1, 1]},               # import os: still there
        {**cite, "lines": [6, 6]},               # def stop(): gone
        {**cite, "lines": [2, 2], "x-quote": "import os"},  # by quote, no git needed
        {**cite, "find": "def run("},            # found by assemble anyway
    ]}]}  # fmt: skip
    file = work / "fragments" / "20-web.links.json"
    file.write_text(json.dumps(fragment))
    capsys.readouterr()
    assert main(["cite-migrate", str(work), "--from", str(old)]) == 0
    out = capsys.readouterr().out
    assert "moved   20-web.links.json/relationships/0/evidence/0: app.py 3-4 -> 5-6" in out
    assert "lost" in out and "Nothing written" in out
    assert json.loads(file.read_text()) == fragment
    assert main(["cite-migrate", str(work), "--from", str(old), "--write"]) == 0
    lines = [e.get("lines") for e in json.loads(file.read_text())["relationships"][0]["evidence"]]
    assert lines == [[5, 6], [1, 1], [6, 6], [1, 1], None]


def test_migrate_citations_says_when_there_is_no_old_text(tmp_path: Path) -> None:
    (tmp_path / "a.py").write_text("x = 1\n")
    fragments = [("f", {"evidence": [{"source": "s", "path": "a.py", "lines": [1, 1]}]})]
    result = migrate_citations(fragments, {}, {"s": tmp_path}, lambda *_: None)
    assert [c.what for c in result.changes] == ["unknown"]


def test_carry_forward_matches_paths_and_keep_ids_preserves_old_ids(tmp_path: Path) -> None:
    from codeatlas.explore.rerun import carry_forward, path_id_matches

    old_doc = {
        "sources": [{"id": "web", "kind": "dir"}],
        "entities": [
            {"id": "web", "kind": "repository", "name": "web"},
            {
                "id": "web/old-cart",
                "kind": "package",
                "name": "cart",
                "parent": "web",
                "tags": ["role:core"],
                "attrs": {"stage": "production"},
                "layout": {"importance": 1},
                "source": [{"source": "web", "path": "cart"}],
            },
        ],
    }
    new_doc = {
        "sources": [{"id": "web", "kind": "dir"}],
        "entities": [
            {"id": "web", "kind": "repository", "name": "web"},
            {
                "id": "web/shopping-cart",
                "kind": "package",
                "name": "shopping-cart",
                "parent": "web",
                "source": [{"source": "web", "path": "cart"}],
            },
        ],
        "relationships": [
            {"id": "web/r1", "kind": "calls", "from": "web", "to": "web/shopping-cart"}
        ],
    }
    assert path_id_matches(old_doc, new_doc) == {"web/shopping-cart": "web/old-cart"}
    kept_doc, report = carry_forward(old_doc, new_doc, keep_ids=True)
    cart = next(e for e in kept_doc["entities"] if e["id"] == "web/old-cart")
    assert "role:core" in cart["tags"]
    assert cart["attrs"]["stage"] == "production"
    assert cart["layout"] == {"importance": 1}
    assert kept_doc["relationships"][0]["to"] == "web/old-cart"
    assert report.kept == {"web/old-cart": "web/old-cart"}

    old_file = tmp_path / "old.atlas.json"
    old_file.write_text(json.dumps(old_doc), encoding="utf-8")
    code = tmp_path / "code"
    (code / "cart").mkdir(parents=True)
    (code / "cart" / "a.py").write_text("x = 1\n")
    work = tmp_path / "w"
    argv = ["init", str(work), "--previous", str(old_file), "--root", f"web={code}", "--no-sim"]
    assert main(argv) == 0
    (work / "fragments" / "10-web.entities.json").write_text(
        json.dumps({"entities": new_doc["entities"]}), encoding="utf-8"
    )
    assert main(["assemble", str(work)]) == 0
    proposed = json.loads((work / "renames.proposed.json").read_text(encoding="utf-8"))
    # Canonical ids (the default) name the part by its folder first.
    assert proposed == {"rename": {"web/cart": "web/old-cart"}}

    assert main(["assemble", str(work), "--keep-ids"]) == 0
    assembled = json.loads((work / "atlas.json").read_text(encoding="utf-8"))
    assert any(e["id"] == "web/old-cart" for e in assembled["entities"])
