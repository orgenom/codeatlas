"""Coverage reads what the entities account for, not what a catch-all claims."""

from __future__ import annotations

from pathlib import Path

from codeatlas.coverage import measure, percent_text, shown
from codeatlas.model import Atlas


def _atlas(*entities: dict) -> Atlas:
    return Atlas.model_validate({
        "atlas_version": "0.2.0", "meta": {"title": "t"},
        "sources": [{"id": "r", "kind": "dir"}], "entities": list(entities),
    })  # fmt: skip


def test_a_whole_source_claim_is_not_counted(tmp_path: Path) -> None:
    for name in ("a/one.py", "b/two.py"):
        (tmp_path / name).parent.mkdir(parents=True, exist_ok=True)
        (tmp_path / name).write_text("x = 1\n")
    atlas = _atlas(
        {"id": "r", "kind": "repository", "name": "R", "source": [{"source": "r", "path": "."}]},
        {"id": "r/a", "kind": "package", "name": "A", "parent": "r",
         "source": [{"source": "r", "path": "a"}]},
    )  # fmt: skip
    (result,) = measure(atlas, {"r": tmp_path})
    assert result.uncovered == ["b/two.py"] and result.percent == 50
    assert result.catch_all == ["r"] and result.to_dict()["catch_all"] == ["r"]


def test_a_percentage_reads_100_only_when_it_is() -> None:
    assert shown(99.96) == 99.9 and percent_text(99.96) == "99.9%"
    assert percent_text(100.0) == "100%" and percent_text(50) == "50.0%"
