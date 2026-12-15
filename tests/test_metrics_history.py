"""Code measured into a metrics overlay, and git history laid out over time."""

from __future__ import annotations

import json
from datetime import UTC, datetime

from codeatlas.history import Commit, build_overlay, parse_log, render_overlay, timeline_dates
from codeatlas.measure import build_metrics, measure_text, metrics_path
from codeatlas.model import Atlas
from codeatlas.model.overlay import Overlay

from .conftest import EXAMPLES

TINY = EXAMPLES / "tiny" / "tiny.atlas.json"
NOW = datetime(2026, 12, 1, tzinfo=UTC)

STORE = '''"""Storage."""


class Store:
    def insert(self, todo):  # TODO: validate
        raise NotImplementedError

    def _all(self):
        return []


def open_store(path):
    if path and path.endswith(".db"):
        return Store()
    return None
'''


def _doc(overlay: Overlay) -> dict:
    """The overlay as its file holds it."""
    return json.loads(render_overlay(overlay))


def _atlas() -> Atlas:
    return Atlas.model_validate(json.loads(TINY.read_text()))


def test_a_file_is_measured_into_lines_branches_and_symbols() -> None:
    facts = measure_text("app/store.py", "tinytodo", STORE)
    assert facts.loc == 10 and facts.todos == 1 and not facts.test
    assert facts.complexity >= 2  # the if and its `and`
    names = [(s.name, s.kind, s.public) for s in facts.symbols]
    assert names == [
        ("Store", "class", True),
        ("insert", "method", True),
        ("_all", "method", False),
        ("open_store", "function", True),
    ]
    store = facts.symbols[0]
    assert store.line == 4 and store.end is not None and store.end >= 9


def test_tests_are_told_apart_by_path() -> None:
    assert measure_text("tests/test_store.py", "s", "def test_x():\n    pass\n").test


def test_totals_climb_the_parent_chain() -> None:
    atlas = _atlas()
    files = {"tinytodo": [measure_text("app/store.py", "tinytodo", STORE)]}
    overlay = _doc(build_metrics(atlas, files, now=NOW))
    assert overlay["kind"] == "code"
    store = overlay["entities"]["todo/server/store"]
    assert store["metrics"]["loc"] == 10 and store["metrics"]["symbols"] == 4
    assert store["files"][0]["path"] == "app/store.py"
    # The container counts it too, but lists no files of its own.
    server = overlay["entities"]["todo/server"]
    assert server["metrics"]["loc"] == 10 and "files" not in server
    assert overlay["metric_defs"]["change_risk"]["formula"]


def test_the_metrics_overlay_sits_beside_the_atlas() -> None:
    assert metrics_path(TINY).name == "tiny.metrics.overlay.json"


def test_a_numstat_log_keeps_names_and_line_counts() -> None:
    head = "\x1eabc|a@x|2026-12-01T10:00:00+00:00|Ada Lovelace\n\n"
    text = head + "3\t1\tapp/api.py\n-\t-\tlogo.png\n"
    (commit,) = parse_log(text)
    assert commit.name == "Ada Lovelace"
    assert commit.files == ["app/api.py", "logo.png"]
    assert commit.changes["app/api.py"] == (3, 1)


def test_timeline_steps_grow_with_the_span_and_end_on_now() -> None:
    weekly = timeline_dates(datetime(2026, 10, 1, tzinfo=UTC), NOW)
    monthly = timeline_dates(datetime(2025, 10, 2, tzinfo=UTC), NOW)
    assert weekly[-1] == NOW and monthly[-1] == NOW
    assert (weekly[1] - weekly[0]).days == 7
    assert 28 <= (monthly[1] - monthly[0]).days <= 31
    assert len(set(monthly)) == len(monthly)
    assert len(timeline_dates(datetime(2000, 1, 1, tzinfo=UTC), NOW, most=20)) <= 21


def _c(n: int, day: datetime, who: str, *files: str) -> Commit:
    return Commit(f"c{n}", f"{who.lower()}@x", day, list(files), name=who)


def _log() -> list[Commit]:
    jan, jun, nov = (datetime(2026, m, 3, tzinfo=UTC) for m in (1, 6, 11))
    return [
        _c(1, jan, "Ada", "app/store.py"),
        _c(2, jan, "Ada", "app/store.py", "app/service.py"),
        _c(3, jun, "Bo", "app/mailer.py", "app/api.py"),
        _c(4, jun, "Bo", "app/mailer.py", "app/api.py"),
        _c(5, nov, "Bo", "app/mailer.py", "app/api.py"),
        _c(6, nov, "Ada", "app/store.py"),
    ]


def test_history_has_series_birth_owner_and_coupling_dates() -> None:
    overlay = _doc(build_overlay(_atlas(), {"tinytodo": _log()}, now=NOW, min_shared=2))
    dates = overlay["timeline"]["dates"]
    assert dates[-1] == NOW.isoformat(timespec="seconds")
    assert sum(overlay["timeline"]["commits"]) == 6
    store = overlay["entities"]["todo/server/store"]
    assert store["facts"] == {"owner": "Ada"}
    assert len(store["series"]["churn"]) == len(dates)
    assert store["series"]["churn"][-1] == store["metrics"]["churn"] == 3
    # The oldest thing in the log was always there; the mailer was born in June.
    assert "born" not in store
    assert overlay["entities"]["todo/server/mailer"]["born"].startswith("2026-06-03")
    wanted = {"todo/server/api", "todo/server/mailer"}
    (pair,) = [c for c in overlay["couplings"] if {c["a"], c["b"]} == wanted]
    assert pair["since"].startswith("2026-06-03")


def test_counts_only_leaves_names_out() -> None:
    overlay = _doc(build_overlay(_atlas(), {"tinytodo": _log()}, now=NOW, names=False))
    assert all("facts" not in e for e in overlay["entities"].values())
    assert "Ada" not in json.dumps(overlay)


def test_the_viewer_lists_every_overlay_beside_the_atlas(tmp_path) -> None:
    from codeatlas.viewer import App, ViewOptions

    atlas = tmp_path / "tiny.atlas.json"
    atlas.write_text(TINY.read_text(encoding="utf-8"), encoding="utf-8")
    for kind in ("metrics.overlay", "overlay"):
        (tmp_path / f"tiny.{kind}.json").write_text("{}", encoding="utf-8")
    (tmp_path / "other.overlay.json").write_text("{}", encoding="utf-8")
    viewer = tmp_path / "dist"
    viewer.mkdir()
    (viewer / "index.html").write_text("<html></html>", encoding="utf-8")
    app = App(ViewOptions(atlas=atlas, viewer_dir=viewer, open_browser=False))
    assert app.overlay_kinds() == ["overlay", "metrics.overlay"]


def test_partial_clone_reads_name_only_without_numstat(tmp_path, capsys, monkeypatch) -> None:
    import subprocess

    from codeatlas.history import _is_partial_clone, read_log

    calls: list[list[str]] = []

    def fake_run(cmd, **_kw):
        calls.append(list(cmd))
        if "config" in cmd:
            if r"^remote\..*\.promisor$" in cmd:
                return subprocess.CompletedProcess(cmd, 0, stdout="remote.origin.promisor true\n")
            return subprocess.CompletedProcess(cmd, 1, stdout="")
        return subprocess.CompletedProcess(
            cmd,
            0,
            stdout="\x1eabc|a@x|2026-12-01T10:00:00+00:00|Ada\n\napp/api.py\n",
        )

    monkeypatch.setattr(subprocess, "run", fake_run)
    assert _is_partial_clone(tmp_path) is True
    commits = read_log(tmp_path, 50)
    assert len(commits) == 1 and commits[0].files == ["app/api.py"] and commits[0].changes == {}
    log_cmd = next(c for c in calls if "log" in c)
    assert "--name-only" in log_cmd and "--numstat" not in log_cmd
    assert "partial clone" in capsys.readouterr().err
