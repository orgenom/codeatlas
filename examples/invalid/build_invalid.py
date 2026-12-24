"""Writes one small atlas per diagnostic code.

Each file is named ``<CODE>-<what>.atlas.json`` and must produce exactly that
code. The test suite runs over this folder with the source and child-atlas
checks on, which the E5xx and E6xx files need:

    codeatlas validate examples/invalid/E502-lines-past-end.atlas.json \
        --check-sources --root src=examples/invalid/project --follow

Run from the repository root:

    python examples/invalid/build_invalid.py
"""

from __future__ import annotations

import copy
import json
from collections.abc import Callable
from pathlib import Path

HERE = Path(__file__).parent
#: The one source file every fixture cites, so the source checks have something to read.
PROJECT = {"a.py": '"""The file the invalid examples cite."""\n\nVALUE = 1\n'}
#: Files that are not JSON documents, written as they are.
RAW: dict[str, str] = {"E001-not-json": '{"atlas_version": "0.2.0", "meta": \n'}
REF = {"source": "src", "path": "a.py"}
WHY = {"aspect": "why", "text": "Because the example needs one.", "evidence": [REF]}


def entity(ident: str, **extra: object) -> dict:
    return {
        "id": ident,
        "kind": "module",
        "name": ident.upper(),
        "summary": f"The {ident} module.",
        "notes": [copy.deepcopy(WHY)],
        "source": [dict(REF)],
        **extra,
    }


def base() -> dict:
    """A small atlas with no errors and no warnings."""
    return {
        "atlas_version": "0.2.0",
        "meta": {"title": "fixture"},
        "sources": [{"id": "src", "kind": "dir"}],
        "entities": [
            entity("root", kind="repository"),
            entity("a", parent="root", tags=["entry-point"]),
            entity("b", parent="root"),
        ],
        "relationships": [
            {"id": "a-b", "kind": "depends_on", "from": "a", "to": "b", "evidence": [dict(REF)]}
        ],
        "groups": [{"id": "g", "kind": "layer", "name": "G", "members": ["a"]}],
        "flows": [
            {
                "id": "f",
                "name": "F",
                "trigger": "Something happens.",
                "steps": [
                    {"at": "a", "caption": "It starts."},
                    {"at": "b", "via": "a-b", "caption": "It ends."},
                ],
            }
        ],
    }


Mutation = Callable[[dict], None]
CASES: dict[str, Mutation] = {}


def case(name: str) -> Callable[[Mutation], Mutation]:
    def register(fn: Mutation) -> Mutation:
        CASES[name] = fn
        return fn

    return register


def setv(path: str, value: object) -> Mutation:
    def apply(doc: dict) -> None:
        *parents, last = path.split("/")
        node = doc
        for part in parents:
            node = node[int(part)] if part.isdigit() else node[part]
        if isinstance(node, list):
            node[int(last)] = value
        else:
            node[last] = value

    return apply


# -- structure ----------------------------------------------------------------------
CASES["E100-misspelt-field"] = setv("entities/1/nmae", "typo")
CASES["E100-bad-id"] = setv("entities/1/id", "Not A Slug")
CASES["E101-wrong-version"] = setv("atlas_version", "9.0.0")

# -- references ---------------------------------------------------------------------
CASES["E202-unknown-parent"] = setv("entities/1/parent", "nowhere")
CASES["E203-parent-cycle"] = setv("entities/0/parent", "a")
CASES["E205-unknown-group-member"] = setv("groups/0/members", ["nowhere"])
CASES["E206-unknown-group-parent"] = setv("groups/0/parent", "nowhere")
CASES["E207-undeclared-source"] = setv(
    "entities/1/source", [{"source": "elsewhere", "path": "a.py"}]
)
CASES["E208-unknown-step-entity"] = setv("flows/0/steps/0/at", "nowhere")
CASES["E209-unknown-step-relationship"] = setv("flows/0/steps/1/via", "nowhere")
CASES["E211-lines-on-a-glob"] = setv(
    "entities/1/source", [{"source": "src", "path": "*.py", "lines": [1, 2]}]
)
CASES["E212-unknown-near"] = setv("entities/1/layout", {"near": ["nowhere"]})
CASES["E213-unknown-match-group"] = setv(
    "styles", [{"match": {"group": "nowhere"}, "visual": {"params": {"opacity": 0.5}}}]
)


@case("E201-duplicate-id")
def _(doc: dict) -> None:
    doc["entities"].append(entity("a", parent="root"))


@case("E204-unknown-relationship-end")
def _(doc: dict) -> None:
    doc["relationships"].append(
        {"kind": "depends_on", "from": "a", "to": "nowhere", "evidence": [dict(REF)]}
    )


@case("W301-pack-not-loaded")
def _(doc: dict) -> None:
    doc["extensions"] = [{"pack": "unreal"}]
    doc["entities"][1]["kind"] = "unreal:blueprint"


@case("E210-step-relationship-elsewhere")
def _(doc: dict) -> None:
    doc["entities"].append(entity("c", parent="root"))
    doc["flows"][0]["steps"][1]["at"] = "c"


# -- vocabulary ---------------------------------------------------------------------
CASES["E301-unknown-kind"] = setv("entities/1/kind", "modul")
CASES["E301-unknown-aspect"] = setv("entities/1/notes/0/aspect", "because")
CASES["E302-unknown-shape"] = setv("entities/1/visual", {"shape": "pyramid"})
CASES["E303-unknown-param"] = setv("entities/1/visual", {"params": {"hieght": 2}})
CASES["E304-wrong-param-type"] = setv("entities/1/visual", {"params": {"height": "tall"}})
CASES["E305-param-out-of-range"] = setv("entities/1/visual", {"params": {"height": 9000}})
CASES["E306-binding-not-allowed"] = setv(
    "entities/1/visual", {"params": {"surface": {"bind": "metrics.loc"}}}
)
CASES["E306-binding-bad-path"] = setv(
    "entities/1/visual", {"params": {"height": {"bind": "summary"}}}
)
CASES["E307-bad-colour"] = setv("entities/1/visual", {"params": {"color": "bluish"}})
CASES["E308-wrong-shape-category"] = setv("entities/1/visual", {"shape": "pipe"})
CASES["W304-param-ignored-by-shape"] = setv(
    "entities/1/visual", {"shape": "pebble", "params": {"height": 2}}
)


@case("W305-binding-without-data")
def _(doc: dict) -> None:
    doc["metric_defs"] = {"loc": {"label": "Lines"}}
    doc["styles"] = [
        {
            "match": {"kind": "module"},
            "visual": {"params": {"height": {"bind": "metrics.loc", "range": [1, 3]}}},
        }
    ]


# -- lint ---------------------------------------------------------------------------
CASES["W401-text-over-budget"] = setv("entities/1/summary", "Far too long. " * 20)
CASES["W402-missing-summary"] = setv("entities/1/summary", None)
CASES["W403-no-notes"] = setv("entities/1/notes", [])
CASES["W405-no-source"] = setv("entities/1/source", [])
CASES["W409-entry-point-without-flow"] = setv("entities/0/tags", ["entry-point"])
CASES["W414-flows-without-entry-point"] = setv("entities/1/tags", [])
CASES["W410-metric-without-definition"] = setv("entities/1/metrics", {"loc": 10})
CASES["W411-empty-group"] = setv("groups/0/members", [])
CASES["I401-note-without-evidence"] = setv("entities/1/notes/0/evidence", [])
CASES["I402-relationship-without-evidence"] = setv("relationships/0/evidence", [])


@case("W407-too-many-children")
def _(doc: dict) -> None:
    doc["entities"] += [entity(f"m{i}", parent="root", tags=["standalone"]) for i in range(12)]


@case("W408-orphan")
def _(doc: dict) -> None:
    doc["entities"].append(entity("lonely"))


@case("W413-flow-starts-elsewhere")
def _(doc: dict) -> None:
    doc["entities"][1]["tags"] = []
    doc["entities"][2]["tags"] = ["entry-point"]


@case("W412-self-loop")
def _(doc: dict) -> None:
    doc["relationships"].append(
        {"kind": "depends_on", "from": "a", "to": "a", "evidence": [dict(REF)]}
    )


LIFECYCLE = {
    "of": "a job",
    "states": [{"id": "new", "name": "New", "initial": True}, {"id": "done", "name": "Done"}],
    "transitions": [{"from": "new", "to": "done", "trigger": "It finishes."}],
}


@case("E216-unknown-fork-flow")
def _(doc: dict) -> None:
    doc["flows"][0]["forks"] = {"flow": "nowhere", "after": 1, "when": "Sometimes."}


@case("E217-unknown-transition-state")
def _(doc: dict) -> None:
    doc["entities"][1]["lifecycle"] = copy.deepcopy(LIFECYCLE)
    doc["entities"][1]["lifecycle"]["transitions"][0]["to"] = "gone"


@case("E218-unknown-step-state")
def _(doc: dict) -> None:
    doc["entities"][1]["lifecycle"] = copy.deepcopy(LIFECYCLE)
    doc["flows"][0]["steps"][0]["state"] = {"to": "gone"}


@case("E219-unknown-constraint-group")
def _(doc: dict) -> None:
    doc["constraints"] = [
        {
            "id": "c",
            "text": "No.",
            "forbid_from": {"group": "nowhere"},
            "forbid_to": {"kind": "module"},
        }
    ]


@case("W420-unlinked-entity")
def _(doc: dict) -> None:
    doc["entities"].append(entity("loose", parent="root"))


@case("W421-minor-entry-without-when")
def _(doc: dict) -> None:
    doc["entities"][2]["tags"] = ["minor-entry"]


# -- stories: flows composed end to end ---------------------------------------------------


def _more_flows(doc: dict, count: int) -> None:
    for i in range(count):
        doc["flows"].append({**copy.deepcopy(doc["flows"][0]), "id": f"f{i + 2}"})


def _story(*beats: dict) -> dict:
    return {"id": "s", "name": "A person does it all", "actor": "a person", "beats": list(beats)}


def _play(flow: str) -> dict:
    return {"kind": "flow", "flow": flow}


def _two_flow_story(doc: dict, *extra: dict) -> None:
    _more_flows(doc, 1)
    doc["stories"] = [_story(_play("f"), _play("f2"), *extra)]


@case("E214-unknown-story-flow")
def _(doc: dict) -> None:
    _two_flow_story(doc, _play("nope"))


@case("E215-unknown-moment-entity")
def _(doc: dict) -> None:
    _two_flow_story(doc, {"kind": "moment", "caption": "They wait.", "at": "nope"})


@case("W415-thin-story")
def _(doc: dict) -> None:
    doc["stories"] = [
        _story(_play("f"), {"kind": "repeat", "label": "again", "beats": [_play("f")]})
    ]


@case("W416-empty-choice")
def _(doc: dict) -> None:
    _two_flow_story(doc, {"kind": "choice", "branches": [{"when": "yes"}, {"when": "no"}]})


@case("I403-flows-without-story")
def _(doc: dict) -> None:
    _more_flows(doc, 2)


# -- sources and child atlases (checked with --check-sources and --follow) -----------------
CASES["E501-missing-path"] = setv("entities/2/source", [{"source": "src", "path": "gone.py"}])
CASES["E502-lines-past-end"] = setv(
    "entities/2/source", [{"source": "src", "path": "a.py", "lines": [2, 40]}]
)
CASES["E601-missing-child-atlas"] = setv("entities/2/child_atlas", {"href": "gone.atlas.json"})


@case("W501-source-without-root")
def _(doc: dict) -> None:
    doc["sources"].append({"id": "elsewhere", "kind": "dir"})


# -- format versions ----------------------------------------------------------------------


@case("I101-needs-newer-format")
def _(doc: dict) -> None:
    doc["flows"][0]["steps"][1]["carries"] = "a job"


@case("W102-declares-older-format")
def _(doc: dict) -> None:
    doc["atlas_version"] = "0.1.0"
    doc["flows"][0]["steps"][1]["carries"] = "a job"


@case("W104-from-a-later-patch")
def _(doc: dict) -> None:
    doc["atlas_version"] = "0.2.99"
    doc["entities"][1]["mood"] = "calm"


CASES["W103-deprecated-explode-by"] = setv("layout", {"explode": {"by": "layer"}})


# -- teams: ownership, run commands -------------------------------------------------------


def _team(doc: dict) -> None:
    doc["teams"] = [{"id": "core", "name": "Core"}]
    for e in doc["entities"]:
        e["owners"] = [{"team": "core", "share": 1, "origin": "codeowners"}]


@case("E220-unknown-owner-team")
def _(doc: dict) -> None:
    _team(doc)
    doc["entities"][1]["owners"] = [{"team": "nobody-knows", "share": 1, "origin": "team-file"}]


@case("E221-unknown-owner-rule-entity")
def _(doc: dict) -> None:
    _team(doc)
    doc["owner_rules"] = [{"origin": "team-file", "entity": "missing", "teams": ["core"]}]


@case("W430-source-without-commands")
def _(doc: dict) -> None:
    _team(doc)


@case("I404-unowned-entities")
def _(doc: dict) -> None:
    _team(doc)
    doc["entities"][2]["owners"] = []


# -- team knowledge: homes, terms, lenses, guides, decisions ------------------------------


def _home(**extra: object) -> dict:
    return {
        "id": "icon", "for": "icon", "where": "icons/", "name": "icon_{name}.svg",
        "source": "src", "status": "agreed", **extra,
    }  # fmt: skip


@case("E222-unknown-home-entity")
def _(doc: dict) -> None:
    doc["homes"] = [_home(entity="nowhere")]


@case("E222-unknown-term-map")
def _(doc: dict) -> None:
    doc["terms"] = [{"term": "Basket", "means": "What is not paid yet.", "maps": ["nowhere"]}]


@case("E222-unknown-lens-start")
def _(doc: dict) -> None:
    doc["lenses"] = [{"id": "mine", "name": "Mine", "from": "designer", "start": "nowhere"}]


@case("E222-unknown-guide-beat")
def _(doc: dict) -> None:
    doc["guides"] = [
        {"id": "g", "kind": "recipe", "name": "G", "beats": [
            {"kind": "edit", "caption": "Add it here.", "home": "nowhere"},
        ]},
    ]  # fmt: skip


@case("E222-unknown-decision-target")
def _(doc: dict) -> None:
    doc["decisions"] = [{"id": "d1", "title": "Use SQLite", "affects": ["nowhere"]}]


@case("W431-home-with-outliers")
def _(doc: dict) -> None:
    health = {
        "files": 3,
        "follow": 2,
        "outliers": ["icons/trash.svg"],
        "why": {"icons/trash.svg": "name"},
    }
    doc["homes"] = [_home(health=health)]


@case("I405-proposals-waiting")
def _(doc: dict) -> None:
    doc["homes"] = [_home(status="proposed")]


@case("I406-decision-affects-nothing")
def _(doc: dict) -> None:
    doc["decisions"] = [{"id": "d1", "title": "Use SQLite", "status": "accepted"}]


# -- the words behind the look: triggers and roles --------------------------------------


@case("W482-unknown-trigger")
def _(doc: dict) -> None:
    doc["entities"][1]["attrs"] = {"trigger": "cronjob"}
    doc["entities"][1]["tags"].append("role:gateway")
    doc["entities"][2]["tags"] = ["role:none"]
    doc["flows"][0]["steps"][1]["why"] = "A calls B."


@case("W483-unknown-role")
def _(doc: dict) -> None:
    doc["entities"][1]["tags"].append("role:adapter")
    doc["entities"][2]["tags"] = ["role:none"]


if __name__ == "__main__":
    for old in HERE.glob("*.atlas.json"):
        old.write_text("")  # truncated first, so a removed case cannot linger unnoticed
    (HERE / "valid-base.atlas.json").write_text(json.dumps(base(), indent=2) + "\n")
    for name, text in PROJECT.items():
        (HERE / "project").mkdir(exist_ok=True)
        (HERE / "project" / name).write_text(text)
    for name, text in RAW.items():
        (HERE / f"{name}.atlas.json").write_text(text)
    for name, mutate in CASES.items():
        doc = base()
        mutate(doc)
        (HERE / f"{name}.atlas.json").write_text(json.dumps(doc, indent=2) + "\n")
    stale = [p.name for p in HERE.glob("*.atlas.json") if p.stat().st_size == 0]
    print(
        f"wrote {len(CASES) + len(RAW) + 1} fixtures"
        + (f"; stale and empty: {stale}" if stale else "")
    )
