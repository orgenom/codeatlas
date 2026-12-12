"""Teams, ownership, links and run commands: CODEOWNERS and the team file."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from codeatlas.cli import main
from codeatlas.team import apply, team_id_for
from codeatlas.team.codeowners import matches, parse
from codeatlas.team.resolve import who
from codeatlas.team.teamfile import TeamFileError
from codeatlas.team.teamfile import parse as parse_team

from .conftest import EXAMPLES


@pytest.mark.parametrize(
    ("pattern", "path", "expected"),
    [
        ("*", "a/b.c", True),
        ("*.js", "src/deep/a.js", True),
        ("*.js", "src/a.ts", False),
        ("/build/logs/", "build/logs/a.txt", True),
        ("/build/logs/", "x/build/logs/a.txt", False),
        ("docs/*", "docs/a.md", True),
        ("docs/*", "docs/sub/a.md", False),  # GitHub: not the folders below
        ("apps/", "deep/apps/x.py", True),
        ("**/logs", "a/b/logs/x", True),
        ("/apps/github", "apps/github/x", True),
        ("/apps/github", "apps/githubx", False),
        ("assets/audio/**", "assets/audio/sfx/a.ogg", True),
    ],
)
def test_codeowners_patterns_follow_github(pattern: str, path: str, expected: bool) -> None:
    assert matches(pattern, path) is expected


def test_codeowners_skips_what_github_skips() -> None:
    co = parse("# c\n* @a\n!x @b\n[ab].py @c\n/docs/ @d # trailing\n")
    kept = [(line.pattern, line.owners) for line in co.lines]
    assert kept == [("*", ("@a",)), ("/docs/", ("@d",))]
    assert [n for n, _ in co.skipped] == [3, 4]


def test_last_matching_line_wins() -> None:
    co = parse("* @all\n/app/ @app\n/app/gen.py\n")
    assert co.owners_of("app/x.py")[1] == ("@app",)
    assert co.owners_of("app/gen.py")[1] == ()  # a line with no owners: nobody
    assert co.owners_of("readme")[1] == ("@all",)


def test_team_ids_from_handles() -> None:
    assert team_id_for("@Org/Audio") == "org/audio"
    assert team_id_for("someone@example.com") == "someone-example.com"


def test_team_file_rejects_unknown_fields_with_a_path() -> None:
    with pytest.raises(TeamFileError, match="command.0"):
        parse_team('[[command]]\ndoes = "test"\ncmd = "x"\nneeds = ["y"]\n')
    with pytest.raises(TeamFileError, match="needs one of"):
        parse_team('[[owner]]\nteam = "a"\n')


def _repo(tmp_path: Path, files: dict[str, str]) -> Path:
    for name, text in files.items():
        (tmp_path / name).parent.mkdir(parents=True, exist_ok=True)
        (tmp_path / name).write_text(text)
    return tmp_path


def _doc() -> dict:
    ref = lambda p: [{"source": "s", "path": p}]  # noqa: E731
    return {
        "sources": [
            {"id": "s", "commands": [{"does": "test", "cmd": "old"}, {"does": "lint", "cmd": "l"}]}
        ],
        "entities": [
            {"id": "s", "kind": "repository", "name": "S", "source": ref(".")},
            {"id": "s/app", "kind": "package", "name": "App", "parent": "s", "source": ref("app")},
            {"id": "s/art", "kind": "package", "name": "Art", "parent": "s", "source": ref("art")},
            {"id": "ext", "kind": "external_service", "name": "Ext", "tags": ["vendor"]},
        ],
        "groups": [],
    }  # fmt: skip


FILES = ["app/a.py", "app/b.py", "art/x.png", "art/y.png"]


def test_codeowners_first_then_team_file_fills_gaps(tmp_path: Path) -> None:
    root = _repo(tmp_path, {
        ".github/CODEOWNERS": "/app/ @org/app\n",
        ".codeatlas/team.toml": 'needs = ["py>=3.11"]\n'
            '[[team]]\nid = "app"\nname = "App team"\ncontact = "#app"\nhandles = ["@org/app"]\n'
            '[[team]]\nid = "art"\nname = "Art"\n'
            '[[owner]]\npath = "art/**"\nteam = "art"\n'
            '[[owner]]\npath = "app/**"\nteam = "art"\n'  # CODEOWNERS decides app/, not this
            '[[owner]]\ntag = "vendor"\nteam = "app"\n'
            '[[link]]\npath = "art/x.png"\nkind = "design"\nurl = "https://d/1"\n'
            '[[command]]\ndoes = "test"\ncmd = "pytest"\n',
    })  # fmt: skip
    doc = _doc()
    report = apply(doc, {"s": root}, {"s": FILES})
    owners = {e["id"]: e.get("owners") for e in doc["entities"]}
    assert owners["s/app"] == [{"team": "app", "share": 1.0, "origin": "codeowners"}]
    assert owners["s/art"] == [{"team": "art", "share": 1.0, "origin": "team-file"}]
    assert owners["s"] == [
        {"team": "app", "share": 0.5, "origin": "codeowners"},
        {"team": "art", "share": 0.5, "origin": "team-file"},
    ]
    assert owners["ext"] == [{"team": "app", "share": 1, "origin": "team-file"}]
    assert doc["entities"][2]["links"] == [{"kind": "design", "url": "https://d/1"}]
    commands = doc["sources"][0]["commands"]
    assert commands == [{"does": "test", "cmd": "pytest"}, {"does": "lint", "cmd": "l"}]
    assert doc["sources"][0]["needs"] == ["py>=3.11"]
    assert report.sources[0].owned == 4 and not report.problems and not report.made_from_handles


def test_unknown_handles_become_teams_and_unknown_teams_are_reported(tmp_path: Path) -> None:
    team = '[[owner]]\nentity = "ext"\nteam = "ghost"\n'
    root = _repo(tmp_path, {"CODEOWNERS": "* @someone\n", ".codeatlas/team.toml": team})
    doc = _doc()
    report = apply(doc, {"s": root}, {"s": FILES})
    assert report.made_from_handles == ["someone"]
    assert doc["teams"] == [{"id": "someone", "name": "@someone", "contact": "@someone",
                             "handles": ["@someone"]}]  # fmt: skip
    assert any("ghost" in p for p in report.problems)


def test_a_broken_team_file_is_a_problem_not_a_crash(tmp_path: Path) -> None:
    root = _repo(tmp_path, {".codeatlas/team.toml": "[[team]\n"})
    report = apply(_doc(), {"s": root}, {"s": FILES})
    assert report.problems and "not valid TOML" in report.problems[0]


def test_who_answers_from_the_atlas_alone() -> None:
    doc = json.loads((EXAMPLES / "tiny" / "tiny.atlas.json").read_text())
    mailer = who(doc, "app/mailer.py")
    assert mailer.entity == "todo/server/mailer"
    assert mailer.teams[0]["contact"] == "#todo-notify"
    assert mailer.rule and mailer.rule["line"] == 3
    assert who(doc, "app/models_gen.py").teams == []
    assert "nobody" in who(doc, "app/models_gen.py").text()
    assert who(doc, "todo/client").teams[0]["origin"] == "team-file"


def test_team_cli_apply_and_who(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    tiny = EXAMPLES / "tiny"
    atlas = json.loads((tiny / "tiny.atlas.json").read_text())
    for entity in atlas["entities"]:
        entity.pop("owners", None)
    path = tmp_path / "a.atlas.json"
    path.write_text(json.dumps(atlas))
    assert main(["team", "apply", str(path), "--root", f"tinytodo={tiny / 'project'}"]) == 0
    applied = json.loads(path.read_text())
    expected = json.loads((tiny / "tiny.atlas.json").read_text())
    assert [e.get("owners") for e in applied["entities"]] == [
        e.get("owners") for e in expected["entities"]
    ]
    capsys.readouterr()
    assert main(["team", "who", str(path), "app/mailer.py", "--format", "json"]) == 0
    assert json.loads(capsys.readouterr().out)["teams"][0]["name"] == "Notifications"
