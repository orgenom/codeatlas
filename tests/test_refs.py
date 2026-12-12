"""``codeatlas refs``: what counts as a reference, and which entity a file belongs to."""

from __future__ import annotations

from pathlib import Path

from codeatlas.explore.lexical import blank, commented_out, scan, syntax_of
from codeatlas.explore.survey import survey_source


def _tree_of(root: Path, files: dict[str, str]) -> Path:
    for name, text in files.items():
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")
    return root


# ------------------------------------------------------------------ comments and strings


def test_scan_finds_comments_and_strings_per_language() -> None:
    lines = ['x = "a # b"  # tail', 'doc = """', "from a import b", '"""', "y = 1"]
    spans = scan(lines, syntax_of("m.py"))
    assert blank(lines[0], spans[0]).rstrip() == "x ="
    assert spans[2] == [(-1, len(lines[2]), "string")], "inside a docstring"
    assert spans[3] == [(-1, 3, "string")] and spans[4] == []
    js = ["a(); /* one", "two */ b('x'); // c", "`t", "u` + d"]
    spans = scan(js, syntax_of("m.ts"))
    assert blank(js[1], spans[1]).split() == ["b(", ");"]
    assert spans[3][0][0] == -1, "a template string runs across lines"
    assert scan(["fn f<'a>(x: &'a str) {}"], syntax_of("m.rs")) == [[]], "a lifetime is no quote"
    assert syntax_of("Makefile") is None and scan(["# x"], None) == [[]]


def test_a_pattern_on_the_comment_marker_still_reads_the_comment() -> None:
    line = "//go:embed static"
    spans = scan([line], syntax_of("main.go"))[0]
    assert not commented_out(spans, 0)
    line = "  // import x from './x'"
    spans = scan([line], syntax_of("a.ts"))[0]
    assert commented_out(spans, line.index("import"))


def test_names_in_strings_and_comments_are_not_references(tmp_path: Path) -> None:
    _tree_of(tmp_path, {
        "project.godot": '[application]\nconfig/name="Demo"\n',
        "core/hero.gd": "class_name Hero\nextends Node\n",
        "core/bag.gd": "class_name Bag\nextends Node\n",
        "ui/menu.gd": (
            "extends Control\n"
            "# Hero is drawn by the map, not here.\n"
            'const TITLE = "Hero of the day"\n'
            'const HELP = """\nOpen the Bag to see it.\n"""\n'
        ),
        "ui/hud.gd": "extends Control\nvar bag: Bag = Bag.new()  # not a Hero\n",
        "tools/gen.py": '"""Example:\n\nfrom tools import helper\n"""\nimport os\n',
        "tools/helper.py": "X = 1\n",
    })  # fmt: skip
    pairs = {(r[0], r[1]) for r in survey_source("g", tmp_path)["references"]}
    assert ("ui/hud.gd", "core/bag.gd") in pairs, "a name used in code is a reference"
    assert not any(a == "ui/menu.gd" for a, _ in pairs), "names in text are not"
    assert ("ui/hud.gd", "core/hero.gd") not in pairs, "nor is a name in a trailing comment"
    assert ("tools/gen.py", "tools/helper.py") not in pairs, "an import in a docstring is not"


# ------------------------------------------------------------------ who owns a file


def _entity(eid: str, parent: str | None, kind: str, *paths: str, lines=None) -> dict:
    source = [{"source": "r", "path": p, **({"lines": lines} if lines else {})} for p in paths]
    return {"id": eid, "parent": parent, "kind": kind, "source": source}


def test_the_tightest_claim_owns_a_file_whatever_the_tree_says() -> None:
    from codeatlas.ownership import Owners

    entities = [
        _entity("r", None, "repository", "."),
        _entity("r/area", "r", "cluster"),
        _entity("r/area/wide", "r/area", "package", "src"),
        _entity("r/core", "r", "package", "src/core/engine.py"),
        _entity("r/glob", "r", "package", "src/core/*.py"),
    ]
    owners = Owners(entities, "r")
    assert owners.of("src/core/engine.py") == "r/core", "longer path beats a deeper entity"
    assert owners.of("src/core/other.py") == "r/glob", "a glob beats the folder above it"
    assert owners.of("src/x.py") == "r/area/wide" and owners.of("README.md") == "r"
    assert Owners(entities, "r", catch_all=False).of("README.md") is None
    assert Owners(list(reversed(entities)), "r").claims == owners.claims, "order never matters"


def test_line_citations_are_not_claims_and_whole_file_stand_ins_get_links() -> None:
    from codeatlas.explore.refs import Ref, fold

    doc = {"entities": [
        _entity("r", None, "repository", "."),
        _entity("r/web", "r", "package", "src/web"),
        _entity("r/svc", "r", "package", "src/svc"),
        _entity("r/api", "r", "interface", "src/web/routes.py"),
        _entity("r/db", "r", "datastore", "src/svc/store.py", lines=[3, 9]),
        _entity("r/util", "r", "package", "src/util"),
    ]}  # fmt: skip
    refs = [
        Ref("src/web/routes.py", "src/svc/store.py", 2, "path"),
        Ref("src/web/app.py", "src/web/routes.py", 1, "path"),
        Ref("src/svc/store.py", "lib/vendored.py", 1, "path"),
    ]
    candidates, unowned = fold(refs, doc, "r")
    pairs = {(c.from_, c.to) for c in candidates}
    assert ("r/api", "r/svc") in pairs, "an interface that owns its file lifts its imports"
    assert ("r/web", "r/api") in pairs
    assert not any("r/db" in pair for pair in pairs), "the store only cites lines"
    assert unowned == ["lib/vendored.py"], "a file only the root claims belongs to no part"


def test_candidate_ids_are_whole_and_never_collide() -> None:
    from codeatlas.explore.refs import Ref, fold

    doc = {"entities": [
        _entity("r/a", None, "package", "a"),
        _entity("r/x/core", None, "package", "x"),
        _entity("r/y/core", None, "package", "y"),
    ]}  # fmt: skip
    refs = [Ref("a/m.py", "x/c.py", 1, "path"), Ref("a/m.py", "y/c.py", 2, "path")]
    ids = [c.to_relationship("r")["id"] for c in fold(refs, doc, "r")[0]]
    assert sorted(ids) == ["r/a-uses-r/x/core", "r/a-uses-r/y/core"]


def test_refs_output_is_the_same_whatever_the_fragments_link(tmp_path: Path, capsys) -> None:
    import json

    from codeatlas.cli import main

    root = _tree_of(tmp_path / "code", {
        "pyproject.toml": '[project]\nname = "p"\n',
        "p/__init__.py": "",
        "p/a/__init__.py": "",
        "p/a/m.py": "from p.b import n\nfrom p.c import o\n",
        "p/b/__init__.py": "",
        "p/b/n.py": "from p.c import o\n",
        "p/c/__init__.py": "",
        "p/c/o.py": "X = 1\n",
    })  # fmt: skip
    work = tmp_path / "w"
    assert main(["init", str(work), "--root", f"p={root}"]) == 0
    entities = [_entity(f"p/{x}", None, "package", f"p/{x}") for x in "abc"]
    for e in entities:
        e["source"][0]["source"] = "p"
    (work / "fragments" / "10-p.entities.json").write_text(json.dumps({"entities": entities}))
    capsys.readouterr()

    def run() -> list[dict]:
        assert main(["refs", str(work), "--format", "json", "--include-linked"]) == 0
        return json.loads(capsys.readouterr().out)["relationships"]

    first = run()
    assert [r["id"] for r in first] == ["p/a-uses-p/b", "p/a-uses-p/c", "p/b-uses-p/c"]
    link = {"kind": "depends_on", "from": "p/a", "to": "p/b"}
    (work / "fragments" / "20-p.links.json").write_text(json.dumps({"relationships": [link]}))
    second = run()
    assert second[0].pop("x-linked") is True and second == first


# ------------------------------------------------------------------ signals


def test_godot_signals_become_candidate_notifies_links(tmp_path: Path) -> None:
    from codeatlas.explore.refs import Ref, fold

    _tree_of(tmp_path, {
        "project.godot": '[application]\nconfig/name="Demo"\n',
        "units/enemy.gd": "extends Node\nsignal died\nsignal hurt\n\nfunc hit():\n"
                          "\thurt.emit()\n\tdied.emit()\n",
        "ui/score.gd": "extends Node\nfunc bind(e):\n\te.died.connect(_on_died)\n"
                       "\t# e.hurt.connect(_flash) is gone\n\tprint(\"hurt.connect(x)\")\n",
        "ui/old.gd": "extends Node\nfunc bind(e):\n\te.connect(\"died\", self, \"_on\")\n",
    })  # fmt: skip
    rows = [Ref.from_row(r) for r in survey_source("g", tmp_path)["references"]]
    signal = sorted((r.from_path, r.to_path, r.kind, r.label) for r in rows if r.kind)
    assert signal == [
        ("ui/old.gd", "units/enemy.gd", "signal", "died"),
        ("ui/score.gd", "units/enemy.gd", "signal", "died"),
        ("units/enemy.gd", "ui/old.gd", "signal-emit", "died"),
        ("units/enemy.gd", "ui/score.gd", "signal-emit", "died"),
    ], "a commented or quoted connect is not one"
    doc = {"entities": [
        {"id": "g/units", "source": [{"source": "g", "path": "units"}]},
        {"id": "g/ui", "source": [{"source": "g", "path": "ui"}]},
    ]}  # fmt: skip
    (link,) = [c.to_relationship("g") for c in fold(rows, doc, "g")[0]]
    assert (link["kind"], link["from"], link["to"], link["label"]) == (
        "notifies",
        "g/units",
        "g/ui",
        "died",
    )
    assert link["id"] == "g/units-notifies-g/ui"
    notes = sorted(e["note"] for e in link["evidence"])
    assert notes[0].startswith("connects to died") and "emits died" in notes
