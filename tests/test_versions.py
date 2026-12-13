"""Format versions: 0.1 files still read, and the validator says which format an atlas needs."""

from __future__ import annotations

import json

import pytest

from codeatlas import ATLAS_VERSION
from codeatlas.model import Atlas
from codeatlas.schema_export import default_path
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
    [("0.1.0", True), ("0.1.9", True), ("0.2.0", True), ("0.3.0", False), ("1.0.0", False)],
)
def test_readable_versions(version: str, ok: bool) -> None:
    assert readable(version) is ok


def test_a_plain_01_atlas_is_clean(registry) -> None:
    report = validate(_base(atlas_version="0.1.0"), registry=registry)
    assert report.diagnostics == []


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
