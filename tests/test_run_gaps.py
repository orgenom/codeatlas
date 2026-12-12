"""Gaps a re-run on a real four-repo system found: homes, assets, routes, decisions, ids."""

from __future__ import annotations

import json
from pathlib import Path

from codeatlas.cli import main
from codeatlas.explore import Workspace
from codeatlas.history import build_overlay
from codeatlas.live import pyroutes
from codeatlas.team import adr, assets, homes

from .test_metrics_history import NOW, _atlas, _doc, _log
from .test_rerun import OLD


def test_a_where_ending_in_two_stars_takes_any_depth() -> None:
    home = {"where": "app/views/**", "formats": ["xaml"]}
    files = ["app/views/A.xaml", "app/views/x/B.xaml", "app/views/x/y/C.xaml", "app/other/D.xaml"]
    health = homes.check(home, files, lambda p: None)
    assert (health["files"], health["follow"]) == (3, 3)
    named = {"where": "app/views/**", "name": "{thing}View.xaml"}
    health = homes.check(named, files, lambda p: None)
    assert health["follow"] == 0 and health["files"] == 3


def test_a_where_with_a_word_still_takes_exactly_one_folder() -> None:
    home = {"where": "sfx/{area}/", "formats": ["ogg"]}
    health = homes.check(home, ["sfx/ui/a.ogg", "sfx/b.ogg", "sfx/ui/deep/c.ogg"], lambda p: None)
    # Files under the home's base count; the ones at the wrong depth are its outliers.
    assert (health["files"], health["follow"]) == (3, 1)
    assert set(health["outliers"]) == {"sfx/b.ogg", "sfx/ui/deep/c.ogg"}


def test_homes_are_checked_over_ignored_folders_too(tmp_path: Path) -> None:
    (tmp_path / "docs" / "architecture").mkdir(parents=True)
    (tmp_path / "docs" / "architecture" / "rec.md").write_text("# r\n")
    (tmp_path / "src").mkdir()
    (tmp_path / "src" / "a.py").write_text("x = 1\n")
    listed = homes.home_files(tmp_path, {"id": "s", "ignore": ["docs"]})
    assert "docs/architecture/rec.md" in listed and "src/a.py" in listed


def test_a_font_folder_named_with_a_family_marks_that_family_used(tmp_path: Path) -> None:
    fonts = tmp_path / "Themes" / "Fonts"
    fonts.mkdir(parents=True)
    for name in ("Exo2-Bold.ttf", "Exo2-Regular.ttf", "MajorMonoDisplay-Regular.ttf", "Lone-X.ttf"):
        (fonts / name).write_bytes(b"\0")
    (tmp_path / "Colors.xaml").write_text(
        '<FontFamily x:Key="A">pack://application:,,,/UI;component/Themes/Fonts/#Major Mono Display'
        '</FontFamily>\n<FontFamily x:Key="B">/Themes/Fonts/#Exo 2, Segoe UI</FontFamily>\n'
    )
    files = sorted(p.relative_to(tmp_path).as_posix() for p in tmp_path.rglob("*") if p.is_file())
    (found,) = assets.scan(tmp_path, files)
    assert found.loaded_by == {"Colors.xaml": 2}
    assert found.unused == ["Themes/Fonts/Lone-X.ttf"]


MAIN = """from fastapi import FastAPI
from app.routers import shares, users
from app.routers.health import router as health_router

app = FastAPI()
modules = (
    shares,
    users,  # the bot's
)
for module in modules:
    app.include_router(module.router, prefix="/api/v1")
app.include_router(health_router)
"""
SHARES = """from fastapi import APIRouter
from app.routers.share_reads import router as reads_router

router = APIRouter(prefix="/shares", tags=["media"])
router.include_router(reads_router)

@router.delete("/{share_id}")
def drop(share_id: str): ...
"""
READS = """from fastapi import APIRouter
router = APIRouter(prefix="/reads")

@router.get("/")
def all(): ...
"""
USERS = """from fastapi import APIRouter
router = APIRouter(tags=["users"])

@router.get("/users/{id}")
def one(id: str): ...
"""
HEALTH = """from fastapi import APIRouter
router = APIRouter()

@router.get("/health")
def ok(): ...
"""


def test_python_routes_join_router_and_mount_prefixes() -> None:
    texts = {
        "src/app/main.py": MAIN,
        "src/app/routers/shares.py": SHARES,
        "src/app/routers/share_reads.py": READS,
        "src/app/routers/users.py": USERS,
        "src/app/routers/health.py": HEALTH,
    }
    found = pyroutes.prefixes(texts)
    assert found[("src/app/routers/shares.py", "router")] == "/api/v1/shares"
    assert found[("src/app/routers/share_reads.py", "router")] == "/api/v1/shares/reads"
    assert found[("src/app/routers/users.py", "router")] == "/api/v1"
    assert found[("src/app/routers/health.py", "router")] == ""
    line = pyroutes.decorated(SHARES)
    assert list(line.values()) == ["router"]
    assert pyroutes.full_route("DELETE /{share_id}", "/api/v1/shares") == (
        "DELETE /api/v1/shares/{share_id}"
    )
    assert pyroutes.full_route("GET /", "/api/v1/shares/reads") == "GET /api/v1/shares/reads/"


LOG = """# Decisions

| Date | Decided by | Decision | Why |
|---|---|---|---|
| 2026-11-19 | owner | Invoices get **cards**. Two rows of them. | Looks. |
| 2026-11-18 | team (S1) | Amounts are stored in cents; pinned by a test. | Rounding. |

| Date | Decision |
|---|---|
| 2026-11-17 | The importer refuses a file with a bad checksum. |
"""


def test_a_decision_log_reads_one_record_per_row_oldest_first() -> None:
    records = adr.read_log(LOG, "docs/areas/billing/decisions.md")
    ids = [r.decision("app")["id"] for r in records]
    assert ids == [f"app/billing-decisions-00{n}" for n in (1, 2, 3)]
    assert [r.date for r in records] == ["2026-11-17", "2026-11-18", "2026-11-19"]
    assert records[-1].title == "Invoices get cards."
    assert records[1].extra == {"decided_by": "team (S1)"}
    assert adr.LOG_NAMES.match("decisions.md") and adr.LOG_NAMES.match("decision-log.md")
    assert not adr.LOG_NAMES.match("decisions-plan.md")


def test_couplings_with_tests_are_marked_expected() -> None:
    atlas = _atlas()
    for entity in atlas.entities:
        if entity.id == "todo/server/mailer":
            entity.tags.append("tests")
    overlay = _doc(build_overlay(atlas, {"tinytodo": _log()}, now=NOW, min_shared=2))
    (pair,) = overlay["couplings"]
    assert pair["linked"] is False and pair["expected"] == "tests"
    plain = _doc(build_overlay(_atlas(), {"tinytodo": _log()}, now=NOW, min_shared=2))
    assert "expected" not in plain["couplings"][0]


def test_a_rerun_keeps_old_ids_unless_asked(tmp_path: Path) -> None:
    old = tmp_path / "old.atlas.json"
    old.write_text(json.dumps(OLD))
    code = tmp_path / "code"
    code.mkdir()
    (code / "a.py").write_text("x = 1\n")
    work = tmp_path / "w"
    assert main(["init", str(work), "--from", str(old), "--root", f"web={code}"]) == 0
    assert not (work / "renames.json").exists()
    assert Workspace.load(work).renames() == {}
    again = tmp_path / "w2"
    argv = ["init", str(again), "--from", str(old), "--prefix-ids", "--root", f"web={code}"]
    assert main(argv) == 0
    assert Workspace.load(again).renames()["cart"] == "web/cart"
