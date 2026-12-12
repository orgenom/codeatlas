"""Every invalid fixture produces exactly the code in its file name."""

from __future__ import annotations

import re
from pathlib import Path

import pytest

from codeatlas.validate import Options, validate_file

from .conftest import EXAMPLES, REPO

INVALID = EXAMPLES / "invalid"
FIXTURES = sorted(INVALID.glob("*.atlas.json"))
#: Source and child-atlas checks on, so the E5xx and E6xx fixtures can fire.
OPTIONS = Options(roots={"src": INVALID / "project"}, check_sources=True, follow=True)
#: Documented codes with no fixture here, and where they are tested instead.
ELSEWHERE = {
    # Needs a pack that is loaded but undeclared; the fixture registry loads core only.
    "W302": "tests/test_style_and_packs.py",
    # Overlay files, not atlases: each is checked against the shared overlay fixture.
    "W701": "tests/test_overlay.py",
    "W702": "tests/test_overlay.py",
    "I701": "tests/test_overlay.py",
    # The viewer's own finding when the check is still running.
    "I900": "tests/test_viewer.py",
}


def test_fixtures_exist() -> None:
    assert len(FIXTURES) > 30


def test_every_documented_code_has_a_fixture() -> None:
    table = (REPO / "docs" / "diagnostics.md").read_text(encoding="utf-8")
    documented = set(re.findall(r"^\| ([EWI]\d{3}) \|", table, re.M))
    covered = {p.name.split("-", 1)[0] for p in FIXTURES if p.name[0] in "EWI"}
    assert documented - covered - set(ELSEWHERE) == set()
    assert covered - documented == set(), "a fixture for a code docs/diagnostics.md lacks"


def test_base_is_spotless(registry) -> None:
    report = validate_file(INVALID / "valid-base.atlas.json", registry=registry, options=OPTIONS)
    assert report.diagnostics == []


@pytest.mark.parametrize("path", [p for p in FIXTURES if p.name[0] in "EWI"], ids=lambda p: p.stem)
def test_fixture_reports_its_code(path: Path, registry) -> None:
    expected = path.name.split("-", 1)[0]
    report = validate_file(path, registry=registry, options=OPTIONS)
    assert expected in report.codes(), report.format()
    if expected.startswith("E"):
        assert {d.code for d in report.errors} == {expected}, report.format()
    else:
        assert report.ok, report.format()
        same_level = {d.code for d in report.diagnostics if d.code[0] == expected[0]}
        # I101 only says which format the atlas needs, so it comes with any finding about a
        # feature newer than 0.1.0 (teams for I404). It has its own fixture.
        if expected != "I101":
            same_level.discard("I101")
        assert same_level == {expected}, report.format()


def test_every_diagnostic_has_a_pointer_and_message(registry) -> None:
    for path in FIXTURES:
        for d in validate_file(path, registry=registry, options=OPTIONS).diagnostics:
            assert d.message and (d.path == "" or d.path.startswith("/")), (path.name, d)
