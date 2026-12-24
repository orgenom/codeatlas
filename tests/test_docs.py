"""The front door: what a newcomer reads must install, link and stay short."""

from __future__ import annotations

import argparse
import re
import tomllib
from pathlib import Path

import pytest

from codeatlas.cli import build_parser

ROOT = Path(__file__).parent.parent
PAGES = sorted(
    [*ROOT.glob("*.md"), *(ROOT / "docs").rglob("*.md"), *(ROOT / ".github").rglob("*.md")]
)
#: One line in the changelog says what is different for a user; the rest goes in the pull request.
CHANGELOG_WORDS = 60


def _prose(page: Path) -> str:
    """A page without its code blocks, whose `#` lines are comments and not headings."""
    return re.sub(r"^```.*?^```", "", page.read_text(encoding="utf-8"), flags=re.M | re.S)


def _anchors(page: Path) -> set[str]:
    """The heading anchors GitHub gives a page."""
    found: set[str] = set()
    for heading in re.findall(r"^#{1,6} (.+)$", _prose(page), re.M):
        text = re.sub(r"\[([^\]]*)\]\([^)]*\)", r"\1", heading).strip().lower()
        slug = re.sub(r"[^\w\- ]", "", text).replace(" ", "-")
        n = 0
        while (slug if not n else f"{slug}-{n}") in found:
            n += 1
        found.add(slug if not n else f"{slug}-{n}")
    return found


def test_the_readme_installs_the_current_version() -> None:
    version = tomllib.loads((ROOT / "pyproject.toml").read_text("utf-8"))["project"]["version"]
    readme = (ROOT / "README.md").read_text(encoding="utf-8")
    lines = re.findall(r"^uv tool install \S*/v([^/]+)/codeatlas-(.+?)-py3\S*$", readme, re.M)
    assert lines == [(version, version)], (
        f"README.md's install line must name {version}, the version in pyproject.toml"
    )
    assert set(re.findall(r"newer than (\d+\.\d+\.\d+)", readme)) <= {version}, (
        "README.md still says a released command is yet to come"
    )


@pytest.mark.parametrize("page", PAGES, ids=lambda p: p.relative_to(ROOT).as_posix())
def test_links_between_the_docs_work(page: Path) -> None:
    broken: list[str] = []
    for target in re.findall(r"\]\(([^)\s]+)\)", _prose(page)):
        if re.match(r"[a-z]+:", target):
            continue
        path, _, anchor = target.partition("#")
        file = (page.parent / path).resolve() if path else page
        if not file.exists() or (anchor and file.suffix == ".md" and anchor not in _anchors(file)):
            broken.append(target)
    assert not broken, f"{page.relative_to(ROOT)} links to {broken}, which is not there"


def test_every_command_is_in_the_command_list() -> None:
    text = (ROOT / "docs" / "commands.md").read_text(encoding="utf-8")
    subs = next(
        a for a in build_parser()._actions if isinstance(a, argparse._SubParsersAction)
    )
    missing = [name for name in subs.choices if f"`codeatlas {name}" not in text]
    assert not missing, f"docs/commands.md has no line for {missing}"


def test_changelog_entries_are_short() -> None:
    text = (ROOT / "CHANGELOG.md").read_text(encoding="utf-8")
    long = [
        f"{len(entry.split())} words: {entry[:70]}..."
        for entry in re.findall(r"^- .*(?:\n(?!- |#|\n).*)*", text, re.M)
        if len(entry.split()) > CHANGELOG_WORDS
    ]
    assert not long, (
        f"CHANGELOG.md takes one line of at most {CHANGELOG_WORDS} words per change, "
        f"for users; put the rest in the pull request. Too long: {long}"
    )
