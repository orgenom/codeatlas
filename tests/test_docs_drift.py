"""Hand-written tables in the docs and the skill that must name everything registered."""

from __future__ import annotations

import re
from pathlib import Path

from codeatlas.explore.gates import gates

ROOT = Path(__file__).parent.parent
CORE = ROOT / "src" / "codeatlas" / "skill" / "core"


def _phases() -> list[str]:
    """Phase ids from the skill's files: 1, 2, ..., 6b, 6c, 7, 7b, 8."""
    return [p.name.split("-", 1)[0] for p in sorted(CORE.glob("[0-9]*-*.md"))]


def test_every_gate_has_a_row_in_the_skill_guide() -> None:
    text = (ROOT / "docs" / "skill.md").read_text(encoding="utf-8")
    rows = set(re.findall(r"^\| `([a-z-]+)` \|", text, re.M))
    missing = [name for name in gates() if name not in rows]
    assert not missing, f"docs/skill.md has no gate row for {missing}"


def test_every_phase_is_in_each_phase_table() -> None:
    guide = (ROOT / "docs" / "skill.md").read_text(encoding="utf-8")
    in_guide = set(re.findall(r"^\| (\w+)\. ", guide, re.M))
    procedure = (CORE / "procedure.md").read_text(encoding="utf-8")
    tables = re.findall(r"\n\| # \| Phase \|.*?\n(?=\n|\{)", procedure, re.S)
    assert len(tables) == 2, "procedure.md holds two phase tables"
    for phase in _phases():
        assert phase in in_guide, f"docs/skill.md's phase table has no row for {phase}"
        for table in tables:
            assert f"\n| {phase} |" in table, f"a phase table in procedure.md misses {phase}"
