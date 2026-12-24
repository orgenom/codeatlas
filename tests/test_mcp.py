"""``codeatlas mcp``: what a coding agent sees, over the protocol itself."""

from __future__ import annotations

import asyncio
import json
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Any

import pytest

pytest.importorskip("mcp")

from mcp import Client  # noqa: E402

from codeatlas.mcp import cli  # noqa: E402
from codeatlas.mcp.atlas import AtlasFile, find_atlas  # noqa: E402
from codeatlas.mcp.server import build  # noqa: E402
from codeatlas.mcp.tools import TOOLS  # noqa: E402

from .conftest import Project  # noqa: E402

ROOT = Path(__file__).parent.parent
OTEL = ROOT / "examples" / "otel-demo" / "otel-demo.atlas.json"
TINY = ROOT / "examples" / "tiny" / "tiny.atlas.json"


def call(atlas: AtlasFile | Path, tool: str, **arguments: Any) -> str:
    async def run() -> str:
        async with Client(build(atlas if isinstance(atlas, AtlasFile) else AtlasFile(atlas))) as c:
            result = await c.call_tool(tool, arguments)
            assert not result.is_error, result.content
            return result.content[0].text  # type: ignore[union-attr]

    return asyncio.run(run())


def test_the_tools_say_when_to_use_them_and_only_read() -> None:
    async def run() -> list[Any]:
        async with Client(build(AtlasFile(OTEL))) as c:
            return (await c.list_tools()).tools

    tools = {t.name: t for t in asyncio.run(run())}
    assert set(tools) == {
        "atlas_overview", "atlas_ask", "atlas_part", "atlas_impact", "atlas_changes", "atlas_flow"
    }  # fmt: skip
    for tool in tools.values():
        assert tool.annotations.read_only_hint and not tool.annotations.open_world_hint
        assert len(tool.description) > 80
        # The atlas is the server's business, not the agent's.
        assert "atlas" not in tool.input_schema["properties"]
    assert tools["atlas_impact"].input_schema["required"] == ["parts"]


def test_an_overview_names_the_main_parts_with_their_paths() -> None:
    text = call(OTEL, "atlas_overview")
    assert "checkout: Places an order" in text and "[src/checkout]" in text
    assert "An order is placed" in text
    assert "The Astronomy Shop: a small web shop" in text, "what the system is comes from the map"
    assert len(text) < 12_000


def test_a_part_comes_with_its_notes_users_and_tests() -> None:
    text = call(OTEL, "atlas_part", part="src/checkout/main.go")
    for want in ("Known risks", "Used by", "Tested by", "In flows", "src/payment/charge.js"):
        assert want in text
    assert "Try atlas_overview" in call(OTEL, "atlas_part", part="spaceship")


def test_the_impact_of_several_files_leaves_them_out_of_what_they_reach() -> None:
    text = call(
        OTEL, "atlas_impact", parts=["src/checkout/main.go", "src/payment/charge.js", "no.txt"]
    )
    first = text.split("Look at first")[1].split("Flows to try")[0]
    assert "gateways" in first and "main.go in checkout" not in first
    assert text.count("An order is placed") == 1
    assert "not on the map: no.txt" in text
    down = call(OTEL, "atlas_impact", parts=["src/postgresql"], when="down")
    assert "goes down" in down and "Hit first" in down and "accounting" in down


def test_a_flow_is_told_step_by_step() -> None:
    text = call(OTEL, "atlas_flow", flow="placing an order")
    assert "16. orders topic" in text and "[src/payment/charge.js]" in text
    assert "An order is placed" in call(OTEL, "atlas_flow", flow="spaceship")


def test_questions_get_the_same_answers_as_the_command_line() -> None:
    text = call(TINY, "atlas_ask", question="Where does a new icon go?")
    assert "app/static/icons/" in text


def test_a_changed_atlas_is_read_again_and_a_broken_one_is_not(tmp_path: Path) -> None:
    file = tmp_path / "a.atlas.json"
    shutil.copy(TINY, file)
    atlas = AtlasFile(file)
    assert atlas.title != "Renamed"
    doc = json.loads(file.read_text(encoding="utf-8"))
    doc["meta"]["title"] = "Renamed"
    file.write_text(json.dumps(doc), encoding="utf-8")
    assert atlas.title == "Renamed"
    file.write_text('{"half": ', encoding="utf-8")
    assert atlas.title == "Renamed"


def test_answers_say_when_the_code_has_moved_on(project: Project) -> None:
    source = project.doc["sources"][0]

    def says() -> bool:
        return "The code has changed" in call(project.atlas, "atlas_flow", flow="to-do is added")

    project.add("app/store.py")
    project.commit("store")
    assert not says()  # another address: another repository
    project.git("remote", "set-url", "origin", source["url"])
    assert says()
    source["revision"] = project.head
    project.save()
    assert not says()


def test_an_agent_can_ask_what_its_branch_touches(project: Project) -> None:
    project.git("remote", "set-url", "origin", project.doc["sources"][0]["url"])
    assert "nothing the default branch does not have" in call(project.atlas, "atlas_changes")
    project.git("checkout", "-q", "-b", "quiet")
    project.add("app/store.py")
    text = call(project.atlas, "atlas_changes")
    assert "store.py in app: 1 file, +1 -0 [app/store.py]" in text and "Rules to keep" in text
    assert "check out its branch" in call(project.atlas, "atlas_changes", what="#3")
    assert "not found in a git checkout" in call(TINY, "atlas_changes")


def test_the_one_atlas_in_a_project_is_found(tmp_path: Path) -> None:
    with pytest.raises(SystemExit, match="No \\*.atlas.json"):
        find_atlas(tmp_path)
    (tmp_path / "docs").mkdir()
    (tmp_path / "node_modules").mkdir()
    shutil.copy(TINY, tmp_path / "node_modules" / "other.atlas.json")
    shutil.copy(TINY, tmp_path / "docs" / "app.atlas.json")
    assert find_atlas(tmp_path) == tmp_path / "docs" / "app.atlas.json"
    shutil.copy(TINY, tmp_path / "b.atlas.json")
    with pytest.raises(SystemExit, match="Several atlases"):
        find_atlas(tmp_path)


def test_a_plugin_can_add_a_tool() -> None:
    with TOOLS.isolated():

        @TOOLS.register("atlas_count")
        def count(atlas: AtlasFile, kind: str = "service") -> str:
            """How many parts of a kind there are."""
            return str(sum(e["kind"] == kind for e in atlas.doc["entities"]))

        assert int(call(OTEL, "atlas_count", kind="datastore")) > 0


def test_without_the_package_it_says_how_to_get_it(monkeypatch: pytest.MonkeyPatch) -> None:
    from codeatlas.cli import main

    monkeypatch.setattr(cli, "find_spec", lambda name: None)
    with pytest.raises(SystemExit, match="pipx inject codeatlas"):
        main(["mcp", str(TINY)])


def test_a_client_can_start_it_as_a_command() -> None:
    """The real thing: a process, one JSON message a line, nothing else on standard output."""
    hello = {
        "jsonrpc": "2.0", "id": 1, "method": "initialize",
        "params": {
            "protocolVersion": "2025-06-18", "capabilities": {},
            "clientInfo": {"name": "test", "version": "1"},
        },
    }  # fmt: skip
    ready = {"jsonrpc": "2.0", "method": "notifications/initialized"}
    ask = {
        "jsonrpc": "2.0", "id": 2, "method": "tools/call",
        "params": {"name": "atlas_ask", "arguments": {"question": "Who owns the mailer?"}},
    }  # fmt: skip
    server = subprocess.Popen(
        [sys.executable, "-m", "codeatlas.cli", "mcp", str(TINY)],
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, encoding="utf-8",
    )  # fmt: skip
    assert server.stdin and server.stdout
    try:
        for message in (hello, ready, ask):
            server.stdin.write(json.dumps(message) + "\n")
            server.stdin.flush()
            if "id" in message:
                reply = json.loads(server.stdout.readline())
                assert reply["id"] == message["id"] and "result" in reply
        assert "Notifications" in reply["result"]["content"][0]["text"]
        server.stdin.close()
        assert server.wait(timeout=20) == 0
    finally:
        server.kill()
