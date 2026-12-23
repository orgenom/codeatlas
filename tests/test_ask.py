"""Questions a map answers: what uses a part, how it works, what breaks, where a new one goes."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest

from codeatlas.cli import main
from codeatlas.team.ask import ANSWERS, Answer, answer
from codeatlas.team.find import match
from codeatlas.team.grammar import grammar, loses, parse
from codeatlas.team.graph import Graph

ROOT = Path(__file__).parent.parent
OTEL = ROOT / "examples" / "otel-demo" / "otel-demo.atlas.json"


@pytest.fixture(scope="module")
def shop() -> dict[str, Any]:
    return json.loads(OTEL.read_text(encoding="utf-8"))


def _lines(got: Answer, title: str) -> list[str | None]:
    return [x.entity for s in got.sections if s.title == title for x in s.lines]


def _doc(entities: list[tuple[str, str, str | None]], links: list[tuple[str, str, str]]) -> dict:
    """``(id, kind, parent)`` and ``(from, kind, to)``."""
    return {
        "entities": [
            {"id": i, "kind": k, "name": i.split("/")[-1], **({"parent": p} if p else {})}
            for i, k, p in entities
        ],
        "relationships": [{"from": a, "kind": k, "to": b} for a, k, b in links],
    }


@pytest.mark.parametrize("shape", grammar()["shapes"], ids=lambda s: s["shape"])
def test_every_shape_has_an_answer_and_reads_its_own_example(shape: dict[str, Any]) -> None:
    assert shape["shape"] in ANSWERS
    assert parse(shape["example"])[0] == shape["shape"]


@pytest.mark.parametrize(
    ("question", "shape", "subject"),
    [
        ("How does checkout work?", "how", "checkout"),
        ("What happens when an order is placed?", "how", "order is placed"),
        ("What breaks if Postgres goes down?", "breaks", "postgres"),
        ("What breaks if I change src/cart?", "breaks", "src/cart"),
        ("what does the frontend use", "needs", "frontend"),
        ("Where does a new payment provider go?", "go", "payment provider"),
    ],
)
def test_questions_are_read_by_shape(question: str, shape: str, subject: str) -> None:
    got = parse(question)
    assert (got[0], got[1].lower()) == (shape, subject)


def test_what_uses_a_part_counts_links_on_what_is_inside_it(shop: dict[str, Any]) -> None:
    """No link in this map ends on checkout itself: they all end on its main.go."""
    checkout = "shop/services/checkout"
    assert not [r for r in shop["relationships"] if r["to"] == checkout and r["kind"] == "calls"]
    got = answer(shop, "What uses checkout?")
    assert got.entity == checkout and _lines(got, "Used by")
    # Its own parts use each other, which is not a use of it.
    assert not [i for i in _lines(got, "Used by") if str(i).startswith(checkout)]


def test_tests_and_generators_are_not_users() -> None:
    doc = _doc(
        [(i, "module", None) for i in ("a", "b", "t", "g")],
        [("b", "calls", "a"), ("t", "verifies", "a"), ("g", "generates", "a")],
    )
    got = answer(doc, "What uses a?")
    assert _lines(got, "Used by") == ["b"]
    assert _lines(got, "Tested by") == ["t"]
    assert _lines(got, "Made or told by") == ["g"]


def test_an_unused_part_says_so_and_names_what_holds_it() -> None:
    doc = _doc(
        [("pkg", "package", None), ("pkg/one", "module", "pkg"), ("app", "module", None)],
        [("app", "calls", "pkg")],
    )
    got = answer(doc, "What uses one?")
    assert got.found and got.then[0] == "Nothing in the atlas uses it."
    assert _lines(got, "Used by, for pkg") == ["app"]


def test_how_a_part_works_is_the_flow_through_it(shop: dict[str, Any]) -> None:
    got = answer(shop, "How does checkout work?")
    flow = next(f for f in shop["flows"] if f["id"] == got.flow)
    assert flow["name"] == "An order is placed"
    steps = next(s for s in got.sections if s.title.startswith("In '"))
    assert [x.step for x in steps.lines] == list(range(4, 17))
    # A question about something that happens gives the whole flow.
    told = answer(shop, "What happens when an order is placed?")
    assert told.flow == got.flow and told.sections[0].total == len(flow["steps"])


def test_an_outage_and_a_change_reach_different_things(shop: dict[str, Any]) -> None:
    down = answer(shop, "What breaks if checkout goes down?")
    titles = [s.title for s in down.sections]
    assert "Hit first" in titles and "Flows that stop" in titles and "Tests to run" not in titles
    change = answer(shop, "What breaks if I change checkout?")
    titles = [s.title for s in change.sections]
    assert "Look at first" in titles and "Tests to run" in titles
    assert "not tested" in (down.checked or "") and "not tested" in (change.checked or "")


def test_a_break_travels_along_callers_but_not_through_frames() -> None:
    doc = _doc(
        [
            ("sys", "system", None), ("db", "datastore", "sys"), ("api", "service", "sys"),
            ("web", "service", "sys"), ("ops", "service", "sys"), ("zone", "cluster", "sys"),
            ("zone/idle", "service", "zone"),
        ],
        [("api", "reads", "db"), ("web", "calls", "api"), ("ops", "calls", "sys"),
         ("zone", "calls", "api")],
    )  # fmt: skip
    got = answer(doc, "What breaks if db goes down?")
    assert _lines(got, "Hit first") == ["api"]
    assert _lines(got, "Further out") == ["web"]


def test_a_reader_goes_quiet_when_the_only_writer_is_lost() -> None:
    entities = [("w", "service", None), ("w2", "service", None), ("q", "queue", None),
                ("r", "service", None)]  # fmt: skip
    links = [("w", "writes", "q"), ("r", "consumes", "q")]
    assert Graph(_doc(entities, links)).starved("w") == [("r", "q")]
    assert Graph(_doc(entities, [*links, ("w2", "writes", "q")])).starved("w") == []


@pytest.mark.parametrize(
    ("question", "lost"),
    [("What breaks if a goes down?", True), ("What breaks if I change a?", False),
     ("What does a break?", None)],
)  # fmt: skip
def test_down_and_changed_are_told_apart(question: str, lost: bool | None) -> None:
    assert loses(question, "a") is lost


def test_where_a_new_thing_goes_without_a_home_is_a_guess(shop: dict[str, Any]) -> None:
    got = answer(shop, "Where does a new payment provider go?")
    assert got.path == "src/payment" and "guess" in (got.checked or "")
    assert any(s.title == "Flows to extend" for s in got.sections)
    assert not answer(shop, "Where does a new spaceship go?").found


def test_parts_are_found_by_path_folder_and_kind(shop: dict[str, Any]) -> None:
    assert match(shop, "src/checkout/main.go").id == "shop/services/checkout/main"
    # A file the map does not name is in the deepest part that covers it.
    assert match(shop, "src/checkout/nope.go").id == "shop/services/checkout"
    # The folder is called postgresql; the part is called astronomy-db.
    assert match(shop, "postgresql").id == match(shop, "src/postgresql").id
    several = answer(shop, "What breaks if the database goes down?")
    assert not several.found and len(several.sections[0].lines) == 3
    assert "astronomy-db" in several.text()


def test_long_lists_are_cut_and_all_shows_them(capsys: pytest.CaptureFixture[str]) -> None:
    ask = ["ask", str(OTEL), "What breaks if postgres goes down?"]
    assert main(ask) == 0
    assert "more" in capsys.readouterr().out
    assert main([*ask, "--all"]) == 0
    assert "more" not in capsys.readouterr().out


def test_where_to_start_is_a_flow_the_ways_in_and_what_is_leaned_on(shop: dict[str, Any]) -> None:
    got = answer(shop, "Where do I start?")
    assert got.flow and "An order is placed" in got.then[0] and "tour" in got.then[1]
    assert [s.title for s in got.sections] == ["Ways in", "Most leaned on"]


def test_what_is_untested_leaves_out_tests_and_generated_code() -> None:
    kinds = {i: "module" for i in ("pkg/a", "pkg/b", "gen", "lone", "busy", "t")}
    doc = _doc(
        [
            ("pkg", "package", None),
            *((i, k, "pkg" if "/" in i else None) for i, k in kinds.items()),
        ],
        [("t", "verifies", "pkg/a"), ("busy", "generates", "gen"), ("lone", "calls", "busy")],
    )
    got = answer(doc, "What is untested?")
    assert _lines(got, "No test on the map, the most used first") == ["busy", "lone", "pkg/b"]
    # A map without a single test link knows nothing, rather than that nothing is tested.
    doc["relationships"] = []
    assert not answer(doc, "What is untested?").found


def test_sensitive_data_is_listed_by_what_it_is(shop: dict[str, Any]) -> None:
    got = answer(shop, "Where is sensitive data?")
    assert [s.title for s in got.sections][:2] == ["Payments", "Personal data"]
    core = ROOT / "src" / "codeatlas" / "packs" / "core" / "tags.json"
    tags = json.loads(core.read_text(encoding="utf-8"))["tags"]
    family = sorted((t["rank"], name) for name, t in tags.items() if t["family"] == "sensitivity")
    assert list(grammar()["sensitive"]) == [name for _, name in family]
