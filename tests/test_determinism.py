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
    assert {"shop/src/web", "shop/src/api", "shop/src/worker", "shop/docs"} <= set(ids)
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
    doc["entities"] = [e for e in doc["entities"] if e["id"] != "shop/docs"]
    _, unexplained, counts = compare_to_scaffold(doc, sc.report())
    assert "dropped shop/docs" in unexplained
    assert counts["parts"] - counts["kept"] == 1
    repo = next(e for e in doc["entities"] if e["id"] == "shop")
    repo["notes"] = [{"aspect": "why", "text": "shop/docs is only the docs site; left out."}]
    explained, unexplained, _ = compare_to_scaffold(doc, sc.report())
    assert "dropped shop/docs" in explained
    assert "dropped shop/docs" not in unexplained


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
