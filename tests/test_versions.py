"""Format versions: 0.1 files still read, and the validator says which format an atlas needs."""

from __future__ import annotations

import json

import pytest

from codeatlas import ATLAS_VERSION
from codeatlas.model import Atlas
from codeatlas.schema_export import DOCUMENTS, build_schema, default_path, fields_path
from codeatlas.schema_fields import FormatRuleBroken, schema_fields, update_record
from codeatlas.validate import validate
from codeatlas.validate.versions import FEATURES, RELEASES, needed, readable, uses

from .conftest import EXAMPLES, REPO

BASE = EXAMPLES / "invalid" / "valid-base.atlas.json"
TINY = EXAMPLES / "tiny" / "tiny.atlas.json"


def _base(**changes: object) -> dict:
    return {**json.loads(BASE.read_text(encoding="utf-8")), **changes}


def test_the_current_version_is_the_newest_release() -> None:
    assert ATLAS_VERSION == list(RELEASES)[-1]
    assert default_path(REPO).parent.name == "v" + ATLAS_VERSION.rsplit(".", 1)[0]


def test_the_old_schema_stays_for_files_that_point_at_it() -> None:
    old = REPO / "schema" / "atlas" / "v0.1" / "atlas.schema.json"
    assert json.loads(old.read_text(encoding="utf-8"))["$id"].endswith("/v0.1/atlas.schema.json")


@pytest.mark.parametrize(
    ("version", "ok"),
    [
        ("0.1.0", True), ("0.1.9", True), ("0.2.0", True), ("0.2.99", True),
        ("0.3.0", False), ("1.0.0", False),
    ],  # fmt: skip
)
def test_readable_versions(version: str, ok: bool) -> None:
    assert readable(version) is ok


def test_a_plain_01_atlas_is_clean(registry) -> None:
    report = validate(_base(atlas_version="0.1.0"), registry=registry)
    assert report.diagnostics == []


def _later_patch(**changes: object) -> dict:
    """A file from a release that knows more: a field, a nested one and a kind we do not."""
    doc = _base(atlas_version="0.2.99", **changes)
    doc["mood"] = "calm"
    doc["entities"][1]["weather"] = {"now": "rain"}
    doc["flows"][0]["steps"][0]["mood"] = "calm"
    return doc


def test_a_later_patch_is_read_and_says_what_was_left_out(registry) -> None:
    report = validate(_later_patch(), registry=registry)
    (w104,) = report.warnings
    assert report.ok and w104.code == "W104" and "0.2.99" in w104.message
    for left_out in ("`mood` (Atlas, 1 time)", "`weather` (Entity", "`mood` (Step, 1 time)"):
        assert left_out in w104.message
    atlas = Atlas.model_validate(_later_patch())
    assert "weather" not in atlas.model_dump_json() and sum(atlas.left_out.values()) == 3


def test_a_word_newer_than_this_release_is_a_warning_in_a_later_patch(registry) -> None:
    doc = _base()
    doc["entities"][1]["kind"] = "hologram"
    assert validate(doc, registry=registry).codes() == {"E301"}
    report = validate({**doc, "atlas_version": "0.2.99"}, registry=registry)
    assert report.ok and {d.code for d in report.warnings} == {"W104"}


def test_the_same_field_in_a_format_this_release_knows_is_a_typo(registry) -> None:
    doc = {**_later_patch(), "atlas_version": ATLAS_VERSION}
    assert validate(doc, registry=registry).codes() == {"E100"}
    # One later file read in between must not make the next one lenient.
    Atlas.model_validate(_later_patch())
    assert validate(doc, registry=registry).codes() == {"E100"}


@pytest.mark.parametrize("name", sorted(DOCUMENTS))
def test_every_field_is_recorded_under_the_version_that_added_it(name: str) -> None:
    record = json.loads(fields_path(REPO, name).read_text(encoding="utf-8"))
    recorded = [fact for entry in record.values() for fact in entry["adds"]]
    assert set(recorded) == schema_fields(build_schema(name))
    assert len(recorded) == len(set(recorded))
    if name == "atlas":
        # What a patch added has a finder, so W102 can tell a file that declares too little.
        assert set(list(record)[1:]) <= {f.since for f in FEATURES}


BEFORE = {"0.2.0": {"opened_at": "1.0", "adds": ["Step.at", "Step.at!", "Step.kind=walk"]}}


def test_a_new_optional_field_opens_a_patch_and_joins_it_until_it_ships() -> None:
    fields = set(BEFORE["0.2.0"]["adds"])
    first = update_record(BEFORE, fields | {"Step.mood"}, "0.2.1", package="1.0.1")
    assert first["0.2.1"] == {"opened_at": "1.0.1", "adds": ["Step.mood"]}
    more = fields | {"Step.mood", "Weather.now", "Weather.now!"}
    second = update_record(first, more, "0.2.1", package="1.0.1")
    assert second["0.2.1"]["adds"] == ["Step.mood", "Weather.now", "Weather.now!"]
    # Released: the same version cannot grow any more, and nothing changes without a change.
    assert update_record(second, more, "0.2.1", package="1.1") == second
    with pytest.raises(FormatRuleBroken, match=r"Step\.hat.*0\.2\.2"):
        update_record(second, more | {"Step.hat"}, "0.2.1", package="1.1")


@pytest.mark.parametrize(
    "fields",
    [
        {"Step.at!", "Step.kind=walk"},
        {"Step.at", "Step.at!", "Step.kind=walk", "Step.why", "Step.why!"},
        {"Step.at", "Step.at!", "Step.kind=walk", "Step.kind=run"},
        {"Step.at", "Step.kind=walk"},
    ],
    ids=["field gone", "now required", "new value in a closed list", "no longer required"],
)
def test_what_a_reader_cannot_leave_out_needs_a_minor(fields: set[str]) -> None:
    with pytest.raises(FormatRuleBroken, match=r"0\.3\.0"):
        update_record(BEFORE, fields, "0.2.1", package="1.0.1")


def test_a_newer_format_is_refused(registry) -> None:
    assert validate(_base(atlas_version="0.3.0"), registry=registry).codes() == {"E101"}


def test_tiny_needs_02_for_every_feature_but_the_tags_and_runtime_hints() -> None:
    atlas = Atlas.model_validate(json.loads(TINY.read_text(encoding="utf-8")))
    assert needed(atlas) == "0.2.0"
    found = {feature.name for feature, _ in uses(atlas)}
    # Tiny carries no runtime hints: the live tests add them where they need them.
    unused = {
        "tags minor-entry and standalone",
        "group kind stack",
        "entity runtime hints",
        "constraint exceptions, evidence and notes",
        "metric definition better, kind, source and formula",
        # Tiny's stop and edit beats are in its guides, not its stories.
        "story stop and edit beats",
        # Newer than the format tiny declares.
        "step asks and gives",
    }
    assert found == {f.name for f in FEATURES} - unused


def test_runtime_hints_are_a_02_feature(registry) -> None:
    doc = _base(atlas_version="0.1.0")
    doc["entities"][1]["runtime"] = {"service": "todo-server", "routes": ["GET /todos"]}
    (w102,) = [d for d in validate(doc, registry=registry).diagnostics if d.code == "W102"]
    assert "entity runtime hints (/entities/1/runtime)" in w102.message


def test_declaring_01_with_02_features_warns_with_the_first_use(registry) -> None:
    doc = json.loads(TINY.read_text(encoding="utf-8"))
    doc["atlas_version"] = "0.1.0"
    report = validate(doc, registry=registry)
    (w102,) = [d for d in report.diagnostics if d.code == "W102"]
    assert report.ok and "I101" not in report.codes()
    assert "stories (/stories)" in w102.message and "0.2.0" in (w102.hint or "")


def test_i101_says_there_is_nothing_to_do(registry) -> None:
    doc = json.loads(TINY.read_text(encoding="utf-8"))
    (i101,) = [d for d in validate(doc, registry=registry).diagnostics if d.code == "I101"]
    assert i101.message.startswith("Nothing to do") and "stories" in i101.message
    assert "Keep atlas_version at 0.2.0 or later" in (i101.hint or "")


def test_explode_by_is_accepted_but_deprecated(registry) -> None:
    report = validate(_base(layout={"explode": {"by": "layer"}}), registry=registry)
    assert report.ok and report.codes() == {"W103"}


def test_team_knowledge_is_a_02_feature(registry) -> None:
    doc = _base(
        atlas_version="0.1.0",
        teams=[{"id": "core", "name": "Core"}],
        sources=[{"id": "src", "kind": "dir", "commands": [{"does": "test", "cmd": "make test"}]}],
    )
    doc["entities"] = [{**e, "owners": [{"team": "core", "share": 1, "origin": "codeowners"}]}
                       for e in doc["entities"]]  # fmt: skip
    (w102,) = [d for d in validate(doc, registry=registry).diagnostics if d.code == "W102"]
    for name in ("teams and owner rules", "entity owners", "source commands and needs"):
        assert name in w102.message


def test_metric_definition_extras_are_a_02_feature(registry) -> None:
    doc = _base(atlas_version="0.1.0", metric_defs={"loc": {"label": "Lines", "better": "low"}})
    (w102,) = [d for d in validate(doc, registry=registry).diagnostics if d.code == "W102"]
    assert "metric definition better, kind, source and formula (/metric_defs/loc/better)" in (
        w102.message
    )
