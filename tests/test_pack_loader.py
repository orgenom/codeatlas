"""The pack format's own features, each with a small pack written in the test."""

from __future__ import annotations

from collections.abc import Callable, Iterator
from pathlib import Path

import pytest

from codeatlas.explore import ecosystems as eco
from codeatlas.explore.ecosystems import Ecosystem, PackError, language_of, load_pack
from codeatlas.explore.refs import RefIndex
from codeatlas.explore.survey import EntryPoint, Findings, Reference, SourceFiles, survey_source


def _write(root: Path, files: dict[str, str]) -> Path:
    for rel, text in files.items():
        path = root / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")
    return root


@pytest.fixture
def add_pack(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> Iterator[Callable[[str, str], Ecosystem]]:
    """Register a pack from a pack.toml text for one test only."""
    eco.ecosystems()

    def add(name: str, toml: str) -> Ecosystem:
        folder = tmp_path / "packs" / name
        folder.mkdir(parents=True)
        (folder / "pack.toml").write_text(f'name = "{name}"\n{toml}', encoding="utf-8")
        return eco.register(load_pack(folder))

    with eco.ECOSYSTEMS.isolated(), eco.RESOLVERS.isolated():
        yield add


@pytest.fixture
def same_folder(monkeypatch: pytest.MonkeyPatch) -> None:
    """A resolver for tests: the captured name, in the citing file's folder."""
    eco.ecosystems()
    saved = eco.RESOLVERS.as_dict()
    monkeypatch.setattr(eco.RESOLVERS, "_entries", saved)

    @eco.resolver("test-same-folder")
    def _resolve(index: RefIndex, origin: str, target: str) -> str | None:
        path = index.join(origin.rpartition("/")[0], target)
        return path if index.exists(path) else None


def _refs(result: dict) -> dict[tuple[str, str], list]:
    return {(r[0], r[1]): r for r in result["references"]}


def test_detect_can_emit_references_with_kind_and_label(tmp_path: Path, add_pack) -> None:
    pack = add_pack("t_refs", 'markers = ["app.cfg"]\n')

    def detect(files: SourceFiles) -> Findings:
        found = Findings()
        found.references += [
            Reference("app.cfg", "src/main.x", 2, "path", "loads", "main scene"),
            Reference("app.cfg", "src/gone.x", 3),  # not in the source: dropped
        ]
        return found

    pack.detect = detect
    src = _write(tmp_path / "src_root", {"app.cfg": "a\nmain=src/main.x\n", "src/main.x": "x\n"})
    refs = _refs(survey_source("s", src))
    assert refs[("app.cfg", "src/main.x")] == [
        "app.cfg",
        "src/main.x",
        2,
        "path",
        1,
        "loads",
        "main scene",
    ]  # noqa: E501
    assert ("app.cfg", "src/gone.x") not in refs


def test_reference_rows_take_kind_and_label_and_one_line_counts_once(
    tmp_path: Path, add_pack, same_folder
) -> None:
    row = """
[[references]]
suffixes = [".x"]
pattern = 'use\\("(?P<label>[a-z0-9]+)", "([\\w.]+)"\\)'
resolve = "test-same-folder"
kind = "mount"
"""
    add_pack("t_one", 'markers = ["*.x"]\n' + row)
    add_pack("t_two", 'markers = ["*.x"]\n' + row)  # a second pack reading the same lines
    src = _write(tmp_path / "s", {"a.x": 'use("api", "b.x")\nuse("v2", "b.x")\n', "b.x": "\n"})
    ref = _refs(survey_source("s", src))[("a.x", "b.x")]
    assert ref[2:] == [1, "path", 2, "mount", "api"]  # two lines, not four


def test_entries_on_one_line_with_different_names_are_kept(tmp_path: Path, add_pack) -> None:
    pack = add_pack("t_entries", 'markers = ["tasks.cfg"]\n')

    def detect(files: SourceFiles) -> Findings:
        found = Findings()
        found.entry_points += [
            EntryPoint("script", "build", "tasks.cfg", 1),
            EntryPoint("script", "test", "tasks.cfg", 1),
            EntryPoint("script", "build", "tasks.cfg", 1),  # the same one twice: said once
        ]
        return found

    pack.detect = detect
    src = _write(tmp_path / "s", {"tasks.cfg": "build test\n"})
    names = sorted(e["name"] for e in survey_source("s", src)["entry_points"])
    assert names == ["build", "test"]


def test_generated_files_resolve_but_are_not_code(tmp_path: Path, add_pack, same_folder) -> None:
    add_pack(
        "t_gen",
        """markers = ["*.x"]
generated = ["*.gen.x"]

[languages]
".x" = "xlang"

[[entries]]
suffixes = [".x"]
pattern = '^main'
what = "program"

[[literals]]
suffixes = [".x"]
pattern = 'env\\("(\\w+)"\\)'
kind = "env"

[[references]]
suffixes = [".x"]
pattern = 'import "([\\w.]+)"'
resolve = "test-same-folder"
""",
    )
    src = _write(
        tmp_path / "s",
        {
            "app.x": 'main\nimport "app.gen.x"\n',
            "app.gen.x": 'main\nenv("SECRET")\nimport "util.x"\n',
            "util.x": "u\n",
        },
    )
    result = survey_source("s", src)
    assert "app.gen.x" in result["files"]
    languages = {x["language"]: x for x in result["languages"]}
    assert languages["xlang-generated"]["role"] == "generated"
    assert languages["xlang-generated"]["code"] is False
    assert languages["xlang"]["files"] == 2
    refs = _refs(result)
    assert ("app.x", "app.gen.x") in refs and ("app.gen.x", "util.x") in refs
    assert [e["path"] for e in result["entry_points"]] == ["app.x"]
    assert result["literals"] == []


def test_generated_role_cannot_be_written_in_a_language_table(tmp_path: Path) -> None:
    (tmp_path / "pack.toml").write_text(
        'name = "t"\n[languages]\n".x" = { name = "x", role = "generated" }\n'
    )
    with pytest.raises(PackError, match="role"):
        load_pack(tmp_path)


def test_language_claims_by_specificity_override_and_presence(add_pack) -> None:
    host = add_pack(
        "t_host",
        """[languages]
".cs" = "csharp"
".json" = { name = "json", role = "data" }
".xml" = { name = "xml", role = "data" }
""",
    )
    engine = add_pack(
        "t_engine",
        """markers = ["*.uproject"]
[languages]
"*.build.cs" = { name = "build-rules", role = "config", override = true }
".tf.json" = "terraform"
"**/res/layout/*.xml" = { name = "layout", role = "markup" }
""",
    )
    both = [host, engine]
    assert language_of("Source/Game/Game.Build.cs", both).name == "build-rules"
    assert language_of("Source/Game/Hero.cs", both).name == "csharp"
    assert language_of("infra/main.tf.json", both).name == "terraform"
    assert language_of("app/res/layout/main.xml", both).name == "layout"
    assert language_of("app/res/values/strings.xml", both).name == "xml"
    # Only present packs claim: without the engine pack, its rules mean nothing.
    assert language_of("Source/Game/Game.Build.cs", [host]).name == "csharp"
    assert language_of("infra/main.tf.json", [host]).name == "json"


def test_objective_c_only_where_an_apple_pack_is_present(tmp_path: Path) -> None:
    matlab = _write(tmp_path / "m", {"solve.m": "function x = solve()\nend\n"})
    assert "objective-c" not in {x["language"] for x in survey_source("m", matlab)["languages"]}
    ios = _write(tmp_path / "i", {"App.swift": "import UIKit\n", "Legacy.m": "@implementation X\n"})
    assert "objective-c" in {x["language"] for x in survey_source("i", ios)["languages"]}


def test_table_rows_give_structured_tables(tmp_path: Path, add_pack) -> None:
    add_pack(
        "t_tables",
        """markers = ["*.ddl"]
[[tables]]
suffixes = [".ddl"]
pattern = 'CREATE (?P<shape>TEMP )?TABLE (\\w+)'
store = "postgres"

[[tables]]
suffixes = [".ddl"]
pattern = 'CREATE VIEW (?P<value>\\w+)'
kind = "view"
""",
    )
    src = _write(tmp_path / "s", {"a.ddl": "CREATE TABLE users (\n);\nCREATE VIEW active AS\n"})
    tables = survey_source("s", src)["tables"]
    assert tables == [
        {"kind": "table", "name": "users", "path": "a.ddl", "line": 1, "store": "postgres",
         "detail": {}},
        {"kind": "view", "name": "active", "path": "a.ddl", "line": 3, "store": None,
         "detail": {}},
    ]  # fmt: skip


def test_table_kind_is_checked(tmp_path: Path) -> None:
    (tmp_path / "pack.toml").write_text('name = "t"\n[[tables]]\npattern = "(x)"\nkind = "row"\n')
    with pytest.raises(PackError, match="kind"):
        load_pack(tmp_path)


def test_content_tests_read_each_file_once(add_pack) -> None:
    for n in range(5):
        add_pack(f"t_present{n}", f'[[present]]\nfile = "*.cfg"\ncontains = "needle{n}"\n')
    reads: list[str] = []

    def read(path: str) -> str | None:
        reads.append(path)
        return "needle3"

    names = {p.name for p in eco.present(["a.cfg", "b/c.cfg"], read)}
    assert "t_present3" in names and "t_present1" not in names
    assert sorted(reads) == ["a.cfg", "b/c.cfg"]


def test_literals_from_two_packs_on_one_line_are_said_once(tmp_path: Path, add_pack) -> None:
    row = '[[literals]]\nsuffixes = [".x"]\npattern = \'getenv\\("(\\w+)"\\)\'\nkind = "env"\n'
    add_pack("t_lit_a", 'markers = ["*.x"]\n' + row)
    add_pack("t_lit_b", 'markers = ["*.x"]\n' + row)
    src = _write(tmp_path / "s", {"a.x": 'getenv("PORT")\n'})
    assert [(x["kind"], x["value"]) for x in survey_source("s", src)["literals"]] == [
        ("env", "PORT")
    ]


def test_a_misspelt_resolver_is_an_error_not_a_quiet_nothing(tmp_path: Path, add_pack) -> None:
    add_pack(
        "t_typo",
        'markers = ["*.x"]\n[[references]]\nsuffixes = [".x"]\npattern = \'use "(\\w+)"\'\n'
        'resolve = "test-same-foldr"\n',
    )
    src = _write(tmp_path / "s", {"a.x": 'use "b"\n', "b.x": "\n"})
    with pytest.raises(eco.PackError, match="no resolver called 'test-same-foldr'"):
        survey_source("s", src)


def test_the_loader_names_an_unknown_resolver_with_a_close_match() -> None:
    eco.ecosystems()
    bad = eco.Ecosystem(
        "t_loader_typo",
        references=[eco.ReferenceRule(pattern="x", resolve="go-imprt", suffixes=(".go",))],
    )
    with pytest.raises(eco.PackError, match="Did you mean 'go-import'"):
        eco.check_packs({"t_loader_typo": bad})


def test_generic_resolvers_need_no_python(tmp_path: Path, add_pack) -> None:
    add_pack(
        "t_generic",
        'markers = ["*.ex"]\n'
        "[[references]]\nsuffixes = ['.ex']\npattern = 'require_file\\(\"([^\"]+)\"'\n"
        'resolve = "relative"\n'
        "[[references]]\nsuffixes = ['.ex']\npattern = 'load_root\\(\"([^\"]+)\"'\n"
        'resolve = "root"\n'
        "[[references]]\nsuffixes = ['.ex']\npattern = 'use_mod\\(([\\w.]+)\\)'\n"
        'resolve = "dotted"\n',
    )
    src = _write(
        tmp_path / "s",
        {
            "lib/web/a.ex": 'require_file("../core/b")\nload_root("lib/core/c.ex")\n'
            "use_mod(core.b)\nuse_mod(nowhere.x)\n",
            "lib/core/b.ex": "\n",
            "lib/core/c.ex": "\n",
        },
    )
    refs = _refs(survey_source("s", src))
    assert ("lib/web/a.ex", "lib/core/b.ex") in refs  # relative, with the extension added
    assert ("lib/web/a.ex", "lib/core/c.ex") in refs  # from the root
    line, _basis, count = refs[("lib/web/a.ex", "lib/core/b.ex")][2:5]
    assert (line, count) == (1, 2)  # line 1 by `relative`, line 3 by `dotted`


def test_the_survey_lists_text_no_pack_names(tmp_path: Path) -> None:
    src = _write(
        tmp_path / "s", {"lib/a.ex": "defmodule A do\nend\n", "lib/b.ex": "x\n", "a.py": "x = 1\n"}
    )
    result = survey_source("s", src)
    assert {"ending": ".ex", "files": 2, "loc": 3} in result["unclaimed"]
    assert all(row["ending"] != ".py" for row in result["unclaimed"])
