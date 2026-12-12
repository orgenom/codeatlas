"""Health, history, text export and the schema additions they rest on."""

from __future__ import annotations

import json
from datetime import UTC, datetime

from codeatlas.health import check, strongly_connected
from codeatlas.history import Commit, build_overlay, overlay_path, parse_log
from codeatlas.model import Atlas
from codeatlas.textexport import EXPORTERS, ExportOptions

from .conftest import EXAMPLES

TINY = EXAMPLES / "tiny" / "tiny.atlas.json"


def _tiny() -> dict:
    return json.loads(TINY.read_text())


def test_tiny_is_healthy() -> None:
    assert check(Atlas.model_validate(_tiny())).clean


def test_components_need_two_members() -> None:
    edges = {"a": {"b"}, "b": {"c"}, "c": {"a"}, "d": {"a"}}
    assert strongly_connected(["a", "b", "c", "d"], edges) == [["a", "b", "c"]]


def test_a_cycle_is_found() -> None:
    doc = _tiny()
    doc["relationships"].append(
        {"kind": "depends_on", "from": "todo/server/store", "to": "todo/server/api"}
    )
    health = check(Atlas.model_validate(doc))
    (cycle,) = health.cycles
    assert set(cycle.entities) == {"todo/server/api", "todo/server/service", "todo/server/store"}
    # The new link also runs from the data layer back to the edge, against every other one.
    assert [f.entities for f in health.against_grain] == [["todo/server/store", "todo/server/api"]]


def test_a_broken_constraint_is_found() -> None:
    doc = _tiny()
    doc["relationships"].append({"kind": "reads", "from": "todo/server/api", "to": "todo/db/todo"})
    (broken,) = check(Atlas.model_validate(doc)).broken
    assert broken.constraint == "sql-only-in-store"


def test_publishing_loops_are_not_cycles() -> None:
    doc = _tiny()
    doc["relationships"].append(
        {"kind": "publishes", "from": "todo/server/contract", "to": "todo/server/http"}
    )
    assert not check(Atlas.model_validate(doc)).cycles


def test_git_log_is_parsed() -> None:
    text = (
        "\x1eabc|a@x|2026-12-01T10:00:00+00:00\n\napp/api.py\napp/service.py\n"
        "\x1edef|b@x|2026-12-02T10:00:00+00:00\n\napp/store.py\n"
    )
    commits = parse_log(text)
    assert [c.sha for c in commits] == ["abc", "def"]
    assert commits[0].files == ["app/api.py", "app/service.py"]


def _commit(n: int, *files: str) -> Commit:
    return Commit(f"c{n}", f"dev{n % 2}@x", datetime(2026, 12, 1 + n, tzinfo=UTC), list(files))


def test_overlay_counts_churn_and_finds_hidden_coupling() -> None:
    atlas = Atlas.model_validate(_tiny())
    log = [_commit(n, "app/api.py", "app/mailer.py") for n in range(4)]
    log += [_commit(5, "app/store.py"), _commit(6, "app/api.py", "app/service.py")]
    overlay = build_overlay(atlas, {"tinytodo": log}, now=datetime(2026, 12, 12, tzinfo=UTC))
    api = overlay.entities["todo/server/api"].metrics
    assert api["churn"] == 5 and api["authors"] == 2 and api["age_days"] == 5
    assert api["hotspot"] > api["churn"]  # weighted by its lines of code
    (coupling,) = overlay.couplings
    assert (coupling.a, coupling.b) == ("todo/server/api", "todo/server/mailer")
    assert coupling.shared == 4 and coupling.degree == 1.0 and coupling.linked is False


def _couplings(doc: dict, log: list[Commit]) -> dict[tuple[str, str], bool]:
    overlay = build_overlay(Atlas.model_validate(doc), {"r": log})
    return {(c.a, c.b): c.linked for c in overlay.couplings}


def _small() -> dict:
    return {
        "atlas_version": "0.1.0", "meta": {"title": "r"},
        "sources": [{"id": "r", "kind": "dir"}],
        "entities": [
            {"id": "r", "kind": "repository", "name": "r",
             "source": [{"source": "r", "path": "."}]},
            {"id": "r/main", "kind": "module", "name": "main", "parent": "r",
             "source": [{"source": "r", "path": "main.go"}]},
            {"id": "r/common", "kind": "package", "name": "common", "parent": "r",
             "source": [{"source": "r", "path": "common"}]},
            {"id": "r/db", "kind": "datastore", "name": "db", "parent": "r",
             "source": [{"source": "r", "path": "common/database.go", "lines": [5, 9]}]},
            {"id": "r/ci", "kind": "package", "name": "ci", "parent": "r",
             "source": [{"source": "r", "path": ".github"}]},
        ],
        "relationships": [{"kind": "depends_on", "from": "r/main", "to": "r/db"}],
    }  # fmt: skip


def test_a_link_to_something_a_thing_holds_counts_as_linked() -> None:
    log = [_commit(n, "main.go", "common/utils.go", "common/database.go") for n in range(4)]
    log += [_commit(n, ".github/ci.yml", "common/utils.go") for n in range(5, 8)]
    found = _couplings(_small(), log)
    # db's file lies in common's folder: they are one place, not a coupling.
    assert ("r/common", "r/db") not in found
    # main links to db, which common holds by its files: linked.
    assert found[("r/common", "r/main")] is True
    # db only cites lines in common's file: a citation, so commits to it are common's.
    assert ("r/db", "r/main") not in found
    # CI changing with common, with no link anywhere between them: the real signal.
    assert found[("r/ci", "r/common")] is False


def test_line_citations_and_catch_alls_own_no_history() -> None:
    log = [_commit(n, "common/database.go", "README.md") for n in range(3)]
    overlay = build_overlay(Atlas.model_validate(_small()), {"r": log})
    churn = {e: facts.metrics.get("churn") for e, facts in overlay.entities.items()}
    assert "r/db" not in churn, "the lines a store cites are not its file"
    assert churn["r/common"] == 3 and churn["r"] == 3, "the root claims what nothing else does"


def test_sweeping_commits_do_not_couple() -> None:
    atlas = Atlas.model_validate(_tiny())
    files = ["app/api.py", "app/mailer.py", "app/store.py"]
    overlay = build_overlay(
        atlas, {"tinytodo": [_commit(n, *files) for n in range(5)]}, max_files=2
    )
    assert overlay.couplings == []


def test_overlay_sits_beside_the_atlas() -> None:
    assert overlay_path(TINY).name == "tiny.overlay.json"


def test_every_exporter_writes_something() -> None:
    atlas = Atlas.model_validate(_tiny())
    options = ExportOptions(flow="add-todo", entity="todo/server/service")
    out = {name: fn(atlas, options) for name, fn in EXPORTERS.items()}
    assert out["mermaid"].startswith("flowchart LR") and "subgraph" in out["mermaid"]
    assert "sequenceDiagram" in out["mermaid-flow"] and "opt Only if" in out["mermaid-flow"]
    assert "[*] --> n_received" in out["mermaid-lifecycle"]
    assert 'person "A client app"' in out["structurizr"]


def test_fork_and_state_fields_round_trip() -> None:
    atlas = Atlas.model_validate(_tiny())
    branch = next(f for f in atlas.flows if f.forks)
    assert branch.forks.flow == "add-todo" and branch.forks.after == 3
    assert branch.steps[0].state.to == "rejected"
    assert atlas.constraints[0].forbid_to.kind == "datastore"


def test_a_loop_between_containers_is_found_through_their_children() -> None:
    doc = _tiny()
    # The service calls the store already; a call back makes the two packages a loop,
    # though no single pair of their parts is one.
    doc["relationships"].append(
        {"kind": "calls", "from": "todo/server/store/base", "to": "todo/server/service/add"}
    )
    found = check(Atlas.model_validate(doc)).cycles
    assert ["todo/server/service", "todo/server/store"] in [f.entities for f in found]
