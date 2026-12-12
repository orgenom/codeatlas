"""The shipped example is valid, complete and fully covered."""

from __future__ import annotations

import json

from codeatlas.coverage import measure
from codeatlas.model import Atlas
from codeatlas.validate import Options, validate_file

from .conftest import EXAMPLES

TINY = EXAMPLES / "tiny" / "tiny.atlas.json"
PROJECT = EXAMPLES / "tiny" / "project"


def _tiny() -> Atlas:
    return Atlas.model_validate(json.loads(TINY.read_text()))


def test_tiny_is_clean(registry) -> None:
    options = Options(roots={"tinytodo": PROJECT}, check_sources=True, follow=True)
    report = validate_file(TINY, registry=registry, options=options)
    assert report.ok and not report.warnings, report.format()


def test_tiny_is_fully_covered() -> None:
    (result,) = measure(_tiny(), {"tinytodo": PROJECT})
    assert result.uncovered == [] and result.total > 0


def test_tiny_uses_the_whole_core_vocabulary(registry) -> None:
    """The tiny atlas is the conformance fixture, so nothing in core may go unused."""
    atlas = _tiny()
    core = registry.packs["core"]
    assert {e.kind for e in atlas.entities} == set(core.entity_kinds)
    assert {r.kind for r in atlas.relationships} == set(core.relationship_kinds)
    assert {g.kind for g in atlas.groups} >= {"host", "process", "layer", "domain"}
    notes = [n for e in atlas.entities for n in e.notes]
    assert {n.aspect for n in notes} == set(core.aspects)
    assert atlas.flows and atlas.styles and atlas.metric_defs and atlas.layout and atlas.theme
    assert any(e.origin == "generated" for e in atlas.entities)
    assert any(e.child_atlas for e in atlas.entities)


def test_broken_source_reference_is_caught(registry, tmp_path) -> None:
    doc = json.loads(TINY.read_text())
    doc["entities"][3]["source"] = [{"source": "tinytodo", "path": "app/missing.py"}]
    doc["entities"][4]["source"] = [
        {"source": "tinytodo", "path": "app/service.py", "lines": [1, 999]}
    ]
    target = tmp_path / "broken.atlas.json"
    target.write_text(json.dumps(doc))
    options = Options(roots={"tinytodo": PROJECT}, check_sources=True)
    report = validate_file(target, registry=registry, options=options)
    assert {"E501", "E502"} <= report.codes()
