"""The second scaffold pass: what three more runs still chose differently, settled by rule.

Ignores, inner parts, generated code, start modules, real starts, tables, topics,
outside services, roles, kinds by shape, and the small fixes the runs reported.
"""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from codeatlas.cli import main
from codeatlas.evaluate.repeat import match
from codeatlas.explore.canonical import apply_canonical, kind_by_shape
from codeatlas.explore.cite import CiteError, find_lines
from codeatlas.explore.scaffold import build_scaffold
from codeatlas.explore.workspace import Workspace
from codeatlas.files import STANDARD_IGNORE, is_manifest, list_files
from codeatlas.team.teamfile import parse

COMPOSE = """\
services:
  web:
    build: ./src/web
    environment:
      - API_ADDR=api:8080
  api:
    build: ./src/api
    environment:
      - KAFKA_ADDR=kafka:9092
      - DB_URL=postgres://app:${DB_PASSWORD}@db/app?sslmode=disable
  ledger:
    build: ./src/ledger
    environment:
      - KAFKA_ADDR=kafka:9092
  helper:
    build: ./src/helper
    environment:
      - LLM_BASE_URL
      - OPENAI_API_KEY=${API_KEY}
  kafka:
    image: apache/kafka:3.7
  db:
    image: postgres:16
"""


def _project(root: Path) -> Path:
    files = {
        "docker-compose.yml": COMPOSE,
        ".env": "LLM_BASE_URL=https://llm.example.com\nAPI_KEY=\nAPI_ADDR=api:8080\n",
        "src/web/package.json": '{"name": "web", "scripts": {"start": "node index.js"}}\n',
        "src/web/index.js": "const api = process.env.API_ADDR;\nconsole.log(api);\n",
        "src/web/Dockerfile": "FROM node:20\n",
        "src/web/components/a.js": "export const a = process.env.API_ADDR;\n",
        "src/web/components/b.js": "export const b = 1;\n",
        "src/web/components/c.js": "export const c = 1;\n",
        "src/web/lib/one.js": "export const one = 1;\n",
        "src/api/go.mod": "module example.com/api\n\ngo 1.22\n",
        "src/api/main.go": "package main\n\nfunc main() {}\n",
        "src/api/Dockerfile": "FROM golang:1.22\n",
        "src/api/genproto/demo/demo.pb.go": "package demo\n",
        "pb/demo.proto": 'syntax = "proto3";\npackage demo;\n',
        "src/api/db.go": (
            'package main\n\nvar dsn = os.Getenv("DB_URL")\n'
        ),
        "src/api/kafka/producer.go": (
            "package kafka\n\nimport \"os\"\n\nfunc Topic() string {\n"
            "\tif t := os.Getenv(\"KAFKA_TOPIC\"); t != \"\" {\n\t\treturn t\n\t}\n"
            "\treturn \"orders\"\n}\n\n// Publish sends one order to the producer.\n"
        ),
        "src/ledger/pyproject.toml": '[project]\nname = "ledger"\nversion = "0.1.0"\n',
        "src/ledger/requirements.txt": "kafka-python\n",
        "src/ledger/consumer.py": (
            "import os\nfrom kafka import KafkaConsumer\n\n"
            "TOPIC = os.environ.get(\"KAFKA_TOPIC\", \"orders\")\n"
            "consumer = KafkaConsumer(TOPIC)\nfor message in consumer:\n    print(message)\n"
        ),
        "src/ledger/Dockerfile": "FROM python:3.12\n",
        "src/helper/pyproject.toml": '[project]\nname = "helper"\nversion = "0.1.0"\n',
        "src/helper/app.py": "import os\nURL = os.environ['LLM_BASE_URL']\n",
        "src/helper/Dockerfile": "FROM python:3.12\n",
        "src/postgres/init.sql": (
            "CREATE SCHEMA billing;\n"
            'CREATE TABLE billing."order" (id int);\n'
            "CREATE TABLE IF NOT EXISTS billing.line (id int);\n"
            "CREATE TABLE plain (id int);\n"
        ),
        "src/load-generator/locustfile.py": "from locust import HttpUser\n",
        "src/load-generator/Dockerfile": "FROM python:3.12\n",
        "src/docs-site/mkdocs.yml": "site_name: x\n",
        "src/docs-site/Dockerfile": "FROM python:3.12\n",
        "README.md": "# Shop\n",
        "src/web/logo.png": "png",
    }
    for rel, text in files.items():
        path = root / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")
    return root


@pytest.fixture
def work(tmp_path: Path) -> Workspace:
    code = _project(tmp_path / "code")
    folder = tmp_path / "w"
    assert main(["init", str(folder), "--root", f"shop={code}", "--no-sim"]) == 0
    assert main(["survey", str(folder)]) == 0
    return Workspace.load(folder)


# ------------------------------------------------------------------- 1. ignores


def test_init_writes_the_standard_ignore_list(work: Workspace) -> None:
    sources = json.loads((work.fragments_dir / "00-sources.json").read_text())["sources"]
    assert sources[0]["ignore"] == STANDARD_IGNORE
    survey = work.read_survey("shop")
    assert survey is not None
    assert "README.md" not in survey["files"] and "src/web/logo.png" not in survey["files"]


def test_an_ignore_never_removes_a_manifest(tmp_path: Path) -> None:
    root = _project(tmp_path / "code")
    listing = list_files(root, ignore=["**/*.txt", "src/api/**"], use_git=False)
    assert "src/ledger/requirements.txt" in listing.files
    assert "src/api/go.mod" in listing.files and "src/api/main.go" not in listing.files
    assert {k.path for k in listing.kept} >= {"src/ledger/requirements.txt", "src/api/go.mod"}
    assert is_manifest("src/a/requirements-dev.txt") and not is_manifest("src/a/notes.txt")


def test_the_survey_warns_when_an_ignore_removes_code(work: Workspace, capsys) -> None:
    file = work.fragments_dir / "00-sources.json"
    doc = json.loads(file.read_text())
    doc["sources"][0]["ignore"].append("src/api/genproto/**")
    file.write_text(json.dumps(doc))
    assert main(["survey", str(work.path)]) == 0
    out = capsys.readouterr().out
    assert "WARNING: the source's ignore removes 1 code file(s)" in out
    assert "src/api/genproto/demo" in out


# ------------------------------------------------------- 2-7. the scaffold rules


def test_inner_parts_and_generated_code(work: Workspace) -> None:
    sc = build_scaffold(work, "shop")
    ids = {e["id"]: e for e in sc.entities}
    assert ids["shop/src/web/components"]["kind"] == "package"  # three code files
    assert "shop/src/web/lib" not in ids  # one file is not a part
    gen = ids["shop/src/api/genproto/demo"]  # wrapper folder stepped through
    assert gen["origin"] == "generated" and "role:schema" in gen["tags"]


def test_tables_topics_and_outside_services(work: Workspace) -> None:
    sc = build_scaffold(work, "shop")
    ids = {e["id"]: e for e in sc.entities}
    for name in ("billing.order", "billing.line", "plain"):
        assert ids[f"shop/src/postgres/{name}"]["kind"] == "table"
    topic = next(e for e in sc.entities if e.get("attrs", {}).get("topic"))
    assert topic["name"] == "orders" and topic["parent"].endswith("kafka")
    links = {(r["from"], r["to"]): r["kind"] for r in sc.relationships}
    assert links["shop/src/ledger", topic["id"]] == "consumes"
    assert links["shop/src/api", topic["id"]] == "publishes"  # one file: not a part of its own
    outside = ids["shop/openai"]  # the API key the service is given names the provider
    assert outside["kind"] == "external_service" and outside["attrs"]["provider"] == "openai"
    assert links["shop/src/helper", "shop/openai"] == "calls"


def test_starts_are_real_and_begin_at_a_module(work: Workspace) -> None:
    sc = build_scaffold(work, "shop")
    starts = {s["at"]: s for s in sc.starts}
    # The consumer of a topic starts an event flow, in the file that consumes it.
    assert starts["shop/src/ledger/consumer"]["trigger"] == "event"
    module = next(e for e in sc.entities if e["id"] == "shop/src/ledger/consumer")
    assert module["kind"] == "module" and module["parent"] == "shop/src/ledger"
    # api is called by web: its own start is a step in web's flows, not a start.
    assert not any(at.startswith("shop/src/api") for at in starts)
    assert len(starts) == len(sc.starts)  # one start per place


def test_roles_with_tie_breaks(work: Workspace) -> None:
    sc = build_scaffold(work, "shop")
    ids = {e["id"]: e for e in sc.entities}
    assert "role:tests" in ids["shop/src/load-generator"]["tags"]
    assert "role:tooling" in ids["shop/src/docs-site"]["tags"]


def test_scaffold_kinds_are_settled_by_shape() -> None:
    folder = {"kind": "module", "source": [{"source": "s", "path": "src/a/store"}]}
    files = {"kind": "package", "source": [{"source": "s", "path": "src/a/main.go"},
                                           {"source": "s", "path": "src/a/util.go"}]}  # fmt: skip
    bare = {"kind": "package", "source": [{"source": "s", "path": "rel/bin/server"}]}
    assert kind_by_shape(folder) == "package"
    assert kind_by_shape(files) == "module"
    assert kind_by_shape(bare) == "module"
    assert kind_by_shape({"kind": "datastore", "source": folder["source"]}) is None


# ------------------------------------------------------------------ 8. repeat


def test_repeat_matches_the_same_canonical_id() -> None:
    def doc(*paths: str) -> dict:
        return {"entities": [
            {"id": "s", "kind": "repository"},
            {"id": "s/web/components", "kind": "package", "parent": "s",
             "source": [{"source": "s", "path": p} for p in paths]},
        ]}  # fmt: skip

    pairs = match(doc("web/components"), doc("web/components/a", "web/components/b"))
    assert pairs.get("s/web/components") == "s/web/components"


# ---------------------------------------------------------------- small fixes


def test_find_keeps_leading_indentation() -> None:
    text = "services:\n  web:\n    depends_on:\n      kafka:\n  kafka:\n    image: k\n"
    assert find_lines(text, "  kafka:") == (5, 5)
    assert find_lines(text, "image: k") == (6, 6)
    with pytest.raises(CiteError):
        find_lines(text, "kafka:")  # without indentation it is ambiguous


def test_team_proposals_follow_canonical_renames() -> None:
    text = '[[owner]]\nentity = "shop/old-name"\nteams = ["core"]\n'
    found = parse(text, "x.proposed.toml", renames={"shop/old-name": "shop/src/new"})
    assert found.owner[0].entity == "shop/src/new"


def test_a_folded_stub_leaves_no_clash_message() -> None:
    from codeatlas.explore.canonical import CanonReport

    doc = {
        "sources": [{"id": "s", "kind": "dir"}],
        "entities": [
            {"id": "s", "kind": "repository", "name": "s"},
            {"id": "s/llm", "kind": "external_service", "name": "LLM", "parent": "s",
             "origin": "external", "attrs": {"provider": "openai"}},
            {"id": "s/openai", "notes": [{"aspect": "why", "text": "Outside."}]},
        ],
    }  # fmt: skip
    report = CanonReport()
    out = apply_canonical(doc, report=report)
    assert [e["id"] for e in out["entities"]].count("s/openai") == 1
    assert not report.clashes


def test_assemble_fills_missing_metadata(work: Workspace) -> None:
    assert main(["scaffold", str(work.path)]) == 0
    sys_frag = {"entities": [{"id": "shop", "kind": "repository", "name": "Shop"}]}
    (work.fragments_dir / "05-system.json").write_text(json.dumps(sys_frag))
    assert main(["assemble", str(work.path)]) == 0
    doc = json.loads((work.path / "atlas.json").read_text())
    kafka = next(e for e in doc["entities"] if e.get("attrs", {}).get("engine") == "kafka")
    assert any(t.startswith("role:") for t in kafka.get("tags", []))


def test_guide_brief_keeps_links_and_traps(capsys) -> None:
    assert main(["guide", "go", "--brief"]) == 0
    out = capsys.readouterr().out
    assert "## Traps" in out and "## Entry points" not in out


def test_each_start_is_tagged_an_entry_point_with_one_trigger(work: Workspace) -> None:
    sc = build_scaffold(work, "shop")
    ids = {e["id"]: e for e in sc.entities}
    for start in sc.starts:
        place = ids[start["at"]]
        assert "entry-point" in place["tags"]
        assert place["attrs"]["trigger"] == start["trigger"]


def test_code_that_reads_an_address_calls_from_its_own_part(work: Workspace) -> None:
    sc = build_scaffold(work, "shop")
    links = {(r["from"], r["to"]): r for r in sc.relationships}
    # The variable is read in an inner part: the link starts there, not at its parent.
    link = links["shop/src/web/components", "shop/src/api"]
    assert link["kind"] == "calls"


def test_roles_cover_every_part_and_follow_the_data(work: Workspace) -> None:
    sc = build_scaffold(work, "shop")
    ids = {e["id"]: e for e in sc.entities}
    roles = sc.report()["roles"]
    for eid, entity in ids.items():
        if entity.get("kind") in ("package", "module", "table"):
            assert eid in roles, eid
    topic = next(e for e in sc.entities if e.get("attrs", {}).get("topic"))
    assert roles[topic["id"]] == "role:queue"
    assert roles["shop/src/postgres/plain"] == "role:storage"
    assert roles["shop/src/ledger"] == "role:worker"  # it consumes a topic
    assert roles["shop/src/web/components"] == roles["shop/src/web"]  # inherits


def test_gate_lists_changed_roles_and_flows_from_elsewhere(work: Workspace) -> None:
    from codeatlas.explore.scaffold import compare_to_scaffold

    sc = build_scaffold(work, "shop")
    report = sc.report()
    doc = json.loads(json.dumps(sc.fragment()))
    ids = {e["id"]: e for e in doc["entities"]}
    ledger = ids["shop/src/ledger"]
    ledger["tags"] = [t for t in ledger["tags"] if not t.startswith("role:")] + ["role:core"]
    doc["flows"] = [{"id": "x", "steps": [{"at": "shop/src/helper"}]}]
    _, unexplained, counts = compare_to_scaffold(doc, report)
    assert "role of shop/src/ledger changed from role:worker to role:core" in unexplained
    assert "flow x starts at shop/src/helper, not at a scaffold start" in unexplained
    assert counts["off_starts"] == 1
    ledger["notes"] = [{"aspect": "why", "text": "shop/src/ledger: it also serves reports."}]
    explained, _, _ = compare_to_scaffold(doc, report)
    assert any(line.startswith("role of shop/src/ledger") for line in explained)


def test_a_contract_generates_its_code_and_hosts_hide_behind_passwords(work: Workspace) -> None:
    from codeatlas.explore.scaffold import _host

    sc = build_scaffold(work, "shop")
    links = {(r["from"], r["to"]): r["kind"] for r in sc.relationships}
    assert links["shop/pb", "shop/src/api/genproto/demo"] == "generates"
    assert _host("postgres://app:pw@db/app") == "db"
    assert _host("Host=db;Username=app;Password=x") == "db"
    assert _host("http://jaeger:16686") == "jaeger"
    assert links["shop/src/api", "shop/src/postgres"] == "calls"  # the URL's user is not a host


def test_gate_lists_links_the_scaffold_already_makes(work: Workspace) -> None:
    from codeatlas.explore.scaffold import compare_to_scaffold

    sc = build_scaffold(work, "shop")
    report = sc.report()
    doc = json.loads(json.dumps(sc.fragment()))
    doc["relationships"] += [
        # a second copy of web -> api from a finer start
        {"id": "x1", "kind": "calls", "from": "shop/src/web/components", "to": "shop/src/api"},
        # a part linked to what it holds
        {"id": "x2", "kind": "depends_on", "from": "shop/src/web", "to": "shop/src/web/components"},
    ]  # fmt: skip
    _, unexplained, counts = compare_to_scaffold(doc, report)
    # The scaffold already has components -> api (the code reads API_ADDR there).
    assert counts["inner_links"] == 1
    held = "link shop/src/web -> shop/src/web/components joins a part to what it holds"
    assert held in unexplained
    doc["relationships"].append(
        {"id": "x3", "kind": "calls", "from": "shop/src/ledger/consumer", "to": "shop/kafka"})
    _, unexplained, counts = compare_to_scaffold(doc, report)
    line = ("link shop/src/ledger/consumer -> shop/kafka repeats scaffold link "
            "shop/src/ledger -> shop/kafka")
    assert line in unexplained
