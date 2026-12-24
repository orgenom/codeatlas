from __future__ import annotations

import json
import os
import shutil
import subprocess
from pathlib import Path

import pytest

from codeatlas.changes import Changes
from codeatlas.vocab import Registry, load_registry

REPO = Path(__file__).resolve().parent.parent
EXAMPLES = REPO / "examples"


@pytest.fixture(scope="session")
def registry() -> Registry:
    return load_registry(entry_points=False)


class Project:
    """The tiny example's code in a repository of its own, with its map, and an ``origin``."""

    def __init__(self, folder: Path) -> None:
        self.root = folder / "project"
        self.origin = folder / "origin.git"
        self.atlas = self.root / "docs" / "tiny.atlas.json"
        if not self.root.is_dir():
            self._make()
        self.git("remote", "set-url", "origin", str(self.origin))
        self.doc = json.loads(self.atlas.read_text(encoding="utf-8"))

    def _make(self) -> None:
        shutil.copytree(EXAMPLES / "tiny" / "project", self.root)
        self.git("init", "-q", "-b", "main")
        self.commit("first")
        self.atlas.parent.mkdir(exist_ok=True)
        tiny = EXAMPLES / "tiny" / "tiny.atlas.json"
        self.doc = json.loads(tiny.read_text(encoding="utf-8"))
        self.doc["sources"][0]["revision"] = self.head
        self.save()
        self.commit("the map")
        self.git("clone", "-q", "--bare", str(self.root), str(self.origin))
        self.git("remote", "add", "origin", str(self.origin))
        self.git("fetch", "-q", "origin")

    def git(self, *args: str) -> str:
        who = ["-c", "user.name=t", "-c", "user.email=t@example.invalid"]
        done = subprocess.run(["git", "-C", str(self.root), *who, *args], check=True,
                              capture_output=True, text=True)  # fmt: skip
        return done.stdout.strip()

    def commit(self, message: str) -> None:
        self.git("add", "-A")
        self.git("commit", "-q", "--allow-empty", "-m", message)

    @property
    def head(self) -> str:
        return self.git("rev-parse", "HEAD")

    def save(self) -> None:
        self.atlas.write_text(json.dumps(self.doc), encoding="utf-8")

    def add(self, path: str, text: str = "# more\n") -> None:
        """Add a line to a file, making it when it is new."""
        file = self.root / path
        file.parent.mkdir(parents=True, exist_ok=True)
        with file.open("a", encoding="utf-8", newline="\n") as handle:
            handle.write(text)

    @property
    def changes(self) -> Changes:
        return Changes(self.doc, {"tinytodo": self.root}, self.atlas)


@pytest.fixture(scope="session")
def _project(tmp_path_factory: pytest.TempPathFactory) -> Path:
    if shutil.which("git") is None:
        pytest.skip("needs git")
    return Project(tmp_path_factory.mktemp("project")).root.parent


@pytest.fixture
def project(_project: Path, tmp_path: Path) -> Project:
    """A repository to change and commit in, with a map of it."""
    shutil.copytree(_project, tmp_path, dirs_exist_ok=True)
    return Project(tmp_path)


def pytest_addoption(parser: pytest.Parser) -> None:
    parser.addoption(
        "--realrepo",
        action="store_true",
        help="also run the realrepo checks: clone pinned public repositories and survey them",
    )


def pytest_configure(config: pytest.Config) -> None:
    config.addinivalue_line(
        "markers",
        "realrepo: clones a pinned public repository (network). Skipped unless --realrepo "
        "or CODEATLAS_REALREPO=1, and skipped when the clone fails (offline).",
    )


def pytest_collection_modifyitems(config: pytest.Config, items: list[pytest.Item]) -> None:
    if config.getoption("--realrepo") or os.environ.get("CODEATLAS_REALREPO") == "1":
        return
    skip = pytest.mark.skip(reason="real-repository check: opt in with --realrepo")
    for item in items:
        if "realrepo" in item.keywords:
            item.add_marker(skip)
