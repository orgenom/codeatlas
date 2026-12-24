"""Team knowledge: homes, terms, decisions, guides, asset sets, recipes, ask and publish."""

from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest

from codeatlas import WHEEL_URL
from codeatlas.cli import main
from codeatlas.model.story import EditBeat
from codeatlas.team import adr, assets, cochange, glossary, homes, teamfile, tours
from codeatlas.team.ask import answer, parse
from codeatlas.team.diff import diff, render
from codeatlas.team.fit import fit
from codeatlas.team.resolve import apply
from codeatlas.validate import validate

from .conftest import EXAMPLES

TINY = EXAMPLES / "tiny"


def _tiny() -> dict:
    return json.loads((TINY / "tiny.atlas.json").read_text(encoding="utf-8"))


# -- homes ---------------------------------------------------------------------------


def test_a_home_pattern_names_its_folder_and_name_words() -> None:
    home = {"where": "assets/audio/sfx/{area}/", "name": "sfx_{area}_{thing}_{nn}.ogg"}
    pattern = homes.compile_home(home)
    assert homes.base(home["where"]) == "assets/audio/sfx"
    assert pattern.full.match("assets/audio/sfx/ui/sfx_ui_click_01.ogg")
    # A repeated word must be the same both times.
    assert not pattern.full.match("assets/audio/sfx/ui/sfx_combat_click_01.ogg")
    assert pattern.formats == ["ogg"]


def test_home_health_lists_files_that_break_it_and_why() -> None:
    home = {"where": "icons/", "name": "icon_{name}.svg", "limits": {"max_kb": 8}}
    files = ["icons/icon_add.svg", "icons/trash.svg", "icons/icon_big.svg", "src/icon_x.svg"]
    sizes = {"icons/icon_big.svg": 20.0}
    health = homes.check(home, files, lambda p: sizes.get(p, 1.0))
    assert health["files"] == 4
    assert health["follow"] == 1
    why = {path: reason.split()[0] for path, reason in health["why"].items()}
    assert why == {
        "src/icon_x.svg": "folder",
        "icons/trash.svg": "name",
        "icons/icon_big.svg": "size",
    }


def test_home_candidates_fold_sibling_folders() -> None:
    files = [f"sfx/{area}/sfx_{area}_{n}.ogg" for area in ("ui", "combat") for n in range(5)]
    found = homes.candidates(files)
    assert [(c.where, c.formats, c.files) for c in found] == [("sfx/{folder}/", ["ogg"], 10)]
    assert found[0].folders == 2


def test_where_ranks_homes_by_the_words_asked() -> None:
    doc = _tiny()
    ranked = homes.where(doc["homes"], "a new svg glyph")
    assert ranked[0][1]["id"] == "icon"


# -- readers -------------------------------------------------------------------------


def test_adr_reads_adr_tools_and_madr(tmp_path: Path) -> None:
    folder = tmp_path / "docs" / "adr"
    folder.mkdir(parents=True)
    (folder / "0001-use-sqlite.md").write_text(
        "# 1. Use SQLite\n\nDate: 2025-03-01\n\n## Status\n\nSuperseded by "
        "[2. Use Postgres](0002-use-postgres.md)\n",
        encoding="utf-8",
    )
    (folder / "0002-use-postgres.md").write_text(
        "---\nstatus: accepted\ndate: 2026-01-10\n---\n# Use Postgres\n", encoding="utf-8"
    )
    records = adr.read(tmp_path, [])
    assert [(r.number, r.title, r.status, r.date) for r in records] == [
        (1, "Use SQLite", "superseded", "2025-03-01"),
        (2, "Use Postgres", "accepted", "2026-01-10"),
    ]
    first = records[0].decision("shop")
    assert first["id"] == "shop/adr-0001"
    assert first["superseded_by"] == "shop/adr-0002"


def test_glossary_reads_bold_terms_lists_tables_and_headings() -> None:
    text = (
        "**Reminder**: an e-mail sent before a due date.\n"
        "- Board: the list of to-dos a team shares.\n"
        "| Term | Meaning |\n|---|---|\n| Sprint | Two weeks of work |\n"
        "## Backlog\nWork nobody has started.\n"
    )
    found = {f.term: f.means for f in glossary.parse(text)}
    assert found == {
        "Reminder": "an e-mail sent before a due date.",
        "Board": "the list of to-dos a team shares.",
        "Sprint": "Two weeks of work",
        "Backlog": "Work nobody has started.",
    }


def test_glossary_repeated_skips_common_words() -> None:
    names = ["invoice_store", "invoice_api", "invoice_view", "utils", "utils_io", "utils_x"]
    assert [f.term for f in glossary.repeated(names)] == ["invoice"]


def test_codetour_becomes_a_guide_with_stop_beats(tmp_path: Path) -> None:
    (tmp_path / ".tours").mkdir()
    tour = {"title": "Start here", "steps": [
        {"file": "app/api.py", "line": 3, "description": "Requests come in here."},
        {"file": "nowhere.py", "description": "Lost."},
    ]}  # fmt: skip
    (tmp_path / ".tours" / "start.tour").write_text(json.dumps(tour), encoding="utf-8")
    guides, problems = tours.read(
        tmp_path, [], "tiny", lambda p: "todo/api" if p == "app/api.py" else None
    )
    assert problems == [".tours/start.tour: step 2 points at nowhere.py, which no entity covers"]
    (guide,) = guides
    assert guide["id"] == "tour/start-here"
    assert guide["status"] == "read"
    assert guide["beats"][0]["kind"] == "stop"
    assert guide["beats"][0]["at"] == "todo/api"


def test_asset_sets_take_the_highest_pure_folder_and_find_unused(tmp_path: Path) -> None:
    files = {
        "game/art/ui/a.png": "",
        "game/art/ui/b.png": "",
        "game/art/ui/a.png.import": "",
        "game/art/units/c.png": "",
        "game/main.gd": 'var a = load("res://art/ui/a.png")\nvar c = "c.png"\n',
    }
    for path, text in files.items():
        (tmp_path / path).parent.mkdir(parents=True, exist_ok=True)
        (tmp_path / path).write_text(text, encoding="utf-8")
    (found,) = assets.scan(tmp_path, list(files))
    assert (found.folder, found.family, len(found.files)) == ("game/art", "image", 3)
    assert found.unused == ["game/art/ui/b.png"]
    assert found.loaded_by == {"game/main.gd": 2}


def test_cochange_finds_what_changes_with_each_new_file() -> None:
    log = "".join(
        f"\x1e{n:04x}\nA\troutes/r{n}.py\nM\troutes/__init__.py\nM\tdocs/api.md\n"
        + ("M\tREADME.md\n" if n == 0 else "")
        for n in range(4)
    )
    (recipe,) = cochange.mine(cochange.parse(log))
    assert recipe.folder == "routes"
    assert recipe.adds == 4
    assert [p for p, _ in recipe.also] == ["docs/api.md", "routes/__init__.py"]


def test_cochange_reads_a_real_repository(tmp_path: Path) -> None:
    if shutil.which("git") is None:
        pytest.skip("git is not installed")

    def git(*args: str) -> None:
        subprocess.run(["git", "-C", str(tmp_path), *args], check=True, capture_output=True)

    git("init", "-q")
    git("config", "user.email", "t@example.invalid")
    git("config", "user.name", "t")
    (tmp_path / "routes").mkdir()
    for n in range(3):
        (tmp_path / "routes" / f"r{n}.py").write_text("x\n", encoding="utf-8")
        (tmp_path / "index.py").write_text(f"{n}\n", encoding="utf-8")
        git("add", ".")
        git("commit", "-q", "-m", f"route {n}")
    files = [f"routes/r{n}.py" for n in range(3)] + ["index.py"]
    (recipe,) = cochange.recipes(tmp_path, files)
    assert recipe.also == [("index.py", 1.0)]


# -- team files and proposals ---------------------------------------------------------


def test_team_file_guides_can_cite_by_quote(tmp_path: Path) -> None:
    (tmp_path / "app.py").write_text("a = 1\nICONS = ['x']\n", encoding="utf-8")
    text = (
        '[[guide]]\nid = "g"\nkind = "recipe"\nname = "G"\n\n[[guide.beats]]\nkind = "edit"\n'
        'caption = "List it"\nshow = { source = "s", path = "app.py", find = "ICONS =" }\n'
    )
    beat = teamfile.parse(text, roots={"s": tmp_path}).guide[0].beats[0]
    assert isinstance(beat, EditBeat) and beat.show is not None
    assert beat.show.lines == (2, 2)
    # Without the folder the phrase is kept, and shown back as `find`.
    kept = teamfile.parse(text).guide[0].beats[0]
    assert isinstance(kept, EditBeat) and kept.show is not None and kept.show.lines is None
    with pytest.raises(teamfile.TeamFileError, match="ICONS ="):
        teamfile.parse(text.replace("ICONS =", "ICONS = nothing"), roots={"s": tmp_path})


def test_proposals_stay_proposed_and_agreed_entries_win(tmp_path: Path) -> None:
    root = tmp_path / "repo"
    (root / ".codeatlas").mkdir(parents=True)
    (root / ".codeatlas" / "team.toml").write_text(
        '[[team]]\nid = "core"\nname = "Core"\n\n'
        '[[term]]\nterm = "Order"\nmeans = "A paid basket."\n',
        encoding="utf-8",
    )
    proposal = tmp_path / "work.proposed.toml"
    proposal.write_text(
        '[[term]]\nterm = "Order"\nmeans = "Something else."\n\n'
        '[[term]]\nterm = "Basket"\nmeans = "What a shopper has not paid for yet."\n\n'
        '[[home]]\nid = "route"\nfor = "route"\nwhere = "routes/"\nname = "{name}.py"\n',
        encoding="utf-8",
    )
    doc = {
        "atlas_version": "0.1",
        "sources": [{"id": "shop", "kind": "repository"}],
        "entities": [{"id": "shop", "kind": "repository", "name": "shop"}],
        "relationships": [],
    }
    apply(doc, {"shop": root}, {"shop": ["routes/a.py", "routes/b.py"]}, {"shop": proposal})
    terms = {t["term"]: t for t in doc["terms"]}
    assert terms["Order"]["means"] == "A paid basket."
    assert terms["Order"]["status"] == "agreed"
    assert terms["Basket"]["status"] == "proposed"
    (home,) = doc["homes"]
    assert home["status"] == "proposed"
    assert home["health"]["follow"] == 2

    changes, why = diff(root, proposal)
    assert why is None
    assert {(c.section, c.state) for c in changes} == {
        ("term", "differs"),
        ("term", "new"),
        ("home", "new"),
    }
    assert '[[term]]\nterm = "Basket"' in render(changes)


# -- ask -----------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("question", "shape", "subject"),
    [
        ("Where does a new icon go?", "go", "icon"),
        ("who owns the mailer", "who", "mailer"),
        ("What uses the store?", "uses", "store"),
        ("How do I add an icon?", "add", "icon"),
        ("How do I run it?", "run", ""),
        ("What does Reminder mean?", "means", "reminder"),
        ("Where is the mailer?", "where", "mailer"),
    ],
)
def test_questions_are_read_by_shape(question: str, shape: str, subject: str) -> None:
    got_shape, got_subject = parse(question)
    assert got_shape == shape
    assert got_subject.lower() == subject


def test_ask_answers_from_the_tiny_atlas() -> None:
    doc = _tiny()
    go = answer(doc, "Where does a new icon go?")
    assert go.found and go.path == "app/static/icons/"
    assert answer(doc, "Who owns the mailer?").ask == ["Notifications, #todo-notify"]
    assert answer(doc, "What uses the store?").entity == "todo/server/store"
    assert answer(doc, "What does Reminder mean?").entity == "todo/server/mailer"
    assert not answer(doc, "Where does a new spaceship go?").found


def test_ask_names_a_team_once_when_its_contact_is_its_name() -> None:
    doc = _tiny()
    for team in doc["teams"]:
        if team["id"] == "notify":
            team["contact"] = team["name"]
    assert answer(doc, "Who owns the mailer?").ask == ["Notifications"]


def test_ask_and_where_commands(capsys: pytest.CaptureFixture[str]) -> None:
    atlas = str(TINY / "tiny.atlas.json")
    assert main(["ask", atlas, "who", "owns", "the", "mailer"]) == 0
    assert "Notifications" in capsys.readouterr().out
    assert main(["where", atlas, "icon", "--format", "json"]) == 0
    assert json.loads(capsys.readouterr().out)["path"] == "app/static/icons/"


def test_homes_check_is_strict_only_when_asked(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    doc = _tiny()
    doc["homes"][0]["health"] = {"files": 2, "follow": 1, "outliers": ["x.svg"], "why": {}}
    broken = tmp_path / "broken.atlas.json"
    broken.write_text(json.dumps(doc), encoding="utf-8")
    assert main(["homes", "check", str(TINY / "tiny.atlas.json"), "--strict"]) == 0
    assert main(["homes", "check", str(broken)]) == 0
    assert main(["homes", "check", str(broken), "--strict"]) == 1
    assert "x.svg" in capsys.readouterr().out


# -- publish -------------------------------------------------------------------------


def test_publish_writes_a_site_with_the_atlas_and_vocab(tmp_path: Path) -> None:
    viewer = tmp_path / "viewer"
    (viewer / "assets").mkdir(parents=True)
    (viewer / "index.html").write_text("<!doctype html>", encoding="utf-8")
    (viewer / "assets" / "app.js").write_text("", encoding="utf-8")
    out = tmp_path / "site"
    code = main([
        "publish", str(TINY / "tiny.atlas.json"), "--out", str(out),
        "--viewer-dir", str(viewer), "--title", "Tiny",
    ])  # fmt: skip
    assert code == 0
    site = json.loads((out / "site.json").read_text(encoding="utf-8"))
    assert site["title"] == "Tiny"
    assert (out / site["atlas"]).is_file()
    assert (out / site["vocab"]).is_file()
    assert (out / "index.html").is_file()
    assert (out / ".nojekyll").is_file()


def test_publish_one_file_puts_the_site_in_one_page(tmp_path: Path) -> None:
    viewer = tmp_path / "viewer"
    (viewer / "one").mkdir(parents=True)
    (viewer / "index.html").write_text("<!doctype html>", encoding="utf-8")
    (viewer / "one" / "index.html").write_text(
        "<!doctype html><html><head><title>CodeAtlas</title></head>"
        '<body><script type="module">start()</script></body></html>',
        encoding="utf-8",
    )
    code = main([
        "publish", str(TINY / "tiny.atlas.json"), "--one-file", "--out", str(tmp_path),
        "--viewer-dir", str(viewer), "--title", "Tiny: to-do <map>",
    ])  # fmt: skip
    assert code == 0
    page = tmp_path / "Tiny to-do map.html"  # a name every system accepts
    text = page.read_text(encoding="utf-8")
    assert "<title>Tiny: to-do &lt;map&gt; · CodeAtlas</title>" in text
    start = text.index('<script type="application/json" id="codeatlas-pack">')
    block = text[start : text.index("</script>", start)].split(">", 1)[1]
    # Nothing in the data can close the script block early.
    assert "<" not in block
    files = json.loads(block)["files"]
    site = json.loads(files["site.json"])
    assert site["title"] == "Tiny: to-do <map>"
    atlas = json.loads(files[site["atlas"]])
    assert atlas["entities"]
    assert "vocab.json" in files
    assert text.index("codeatlas-pack") < text.index("start()")  # read before the viewer runs
    assert sorted(p.name for p in tmp_path.iterdir()) == ["Tiny to-do map.html", "viewer"]


def test_publish_one_file_says_when_the_viewer_lacks_it(tmp_path: Path) -> None:
    viewer = tmp_path / "viewer"
    viewer.mkdir()
    (viewer / "index.html").write_text("<!doctype html>", encoding="utf-8")
    with pytest.raises(SystemExit, match="npm run build"):
        main([
            "publish", str(TINY / "tiny.atlas.json"), "--one-file",
            "--out", str(tmp_path / "x.html"), "--viewer-dir", str(viewer),
        ])  # fmt: skip


def test_publish_folder_leaves_the_one_file_viewer_out(tmp_path: Path) -> None:
    viewer = tmp_path / "viewer"
    (viewer / "one").mkdir(parents=True)
    (viewer / "index.html").write_text("<!doctype html>", encoding="utf-8")
    (viewer / "one" / "index.html").write_text("x", encoding="utf-8")
    out = tmp_path / "site"
    assert main(["publish", str(TINY / "tiny.atlas.json"), "--out", str(out),
                 "--viewer-dir", str(viewer)]) == 0  # fmt: skip
    assert not (out / "one").exists()


def test_publish_prints_a_cloudflare_template(capsys: pytest.CaptureFixture[str]) -> None:
    assert main(["publish", "--ci", "cloudflare"]) == 0
    text = capsys.readouterr().out
    assert "pages deploy site" in text and "--one-file" in text
    assert main(["publish", "--ci", "github"]) == 0
    assert "Enterprise Cloud" in capsys.readouterr().out  # says a Pages site is public


def test_publish_prints_a_ci_template(capsys: pytest.CaptureFixture[str]) -> None:
    assert main(["publish", "--ci", "github"]) == 0
    text = capsys.readouterr().out
    assert "codeatlas homes check" in text
    assert "actions/deploy-pages" in text
    # `codeatlas` on PyPI is another project: the workflow installs our own release.
    assert f'CODEATLAS: "{WHEEL_URL}"' in text and "@WHEEL_URL@" not in text


def test_fit_takes_out_every_team_reference_validate_would_refuse() -> None:
    """One of each reference, all to things that are not there. A new check needs a line here."""
    ref = {"source": "gone", "path": "a.py"}
    note = {"aspect": "why", "text": "Because.", "evidence": [ref]}
    deep = [
        {"kind": "stop", "at": "gone", "caption": "Look.", "show": ref, "notes": [note]},
        {"kind": "flow", "flow": "gone"},
        {"kind": "moment", "at": "gone", "caption": "Wait."},
        {"kind": "edit", "at": "gone", "home": "gone", "caption": "Change.", "show": ref},
    ]
    doc = {
        "atlas_version": "0.2.0",
        "meta": {"title": "T"},
        "sources": [{"id": "s"}],
        "entities": [{"id": "s", "kind": "repository", "name": "S"}],
        "relationships": [],
        "owner_rules": [
            {"origin": "team-file", "entity": "gone"},
            {"origin": "team-file", "group": "gone"},
            {"origin": "team-file", "entity": "s"},
        ],
        "terms": [{"term": "T", "means": "M", "maps": ["gone", "s"]}],
        "homes": [{"id": "h", "for": "icon", "where": "a/", "source": "gone", "owner": "gone",
                   "recipe": "gone"}],
        "lenses": [{"id": "l", "from": "gone", "start": "gone"}],
        "guides": [{"id": "g", "kind": "tour", "name": "G", "for": ["gone"], "beats": [
            *json.loads(json.dumps(deep)),
            {"kind": "repeat", "label": "daily", "beats": json.loads(json.dumps(deep))},
            {"kind": "choice", "branches": [{"when": "a", "beats": json.loads(json.dumps(deep))},
                                            {"when": "b"}]},
        ]}],
        "decisions": [{"id": "d", "title": "D", "affects": ["gone"], "superseded_by": "gone"}],
    }  # fmt: skip
    refused = {d.path.split("/")[1] for d in validate(doc).errors}
    assert refused == {"owner_rules", "terms", "homes", "lenses", "guides", "decisions"}
    assert fit(doc) == ["gone"]
    assert validate(doc).ok, [d.format() for d in validate(doc).errors]
    assert doc["terms"][0]["maps"] == ["s"]
    assert doc["owner_rules"] == [{"origin": "team-file", "entity": "s"}]
    assert "gone" not in json.dumps({**doc, "guides": []})
    assert fit(doc) == []
