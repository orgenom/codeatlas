"""Writing a pack outside CodeAtlas: start one, check it, try it, load it from a folder."""

from __future__ import annotations

from pathlib import Path

import pytest

from codeatlas.cli import main
from codeatlas.explore import ecosystems as eco
from codeatlas.explore.ecosystems import authoring

PACK = """\
name = "{name}"
description = "Test stack."
markers = ["mix.exs"]

[languages]
".ex" = "elixir"

[[entries]]
suffixes = [".ex"]
pattern = '^\\s*use Application'
what = "program"
trigger_kind = "lifecycle"

[[references]]
suffixes = [".ex"]
pattern = 'require_file\\("([^"]+)"'
resolve = "relative"

[[literals]]
suffixes = [".ex"]
pattern = 'get_env\\("(?P<value>[A-Z_]+)"'
kind = "{kind}"
"""


def _pack(where: Path, name: str = "t_elixir", kind: str = "env") -> Path:
    folder = where / name
    folder.mkdir(parents=True)
    (folder / "pack.toml").write_text(PACK.format(name=name, kind=kind), encoding="utf-8")
    return folder


def _source(where: Path) -> Path:
    root = where / "src"
    (root / "lib").mkdir(parents=True)
    (root / "mix.exs").write_text("defmodule P do\nend\n", encoding="utf-8")
    (root / "lib" / "app.ex").write_text(
        'use Application\nrequire_file("util.ex")\nSystem.get_env("PORT")\n', encoding="utf-8"
    )
    (root / "lib" / "util.ex").write_text("x\n", encoding="utf-8")
    return root


def test_new_writes_a_pack_that_check_asks_to_fill_in(tmp_path: Path) -> None:
    folder = authoring.scaffold("t_new", tmp_path, detect=True)
    assert {p.name for p in folder.iterdir()} == {"pack.toml", "guide.md", "detect.py"}
    report = authoring.check_folder(folder)
    assert not report.ok and "never run" in report.problems[0]
    with pytest.raises(eco.PackError):
        authoring.scaffold("t_new", tmp_path)


def test_check_passes_a_good_pack_and_names_a_bad_kind(tmp_path: Path) -> None:
    assert authoring.check_folder(_pack(tmp_path)).ok
    bad = authoring.check_folder(_pack(tmp_path / "b", kind="port-name"))
    assert any("literal kind 'port-name'" in p for p in bad.problems)
    assert "t_elixir" not in eco.ECOSYSTEMS  # checking registers nothing


def test_try_shows_what_one_pack_finds(tmp_path: Path) -> None:
    found = authoring.try_on(_pack(tmp_path), _source(tmp_path))
    assert found["present"] is True
    assert found["entry_points"] == ["program lib/app.ex:1 lib/app.ex"]
    assert found["literals"] == ["env PORT lib/app.ex:3"]
    assert found["references"] == ["lib/app.ex -> lib/util.ex (path)"]


def test_a_folder_named_on_the_command_line_is_loaded(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    packs = tmp_path / "packs"
    _pack(packs)
    monkeypatch.delenv(authoring.ENV, raising=False)
    with eco.ECOSYSTEMS.isolated():
        eco.ECOSYSTEMS.reset()
        monkeypatch.setattr(eco, "_checked", False)
        assert main(["--ecosystem", str(packs), "survey", "--root", f"s={_source(tmp_path)}"]) == 0
        assert "elixir" in capsys.readouterr().out
        assert "t_elixir" in eco.ECOSYSTEMS
    eco.ECOSYSTEMS.reset()
