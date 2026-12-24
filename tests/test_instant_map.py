"""``codeatlas map``: a valid, useful map of an unknown repository with no model.

The rules it stands on are tested here too: which files and folders become parts, links by
name, and the names and sentences taken from the files themselves.
"""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from codeatlas import viewer
from codeatlas.cli import main
from codeatlas.explore.canonical import MAX_ID, canonical_relationship_ids
from codeatlas.explore.instant import FOLDER, build_map
from codeatlas.explore.parts import find_parts, stem_of
from codeatlas.explore.propose.words import (
    DESCRIBERS,
    Said,
    first_sentence,
    opening,
)
from codeatlas.explore.regionnames import provisional_name
from codeatlas.explore.survey import survey_source
from codeatlas.explore.symbols import symbol_refs
from codeatlas.files import STANDARD_IGNORE, list_files
from codeatlas.model.overlay import Overlay
from codeatlas.paths import covers, first_match, ignored
from codeatlas.validate import Options, validate_file


def _write(root: Path, files: dict[str, str]) -> Path:
    for path, text in files.items():
        (root / path).parent.mkdir(parents=True, exist_ok=True)
        (root / path).write_text(text, encoding="utf-8")
    return root


def _python(lines: int, *imports: str) -> str:
    body = "\n".join(f"def step_{i}():\n    return {i}" for i in range(lines // 2))
    return "\n".join([*imports, body, ""])


@pytest.fixture
def library(tmp_path: Path) -> Path:
    """Everything in one package, as most libraries are."""
    return _write(tmp_path / "parcel", {
        "README.md": "# Parcel\n\n[![build](b.svg)](ci)\n\n> A quote.\n\n"
                     "Parcel is a small library for tracking parcels. It is quick.\n",
        "pyproject.toml": '[project]\nname = "parcel"\ndescription = "Track parcels"\n',
        "src/parcel/__init__.py": "",
        "src/parcel/client.py": '"""Talks to the carriers."""\n'
                                + _python(200, "from .models import Parcel", "from . import store"),
        "src/parcel/models.py": _python(120, "from .store import step_1"),
        "src/parcel/store.py": "# Keeps parcels on disk between runs.\n\n" + _python(90),
        "src/parcel/tiny.py": "x = 1\n",
        "src/parcel/carriers/__init__.py": '"""One file per carrier."""\n',
        "src/parcel/carriers/north.py": _python(80, "from ..models import step_2"),
        "src/parcel/carriers/south.py": _python(80, "from ..models import step_3"),
        "tests/test_client.py": _python(60, "from parcel.client import step_1"),
        "docs/guide.md": "# Guide\n",
        "docs/conf.py": _python(10),
    })  # fmt: skip


def _by_name(doc: dict) -> dict[str, dict]:
    return {e["name"]: e for e in doc["entities"]}


# ------------------------------------------------------------------ the command


def test_a_library_gets_a_valid_map_with_parts_links_and_words(library: Path) -> None:
    result = build_map(library)
    assert result.problems == []
    report = validate_file(result.atlas, options=Options(roots=result.work.roots))
    assert report.ok
    parts = _by_name(result.doc)
    # The one package is opened up: its large files and folders are the parts.
    assert {"client.py", "models.py", "store.py", "carriers", "tests"} <= set(parts)
    assert "tiny.py" not in parts
    assert result.counts()["links"] >= 3
    meta = result.doc["meta"]
    assert meta["title"] == "parcel"
    assert meta["description"] == "Parcel is a small library for tracking parcels."
    assert meta["generator"]["name"] == "codeatlas-map"
    # Every part says something, and where it was read.
    assert all(e.get("summary") for e in result.doc["entities"])
    assert parts["client.py"]["summary"] == "Talks to the carriers."
    assert parts["client.py"]["x-prov"]["summary"]["source"] == "rule:docstring"
    assert parts["store.py"]["summary"] == "Keeps parcels on disk between runs."
    assert parts["carriers"]["summary"] == "One file per carrier."
    assert parts["models.py"]["summary"].startswith("1 python file, 121 lines.")
    assert parts["models.py"]["x-prov"]["summary"]["source"] == "rule:counted"
    # Nothing is made up.
    assert not result.doc.get("flows") and not result.doc.get("stories")
    assert not any(e.get("notes") for e in result.doc["entities"])


def test_the_command_keeps_out_of_git_and_draws_the_same_map_twice(library: Path, capsys) -> None:
    assert main(["map", str(library), "--no-view", "--out", str(library.parent / "o/m.json")]) == 0
    out = capsys.readouterr().out
    assert "no AI" in out and "parts in" in out
    folder = library / FOLDER
    assert "*" in (folder / ".gitignore").read_text(encoding="utf-8").splitlines()
    first = (folder / "atlas.json").read_text(encoding="utf-8")
    assert (library.parent / "o/m.json").read_text(encoding="utf-8") == first
    overlay = json.loads((folder / "atlas.metrics.overlay.json").read_text(encoding="utf-8"))
    assert Overlay.model_validate(overlay).entities

    assert main(["map", str(library), "--no-view"]) == 0
    once, again = json.loads(first), json.loads((folder / "atlas.json").read_text("utf-8"))
    for doc in (once, again):
        doc["meta"].pop("generated_at", None)
    assert once == again  # its own folder is not on the map


def test_a_map_an_agent_worked_on_is_opened_and_not_rebuilt(library: Path, capsys) -> None:
    result = build_map(library)
    extra = result.work.fragments_dir / "20-notes.json"
    extra.write_text('{"entities": []}', encoding="utf-8")
    result.atlas.write_text(result.atlas.read_text("utf-8").replace("Talks to", "Speaks to"))
    again = build_map(library)
    assert not again.built
    assert extra.is_file()
    assert _by_name(again.doc)["client.py"]["summary"] == "Speaks to the carriers."
    assert main(["map", str(library), "--no-view"]) == 0
    assert "nothing was changed" in capsys.readouterr().out


def test_an_edited_scaffold_is_somebodys_work_too(library: Path) -> None:
    result = build_map(library)
    scaffold = next(f for f in result.work.fragment_files() if "scaffold" in f.name)
    text = scaffold.read_text("utf-8").replace("tooling", "Tools")
    scaffold.write_text(text + "\n", encoding="utf-8")
    assert not build_map(library).built
    assert scaffold.read_text("utf-8") == text + "\n"
    # A run that was stopped half way leaves nothing worth keeping.
    (result.work.path / "map.json").write_text('{"building": true}', encoding="utf-8")
    assert build_map(library).built


def test_it_opens_the_viewer_without_simulated_traffic(library: Path, monkeypatch) -> None:
    seen: list[viewer.ViewOptions] = []
    monkeypatch.setattr(viewer, "serve", lambda options: seen.append(options) or 0)
    work = library.parent / "elsewhere"
    assert main(["map", str(library), "--no-open", "--work", str(work), "--title", "Mine"]) == 0
    assert seen[0].atlas == work / "atlas.json"
    assert seen[0].no_sim and not seen[0].open_browser
    assert not (library / ".codeatlas").exists()
    assert json.loads(seen[0].atlas.read_text("utf-8"))["meta"]["title"] == "Mine"


@pytest.mark.parametrize("files", [
    {"run.py": "print(1)\n"},
    {"index.html": "<p>hello</p>\n"},
    {"main.go": "package main\n\nfunc main() {}\n", "go.mod": "module example.com/x\n"},
    {"My File (1).js": "console.log(1)\n", "src/a b/c.ts": "export const c = 1\n"},
    {"notes.txt": "just words\n"},
])  # fmt: skip
def test_even_a_tiny_or_odd_repository_gets_a_valid_map(tmp_path: Path, files) -> None:
    result = build_map(_write(tmp_path / "My App (v2)", files))
    assert result.problems == []
    assert _by_name(result.doc)


def test_a_program_of_one_short_file_is_one_part(tmp_path: Path) -> None:
    result = build_map(_write(tmp_path / "one", {"run.py": "print(1)\n"}))
    assert result.counts()["parts"] == 1


def test_what_cannot_be_mapped_is_said_and_leaves_nothing_behind(tmp_path: Path) -> None:
    empty = tmp_path / "empty"
    empty.mkdir()
    with pytest.raises(SystemExit, match="no files to map"):
        main(["map", str(empty), "--no-view"])
    assert list(empty.iterdir()) == []
    with pytest.raises(SystemExit, match="is not a folder"):
        main(["map", str(tmp_path / "nowhere")])


# ------------------------------------------------------------------ parts


TEAM_FILE = """
[[team]]
id = "core"
name = "Core"

[[owner]]
entity = "shop/basket"
team = "core"

[[owner]]
path = "src/parcel/store.py"
team = "core"

[[term]]
term = "Parcel"
means = "One box on its way to one person."
maps = ["shop/basket"]

[[guide]]
id = "add-carrier"
kind = "recipe"
name = "Add a carrier"
for = ["programmer"]

[[guide.beats]]
kind = "stop"
at = "shop/basket"
caption = "Look here first."

[[guide.beats]]
kind = "edit"
at = "shop/carriers"
path = "src/parcel/carriers/{name}.py"
caption = "Write the carrier."
"""


def test_a_team_file_written_for_another_atlas_does_not_stop_the_map(library, capsys) -> None:
    _write(library, {
        ".codeatlas/team.toml": TEAM_FILE,
        "docs/adr/0001-files.md": "# 1. Keep files\n\n## Status\n\nSuperseded by ADR-0009\n",
    })  # fmt: skip
    assert main(["map", str(library), "--no-view", "--no-history"]) == 0
    said = capsys.readouterr().out
    assert "does not have: shop/basket, shop/carriers, parcel/adr-0009. Nothing" in said
    doc = json.loads((library / FOLDER / "atlas.json").read_text(encoding="utf-8"))
    # What was written is kept, and what fits this map still counts.
    assert doc["terms"][0]["means"].startswith("One box")
    assert [b["kind"] for b in doc["guides"][0]["beats"]] == ["moment", "edit"]
    assert doc["guides"][0]["beats"][0]["caption"] == "Look here first."
    store = next(e for e in doc["entities"] if e["id"].endswith("/store"))
    assert [o["team"] for o in store["owners"]] == ["core"]
    assert all(r.get("path") for r in doc["owner_rules"])


def _parts(root: Path) -> dict[str, str]:
    return {p.path: p.place for p in find_parts(survey_source("x", root)).values()}


def test_loose_files_at_the_top_are_parts_and_share_a_test_and_a_header(tmp_path: Path) -> None:
    go = "package web\n\n" + "\n".join(f"func F{i}() int {{ return {i} }}" for i in range(80))
    parts = _parts(_write(tmp_path / "web", {
        "go.mod": "module example.com/web\n", "router.go": go, "router_test.go": go,
        "context.go": go, "render/json.go": go, "render/xml.go": go, "build.sh": "echo\n" * 90,
    }))  # fmt: skip
    assert {"router.go", "context.go", "render"} <= set(parts)
    assert "router_test.go" not in parts and "build.sh" not in parts
    assert stem_of("src/server_test.go") == stem_of("src/server.h") == "server"


def test_supporting_folders_stay_whole_at_the_edge(tmp_path: Path) -> None:
    unit = '{"name": "x", "scripts": {"start": "node index.js"}}\n'
    parts = _parts(_write(tmp_path / "shop", {
        "package.json": unit, "src/index.js": "x()\n" * 90,
        "examples/one/package.json": unit, "examples/one/index.js": "x()\n" * 400,
        "examples/two/package.json": unit, "examples/two/index.js": "x()\n" * 400,
        "vendor/lib/index.js": "x()\n" * 900,
    }))  # fmt: skip
    assert parts["examples"] == "support"
    assert parts["vendor"] == "vendored"


def test_installed_packages_are_never_mapped(tmp_path: Path) -> None:
    root = _write(tmp_path / "r", {
        "app/index.js": "x\n", "app/node_modules/dep/index.js": "x\n",
        "web/bower_components/dep/a.js": "x\n",
    })  # fmt: skip
    assert list_files(root, ignore=STANDARD_IGNORE).files == ["app/index.js"]


# ------------------------------------------------------------------ links and ids


def test_links_by_name_need_a_name_only_one_file_defines() -> None:
    files = {
        "lib/site.rb": "class Site\n  def go\n    Renderer.new\n    Helper.run\n  end\nend\n",
        "lib/renderer.rb": "module M\n  class Renderer\n  end\nend\n",
        "lib/a.rb": "class Helper\nend\n",
        "lib/b.rb": "class Helper\nend\n# Site is only in this comment\n",
        "go/a.go": "package a\n\nfunc start() { openFile() }\n",
        "go/b.go": "package a\n\nfunc openFile() {}\n",
        "other/c.go": "package c\n\nfunc other() { openFile() }\n",
    }
    refs = {(r.from_path, r.to_path) for r in symbol_refs(files, files.__getitem__)}
    assert refs == {("lib/site.rb", "lib/renderer.rb"), ("go/a.go", "go/b.go")}


def test_a_link_between_long_ids_keeps_a_valid_id() -> None:
    a, b = "r/" + "a" * 150, "r/" + "b" * 150
    doc = {"relationships": [
        {"id": "one", "kind": "calls", "from": a, "to": b},
        {"id": "two", "kind": "calls", "from": a, "to": b + "b"},
    ]}  # fmt: skip
    ids = canonical_relationship_ids(doc)
    assert len(set(ids.values())) == 2
    assert all(len(i) <= MAX_ID for i in ids.values())


def test_a_region_is_named_after_what_is_in_it() -> None:
    assert provisional_name(["cart"]) == "cart"
    assert provisional_name(["cart", "pay"]) == "cart and pay"
    assert provisional_name(["cart", "pay", "ship", "mail"]) == "cart, pay and 2 more"


# ------------------------------------------------------------------ words


@pytest.mark.parametrize(("readme", "said"), [
    ("# X\n\nWelcome to X!\n\nX is a tool for making things.\n", "X is a tool for making things."),
    ("X\n=\n\nFor people who build, X is the way to build it.\n\nMore about all of it here.\n",
     "For people who build, X is the way to build it."),
    ("- a list\n  that goes on for many words\n\nA parser for small and odd files.\n",
     "A parser for small and odd files."),
    ("X-cli is a command line for X things.\n\nX is the thing that all of it is for.\n",
     "X is the thing that all of it is for."),
    ("If you want to run it, run it with care.\n", ""),
    ("Docs · Releases · Help and more\n", ""),
])  # fmt: skip
def test_a_readme_gives_the_paragraph_that_says_what_it_is(readme: str, said: str) -> None:
    assert opening(readme, "x") == said


def test_a_sentence_ends_at_its_own_full_stop() -> None:
    assert first_sentence("Reads files, e.g. `a.py`. Then more.") == "Reads files, e.g. a.py."
    assert first_sentence("word " * 60, 40).endswith("…")
    assert len(first_sentence("word " * 60, 40)) <= 40


@pytest.mark.parametrize(("name", "text", "said"), [
    ("zset.c", "/* Copyright 2020 Me */\n\n/* zset.c - Sorted sets, kept in a skip list. */\n"
               "#include <a.h>\n", "Sorted sets, kept in a skip list."),
    ("zset.c", "/* Copyright 2020 Me */\n#include <a.h>\n\n/* The most that fit in one node. */\n"
               "#define MOST 4\n", None),
    ("rdb.h", "#ifndef RDB_H\n#define RDB_H\n#include <a.h> /* Compact integer sets are here */\n",
     None),
    ("order_book.rb", "module Shop\n  # Holds every order until it ships.\n  class OrderBook\n",
     "Holds every order until it ships."),
    ("order_book.rb", "module Shop\n  class OrderBook\n    # Public: make a new empty book.\n"
                      "    def initialize\n", None),
])  # fmt: skip
def test_only_a_comment_about_the_whole_file_describes_it(
    tmp_path: Path, name: str, text: str, said: str | None
) -> None:
    from codeatlas.explore.propose import ProposeContext
    from codeatlas.explore.propose.words import Subject

    root = _write(tmp_path / "r", {name: text})
    ctx = ProposeContext(doc={"entities": []}, surveys={}, roots={"r": root})
    subject = Subject(ctx, "r", {"kind": "module", "name": name}, [name], [name])
    found = DESCRIBERS.get("file-comment")(subject)
    assert (found.text if found else None) == said


def test_a_package_can_add_a_describer(library: Path) -> None:
    with DESCRIBERS.isolated():
        DESCRIBERS.register("house", lambda s: Said("A house rule.", "HOUSE.md")
                            if s.entity["name"] == "models.py" else None)  # fmt: skip
        parts = _by_name(build_map(library).doc)
    assert parts["models.py"]["summary"] == "A house rule."
    assert parts["models.py"]["x-prov"]["summary"]["source"] == "rule:house"


# ------------------------------------------------------------------ ignore lists


@pytest.mark.parametrize(("glob", "path", "hit"), [
    ("docs", "a/docs/b.md", True), ("/docs", "a/docs/b.md", False), ("/docs", "docs/b.md", True),
    ("*.md", "a/b.md", True), ("/*.md", "a/b.md", False), ("src/*", "src/a/b.py", True),
    ("**/gen/**", "a/gen/b/c.py", True), ("app/[id]", "app/[id]/page.tsx", True),
    ("app/[id]", "app/i/page.tsx", False), ("a**", "abc/d", True), ("a.b", "axb", False),
])  # fmt: skip
def test_a_glob_reaches_what_it_names_and_all_beneath(glob: str, path: str, hit: bool) -> None:
    assert (first_match(("nothing-here", glob), path) == glob) is hit
    if not glob.startswith("/"):
        assert ignored([glob], path) is hit
    if "/" in glob.strip("/"):
        assert covers(glob, path) is hit


# ------------------------------------------------------------------ services


def test_kubernetes_addresses_link_the_workloads_not_the_deployment_folder(tmp_path: Path) -> None:
    def deployment(name: str, env: str = "") -> str:
        return (
            "apiVersion: apps/v1\nkind: Deployment\n"
            f"metadata:\n  name: {name}\nspec:\n  template:\n    spec:\n      containers:\n"
            f"        - name: server\n          image: {name}\n{env}---\n"
            f"apiVersion: v1\nkind: Service\nmetadata:\n  name: {name}\n"
        )

    env = '          env:\n            - name: CART_ADDR\n              value: "cart:7070"\n'
    code = "package main\n\nimport \"os\"\n\nfunc main() { dial(os.Getenv(\"CART_ADDR\")) }\n"
    root = _write(tmp_path / "shop", {
        "k8s/web.yaml": deployment("web", env), "k8s/cart.yaml": deployment("cart"),
        "src/web/main.go": code, "src/web/go.mod": "module example.com/web\n",
        "src/web/Dockerfile": "FROM golang\n",
        "src/cart/main.go": "package main\n\nfunc main() {}\n",
        "src/cart/go.mod": "module example.com/cart\n", "src/cart/Dockerfile": "FROM golang\n",
    })  # fmt: skip
    doc = build_map(root).doc
    links = {(r["from"], r["to"]) for r in doc["relationships"]}
    assert ("shop/src/web", "shop/src/cart") in links
    assert not any("k8s" in end for link in links for end in link)


def test_a_link_guessed_by_name_says_so(tmp_path: Path) -> None:
    uses = "".join(f"\t_ = openStore({i})\n" for i in range(60))
    root = _write(tmp_path / "kv", {
        "go.mod": "module example.com/kv\n",
        "server.go": f"package kv\n\nfunc serve() {{\n{uses}}}\n",
        "store.go": "package kv\n\nfunc openStore(n int) int {\n" + "\tn++\n" * 60 + "}\n",
    })  # fmt: skip
    link = next(r for r in build_map(root).doc["relationships"] if r["to"].endswith("store"))
    assert link["from"].endswith("server")
    assert link["x-prov"]["relationship"]["source"] == "rule:names"


def test_a_plain_word_in_a_variable_is_not_a_host(tmp_path: Path) -> None:
    root = _write(tmp_path / "clinic", {
        "docker-compose.yml": "services:\n  app:\n    build: .\n    environment:\n"
                              "      - POSTGRES_DB=clinic\n      - DB_HOST=db\n"
                              "  db:\n    image: postgres:16\n",
        "Dockerfile": "FROM python\n",
        "clinic/main.py": _python(60, "import os", 'os.environ["DB_HOST"]',
                                  'os.environ["POSTGRES_DB"]'),
    })  # fmt: skip
    names = _by_name(build_map(root).doc)
    assert names["db"]["kind"] == "datastore"
    assert not [e for e in names.values() if e["kind"] == "external_service"]
