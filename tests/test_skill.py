"""The profile layer, and that the instructions cannot drift from the tool."""

from __future__ import annotations

import re
from pathlib import Path

import pytest

from codeatlas.cli import build_parser, main
from codeatlas.explore.gates import gates
from codeatlas.explore.stylesheet import TAGS
from codeatlas.skill import load_core, load_profile, profiles, render_template
from codeatlas.skill.profile import FolderProfile, ProfileError
from codeatlas.skill.render import TemplateError

from .conftest import REPO


def _rendered(name: str) -> dict[str, str]:
    return {f.path: f.text for f in load_profile(name).render(load_core(), cli="codeatlas")}


def test_template_language() -> None:
    values = {"a": "A", "on": True, "off": False, "t": {"x": "X"}}
    assert render_template("{{a}} {{t.x}}", values) == "A X"
    assert render_template("{{#on}}yes{{/on}}{{^on}}no{{/on}}", values) == "yes"
    assert render_template("{{#off}}yes{{/off}}{{^off}}no{{/off}}", values) == "no"
    assert render_template("{{#on}}{{^off}}{{a}}{{/off}}{{/on}}", values) == "A"
    with pytest.raises(TemplateError):
        render_template("{{missing}}", values)


def test_builtin_profiles() -> None:
    assert {"claude", "generic"} <= set(profiles())


@pytest.mark.parametrize("name", ["claude", "generic"])
def test_profiles_render_with_nothing_left_unfilled(name: str) -> None:
    files = _rendered(name)
    assert files
    for path, text in files.items():
        assert "{{" not in text, path


def test_claude_profile_is_a_skill_folder() -> None:
    files = _rendered("claude")
    skill = files["SKILL.md"]
    assert skill.startswith("---\nname: codeatlas\ndescription: ")
    assert {f"phases/{d.name}" for d in load_core().phases} == set(files) - {"SKILL.md"}
    assert "the Agent tool" in skill and "one after another" not in skill
    for path in re.findall(r"`(phases/[\w.-]+)`", skill):
        assert path in files, path


def test_generic_profile_is_one_file_without_subagents() -> None:
    files = _rendered("generic")
    assert list(files) == ["CODEATLAS.md"]
    text = files["CODEATLAS.md"]
    assert "sub-agent" not in text
    for document in load_core().phases:
        assert f"# {document.title}" in text


def test_cli_name_is_substituted() -> None:
    files = {
        f.path: f.text for f in load_profile("claude").render(load_core(), cli="uv run codeatlas")
    }
    assert "uv run codeatlas check" in files["phases/8-finish.md"]


def test_a_profile_is_one_folder(tmp_path: Path) -> None:
    (tmp_path / "profile.toml").write_text(
        'name = "mine"\nlayout = "single-file"\ndefault_target = "out"\n[templates]\nentry = "P.md"\n'
    )
    (tmp_path / "P.md").write_text("{{procedure}}\n{{phases}}")
    assert (
        main(["skill", "install", "--profile", str(tmp_path), "--target", str(tmp_path / "o")]) == 0
    )
    assert "Phase 4" in (tmp_path / "o" / "P.md").read_text()
    (tmp_path / "profile.toml").write_text('name = "mine"\nlayout = "nope"\ndefault_target = "o"\n')
    with pytest.raises(ProfileError):
        FolderProfile.load(tmp_path).render(load_core())


# ------------------------------------------------------------------ no drift


def _all_text() -> str:
    return "\n".join(_rendered("claude").values())


def test_every_command_the_instructions_use_exists() -> None:
    parser = build_parser()
    used = set(re.findall(r"codeatlas ([a-z]+)", _all_text()))
    assert {"init", "survey", "assemble", "check", "outline", "view"} <= used
    for line in re.findall(r"^\s*(codeatlas [^\n`]+)$", _all_text(), re.M):
        words = re.sub(r"\[[^\]]*\]", "", line).split()[1:]
        command = words[0]
        flags = [w for w in words if w.startswith("--")]
        sub = next(
            a
            for a in parser._subparsers._group_actions[0].choices.items()
            if a[0] == command  # noqa: SLF001
        )[1]
        # A command with its own subcommands, such as `live hints`: read the subcommand's help.
        if sub._subparsers and len(words) > 1:  # noqa: SLF001
            sub = sub._subparsers._group_actions[0].choices.get(words[1], sub)  # noqa: SLF001
        help_text = sub.format_help()
        for flag in flags:
            assert flag in help_text, (command, flag)


def test_every_code_gate_and_tag_the_instructions_name_exists() -> None:
    text = _all_text()
    documented = (REPO / "docs" / "diagnostics.md").read_text()
    for code in set(re.findall(r"\b[EWI]\d{3}\b", text)):
        assert f"| {code} |" in documented, code
    finish = _rendered("claude")["phases/8-finish.md"]
    assert set(re.findall(r"^\| `([a-z-]+)` \|", finish, re.M)) == set(gates())
    for tag in TAGS:
        assert f"`{tag}`" in text


@pytest.mark.parametrize("name", ["claude", "generic"])
def test_finish_runs_history_and_health_in_both_profiles(name: str) -> None:
    text = "\n".join(_rendered(name).values())
    finish = text[text.index("# Phase 8: Finish") :]
    assert "codeatlas history <atlas file> --work <work>" in finish
    assert "codeatlas health <atlas file>" in finish
    assert "| `health` |" in finish and "not in a git repository" in finish


@pytest.mark.parametrize("name", ["claude", "generic"])
def test_scope_uses_the_survey_summary_and_drill_down(name: str) -> None:
    text = "\n".join(_rendered(name).values())
    scope = text[text.index("# Phase 1: Scope") : text.index("# Phase 2")]
    assert "--section entry_points --under <folder>" in scope
    assert "summarised" in scope and "The rest:" in scope


def test_the_one_file_profile_names_no_files_it_does_not_have() -> None:
    generic = _rendered("generic")["CODEATLAS.md"]
    assert "| # | Phase | You leave behind |" in generic
    assert not re.search(r"`(\d\w?-[a-z]+|reference|procedure)\.md`", generic)
    claude = "\n".join(_rendered("claude").values())
    assert "| # | Phase | File | You leave behind |" in claude and "`reference.md`" in claude


@pytest.mark.parametrize("name", ["claude", "generic"])
def test_example_ids_start_with_their_source(name: str) -> None:
    text = "\n".join(_rendered(name).values())
    for key in ("id", "via", "flow"):
        for value in re.findall(rf'"{key}": "([^"<]+)"', text):
            local = value in {"open", "paid", "shipped", "cancelled"}  # lifecycle states
            assert "/" in value or local, f'"{key}": "{value}" has no source prefix'


def test_the_one_file_prompt_prints_each_vocabulary_table_once() -> None:
    from codeatlas.skill.render import vocabulary_values

    generic = _rendered("generic")["CODEATLAS.md"]
    for name, table in vocabulary_values().items():
        assert generic.count(table) == 1, name
    assert "\n\n\n" not in generic
