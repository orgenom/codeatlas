"""The committed JSON Schema matches the models, and the models behave."""

from __future__ import annotations

import pytest
from pydantic import ValidationError

from codeatlas.model import Atlas
from codeatlas.schema_export import default_path, render_schema

from .conftest import REPO

MINIMAL = {
    "atlas_version": "0.1.0",
    "meta": {"title": "t"},
    "entities": [{"id": "a", "kind": "module", "name": "A"}],
}


def test_committed_schema_is_current() -> None:
    assert default_path(REPO).read_text() == render_schema(), "Run: codeatlas schema export"


def test_schema_with_no_action_exports(monkeypatch: pytest.MonkeyPatch, capsys) -> None:
    from codeatlas.cli import main

    monkeypatch.chdir(REPO)
    assert main(["schema", "--check"]) == 0
    assert "up to date" in capsys.readouterr().out


def test_smallest_atlas_is_valid() -> None:
    atlas = Atlas.model_validate(MINIMAL)
    assert atlas.entities[0].origin == "authored"


def test_x_keys_are_allowed_anywhere() -> None:
    doc = {**MINIMAL, "x-tool": {"anything": 1}, "meta": {"title": "t", "x-note": "ok"}}
    assert Atlas.model_validate(doc)


def test_unknown_keys_are_rejected() -> None:
    with pytest.raises(ValidationError, match="unknown field"):
        Atlas.model_validate({**MINIMAL, "colour": "red"})


def test_round_trip_keeps_aliases() -> None:
    doc = {**MINIMAL, "relationships": [{"kind": "calls", "from": "a", "to": "a"}]}
    dumped = Atlas.model_validate(doc).model_dump(by_alias=True, exclude_defaults=True)
    assert dumped["relationships"][0]["from"] == "a"


def test_story_beats_nest_and_are_told_apart_by_kind() -> None:
    from codeatlas.model import ChoiceBeat, FlowBeat, RepeatBeat
    from codeatlas.model.story import walk

    story = {
        "id": "s",
        "name": "S",
        "actor": "a person",
        "beats": [
            {"kind": "flow", "flow": "f"},
            {
                "kind": "repeat",
                "label": "per game",
                "beats": [
                    {"kind": "moment", "caption": "They play."},
                    {
                        "kind": "choice",
                        "branches": [
                            {"when": "won", "beats": [{"kind": "flow", "flow": "g"}]},
                            {"when": "lost"},
                        ],
                    },
                ],
            },
        ],
    }
    atlas = Atlas.model_validate({**MINIMAL, "stories": [story]})
    beats = atlas.stories[0].beats
    assert isinstance(beats[0], FlowBeat) and isinstance(beats[1], RepeatBeat)
    assert isinstance(beats[1].beats[1], ChoiceBeat)
    pointers = [p for p, _ in walk(beats, "/stories/0/beats")]
    assert "/stories/0/beats/1/beats/1/branches/0/beats/0" in pointers


@pytest.mark.parametrize(
    "beat",
    [
        {"kind": "leap", "flow": "f"},
        {"kind": "moment"},
        {"kind": "repeat", "label": "x", "beats": []},
        {"kind": "choice", "branches": [{"when": "only one"}]},
        {"kind": "together", "tracks": [{"beats": [{"kind": "flow", "flow": "f"}]}]},
    ],
)
def test_malformed_beats_are_rejected(beat: dict) -> None:
    story = {"id": "s", "name": "S", "actor": "a", "beats": [beat]}
    with pytest.raises(ValidationError):
        Atlas.model_validate({**MINIMAL, "stories": [story]})


def test_a_partial_entry_with_an_unknown_id_says_no_entry_has_it() -> None:
    from codeatlas.validate import validate

    doc = {**MINIMAL, "entities": [*MINIMAL["entities"], {"id": "b", "tags": ["x"]}]}
    found = validate(doc).diagnostics
    assert [(d.code, d.path) for d in found] == [("E100", "/entities/1")]
    assert "No entity with id 'b'" in found[0].message and "kind, name" in found[0].message


def test_an_actor_needs_no_source_and_a_module_does() -> None:
    from codeatlas.validate import validate

    doc = {**MINIMAL, "atlas_version": "0.2.0", "entities": [
        {"id": "a", "kind": "module", "name": "A", "summary": "s"},
        {"id": "b", "kind": "actor", "name": "B", "summary": "s"},
    ]}  # fmt: skip
    w405 = [d.path for d in validate(doc).diagnostics if d.code == "W405"]
    assert w405 == ["/entities/0"]


def test_a_constraint_exception_names_a_relationship_that_exists() -> None:
    import json

    from codeatlas.validate import validate

    from .conftest import EXAMPLES

    doc = json.loads((EXAMPLES / "invalid" / "valid-base.atlas.json").read_text())
    ref = {"source": "src", "path": "a.py", "lines": [1, 1]}
    doc["constraints"] = [{
        "id": "c", "text": "No.", "forbid_from": {"entity": "a"}, "forbid_to": {"entity": "b"},
        "except": [{"relationship": "a-b", "why": "Allowed.", "evidence": [ref]},
                   {"relationship": "nope", "why": "Typo."}],
        "evidence": [ref],
        "notes": [{"aspect": "rule", "text": "Written down.", "evidence": [ref]}],
    }]  # fmt: skip
    found = [(d.code, d.path) for d in validate(doc).diagnostics if d.severity == "error"]
    assert found == [("E219", "/constraints/0/except/1/relationship")]
    with pytest.raises(ValidationError, match="at least one of relationship"):
        Atlas.model_validate({**doc, "constraints": [{**doc["constraints"][0],
                                                       "except": [{"why": "x"}]}]})  # fmt: skip
