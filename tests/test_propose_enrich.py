"""Tier-0 propose and deterministic enrich (with x-prov provenance)."""

from __future__ import annotations

import json
from pathlib import Path

from codeatlas.cli import main
from codeatlas.explore import Workspace
from codeatlas.explore.propose import (
    PROPOSERS,
    enrich_atlas,
    propose_workspace,
    proposers,
)


def test_all_twelve_builtin_proposers_registered() -> None:
    names = {p.name for p in proposers()}
    assert {
        "split",
        "stores",
        "tables",
        "interfaces",
        "triggers",
        "jobs",
        "roles",
        "links_refs",
        "links_compose",
        "links_literals",
        "links_tests",
        "provider",
    } <= names
    assert "roles" in PROPOSERS


def test_propose_workspace_extracts_stores_tables_links_and_roles(tmp_path: Path) -> None:
    code = tmp_path / "repo"
    (code / "app" / "auth").mkdir(parents=True)
    (code / "app" / "routes").mkdir(parents=True)
    (code / "app" / "workers").mkdir(parents=True)
    (code / "tests").mkdir()
    (code / "pyproject.toml").write_text(
        '[project]\ndependencies = ["openai", "redis"]\n', encoding="utf-8"
    )
    (code / "docker-compose.yml").write_text(
        "services:\n  api:\n    depends_on:\n      - db\n"
        "    environment:\n      - DATABASE_URL=postgresql://db/app\n"
        "  db:\n    image: postgres:16\n",
        encoding="utf-8",
    )
    (code / "schema.sql").write_text(
        "CREATE TABLE IF NOT EXISTS users (id INT PRIMARY KEY);\n", encoding="utf-8"
    )
    (code / "app" / "auth" / "login.py").write_text("def sign_in():\n    return True\n")
    (code / "app" / "routes" / "orders.py").write_text(
        "@app.get('/orders')\ndef list_orders():\n    url = 'redis://cache:6379'\n"
    )
    (code / "app" / "workers" / "sync.py").write_text(
        "@celery.task\ndef run_sync():\n    # every 5 minutes\n    pass\n"
    )
    (code / "tests" / "test_auth.py").write_text("from app.auth import login\n")

    work = tmp_path / "work"
    assert main(["init", str(work), "--root", f"svc={code}", "--no-sim"]) == 0
    (work / "fragments" / "10-svc.entities.json").write_text(
        json.dumps(
            {
                "entities": [
                    {"id": "svc", "kind": "repository", "name": "svc"},
                    {
                        "id": "svc/api",
                        "kind": "interface",
                        "name": "api",
                        "parent": "svc",
                        "tags": ["entry-point"],
                        "source": [{"source": "svc", "path": "app/routes"}],
                    },
                    {
                        "id": "svc/auth",
                        "kind": "package",
                        "name": "auth",
                        "parent": "svc",
                        "source": [{"source": "svc", "path": "app/auth"}],
                    },
                    {
                        "id": "svc/tests",
                        "kind": "package",
                        "name": "tests",
                        "parent": "svc",
                        "source": [{"source": "svc", "path": "tests"}],
                    },
                ]
            }
        ),
        encoding="utf-8",
    )

    bundle = propose_workspace(Workspace.load(work))
    entity_ids = {e["id"] for e in bundle["entities"]}
    rel_pairs = {(r["from"], r["to"], r["kind"]) for r in bundle["relationships"]}

    assert "svc/postgresql" in entity_ids
    assert any(e["kind"] == "table" and e["name"] == "users" for e in bundle["entities"])
    assert "svc/openai" in entity_ids
    assert ("svc/tests", "svc/auth", "verifies") in rel_pairs

    assert main(["propose", str(work)]) == 0
    assert (work / "proposed.json").is_file()


def test_enrich_atlas_normalises_engines_fills_missing_and_preserves_manual(tmp_path: Path) -> None:
    doc = {
        "atlas_version": "0.2.0",
        "meta": {"title": "t"},
        "sources": [{"id": "s", "kind": "dir"}],
        "entities": [
            {
                "id": "s/db",
                "kind": "datastore",
                "name": "main-db",
                "attrs": {"engine": "postgres"},
            },
            {
                "id": "s/auth",
                "kind": "package",
                "name": "auth",
                "source": [{"source": "s", "path": "auth"}],
            },
            {
                "id": "s/custom",
                "kind": "package",
                "name": "auth-custom",
                "tags": ["role:core"],
                "attrs": {"trigger": "timer", "schedule": "@daily"},
            },
            {
                "id": "s/cli",
                "kind": "interface",
                "name": "cli",
                "tags": ["entry-point"],
                "attrs": {"protocol": "cli"},
            },
        ],
    }
    in_file = tmp_path / "atlas.json"
    in_file.write_text(json.dumps(doc), encoding="utf-8")

    enriched, counts = enrich_atlas(doc)
    by_id = {e["id"]: e for e in enriched["entities"]}

    assert counts["stores"] >= 2
    assert by_id["s/db"]["attrs"]["engine"] == "postgresql"
    assert by_id["s/db"]["attrs"]["family"] == "relational"
    assert by_id["s/db"]["x-prov"]["attrs.engine"]["tier"] == "propose"
    assert "role:auth" in by_id["s/auth"]["tags"]
    assert by_id["s/custom"]["tags"] == ["role:core"]  # never overwritten
    assert by_id["s/custom"]["attrs"]["schedule"] == "@daily"
    assert by_id["s/cli"]["attrs"]["trigger"] == "person"

    assert main(["enrich", str(in_file), "--write"]) == 0
    written = json.loads(in_file.read_text(encoding="utf-8"))
    db_ent = next(e for e in written["entities"] if e["id"] == "s/db")
    assert db_ent["attrs"]["engine"] == "postgresql"


def test_proposed_entities_and_links_have_the_atlas_shape(tmp_path: Path) -> None:
    """Every proposal must fit the atlas format as it stands: entities cite code in
    ``source``, links in ``evidence``. A proposer that writes ``evidence`` on an entity
    fails the structure check (E100) the moment its proposal is merged."""
    from codeatlas.validate import _structure

    code = tmp_path / "repo"
    (code / "app").mkdir(parents=True)
    (code / "pyproject.toml").write_text('[project]\ndependencies = ["openai"]\n', encoding="utf-8")
    (code / "docker-compose.yml").write_text(
        "services:\n  app:\n    environment:\n"
        "      DATABASE_URL: postgresql://db/app\n      EVENTS_URL: kafka://events:9092\n",
        encoding="utf-8",
    )
    (code / "app" / "models.py").write_text("CREATE TABLE users (id INT);\n", encoding="utf-8")
    (code / "schema.sql").write_text("CREATE TABLE orders (id INT);\n", encoding="utf-8")
    work = tmp_path / "work"
    assert main(["init", str(work), "--root", f"svc={code}", "--no-sim"]) == 0
    (work / "fragments" / "10-svc.entities.json").write_text(
        json.dumps({"entities": [{"id": "svc", "kind": "repository", "name": "svc"}]}),
        encoding="utf-8",
    )
    bundle = propose_workspace(Workspace.load(work))
    kinds = {e["kind"] for e in bundle["entities"]}
    assert {"table", "external_service", "datastore"} <= kinds, kinds
    for entity in bundle["entities"]:
        assert "evidence" not in entity, entity
    # The schema has no broker kind: a queue is a datastore whose role tag says so.
    queue = next(e for e in bundle["entities"] if e["name"] == "kafka")
    assert queue["kind"] == "datastore" and "role:queue" in queue["tags"], queue
    doc = {
        "atlas_version": "0.2.0",
        "meta": {"title": "t"},
        "sources": [{"id": "svc", "kind": "git"}],
        "entities": [{"id": "svc", "kind": "repository", "name": "svc"}, *bundle["entities"]],
        "relationships": bundle["relationships"],
    }
    _, found = _structure(doc)
    assert [d for d in found if d.code == "E100"] == []
    from importlib.resources import files

    kinds = json.loads(files("codeatlas.packs.core").joinpath("kinds.json").read_text("utf-8"))
    known = set(kinds["entity_kinds"])
    assert {e["kind"] for e in bundle["entities"]} <= known


def test_a_role_comes_from_the_things_own_words_not_its_parents() -> None:
    from codeatlas.explore.propose.builtin import _infer_role

    def role(id_: str, *paths: str, kind: str = "package") -> str | None:
        source = [{"source": "s", "path": p} for p in paths]
        return _infer_role(
            {"id": id_, "name": id_.rsplit("/", 1)[-1], "kind": kind, "source": source}
        )[0]

    # Under a telemetry area, the docs are docs and the image provider serves images.
    assert role("shop/telemetry/docs", "docs") is None
    assert role("shop/edge/image-provider", "src/image-provider") is None
    # A frontend's end-to-end tests are tests.
    assert role("shop/edge/frontend/e2e", "src/frontend/cypress/e2e") == "role:tests"
    # Data models are not AI models.
    assert role("todo/server/models", "server/models.py", kind="module") is None
    assert role("shop/ai/llm", kind="external_service") == "role:model"
    assert role("shop/telemetry/collector", "src/otel-collector") == "role:telemetry"
    # A name ends in what the thing is, and says more than the name of a file in it.
    assert role("shop/telemetry/telemetry-schema", "telemetry-schema") == "role:schema"
    assert role("shop/orders/queue-worker", "src/queue") == "role:worker"
    assert role("shop/flags/flagd-ui/storage", "src/flagd-ui/lib/ui/storage.ex") == "role:storage"
    # Tools are an agent's to call only where there is an agent. Elsewhere they are scripts.
    assert role("shop/build/tools", "tools") == "role:tooling"
    assert role("shop/ai/tools", "src/tools.py", kind="module") == "role:tools"


def test_a_tag_that_says_a_role_is_that_role() -> None:
    from codeatlas.explore.propose.builtin import _infer_role

    for tag, role in {"tests": "role:tests", "ci": "role:tooling"}.items():
        part = {"id": "shop/checks", "name": "Checks", "kind": "package", "tags": [tag]}
        assert _infer_role(part) == (role, f"tag:{tag}")
