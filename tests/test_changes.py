"""Maps of changes: a branch or a pull request as changed parts, and a map that is out of date."""

from __future__ import annotations

import json
import threading
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

import pytest

from codeatlas.changes import ChangeError, FileChange, build, find_roots
from codeatlas.changes.git import _parse
from codeatlas.changes.render import FORMATS, mermaid
from codeatlas.cli import main
from codeatlas.explore.gitinfo import read_git
from codeatlas.team.graph import Graph
from codeatlas.viewer import ViewOptions, make_server

from .conftest import EXAMPLES, Project

TINY = EXAMPLES / "tiny" / "tiny.atlas.json"


def _parts(made: Any) -> dict[str, str]:
    return {p.id.removeprefix("todo/server/"): p.status for p in made.parts}


# -- files to parts, without git ---------------------------------------------------------


def _build(*files: FileChange, **more: Any) -> Any:
    doc = json.loads(TINY.read_text(encoding="utf-8"))
    return build(doc, [FileChange(**{**f.__dict__, "source": "tinytodo"}) for f in files],
                 "A change", **more)  # fmt: skip


def test_a_changed_file_is_its_tightest_part_and_reaches_its_users() -> None:
    made = _build(FileChange("app/store.py", "changed", 5, 2))
    assert _parts(made) == {"store": "changed"}
    assert "todo/server/service" in made.reached
    titles = [s.title for s in made.answer.sections]
    assert titles[:2] == ["Changed", "Look at first"] and "Flows to try" in titles
    assert made.answer.then[0] == "1 file in 1 part, +5 -2"


def test_a_file_only_a_frame_accounts_for_is_not_on_the_map() -> None:
    made = _build(FileChange("setup.cfg", "changed", 1), FileChange("README.md", "changed", 9))
    assert [f.path for f in made.unmapped] == ["setup.cfg"] and not made.parts
    assert made.left_out == 1  # the source's own ignore list
    assert not made.reached


def test_a_file_moved_to_another_part_changes_both() -> None:
    made = _build(FileChange("app/mailer.py", "moved", was="app/store.py"))
    assert _parts(made) == {"mailer": "changed", "store": "changed"}
    within = _build(FileChange("tests/b.py", "moved", was="tests/a.py"))
    assert [f.was for p in within.parts for f in p.files] == ["tests/a.py"]


def test_a_part_is_new_when_none_of_its_files_were_there() -> None:
    new = FileChange("app/mailer.py", "added", 10)
    tree = {True: ["app/api.py"], False: ["app/api.py", "app/mailer.py"]}
    assert _parts(_build(new, tree=lambda s, before: tree[before])) == {"mailer": "added"}
    gone = FileChange("app/mailer.py", "removed")
    tree = {True: ["app/mailer.py"], False: []}
    assert _parts(_build(gone, tree=lambda s, before: tree[before])) == {"mailer": "removed"}
    one = FileChange("tests/test_new.py", "added", 10)
    tree = {True: ["tests/conftest.py"], False: ["tests/conftest.py", "tests/test_new.py"]}
    assert _parts(_build(one, tree=lambda s, before: tree[before])) == {"tests": "changed"}


def test_git_output_with_moves_and_odd_names_is_read() -> None:
    text = (
        ":100644 100644 aaa bbb M\0a b.py\0:100644 100644 aaa aaa R100\0old.py\0new/é.py\0"
        ":000000 100644 000 bbb A\0logo.png\0"
        "3\t1\ta b.py\0000\t0\t\0old.py\0new/é.py\0-\t-\tlogo.png\0"
    )
    assert _parse(text) == [
        FileChange("a b.py", "changed", 3, 1),
        FileChange("new/é.py", "moved", was="old.py"),
        FileChange("logo.png", "added"),
    ]


# -- which two points --------------------------------------------------------------------


def test_a_branch_is_shown_with_what_is_not_committed(project: Project) -> None:
    assert project.changes.offers() == []
    project.git("checkout", "-q", "-b", "quiet-mail")
    project.add("app/mailer.py")
    project.commit("mail")
    project.add("app/audit.py")
    project.add("app/brand_new.py")
    offers = {c.spec: c for c in project.changes.offers()}
    assert list(offers) == ["branch", "work", "map"]
    assert offers["branch"].title == "quiet-mail since main"
    assert _parts(offers["branch"]) == {"mailer": "changed", "audit": "changed", "app": "changed"}
    assert _parts(offers["work"]) == {"audit": "changed", "app": "changed"}
    assert _parts(offers["map"]) == {"mailer": "changed"}


def test_a_name_is_a_start_or_a_branch_to_look_at(project: Project) -> None:
    project.git("tag", "v1")
    project.git("checkout", "-q", "-b", "other")
    project.add("app/mailer.py")
    project.commit("mail")
    project.git("checkout", "-q", "main")
    project.add("app/api.py")
    project.commit("api")
    changes = project.changes
    assert _parts(changes.of("v1")) == {"api": "changed"}  # this code already has it: start there
    assert _parts(changes.of("other")) == {"mailer": "changed"}  # another branch: show it
    assert _parts(changes.of("v1..other")) == {"mailer": "changed"}
    assert _parts(changes.of("main..other")) == {"mailer": "changed", "api": "changed"}
    assert _parts(changes.of("main...other")) == {"mailer": "changed"}
    assert _parts(changes.of("tinytodo:other")) == {"mailer": "changed"}
    with pytest.raises(ChangeError, match="no branch, tag or commit called nope"):
        changes.of("nope")
    with pytest.raises(ChangeError, match="no branch, tag or commit"):
        changes.of("--output=owned")
    assert not (project.root / "owned").exists()


def test_a_pull_request_is_fetched_and_shown_even_when_merged(project: Project) -> None:
    project.git("checkout", "-q", "-b", "feature")
    project.add("app/store.py")
    project.commit("store")
    project.git("push", "-q", "origin", "feature:refs/pull/7/head")
    project.git("checkout", "-q", "main")
    tip = project.git("rev-parse", "feature")
    project.git("branch", "-q", "-D", "feature")
    made = project.changes.of("#7")
    assert made.title == "Pull request #7" and _parts(made) == {"store": "changed"}
    with pytest.raises(ChangeError, match="check out its branch"):
        project.changes.of("#7", fetch=False)
    with pytest.raises(ChangeError, match="#8 could not be fetched"):
        project.changes.of("#8")
    project.git("merge", "-q", "--no-ff", "-m", "merge", tip)
    project.git("push", "-q", "origin", "main")
    merged = project.changes.of("#7")
    assert merged.title == "Pull request #7, merged" and _parts(merged) == {"store": "changed"}


# -- is the map out of date --------------------------------------------------------------


def _state(project: Project) -> tuple[str, int, int, int]:
    (fresh,) = project.changes.fresh()
    return fresh.state, fresh.files, fresh.new, fresh.commits


def test_a_map_is_behind_only_when_code_on_it_changed(project: Project) -> None:
    # The map itself was committed after the commit it was made from. That is not news.
    assert _state(project)[0] == "current"
    project.add("README.md")
    project.commit("words")
    project.add("app/store.py")  # not committed, so the map may have been made with it
    assert _state(project)[0] == "current"
    project.add("worker/main.py")
    project.commit("store and a worker")
    assert _state(project) == ("behind", 1, 1, 3)
    (fresh,) = project.changes.fresh()
    assert fresh.words() == "3 commits: 1 file in 1 part changed, 1 new file is not on it"


def test_a_checkout_older_than_the_map_is_not_behind(project: Project) -> None:
    project.add("app/store.py")
    project.commit("store")
    project.doc["sources"][0]["revision"] = project.head
    project.git("checkout", "-q", "HEAD^")
    assert _state(project)[0] == "older"


def test_a_map_from_a_squashed_branch_is_dated_by_its_own_commit(project: Project) -> None:
    project.doc["sources"][0]["revision"] = "1234567"
    assert _state(project)[0] == "current"
    project.add("app/store.py")
    project.commit("store")
    assert _state(project)[0] == "behind"
    project.atlas = project.root.parent / "elsewhere.atlas.json"
    project.save()
    assert _state(project)[0] == "unknown"


# -- where the code is -------------------------------------------------------------------


def test_the_checkout_around_a_map_is_found(
    project: Project, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.chdir(tmp_path)
    source = project.doc["sources"][0]
    assert find_roots(project.doc, project.atlas) == {}  # its origin is another address
    project.git("remote", "set-url", "origin", f"{source['url']}.git")
    assert find_roots(project.doc, project.atlas) == {"tinytodo": project.root}
    tree = tmp_path / "tree"
    project.git("worktree", "add", "-q", "-b", "side", str(tree))
    assert read_git(tree).branch == "side" and read_git(tree).url == source["url"]
    assert find_roots(project.doc, tree / "docs" / "tiny.atlas.json") == {"tinytodo": tree}
    # With no address, the commit it was made from says it is the same repository.
    del source["url"]
    assert find_roots(project.doc, project.atlas) == {"tinytodo": project.root}
    source["revision"] = "0000000"
    assert find_roots(project.doc, project.atlas) == {}


# -- the command, the page's server and a published page ---------------------------------


def _root(project: Project) -> list[str]:
    return ["--root", f"tinytodo={project.root}"]


def test_the_command_prints_text_json_and_markdown(project: Project, capsys: Any) -> None:
    project.git("checkout", "-q", "-b", "b")
    assert main(["changes", str(project.atlas), *_root(project)]) == 0
    assert "nothing the default branch does not have" in capsys.readouterr().out
    project.add("app/store.py")
    assert main(["changes", str(project.atlas), *_root(project)]) == 0
    text = capsys.readouterr().out
    assert "Not committed yet" in text and "store.py in app: 1 file, +1 -0 [app/store.py]" in text
    assert "service.py (depends on) [app/service.py]" in text
    assert main(["changes", str(project.atlas), "work", *_root(project), "--format", "json"]) == 0
    data = json.loads(capsys.readouterr().out)
    assert data["parts"][0]["files"] == [
        {"path": "app/store.py", "status": "changed", "added": 1, "source": "tinytodo"}
    ]
    out = project.root / "out.md"
    assert main(["changes", str(project.atlas), "work", *_root(project), "--format", "markdown",
                 "-o", str(out)]) == 0  # fmt: skip
    page = out.read_text(encoding="utf-8")
    assert "```mermaid" in page and "| **store.py in app** | changed | store.py | +1 −0 |" in page
    with pytest.raises(SystemExit, match="--root ID=PATH"):
        main(["changes", str(TINY)])


def test_names_in_the_code_cannot_become_markup() -> None:
    doc = json.loads(TINY.read_text(encoding="utf-8"))
    store = next(e for e in doc["entities"] if e["id"] == "todo/server/store")
    store["name"] = 'x"]<b>|@team[a](http://e.vil)'
    made = build(doc, [FileChange("app/store.py", "changed", source="tinytodo")], "`t`")
    page = FORMATS.get("markdown")(made, Graph(doc))
    drawn = mermaid(made, Graph(doc))
    assert '["x ] b |@team' in drawn and "<" not in drawn
    rest = page.replace(drawn, "").replace("\\]", "")
    assert "<b>" not in rest and "@team" not in rest and "](http" not in rest


def test_the_page_asks_the_server_with_its_token(project: Project, tmp_path: Path) -> None:
    viewer = tmp_path / "viewer"
    viewer.mkdir()
    (viewer / "index.html").write_text("<!doctype html>", encoding="utf-8")
    server, app = make_server(ViewOptions(
        atlas=project.atlas, roots={"tinytodo": project.root}, viewer_dir=viewer, changes="branch",
    ))  # fmt: skip
    threading.Thread(target=server.serve_forever, daemon=True).start()

    def get(path: str, token: str = "") -> tuple[int, Any]:
        request = urllib.request.Request(f"http://127.0.0.1:{app.port}{path}")
        request.add_header("X-CodeAtlas-Token", token)
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                return response.status, json.load(response)
        except urllib.error.HTTPError as error:
            return error.code, json.load(error)

    try:
        config = get("/api/config")[1]
        assert config["change"] == "branch"
        assert get(config["changes"])[0] == 403
        status, data = get(config["changes"], app.token)
        assert status == 200 and data["offers"] == [] and data["found"] == ["tinytodo"]
        project.add("app/store.py")
        offers = get(config["changes"], app.token)[1]["offers"]
        assert [(o["spec"], o["summary"]) for o in offers] == [
            ("work", "1 file in 1 part, +1 -0")
        ]  # fmt: skip
        project.commit("store")
        fresh = get(config["changes"], app.token)[1]["fresh"]
        assert fresh[0]["state"] == "behind" and fresh[0]["words"].startswith("2 commits: 1 file")
        made = get(f"{config['changes']}?of=map", app.token)[1]
        assert made["parts"][0]["id"] == "todo/server/store"
        assert "called nope" in get(f"{config['changes']}?of=nope", app.token)[1]["error"]
    finally:
        server.shutdown()
        server.server_close()


def test_a_published_page_can_open_on_a_change(project: Project, tmp_path: Path) -> None:
    viewer = tmp_path / "viewer"
    viewer.mkdir()
    (viewer / "index.html").write_text("<!doctype html>", encoding="utf-8")
    project.git("checkout", "-q", "-b", "b")
    project.add("app/store.py")
    project.commit("store")
    out = tmp_path / "site"
    assert main(["publish", str(project.atlas), "--out", str(out), "--viewer-dir", str(viewer),
                 "--changes", "branch", *_root(project)]) == 0  # fmt: skip
    site = json.loads((out / "site.json").read_text(encoding="utf-8"))
    made = json.loads((out / site["changes"]).read_text(encoding="utf-8"))
    assert made["title"] == "b since main" and made["parts"][0]["id"] == "todo/server/store"
    (source,) = site["sources"]
    assert source["behind"] and source["says"].endswith("1 file in 1 part changed")
