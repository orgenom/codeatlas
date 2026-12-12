"""The text survey stays within a budget on a large repository, and says how to see the rest."""

from __future__ import annotations

import json
import re
from pathlib import Path

import pytest

from codeatlas.cli import main
from codeatlas.explore.surveytext import REST, View, areas, placed, sample, sections

SERVICES = 80


@pytest.fixture(scope="module")
def big_repo(tmp_path_factory: pytest.TempPathFactory) -> Path:
    """A monorepo with many services, each with a test and an example beside it."""
    root = tmp_path_factory.mktemp("big")
    for i in range(SERVICES):
        service = root / "services" / f"svc{i}"
        (service / "app").mkdir(parents=True)
        (service / "pyproject.toml").write_text(
            f'[project]\nname = "svc{i}"\ndependencies = ["fastapi", "httpx", "lib{i % 7}"]\n'
        )
        (service / "app" / "main.py").write_text(
            "from fastapi import FastAPI\napp = FastAPI()\n\n"
            f'@app.get("/items/{i}")\ndef get():\n    return 1\n\n'
            'if __name__ == "__main__":\n    print(1)\n'
        )
        tests = root / "tests" / f"t{i}"
        tests.mkdir(parents=True)
        (tests / "test_x.py").write_text(
            'from fastapi import FastAPI\napp = FastAPI()\n@app.get("/t")\ndef t():\n    return 1\n'
        )
        example = root / "examples" / f"ex{i}"
        example.mkdir(parents=True)
        (example / "run.py").write_text('if __name__ == "__main__":\n    print(1)\n')
    (root / "README.md").write_text("# Big\n\nMany services.\n")
    return root


def _run(capsys: pytest.CaptureFixture[str], *args: str) -> str:
    assert main(["survey", *args]) == 0
    return capsys.readouterr().out


def test_long_lists_are_summarised_with_a_way_to_the_rest(big_repo: Path, capsys) -> None:
    root = f"x={big_repo}"
    full = _run(capsys, "--root", root, "--full")
    text = _run(capsys, "--root", root)
    assert len(text) < len(full) / 2
    assert "Build units: " in text and "rows, summarised" in text
    # Counted by kind and folder, tests and examples set apart from main code.
    assert "by kind: " in text
    assert "main code by folder" in text
    assert re.search(r"in tests \(\d+ rows\): tests/ \d+", text)
    assert re.search(r"in examples \(\d+ rows\): examples/ \d+", text)
    # The command for the rest is exact, and it works.
    hints = re.findall(r"The rest: codeatlas survey (.+?) \(or", text)
    entry_hint = next(h for h in hints if "--section entry_points" in h)
    args = entry_hint.split()
    assert args[:2] == ["--root", root] and "--section" in args and "--under" in args
    narrowed = _run(capsys, *args)
    under = args[args.index("--under") + 1]
    paths = re.findall(r"\s(\S+):\d+", narrowed)
    assert paths and all(p.startswith(under + "/") for p in paths)
    assert "## Summarised here:" in text and "--format json" in text


def test_the_json_survey_stays_complete(big_repo: Path, capsys) -> None:
    data = json.loads(_run(capsys, "--root", f"x={big_repo}", "--format", "json"))
    assert len(data["units"]) == SERVICES
    entries = [e for e in data["entry_points"] if e["path"].startswith("services/")]
    assert len({e["path"] for e in entries}) == SERVICES


def test_sections_and_filters(big_repo: Path, capsys) -> None:
    root = f"x={big_repo}"
    only = _run(capsys, "--root", root, "--section", "units", "--under", "services/svc3")
    assert "## Build units" in only and "## Entry point" not in only
    assert "services/svc3 " in only and "services/svc30" not in only
    kinds = _run(capsys, "--root", root, "--section", "entry_points", "--kind", "script", "--full")
    rows = [ln for ln in kinds.splitlines() if ln.startswith("  ")]
    assert rows and all(ln.split()[0] == "script" for ln in rows)
    data = json.loads(
        _run(capsys, "--root", root, "--section", "units", "--under", "services/svc3",
             "--format", "json")
    )  # fmt: skip
    assert [u["path"] for u in data["units"]] == ["services/svc3"]
    assert "entry_points" not in data


def test_section_names_are_the_json_names(big_repo: Path, capsys) -> None:
    data = json.loads(_run(capsys, "--root", f"x={big_repo}", "--format", "json"))
    assert set(sections()) <= set(data) | {"references"}


def test_places() -> None:
    assert placed("src/app/main.py") == ("main", "")
    assert placed("integration/hello/src/app.ts") == ("tests", "integration/")
    assert placed("packages/core/test/x.spec.ts") == ("tests", "packages/core/test/")
    assert placed("packages/core/router.spec.ts") == ("tests", "packages/core/")
    assert placed("sample/01-cats/src/main.ts") == ("examples", "sample/")
    assert placed(".github/workflows/ci.yml") == ("tooling", ".github/")
    assert placed("pkg/server_test.go")[0] == "tests"


def test_areas_open_big_folders_first() -> None:
    paths = [f"a/{i}/f.py" for i in range(30)] + ["b/x.py", "b/y.py", "top.py"]
    grouped = areas(paths, most=6)
    assert len(grouped) <= 6
    assert sum(len(v) for v in grouped.values()) == len(paths)
    assert "b/" in grouped and "" in grouped
    # a/ has 30 subfolders: its biggest come out on their own only if any is big enough.
    assert any(k.startswith("a/") for k in grouped)
    nested = areas([f"pkg/{n}/x{i}.py" for n in ("core", "web") for i in range(10)], most=8)
    assert set(nested) == {"pkg/core/", "pkg/web/"}
    many = [f"t/big/{i}.py" for i in range(40)] + [f"t/s{n}/x.py" for n in range(20)]
    partial = areas(many, most=5)
    assert set(partial) == {"t/big/", "t/" + REST}
    assert len(partial["t/" + REST]) == 20
    # Many equal small folders stay together: listing them one by one says nothing.
    assert set(areas([f"t/s{n}/{i}.py" for n in range(30) for i in range(3)], most=5)) == {"t/"}


def test_sample_takes_every_kind_before_any_twice_and_main_code_first() -> None:
    rows = [{"k": "a", "p": f"tests/{i}.py"} for i in range(5)]
    rows += [{"k": "a", "p": "src/a.py"}, {"k": "b", "p": "tests/b.py"}, {"k": "c", "p": "x/c.py"}]
    picked = sample(rows, 3, kind=lambda r: r["k"], path=lambda r: r["p"])
    assert {r["k"] for r in picked} == {"a", "b", "c"}
    assert {"k": "a", "p": "src/a.py"} in picked


def test_view_defaults_fit_a_small_repo(tmp_path: Path) -> None:
    from codeatlas.explore.survey import survey_source
    from codeatlas.explore.surveytext import render

    (tmp_path / "main.py").write_text('if __name__ == "__main__":\n    print(1)\n')
    view = View()
    text = render(survey_source("s", tmp_path), view)
    assert not view.summarised and "Summarised" not in text
    assert "and -" not in text


def test_tables_have_their_own_section(tmp_path: Path, capsys) -> None:
    (tmp_path / "db").mkdir()
    (tmp_path / "db" / "schema.sql").write_text(
        "CREATE TABLE orders (id int);\nCREATE TABLE customers (id int);\n"
    )
    text = _run(capsys, "--root", f"x={tmp_path}", "--section", "tables")
    assert "## Tables and collections the code defines" in text
    rows = [ln.split() for ln in text.splitlines() if ln.startswith("  ")]
    assert [r[:3] for r in rows] == [
        ["table", "orders", "db/schema.sql:1"],
        ["table", "customers", "db/schema.sql:2"],
    ]
    narrowed = _run(
        capsys, "--root", f"x={tmp_path}", "--section", "tables", "--kind", "collection"
    )
    assert "orders" not in narrowed
