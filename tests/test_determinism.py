"""Same code, same atlas: canonical ids and order, the scaffold, and ``codeatlas repeat``."""

from __future__ import annotations

import json
import random
from pathlib import Path

import pytest

from codeatlas.cli import main
from codeatlas.evaluate.repeat import compare_many, match
from codeatlas.explore import Workspace
from codeatlas.explore.canonical import CanonReport, apply_canonical, canonical_order
from codeatlas.explore.scaffold import build_scaffold, compare_to_scaffold

COMPOSE = """\
services:
  web:
    build: ./src/web
    environment:
      - API_ADDR=api:8080
    depends_on:
      - api
  api:
    build: ./src/api
    environment:
      - DB_HOST=db
    depends_on:
      - db
  worker:
    build: ./src/worker
  db:
    image: postgres:16
  grafana:
    image: grafana/grafana:11
"""


def _project(root: Path) -> Path:
    files = {
        "docker-compose.yml": COMPOSE,
        "src/web/package.json": '{"name": "web", "version": "1.0.0"}\n',
        "src/web/index.js": "const api = process.env.API_ADDR;\nconsole.log(api);\n",
        "src/web/Dockerfile": "FROM node:20\n",
        "src/api/go.mod": "module example.com/api\n\ngo 1.22\n",
        "src/api/main.go": "package main\n\nfunc main() {}\n",
        "src/api/Dockerfile": "FROM golang:1.22\n",
        "src/worker/pyproject.toml": '[project]\nname = "worker"\nversion = "0.1.0"\n',
        "src/worker/worker.py": "print('work')\n",
        "src/worker/config.yaml": "api: http://api:8080/jobs\n",
        "src/worker/Dockerfile": "FROM python:3.12\n",
        "docs/index.md": "# Docs\n",
        "scripts/seed.py": "print('seed')\n",
    }
    for rel, text in files.items():
        path = root / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")
    return root


@pytest.fixture
def surveyed(tmp_path: Path) -> Workspace:
    code = _project(tmp_path / "code")
    work = tmp_path / "w"
    assert main(["init", str(work), "--root", f"shop={code}", "--no-sim"]) == 0
    assert main(["survey", str(work)]) == 0
    return Workspace.load(work)


# --------------------------------------------------------------------- scaffold


def test_scaffold_parts_links_and_edges(surveyed: Workspace) -> None:
    sc = build_scaffold(surveyed, "shop")
    ids = {e["id"]: e for e in sc.entities}
    assert {"shop/src/web", "shop/src/api", "shop/src/worker", "shop/scripts"} <= set(ids)
    assert "shop/docs" not in ids  # docs text is on the standard ignore list
    # Stock images become stores or packages by the product table, named by the product.
    assert ids["shop/postgresql"]["kind"] == "datastore"
    assert ids["shop/postgresql"]["attrs"]["engine"] == "postgresql"
    assert ids["shop/grafana"]["kind"] == "package"
    links = {(r["from"], r["to"]): r for r in sc.relationships}
    # compose says depends_on; the address in its environment makes it a call.
    assert links["shop/src/web", "shop/src/api"]["kind"] == "calls"  # API_ADDR=api:8080
    assert links["shop/src/api", "shop/postgresql"]["kind"] == "calls"  # DB_HOST=db
    worker = links["shop/src/worker", "shop/src/api"]  # config.yaml names the host
    assert worker["x-prov"]["relationship"]["source"] == "rule:config-host"
    placed = [m for members in sc.regions.values() for m in members]
    assert sorted(placed) == sorted(set(placed))  # every part in one region only
    assert {"shop/src/web", "shop/src/api", "shop/src/worker"} <= set(placed)
    for e in sc.entities:
        assert e["x-prov"]["entity"]["tier"] == "scaffold"


def test_scaffold_is_the_same_every_time(surveyed: Workspace) -> None:
    first = json.dumps(build_scaffold(surveyed, "shop").fragment(), sort_keys=True)
    survey = surveyed.read_survey("shop")
    assert survey is not None
    # Rows in another order must not change a single byte.
    rng = random.Random(7)
    for key in ("units", "runtime", "dependencies", "references", "tree"):
        if isinstance(survey.get(key), list):
            rng.shuffle(survey[key])
    surveyed.survey_file("shop").write_text(json.dumps(survey), encoding="utf-8")
    assert json.dumps(build_scaffold(surveyed, "shop").fragment(), sort_keys=True) == first


def test_scaffold_gate_lists_what_was_dropped_without_a_why(surveyed: Workspace) -> None:
    sc = build_scaffold(surveyed, "shop")
    doc = sc.fragment()
    doc["entities"] = [e for e in doc["entities"] if e["id"] != "shop/scripts"]
    _, unexplained, counts = compare_to_scaffold(doc, sc.report())
    assert "dropped shop/scripts" in unexplained
    assert counts["parts"] - counts["kept"] == 1
    repo = next(e for e in doc["entities"] if e["id"] == "shop")
    # A note that only mentions the id somewhere, or is not a `why`, does not explain it.
    repo["notes"] = [{"aspect": "how", "text": "shop/scripts is only a seed script."},
                     {"aspect": "why", "text": "We left out shop/scripts."}]  # fmt: skip
    _, unexplained, _ = compare_to_scaffold(doc, sc.report())
    assert "dropped shop/scripts" in unexplained
    repo["notes"] = [{"aspect": "why", "text": "shop/scripts: a one-off seed script; left out."}]
    explained, unexplained, _ = compare_to_scaffold(doc, sc.report())
    assert "dropped shop/scripts" in explained
    assert "dropped shop/scripts" not in unexplained


# -------------------------------------------------------------------- canonical


def _written() -> dict:
    return {
        "sources": [{"id": "s", "kind": "dir"}],
        "entities": [
            {"id": "s", "kind": "repository", "name": "s"},
            {"id": "s/orders-zone", "kind": "cluster", "name": "Orders", "parent": "s"},
            {"id": "s/orders-zone/checkout-svc", "kind": "service", "name": "Checkout",
             "parent": "s/orders-zone", "source": [{"source": "s", "path": "src/checkout"}]},
            {"id": "s/orders-zone/pay", "kind": "service", "name": "Payment",
             "parent": "s/orders-zone", "source": [{"source": "s", "path": "src/payment"}]},
            {"id": "s/observability", "kind": "external_service", "name": "Grafana", "parent": "s",
             "tags": ["role:telemetry"]},
            {"id": "s/bus", "kind": "broker", "name": "Kafka", "parent": "s"},
        ],
        "relationships": [
            {"id": "r9", "kind": "calls", "from": "s/orders-zone/checkout-svc", "to": "s/bus"},
        ],
    }  # fmt: skip


def test_ids_come_from_paths_and_kinds_from_the_product_table() -> None:
    report = CanonReport()
    doc = apply_canonical(_written(), report=report)
    ids = {e["id"]: e for e in doc["entities"]}
    assert "s/src/checkout" in ids  # the folder, not the region it was put in
    assert ids["s/src/checkout"]["parent"] == "s/orders"
    assert ids["s/grafana"]["kind"] == "package"
    kafka = next(e for e in doc["entities"] if e["name"] == "Kafka")
    assert kafka["kind"] == "datastore"
    assert kafka["attrs"]["engine"] == "kafka"
    rel = doc["relationships"][0]
    assert (rel["from"], rel["to"]) == ("s/src/checkout", kafka["id"])
    assert rel["id"] == f"s/src/checkout-calls-{kafka['id'].split('/', 1)[1]}"
    assert report.renamed


def test_canonical_order_does_not_depend_on_the_order_written() -> None:
    a, b = _written(), _written()
    random.Random(3).shuffle(b["entities"])
    out = []
    for written in (a, b):
        doc = apply_canonical(written)
        canonical_order(doc)
        out.append(json.dumps(doc, sort_keys=False))
    assert out[0] == out[1]


def test_assemble_is_byte_identical_whatever_the_fragment_order(
    surveyed: Workspace, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("SOURCE_DATE_EPOCH", "1700000000")
    assert main(["scaffold", str(surveyed.path)]) == 0
    assert main(["assemble", str(surveyed.path)]) == 0
    first = (surveyed.path / "atlas.json").read_bytes()
    frag = next(surveyed.fragments_dir.glob("05-shop.scaffold.json"))
    doc = json.loads(frag.read_text(encoding="utf-8"))
    rng = random.Random(11)
    for key in ("entities", "relationships"):
        rng.shuffle(doc[key])
    frag.write_text(json.dumps(doc), encoding="utf-8")
    (surveyed.path / "atlas.json").unlink()
    assert main(["assemble", str(surveyed.path)]) == 0
    assert (surveyed.path / "atlas.json").read_bytes() == first


# ----------------------------------------------------------------------- repeat


def test_repeat_matches_parts_by_their_files_not_their_ids() -> None:
    a = _written()
    b = _written()
    for e in b["entities"]:
        if e["name"] == "Checkout":
            e["id"] = "s/checkout"
            e["parent"] = "s"
    b["relationships"][0]["from"] = "s/checkout"
    pairs = match(a, b)
    assert pairs["s/orders-zone/checkout-svc"] == "s/checkout"
    report = compare_many([("a", a), ("b", b)])
    dims = report.dims
    assert dims["parts"] == 1.0
    assert dims["links"] == 1.0
    assert dims["ids"] < 1.0
    assert dims["nesting"] == 1.0  # still right under the repository, region aside
    assert dims["regions"] < 1.0  # but no longer in a region


def test_repeat_of_one_atlas_against_itself_is_perfect() -> None:
    report = compare_many([("a", _written()), ("b", _written())])
    assert report.score == pytest.approx(1.0)


# ------------------------------------------------- fixes from the first measured runs


def test_a_written_fragment_overrules_the_scaffold_without_a_clash() -> None:
    from codeatlas.explore import merge_fragments

    scaffold = {"entities": [{"id": "s/zone-1", "kind": "cluster", "name": "Zone 1 (around x)"}]}
    mine = {"entities": [{"id": "s/zone-1", "name": "Ordering", "summary": "Takes orders."}]}
    doc, clashes = merge_fragments([("05-s.scaffold.json", scaffold), ("10-s.entities.json", mine)])
    assert clashes == []
    assert doc["entities"][0]["name"] == "Ordering"
    # Between two written fragments a different value is still a clash.
    _, clashes = merge_fragments([("10-a.json", scaffold), ("20-b.json", mine)])
    assert clashes


def test_config_hosts_need_an_address_and_skip_locks_and_fixtures(tmp_path: Path) -> None:
    code = _project(tmp_path / "code")
    (code / "src/worker/config.yaml").write_text(
        "# api: http://api:8080 is the old one\n"
        "type: api\n"
        "owner: someone@api.example\n"
        "target: api:8080\n",
        encoding="utf-8",
    )
    (code / "src/web/package-lock.json").write_text('{"x": "http://api:8080"}\n', encoding="utf-8")
    (code / "src/web/fixtures").mkdir()
    (code / "src/web/fixtures/rec.yaml").write_text("url: http://db:5432\n", encoding="utf-8")
    work = tmp_path / "w"
    assert main(["init", str(work), "--root", f"shop={code}", "--no-sim"]) == 0
    assert main(["survey", str(work)]) == 0
    sc = build_scaffold(Workspace.load(work), "shop")
    hosts = [
        (r["from"], r["to"], r["evidence"][0]["path"], r["evidence"][0]["lines"][0])
        for r in sc.relationships
        if r["x-prov"]["relationship"]["source"] == "rule:config-host"
    ]
    assert hosts == [("shop/src/worker", "shop/src/api", "src/worker/config.yaml", 4)]


def test_more_groups_than_regions_merge_without_losing_one() -> None:
    from codeatlas.explore.scaffold import MAX_REGIONS, Scaffold, _regions

    sc = Scaffold("s")
    n = (MAX_REGIONS + 3) * 2
    sc.entities = [{"id": f"s/p{i:02}", "kind": "package", "name": f"p{i}", "parent": "s"}
                   for i in range(n)]  # fmt: skip
    # Pairs that call each other and nothing else: one group per pair, too many groups.
    sc.relationships = [
        {"kind": "calls", "from": f"s/p{i:02}", "to": f"s/p{i + 1:02}"} for i in range(0, n, 2)
    ]
    _regions(sc, "s")
    placed = [m for members in sc.regions.values() for m in members]
    assert len(sc.regions) <= MAX_REGIONS
    assert sorted(placed) == sorted(e["id"] for e in sc.entities if e["kind"] == "package")


def test_code_named_after_a_product_keeps_its_kind() -> None:
    doc = {
        "sources": [{"id": "s", "kind": "dir"}],
        "entities": [
            {"id": "s", "kind": "repository", "name": "s"},
            {"id": "s/producer", "kind": "module", "name": "kafka", "parent": "s",
             "source": [{"source": "s", "path": "src/checkout/kafka/producer.go"}]},
            {"id": "s/pkg", "kind": "package", "name": "Kafka client", "parent": "s",
             "source": [{"source": "s", "path": "src/checkout/kafka"}]},
        ],
    }  # fmt: skip
    out = apply_canonical(doc)
    assert sorted(e["kind"] for e in out["entities"]) == ["module", "package", "repository"]


def test_notes_written_under_the_canonical_id_join_the_entity() -> None:
    doc = {
        "sources": [{"id": "s", "kind": "dir"}],
        "entities": [
            {"id": "s", "kind": "repository", "name": "s"},
            {"id": "s/llm", "kind": "external_service", "name": "OpenAI", "parent": "s",
             "origin": "external", "attrs": {"provider": "openai"}},
            {"id": "s/openai", "notes": [{"aspect": "why", "text": "The assistant's model."}]},
        ],
    }  # fmt: skip
    out = apply_canonical(doc)
    ids = sorted(e["id"] for e in out["entities"])
    assert ids == ["s", "s/openai"]
    openai = next(e for e in out["entities"] if e["id"] == "s/openai")
    assert openai["kind"] == "external_service" and openai["notes"]


def test_a_flow_from_a_module_inside_a_start_traces_it() -> None:
    report = {"parts": [], "regions": {}, "landmarks": [], "starts": [{"at": "s/api"}]}
    doc = {
        "entities": [
            {"id": "s", "kind": "repository"},
            {"id": "s/api", "kind": "package", "parent": "s"},
            {"id": "s/api/main", "kind": "module", "parent": "s/api"},
        ],
        "flows": [{"id": "f", "steps": [{"at": "s/api/main"}, {"at": "s/api"}]}],
    }
    _, unexplained, counts = compare_to_scaffold(doc, report)
    assert counts["traced"] == 1 and not unexplained


def test_repeat_lifts_links_and_starts_to_top_level_parts() -> None:
    a = _written()
    b = _written()
    # b draws the same call from a module inside checkout instead of checkout itself.
    b["entities"].append({"id": "s/orders-zone/checkout-svc/main", "kind": "module",
                          "name": "main", "parent": "s/orders-zone/checkout-svc",
                          "source": [{"source": "s", "path": "src/checkout/main.go"}]})  # fmt: skip
    b["relationships"][0]["from"] = "s/orders-zone/checkout-svc/main"
    report = compare_many([("a", a), ("b", b)])
    assert report.dims["links"] < 1.0
    assert report.dims["part_links"] == 1.0
