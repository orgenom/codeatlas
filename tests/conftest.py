from __future__ import annotations

import os
from pathlib import Path

import pytest

from codeatlas.vocab import Registry, load_registry

REPO = Path(__file__).resolve().parent.parent
EXAMPLES = REPO / "examples"


@pytest.fixture(scope="session")
def registry() -> Registry:
    return load_registry(entry_points=False)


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
