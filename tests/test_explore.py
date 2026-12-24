"""Survey, fragments, assemble, gates and the check command."""

from __future__ import annotations

import json
from datetime import UTC, datetime
from pathlib import Path

import pytest

from codeatlas.cli import main
from codeatlas.explore import AssembleError, Workspace, assemble, merge_fragments, run_check
from codeatlas.explore.gates import Thresholds, gates
from codeatlas.explore.gitinfo import public_url, read_git
from codeatlas.explore.outline import outline
from codeatlas.explore.survey import SourceFiles, survey_source

from .conftest import EXAMPLES

TINY = EXAMPLES / "tiny"
SECTIONS = (
    "entities",
    "relationships",
    "groups",
    "flows",
    "stories",
    "constraints",
    "styles",
    "layout",
)


@pytest.fixture
def work(tmp_path: Path) -> Workspace:
    """A work folder holding the tiny atlas cut into fragments, one per section."""
    # Written ids: these tests assemble the tiny atlas back to itself, ids and all.
    assert main(["init", str(tmp_path / "w"), "--title", "x", "--ids", "written", "--root",
                 f"tinytodo={TINY / 'project'}"]) == 0  # fmt: skip
    ws = Workspace.load(tmp_path / "w")
    tiny = json.loads((TINY / "tiny.atlas.json").read_text())
    (ws.fragments_dir / "00-sources.json").write_text(json.dumps({"sources": tiny["sources"]}))
    for n, section in enumerate(SECTIONS, start=1):
        fragment = (
            {section: tiny[section], "meta": tiny["meta"]} if n == 1 else {section: tiny[section]}
        )
        (ws.fragments_dir / f"{n}0-tinytodo.{section}.json").write_text(json.dumps(fragment))
    (tmp_path / "w" / "mailer.atlas.json").write_text((TINY / "mailer.atlas.json").read_text())
    return ws


# ------------------------------------------------------------------ fragments


def test_same_id_is_merged_and_lists_are_joined() -> None:
    doc, clashes = merge_fragments([
        ("a", {"entities": [{"id": "x", "kind": "module", "name": "X", "tags": ["one"]}]}),
        ("b", {"entities": [{"id": "x", "tags": ["one", "two"], "notes": [{"aspect": "why", "text": "t"}]}]}),
    ])  # fmt: skip
    assert clashes == []
    assert doc["entities"] == [
        {"id": "x", "kind": "module", "name": "X", "tags": ["one", "two"],
         "notes": [{"aspect": "why", "text": "t"}]}
    ]  # fmt: skip


def test_a_different_value_is_a_clash_naming_both_files() -> None:
    _, clashes = merge_fragments([
        ("a.json", {"entities": [{"id": "x", "kind": "module", "name": "X"}]}),
        ("b.json", {"entities": [{"id": "x", "kind": "package"}]}),
    ])  # fmt: skip
    assert [(c.where, c.first, c.second) for c in clashes] == [
        ("/entities/x/kind", "a.json", "b.json")
    ]


def test_flow_steps_are_never_joined() -> None:
    flow = {"id": "f", "name": "F", "trigger": "t", "steps": [{"at": "a", "caption": "c"}]}
    other = {**flow, "steps": [{"at": "b", "caption": "c"}]}
    _, clashes = merge_fragments([("a", {"flows": [flow]}), ("b", {"flows": [other]})])
    assert clashes and clashes[0].where == "/flows/f/steps"


def test_relationships_without_an_id_merge_by_their_ends() -> None:
    rel = {"kind": "calls", "from": "a", "to": "b"}
    doc, clashes = merge_fragments([
        ("a", {"relationships": [rel]}),
        ("b", {"relationships": [{**rel, "label": "HTTP"}]}),
    ])  # fmt: skip
    assert clashes == [] and doc["relationships"] == [{**rel, "label": "HTTP"}]


def test_unknown_section_is_reported() -> None:
    _, clashes = merge_fragments([("a", {"entitys": []})])
    assert clashes and "not a section" in clashes[0].detail


# ------------------------------------------------------------------ assemble


def test_fragments_of_tiny_assemble_back_to_tiny(work: Workspace) -> None:
    built = assemble(work, default_stylesheet=False, now=datetime(2026, 1, 1, tzinfo=UTC))
    tiny = json.loads((TINY / "tiny.atlas.json").read_text())
    for section in (
        "sources",
        "relationships",
        "groups",
        "flows",
        "styles",
        "layout",
        "metric_defs",
    ):
        assert built[section] == tiny[section], section
    theirs = {e["id"]: e for e in tiny["entities"]}
    for entity in built["entities"]:  # line counts and computed archetypes are added automatically
        if "metrics" not in theirs[entity["id"]]:
            assert set(entity.pop("metrics", {"loc": 0})) == {"loc"}
        if "archetype" not in (theirs[entity["id"]].get("layout") or {}):
            layout = entity.get("layout")
            if isinstance(layout, dict):
                layout.pop("archetype", None)
                if not layout:
                    entity.pop("layout")
    assert {e["id"]: e for e in built["entities"]} == theirs
    assert built["meta"]["generator"]["name"] == tiny["meta"]["generator"]["name"]


def test_assembled_atlas_passes_every_gate(work: Workspace, registry) -> None:
    out = work.path / "atlas.json"
    assert main(["assemble", str(work.path), "-o", str(out), "--profile", "claude"]) == 0
    result = run_check(out, roots=work.roots, registry=registry)
    assert result.ok, result.format()
    assert {g.name for g in result.gates} == set(gates())
    assert main(["check", str(out), "--work", str(work.path), "--format", "json"]) == 0


def test_loc_comes_from_the_survey(work: Workspace) -> None:
    for file in work.fragment_files():
        data = json.loads(file.read_text())
        for entity in data.get("entities", []):
            entity.pop("metrics", None)
        file.write_text(json.dumps(data))
    built = {e["id"]: e for e in assemble(work)["entities"]}
    survey = work.read_survey("tinytodo")
    assert survey is not None
    assert built["todo/server/store"]["metrics"]["loc"] == survey["files"]["app/store.py"]
    assert built["todo/server/app"]["metrics"]["loc"] == sum(
        n for path, n in survey["files"].items() if path.startswith("app/")
    )


def test_a_clash_stops_assembly(work: Workspace) -> None:
    (work.fragments_dir / "99-x.json").write_text(
        json.dumps({"entities": [{"id": "todo/db", "kind": "module"}]})
    )
    with pytest.raises(AssembleError) as caught:
        assemble(work)
    assert "99-x.json" in str(caught.value)
    assert main(["assemble", str(work.path)]) == 1


def test_default_stylesheet_adds_no_findings(work: Workspace, registry) -> None:
    for file in work.fragments_dir.glob("*styles*"):
        file.unlink()
    out = work.path / "atlas.json"
    out.write_text(json.dumps(assemble(work)))
    report = run_check(out, roots=work.roots, registry=registry).report
    assert not report.errors and not report.warnings, report.format()


def test_one_source_can_be_assembled_alone(work: Workspace) -> None:
    work.roots["other"] = work.roots["tinytodo"]
    (work.fragments_dir / "10-other.entities.json").write_text(
        json.dumps({"entities": [{"id": "other", "kind": "repository", "name": "Other"}]})
    )
    ids = {e["id"] for e in assemble(work, only_source="tinytodo")["entities"]}
    assert "other" not in ids and "todo/db" in ids


# ------------------------------------------------------------------ gates


def _write(work: Workspace, mutate) -> Path:
    doc = assemble(work)
    mutate(doc)
    out = work.path / "atlas.json"
    out.write_text(json.dumps(doc))
    return out


def _open(result) -> set[str]:
    return {g.name for g in result.gates if not g.passed}


def test_gate_bad_citation(work: Workspace, registry) -> None:
    out = _write(
        work, lambda d: d["entities"][2]["source"].append({"source": "tinytodo", "path": "nope.py"})
    )
    assert _open(run_check(out, roots=work.roots, registry=registry)) == {"sources"}


def test_gate_flow_start_and_unused_entry_point(work: Workspace, registry) -> None:
    def mutate(doc: dict) -> None:
        for entity in doc["entities"]:
            if entity["id"] == "todo/server/contract":
                entity["tags"] = []
            if entity["id"] == "todo/server/tools":
                entity["tags"] = ["entry-point"]

    out = _write(work, mutate)
    result = run_check(out, roots=work.roots, registry=registry)
    assert _open(result) == {"entry-points", "flow-starts"}
    assert {"W409", "W413"} <= result.report.codes()


def test_gate_coverage_and_evidence(work: Workspace, registry) -> None:
    def mutate(doc: dict) -> None:
        for entity in doc["entities"]:
            entity["source"] = [
                r
                for r in entity.get("source", [])
                if r["path"] != "." and not r["path"].startswith("app")
            ]
            for note in entity.get("notes", []):
                note.pop("evidence", None)

    out = _write(work, mutate)
    result = run_check(out, roots=work.roots, registry=registry)
    assert {"coverage", "evidence"} <= _open(result)
    coverage = next(g for g in result.gates if g.name == "coverage")
    assert any("app/store.py" in item for item in coverage.todo)
    loose = run_check(out, roots=work.roots, registry=registry,
                      thresholds=Thresholds(min_coverage=0, min_evidence=0))  # fmt: skip
    assert not {"coverage", "evidence"} & _open(loose)


def test_gate_joined(work: Workspace, registry) -> None:
    def mutate(doc: dict) -> None:
        doc["entities"].append(
            {"id": "other", "kind": "repository", "name": "Other", "parent": "todo"}
        )

    result = run_check(_write(work, mutate), roots=work.roots, registry=registry)
    gate = next(g for g in result.gates if g.name == "joined")
    assert not gate.passed and gate.todo == ["'other' has no link to anything outside itself."]


def test_without_roots_sources_and_coverage_stay_open(work: Workspace, registry) -> None:
    out = _write(work, lambda d: None)
    assert _open(run_check(out, registry=registry)) == {"sources", "coverage"}


# ------------------------------------------------------------------ survey


def _repo(root: Path, files: dict[str, str]) -> Path:
    for name, text in files.items():
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)
    return root


def _entries(result: dict) -> set[tuple[str, str]]:
    return {(e["what"], e["path"]) for e in result["entry_points"]}


def test_survey_counts_the_tiny_project() -> None:
    result = survey_source("tinytodo", TINY / "project")
    assert result["totals"]["files"] == len(SourceFiles(TINY / "project").files)
    assert result["files"]["app/store.py"] > 0
    assert [g["path"] for g in result["guidance"]] == [
        "README.md",
        "GLOSSARY.md",
        "docs/adr/0001-store-to-dos-in-sqlite.md",
        ".github/CODEOWNERS",
    ]
    assert ("script", "tools/gen_models.py") in _entries(result)
    assert {t["path"] for t in result["tree"]} >= {".github", "app", "contract", "tests", "tools"}


def test_python_detector(tmp_path: Path) -> None:
    root = _repo(tmp_path, {
        "pyproject.toml": '[project]\nname = "svc"\ndependencies = ["fastapi>=0.1"]\n'
                          '[project.scripts]\nsvc = "svc.main:run"\n',
        "svc/main.py": "from fastapi import FastAPI\napp = FastAPI()\n\n@app.get('/a')\ndef a(): ...\n"
                       "@app.post('/b')\ndef b(): ...\n",
        "svc/bot.py": "@tasks.loop(minutes=5)\nasync def tick(): ...\n",
        "alembic.ini": "[alembic]\n",
    })  # fmt: skip
    result = survey_source("svc", root)
    assert [u["name"] for u in result["units"]] == ["svc"]
    assert result["dependencies"][0]["on"] == "fastapi"
    assert {("cli", "pyproject.toml"), ("http-app", "svc/main.py"), ("http-routes", "svc/main.py"),
            ("schedule", "svc/bot.py"), ("migration", "alembic.ini")} <= _entries(result)  # fmt: skip
    routes = next(e for e in result["entry_points"] if e["what"] == "http-routes")
    assert routes["count"] == 2 and routes["line"] == 4


def test_dotnet_detector(tmp_path: Path) -> None:
    root = _repo(tmp_path, {
        "App/App.csproj": '<Project><PropertyGroup><OutputType>WinExe</OutputType><UseWPF>true</UseWPF>'
                          '</PropertyGroup>\n<ItemGroup><ProjectReference Include="..\\Core\\Core.csproj" />\n'
                          '<PackageReference Include="Serilog" Version="1" /></ItemGroup></Project>',
        "Core/Core.csproj": "<Project></Project>",
        "App/Program.cs": "class P { static void Main(string[] a) {} }",
        "Core/Worker.cs": "public class Worker : BackgroundService { }",
    })  # fmt: skip
    result = survey_source("d", root)
    assert {u["name"] for u in result["units"]} == {"App", "Core"}
    app = next(u for u in result["units"] if u["name"] == "App")
    assert app["detail"]["OutputType"] == "WinExe" and "wpf" in app["tech"]
    assert {(d["on"], d["kind"]) for d in result["dependencies"]} == {
        ("Core", "project"),
        ("Serilog", "package"),
    }
    assert {("program", "App/Program.cs"), ("background-service", "Core/Worker.cs")} <= _entries(
        result
    )


def test_node_docker_and_ci_detectors(tmp_path: Path) -> None:
    root = _repo(tmp_path, {
        "package.json": '{"name": "site", "scripts": {"build": "astro build"},\n "dependencies": {"astro": "1"}}',
        "src/pages/index.astro": "---\n---\n<h1>hi</h1>",
        "Dockerfile": 'FROM x\nCMD ["nginx"]\n',
        "docker-compose.yml": "services:\n  api:\n    build: .\n    ports:\n      - '8000:8000'\n"
                              "    depends_on:\n      - db\n  db:\n    image: postgres:16\nvolumes:\n  data:\n",
        ".github/workflows/release.yml": "name: Release\non:\n  push:\n    tags: ['v*']\n  workflow_dispatch:\njobs:\n  a:\n",
    })  # fmt: skip
    result = survey_source("w", root)
    assert result["units"][0]["tech"] == ["javascript", "astro"]
    assert {("script", "package.json"), ("pages", "src/pages"),
            ("container-start", "Dockerfile"), ("ci-workflow", ".github/workflows/release.yml")} <= _entries(result)  # fmt: skip
    services = {r["name"]: r["detail"] for r in result["runtime"] if r["kind"] == "workload"}
    assert services == {"api": {"platform": "compose", "build": ".", "ports": ["8000:8000"],
                                "depends_on": ["db"]},
                        "db": {"platform": "compose", "image": "postgres:16"}}  # fmt: skip
    workflow = next(e for e in result["entry_points"] if e["what"] == "ci-workflow")
    assert workflow["name"] == "Release" and "push, workflow_dispatch" in workflow["trigger"]


def test_git_is_read_without_the_git_program(tmp_path: Path) -> None:
    _repo(tmp_path, {
        ".git/HEAD": "ref: refs/heads/main\n",
        ".git/packed-refs": "# pack-refs\n0123456789abcdef0123456789abcdef01234567 refs/heads/main\n",
        ".git/config": '[remote "origin"]\n\turl = https://user:secret@github.com/acme/thing.git\n',
    })  # fmt: skip
    info = read_git(tmp_path)
    assert (info.revision, info.branch, info.url) == (
        "0123456",
        "main",
        "https://github.com/acme/thing",
    )
    assert info.url_template and "{revision}" in info.url_template
    assert public_url("git@github.com:acme/thing.git") == "https://github.com/acme/thing"
    assert read_git(tmp_path / "nowhere").revision is None


def test_outline_and_survey_commands(work: Workspace, capsys) -> None:
    assert main(["outline", str(work.path)]) == 0
    assert "todo/server/http  [interface]  REST API  #entry-point" in capsys.readouterr().out
    assert main(["survey", str(work.path), "--format", "json"]) == 0
    assert json.loads(capsys.readouterr().out)["source"] == "tinytodo"


def test_gate_stories(work: Workspace, registry) -> None:
    def three_flows_no_story(doc):
        doc.pop("stories", None)
        while len(doc["flows"]) < 3:
            doc["flows"].append({**doc["flows"][0], "id": f"extra-{len(doc['flows'])}"})

    out = _write(work, three_flows_no_story)
    assert "stories" in _open(run_check(out, roots=work.roots, registry=registry))

    def with_story(doc):
        three_flows_no_story(doc)
        ids = [f["id"] for f in doc["flows"]]
        doc["stories"] = [
            {"id": "s", "name": "S", "actor": "a", "beats": [
                {"kind": "flow", "flow": ids[0]},
                {"kind": "repeat", "label": "again", "beats": [{"kind": "flow", "flow": ids[1]}]},
            ]}
        ]  # fmt: skip

    out = _write(work, with_story)
    assert "stories" not in _open(run_check(out, roots=work.roots, registry=registry))


def test_story_beats_are_never_joined() -> None:
    a = {"stories": [{"id": "s", "beats": [{"kind": "flow", "flow": "f"}]}]}
    b = {"stories": [{"id": "s", "beats": [{"kind": "flow", "flow": "g"}]}]}
    _, clashes = merge_fragments([("a.json", a), ("b.json", b)])
    assert [c.where for c in clashes] == ["/stories/s/beats"]


def test_outline_shows_story_shape() -> None:
    doc = {"stories": [{"id": "s", "actor": "a", "beats": [
        {"kind": "flow", "flow": "f"},
        {"kind": "repeat", "label": "x", "beats": [
            {"kind": "moment", "caption": "c"},
            {"kind": "choice", "branches": [
                {"when": "y", "beats": [{"kind": "flow", "flow": "g"}]}, {"when": "n"}]},
        ]},
    ]}]}  # fmt: skip
    assert "s  (a): f > (~ > [g | -])*" in outline(doc)


# -- ecosystem packs, the file list, references and citations ------------------------------


def _tree_of(root: Path, files: dict[str, str]) -> Path:
    for name, text in files.items():
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")
    return root


GODOT = {
    "project.godot": (
        '[application]\nconfig/name="Demo"\nrun/main_scene="res://ui/main.tscn"\n\n'
        '[autoload]\nBus="*res://core/bus.gd"\nSave="*uid://abc123"\n\n'
        '[editor_plugins]\nenabled=PackedStringArray("res://addons/tool/plugin.cfg")\n'
    ),
    "core/bus.gd": "extends Node\nsignal hit(amount)\n",
    "core/save.gd": "class_name SaveGame\nextends Node\n",
    "core/save.gd.uid": "uid://abc123\n",
    "ui/main.tscn": '[gd_scene format=3 uid="uid://sc1"]\n[ext_resource type="Script" path="res://ui/main.gd" id="1"]\n',
    "ui/main.gd": 'extends Node\nconst Hud = preload("res://ui/hud.gd")\nfunc _ready():\n\tBus.hit.connect(_on_hit)\n\tvar s = SaveGame.new()\n',
    "ui/hud.gd": "extends Control\n",
    "ui/icon.png.import": "x\n",
    ".godot/cache.cfg": "x\n",
    "addons/tool/plugin.cfg": '[plugin]\nname="Tool"\nscript="tool.gd"\n',
    "addons/tool/tool.gd": "@tool\nextends EditorPlugin\n",
    "native/kernel.gdextension": '[configuration]\nentry_symbol = "kernel_init"\n[libraries]\nwindows.x86_64 = "res://bin/kernel.dll"\n',
    "native/src/kernel.cpp": '#include "kernel.h"\nGDExtensionBool GDE_EXPORT kernel_init(void *p) { return 1; }\n',
    "native/src/kernel.h": "#pragma once\n",
    "README.md": "# Demo\nSee [the map](docs/STRUCTURE-NOTES.md) and `docs/HOUSE.md`.\n",
    "docs/STRUCTURE-NOTES.md": "# Parts\n" + "".join(
        f"- `{p}`\n" for p in ("core/bus.gd", "core/save.gd", "ui/main.gd", "ui/hud.gd",
                               "ui/main.tscn", "addons/tool/tool.gd", "native/src/kernel.cpp",
                               "native/src/kernel.h")
    ),
    "docs/HOUSE.md": "# House\nUI never writes saves.\n",
}  # fmt: skip


def test_godot_pack_reads_the_project_file(tmp_path: Path) -> None:
    result = survey_source("g", _tree_of(tmp_path, GODOT))
    assert "godot" in [e["name"] for e in result["ecosystems"]]
    languages = {x["language"]: x for x in result["languages"]}
    assert languages["gdscript"]["code"] and languages["godot-scene"]["role"] == "scene"
    assert {u["kind"] for u in result["units"]} >= {
        "godot-project",
        "godot-addon",
        "godot-extension",
    }
    entries = {(e["what"], e["name"]) for e in result["entry_points"]}
    assert ("main-scene", "ui/main.tscn") in entries
    assert ("autoload", "Bus (core/bus.gd)") in entries
    assert ("autoload", "Save (core/save.gd)") in entries, (
        "a uid:// autoload resolves by its .uid file"
    )
    assert ("editor-plugin", "Tool") in entries
    assert ("native-extension", "kernel_init") in entries
    assert all(e["trigger_kind"] == "lifecycle" for e in result["entry_points"])
    # Engine metadata is left out, and the survey says so.
    assert not any(
        f.endswith((".import", ".uid")) or f.startswith(".godot") for f in result["files"]
    )
    assert {d["rule"] for d in result["ignored"]} >= {"godot pack"}


def test_references_have_a_basis_and_fold_onto_entities(tmp_path: Path) -> None:
    from codeatlas.explore.refs import Ref, fold

    result = survey_source("g", _tree_of(tmp_path, GODOT))
    rows = {(r[0], r[1]): r[3] for r in result["references"]}
    assert rows[("ui/main.gd", "ui/hud.gd")] == "path"  # preload
    assert rows[("ui/main.tscn", "ui/main.gd")] == "path"  # ext_resource
    assert rows[("ui/main.gd", "core/save.gd")] == "name"  # class_name
    assert rows[("ui/main.gd", "core/bus.gd")] == "name"  # autoload singleton
    assert rows[("native/src/kernel.cpp", "native/src/kernel.h")] == "path"
    doc = {
        "entities": [
            {"id": "g", "source": [{"source": "g", "path": "."}]},
            {"id": "g/core", "parent": "g", "source": [{"source": "g", "path": "core"}]},
            {"id": "g/ui", "parent": "g", "source": [{"source": "g", "path": "ui"}]},
        ]
    }
    candidates, _ = fold([Ref.from_row(r) for r in result["references"]], doc, "g")
    assert [(c.from_, c.to, c.kind, c.count) for c in candidates] == [
        ("g/ui", "g/core", "depends_on", 2),
        ("g/core", "g/ui", "notifies", 1),  # Bus.hit.connect: the bus raises, the UI listens
    ]
    link = candidates[0].to_relationship("g")
    assert link["kind"] == "depends_on" and link["evidence"][0]["path"] == "ui/main.gd"
    doc["relationships"] = [{"kind": "calls", "from": "g/ui", "to": "g/core"}]
    assert fold([Ref.from_row(r) for r in result["references"]], doc, "g")[0][0].have


def test_python_and_node_references(tmp_path: Path) -> None:
    _tree_of(tmp_path, {
        "pyproject.toml": '[project]\nname = "x"\n',
        "src/x/__init__.py": "",
        "src/x/api.py": "from .core import run\nfrom x import store\nimport x.store\nimport os\n",
        "src/x/core.py": "def run(): ...\n",
        "src/x/store.py": "",
        "web/package.json": '{"name": "web"}',
        "web/src/a.ts": 'import { b } from "./lib/b.js";\nimport x from "react";\n',
        "web/src/lib/b.ts": "export const b = 1;\n",
    })  # fmt: skip
    rows = {(r[0], r[1]) for r in survey_source("x", tmp_path)["references"]}
    assert rows == {
        ("src/x/api.py", "src/x/core.py"),
        ("src/x/api.py", "src/x/store.py"),
        ("web/src/a.ts", "web/src/lib/b.ts"),
    }


def test_guidance_is_ranked_with_a_reason(tmp_path: Path) -> None:
    result = survey_source("g", _tree_of(tmp_path, GODOT))
    found = {g["path"]: g for g in result["guidance"]}
    assert result["guidance"][0]["path"] == "README.md"
    assert found["docs/STRUCTURE-NOTES.md"]["role"] == "map"
    assert "names 8 real paths" in found["docs/STRUCTURE-NOTES.md"]["reason"]
    assert found["docs/STRUCTURE-NOTES.md"]["reason"].startswith("linked from README.md")
    assert found["docs/HOUSE.md"]["reason"] == "linked from README.md"


def test_git_decides_the_file_list_and_nothing_is_dropped_silently(tmp_path: Path) -> None:
    import shutil
    import subprocess

    from codeatlas.files import list_files

    _tree_of(
        tmp_path,
        {"obj/tool.dll": "x", "dist/out.txt": "x", "src/a.py": "x", ".gitignore": "dist/\n"},
    )
    names = list_files(tmp_path, use_git=False)
    assert names.mode == "names" and "obj/tool.dll" not in names.files
    assert {(d.path, d.rule) for d in names.dropped} == {("obj/", "obj"), ("dist/", "dist")}
    back = list_files(tmp_path, use_git=False, include=["obj"])
    assert "obj/tool.dll" in back.files
    if not shutil.which("git"):
        pytest.skip("git is not installed")
    subprocess.run(["git", "init", "-q", str(tmp_path)], check=True)
    listed = list_files(tmp_path)
    assert listed.mode == "git"
    assert "obj/tool.dll" in listed.files, "a folder named obj that git does not ignore is source"
    assert "dist/out.txt" not in listed.files
    assert [(d.path, d.rule) for d in listed.dropped] == [("dist/", "gitignore")]
    assert list_files(tmp_path, ignore=["*.dll"]).dropped[-1].rule == "source ignore"


def test_a_pack_is_a_folder_with_a_table(tmp_path: Path) -> None:
    from codeatlas.explore.ecosystems import PackError, load_pack

    (tmp_path / "pack.toml").write_text(
        'name = "zig"\nrequires = ["cpp"]\nmarkers = ["build.zig"]\nignore = ["zig-cache"]\n'
        '[languages]\n".zig" = "zig"\n'
        '[[units]]\nmanifest = "build.zig"\nkind = "zig-build"\n'
        '[[entries]]\nsuffixes = [".zig"]\npattern = \'^pub fn main\\(\'\nwhat = "program"\n'
        '[[entries]]\nfiles = "routes/**/*.zig"\nwhat = "http-routes"\ntrigger_kind = "request"\n'
        '[[literals]]\npattern = \'getenv\\("(\\w+)"\\)\'\nkind = "env"\n',
        encoding="utf-8",
    )
    pack = load_pack(tmp_path)
    assert pack.requires == ["cpp"] and pack.language_of("a/b.zig").name == "zig"
    assert pack.present(["x/build.zig"]) and not pack.present(["x/main.c"])
    assert [e.what for e in pack.entries] == ["program", "http-routes"]
    (tmp_path / "pack.toml").write_text('name = "bad"\n[[entries]]\nwhat = "x"\n', encoding="utf-8")
    with pytest.raises(PackError, match="pattern.*or.*files"):
        load_pack(tmp_path)


def test_find_becomes_lines_and_the_quote_is_kept(tmp_path: Path) -> None:
    from codeatlas.explore.cite import CiteError, find_lines, quote_still_there, resolve_quotes

    text = "def a():\n    x = 1\n    return x\n\ndef b():\n    x = 1\n    return   x\n"
    assert find_lines(text, "def a():") == (1, 1)
    assert find_lines(text, "def a(): x = 1") == (1, 2), "whitespace and line breaks are ignored"
    assert find_lines(text, "def b():", until="return x") == (5, 7)
    assert find_lines(text, "x = 1", after="def b") == (6, 6)
    assert find_lines(text, "x = 1", nth=2) == (6, 6)
    with pytest.raises(CiteError, match="appears 2 times .lines 2, 6"):
        find_lines(text, "x = 1")
    with pytest.raises(CiteError, match="not found"):
        find_lines(text, "def c")
    (tmp_path / "m.py").write_text(text, encoding="utf-8")
    doc = {"entities": [{"id": "e", "notes": [{"evidence": [
        {"source": "s", "path": "m.py", "find": "def b():", "until": "return x"}]}]}]}  # fmt: skip
    assert resolve_quotes(doc, {"s": tmp_path}) == []
    ref = doc["entities"][0]["notes"][0]["evidence"][0]
    assert ref == {"source": "s", "path": "m.py", "lines": [5, 7], "x-quote": "def b():"}
    assert quote_still_there(text, "def b():", (5, 7))
    assert not quote_still_there("# moved\n" + text, "def b():", (5, 7))
    bad = {"entities": [{"id": "e", "source": [{"source": "s", "path": "m.py", "find": "nope"}]}]}
    assert "not found" in resolve_quotes(bad, {"s": tmp_path})[0]


def _linked(**changes: object) -> dict:
    doc = {
        "atlas_version": "0.1.0",
        "meta": {"title": "t"},
        "sources": [{"id": "s", "kind": "dir"}],
        "entities": [
            {"id": "r", "kind": "repository", "name": "R"},
            {"id": "r/a", "kind": "package", "name": "A", "parent": "r", "tags": ["entry-point"]},
            {"id": "r/a/x", "kind": "module", "name": "X", "parent": "r/a"},
            {"id": "r/b", "kind": "package", "name": "B", "parent": "r"},
            {"id": "r/b/y", "kind": "module", "name": "Y", "parent": "r/b"},
        ],
        "relationships": [{"id": "x-y", "kind": "notifies", "from": "r/a/x", "to": "r/b/y"}],
        "flows": [{"id": "f", "name": "F", "trigger": "T.", "steps": [
            {"at": "r/a", "caption": "Starts."}, {"at": "r/b", "via": "x-y", "caption": "Ends."}]}],
    }  # fmt: skip
    doc.update(changes)
    return doc


def _codes(doc: dict) -> set[str]:
    from codeatlas.validate import validate

    return validate(doc).codes()


def test_a_step_may_arrive_by_a_link_that_ends_inside_it() -> None:
    assert not {c for c in _codes(_linked()) if c.startswith("E")}


def test_unlinked_entities_inside_a_codebase_are_reported_once() -> None:
    doc = _linked()
    doc["entities"] += [
        {"id": "r/c", "kind": "package", "name": "C", "parent": "r"},
        {"id": "r/c/z", "kind": "module", "name": "Z", "parent": "r/c"},
    ]
    from codeatlas.validate import validate

    hits = [d for d in validate(doc).diagnostics if d.code == "W420"]
    assert [d.path for d in hits] == ["/entities/5"], "the parent is reported, not each child"
    doc["entities"][5]["tags"] = ["standalone"]
    assert "W420" not in _codes(doc)


def test_a_minor_entry_needs_a_when_note_and_no_flow() -> None:
    doc = _linked()
    doc["entities"][3]["tags"] = ["minor-entry"]
    codes = _codes(doc)
    assert "W421" in codes and "W409" not in codes
    doc["entities"][3]["notes"] = [{"aspect": "when", "text": "The editor loads it."}]
    assert "W421" not in _codes(doc)


def test_a_pack_can_require_a_line_in_a_manifest(tmp_path: Path) -> None:
    """Why: a framework is often one dependency line, with no file of its own."""
    from codeatlas.explore.ecosystems import load_pack, reader

    folder = tmp_path / "cobra"
    folder.mkdir()
    (folder / "pack.toml").write_text(
        'name = "cobra"\n[[present]]\nfile = "go.mod"\ncontains = \'github\\.com/spf13/cobra\'\n',
        encoding="utf-8",
    )
    pack = load_pack(folder, None)
    root = _tree_of(tmp_path / "with", {"go.mod": "require github.com/spf13/cobra v1.8.0\n"})
    bare = _tree_of(tmp_path / "without", {"go.mod": "module example\n"})
    assert pack.present(["go.mod"], reader(root))
    assert not pack.present(["go.mod"], reader(bare))
    assert not pack.present(["main.go"], reader(root))
    assert not pack.present(["go.mod"]), "a name alone is not evidence of the content"


def test_rows_can_be_scoped_and_literals_keep_named_groups(tmp_path: Path) -> None:
    """Why: a route in a test file is not a route of the program, and a route is a method and a path."""
    from codeatlas.explore.ecosystems import load_pack
    from codeatlas.explore.survey import SourceFiles

    folder = tmp_path / "demo"
    folder.mkdir()
    (folder / "pack.toml").write_text(
        'name = "demo"\nmarkers = ["*.go"]\n'
        '[[entries]]\nsuffixes = [".go"]\nexclude = ["**/*_test.go"]\n'
        "pattern = '^func main'\nwhat = \"program\"\n"
        '[[literals]]\nsuffixes = [".go"]\ninclude = ["api/**"]\nkind = "route"\nrole = "producer"\n'
        'pattern = \'(?P<method>GET|POST)\\("(?P<value>[^"]+)"\'\n',
        encoding="utf-8",
    )
    pack = load_pack(folder, None)
    root = _tree_of(
        tmp_path / "src",
        {
            "main.go": "func main() {}\n",
            "main_test.go": "func main() {}\n",
            "api/routes.go": 'r.GET("/todos", list)\n',
            "web/client.go": 'c.GET("/todos")\n',
        },
    )
    files = SourceFiles(root)
    found = run_pack(pack, files)
    entries, literals = [e.path for e in found.entry_points], found.literals
    assert entries == ["main.go"]
    assert [(x.value, x.role, x.detail, x.path) for x in literals] == [
        ("/todos", "producer", {"method": "GET"}, "api/routes.go")
    ]


def run_pack(pack, files):  # noqa: ANN001, ANN201
    """Run one pack alone, the way the survey runs the present ones."""
    from codeatlas.explore import ecosystems

    original = ecosystems.present
    ecosystems.present = lambda names, read=None: [pack]  # type: ignore[assignment]
    try:
        return ecosystems.run(files)[0]
    finally:
        ecosystems.present = original  # type: ignore[assignment]


def test_only_the_last_docker_stage_starts_the_container(tmp_path: Path) -> None:
    from codeatlas.explore.survey import survey_source

    root = _tree_of(
        tmp_path / "img",
        {"Dockerfile": 'FROM node AS build\nCMD ["npm", "test"]\nFROM nginx\nCMD ["nginx"]\n'},
    )
    starts = [e for e in survey_source("s", root)["entry_points"] if e["what"] == "container-start"]
    assert [e["line"] for e in starts] == [4]


def test_python_labels_and_requirements(tmp_path: Path) -> None:
    from codeatlas.explore.survey import survey_source

    root = _tree_of(
        tmp_path / "py",
        {
            "requirements.txt": "# pins\nfastapi==0.115\n-r other.txt\n",
            "bot.py": "@bot.command()\nasync def ping(ctx): ...\n",
            "web.py": '@app.on_event("startup")\nasync def up(): ...\n@app.cli.command("seed")\ndef seed(): ...\n',
            "use.py": "import os\nfrom pkg import (\n    thing,\n)\nKEY = os.environ['API_KEY']\n",
            "pkg/__init__.py": "thing = 1\n",
        },
    )
    result = survey_source("s", root)
    kinds = {(e["path"], e["what"]) for e in result["entry_points"]}
    assert {("bot.py", "bot-commands"), ("web.py", "lifecycle-hook"), ("web.py", "cli")} <= kinds
    assert ("bot.py", "cli") not in kinds and ("web.py", "schedule") not in kinds
    assert [d["on"] for d in result["dependencies"]] == ["fastapi"]
    assert ["use.py", "pkg/__init__.py"] in [r[:2] for r in result["references"]]
    assert [(x["kind"], x["value"]) for x in result["literals"]] == [("env", "API_KEY")]


def test_output_folders_are_dropped_only_beside_their_manifest(tmp_path: Path) -> None:
    """Why: `bin` is build output in a .NET project and source in a Rust or shell one."""
    from codeatlas.explore.ecosystems import pack_ignore
    from codeatlas.files import list_files

    root = _tree_of(
        tmp_path / "mix",
        {
            "app/App.csproj": "<Project />\n",
            "app/bin/App.dll": "x",
            "tools/bin/run.sh": "echo\n",
            ".env.example": "KEY=\n",
            ".env": "KEY=secret\n",
        },
    )
    listing = list_files(root, pack_ignore=lambda files: pack_ignore(files, root))
    assert listing.files == [".env.example", "app/App.csproj", "tools/bin/run.sh"]
    assert any(d.path == "/app/bin" for d in listing.dropped)


def test_a_refining_unit_folds_into_the_unit_in_its_folder() -> None:
    from codeatlas.explore.ecosystems import _refine
    from codeatlas.explore.survey import Unit

    units = _refine(
        [
            Unit("node-package", "web", "web", "web/package.json", ["node"]),
            Unit("next-app", "web", "web", "web/next.config.js", ["next"], {"router": "app"}, True),
            Unit("next-app", "docs", "docs", "docs/next.config.js", ["next"], refines=True),
        ]
    )
    assert [(u.kind, u.path) for u in units] == [("node-package", "web"), ("next-app", "docs")]
    assert units[0].detail == {"also": ["next-app"], "router": "app"}
    assert units[0].tech == ["node", "next"]


def test_references_land_on_code_before_a_datastore_that_cites_the_same_file() -> None:
    from codeatlas.explore.refs import Ref, fold

    refs = [Ref("users/models.go", "common/database.go", 6, "path")]
    doc = {
        "entities": [
            {"id": "r", "source": [{"source": "r", "path": "."}]},
            {"id": "r/users", "kind": "package", "parent": "r",
             "source": [{"source": "r", "path": "users"}]},
            {"id": "r/common", "kind": "package", "parent": "r",
             "source": [{"source": "r", "path": "common"}]},
            {"id": "r/db", "kind": "datastore", "parent": "r",
             "source": [{"source": "r", "path": "common/database.go", "lines": [57, 57]}]},
        ]
    }  # fmt: skip
    candidates, _ = fold(refs, doc, "r")
    assert [(c.from_, c.to) for c in candidates] == [("r/users", "r/common")]
    assert "x-check" not in candidates[0].to_relationship("r")
    # With no code entity over the file, the lines the store cites do not make it the owner.
    doc["entities"] = [e for e in doc["entities"] if e["id"] != "r/common"]
    candidates, unowned = fold(refs, doc, "r")
    assert candidates == [] and unowned == ["common/database.go"]
    # A store that claims the whole file owns it, and the link says to look twice.
    doc["entities"][-1]["source"] = [{"source": "r", "path": "common/database.go"}]
    candidates, _ = fold(refs, doc, "r")
    link = candidates[0].to_relationship("r")
    assert link["to"] == "r/db" and "is a datastore" in link["x-check"]


def test_a_rules_file_over_ignored_files_says_so() -> None:
    from codeatlas.explore.check import uncited_rules
    from codeatlas.model import Atlas

    atlas = Atlas.model_validate({"atlas_version": "0.2.0", "meta": {"title": "t"},
                                  "entities": [{"id": "a", "kind": "module", "name": "A"}]})  # fmt: skip
    rules = {"role": "rules", "reason": "house rules"}
    survey = {"files": {"src/a.py": 1}, "guidance": [
        {**rules, "path": "AGENTS.md"}, {**rules, "path": "docs/site/AGENTS.md"},
    ]}  # fmt: skip
    root, docs = uncited_rules(atlas, {"s": survey})
    assert root.startswith("No `rule` note cites s:AGENTS.md") and "ignored" not in root
    assert "Every file in docs/site/ is ignored" in docs and "report" in docs


def test_the_description_gate_asks_what_the_system_is() -> None:
    from codeatlas.explore.gates import GateContext, Thresholds, description
    from codeatlas.model import Atlas
    from codeatlas.validate import Report

    doc = {
        "atlas_version": "0.2.0",
        "meta": {"title": "Shop"},
        "entities": [{"id": "shop", "kind": "repository", "name": "Shop"}],
    }

    def gate():
        return description(GateContext(Atlas.model_validate(doc), Report(), [], {}, Thresholds()))

    assert not gate().passed and "meta" in gate().todo[0]
    doc["meta"]["description"] = " "
    assert not gate().passed
    doc["meta"]["description"] = "Sells things to people nearby."
    assert gate().passed
