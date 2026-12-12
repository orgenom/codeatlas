"""The `health` gate: the atlas's own rules must hold; loops and wrong-way links only warn."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from codeatlas.cli import main
from codeatlas.explore.check import run_check
from codeatlas.explore.gates import GateContext, GateResult, Thresholds, gates
from codeatlas.model import Atlas
from codeatlas.validate import Report

from .conftest import EXAMPLES

TINY = EXAMPLES / "tiny" / "tiny.atlas.json"
LOOP = {"kind": "depends_on", "from": "todo/server/store", "to": "todo/server/api"}
BREACH = {"kind": "reads", "from": "todo/server/api", "to": "todo/db/todo"}


def _gate(doc: dict[str, Any]) -> GateResult:
    ctx = GateContext(Atlas.model_validate(doc), Report(), [], {}, Thresholds())
    return gates()["health"](ctx)


def _tiny(*links: dict[str, Any]) -> dict[str, Any]:
    doc = json.loads(TINY.read_text())
    doc["relationships"] += [dict(link) for link in links]
    return doc


def test_a_clean_atlas_passes_without_warnings() -> None:
    result = _gate(_tiny())
    assert result.passed and not result.warnings and not result.todo


def test_a_broken_constraint_fails_and_says_what_to_do() -> None:
    result = _gate(_tiny(BREACH))
    assert not result.passed
    (item,) = result.todo
    assert "sql-only-in-store" in item and "todo/server/api -reads-> todo/db/todo" in item
    assert "fix it in its fragment" in item and "correct the constraint" in item
    assert "`risk` note" in item and "`except`" in item


def test_a_breach_the_atlas_owns_up_to_passes_but_is_still_listed() -> None:
    owned = {**BREACH, "notes": [{"aspect": "risk", "text": "The API reads the table directly."}]}
    result = _gate(_tiny(owned))
    assert result.passed
    assert any("Known breach of 'sql-only-in-store'" in w for w in result.warnings)


def test_a_loop_warns_and_does_not_fail() -> None:
    result = _gate(_tiny(LOOP))
    assert result.passed
    loops = [w for w in result.warnings if w.startswith("Loop:")]
    assert len(loops) == 1
    assert "todo/server/store -depends_on-> todo/server/api" in loops[0]
    assert "`why` note" in loops[0]
    assert any(w.startswith("Against the layers:") for w in result.warnings)


def test_a_loop_explained_on_one_of_its_links_stops_warning() -> None:
    why = {"aspect": "why", "text": "The store calls back to flush the API cache."}
    result = _gate(_tiny({**LOOP, "notes": [why]}))
    assert result.passed and not result.warnings
    assert "2 explained by notes" in result.summary


def test_a_note_on_a_member_never_explains_a_loop() -> None:
    doc = _tiny(LOOP)
    store = next(e for e in doc["entities"] if e["id"] == "todo/server/store")
    api = next(e for e in doc["entities"] if e["id"] == "todo/server/api")
    store["notes"].append({"aspect": "rule", "text": f"Calls {api['name']} back by design."})
    store["notes"].append({"aspect": "why", "text": "Keeps rows in memory for speed."})
    assert [w for w in _gate(doc).warnings if w.startswith("Loop:")]


def test_a_breach_the_rule_allows_is_not_reported() -> None:
    doc = _tiny({**BREACH, "id": "todo/api-reads-todo"})
    (rule,) = [c for c in doc["constraints"] if c["id"] == "sql-only-in-store"]
    rule["except"] = [{"relationship": "todo/api-reads-todo", "why": "A read-only report."}]
    result = _gate(doc)
    assert result.passed and not any("sql-only-in-store" in w for w in result.warnings)


def test_check_prints_warn_and_the_gate_in_json(tmp_path: Path, capsys) -> None:
    atlas = tmp_path / "a.atlas.json"
    atlas.write_text(json.dumps(_tiny(LOOP)))
    root = EXAMPLES / "tiny" / "project"
    result = run_check(atlas, roots={"tinytodo": root})
    health = next(g for g in result.gates if g.name == "health")
    assert health.passed and health.warnings
    text = result.format()
    assert "WARN  health" in text and "        ! Loop:" in text
    assert main(["check", str(atlas), "--root", f"tinytodo={root}", "--format", "json"]) in (0, 1)
    data = json.loads(capsys.readouterr().out)
    gate = next(g for g in data["gates"] if g["name"] == "health")
    assert gate["passed"] and gate["warnings"]


def test_history_skips_a_source_outside_git(tmp_path: Path, capsys) -> None:
    project = tmp_path / "project"
    project.mkdir()
    (project / "app.py").write_text("print(1)\n")
    assert main(["history", str(TINY), "--root", f"tinytodo={project}",
                 "--out", str(tmp_path / "o.json")]) == 0  # fmt: skip
    out = capsys.readouterr().out
    assert "skipped tinytodo" in out and "No overlay written" in out
    assert not (tmp_path / "o.json").exists()


def test_history_writes_the_overlay_beside_the_atlas(tmp_path: Path, capsys) -> None:
    import shutil
    import subprocess

    if shutil.which("git") is None:
        return
    project = tmp_path / "project"
    shutil.copytree(EXAMPLES / "tiny" / "project", project)
    git = ["git", "-C", str(project), "-c", "user.name=t", "-c", "user.email=t@x"]
    subprocess.run([*git, "init", "-q"], check=True)
    subprocess.run([*git, "add", "."], check=True)
    subprocess.run([*git, "commit", "-qm", "first"], check=True)
    atlas = tmp_path / "tiny.atlas.json"
    shutil.copy(TINY, atlas)
    assert main(["history", str(atlas), "--root", f"tinytodo={project}"]) == 0
    overlay = json.loads((tmp_path / "tiny.overlay.json").read_text())
    assert overlay["kind"] == "history" and overlay["commits"] == {"tinytodo": 1}


def test_the_evidence_gate_counts_story_beat_notes() -> None:
    doc = json.loads(TINY.read_text())
    for owner in [*doc["entities"], *doc["relationships"], *doc["groups"]]:
        for note in owner.get("notes", []):
            note.pop("evidence", None)
    ctx = GateContext(Atlas.model_validate(doc), Report(), [], {}, Thresholds())
    before = gates()["evidence"](ctx)
    ref = {"source": "tinytodo", "path": "app/api.py", "lines": [1, 1]}
    beat = doc["stories"][0]["beats"][0]
    beat["notes"] = [{"aspect": "how", "text": f"Cited {n}.", "evidence": [ref]} for n in range(40)]
    ctx = GateContext(Atlas.model_validate(doc), Report(), [], {}, Thresholds())
    after = gates()["evidence"](ctx)
    count = lambda r: int(r.summary.split(" of ")[1].split()[0])  # noqa: E731
    assert count(after) == count(before) + 40
    assert float(after.summary.split("%")[0]) > float(before.summary.split("%")[0])
