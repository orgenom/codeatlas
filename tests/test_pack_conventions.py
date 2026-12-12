"""Conventions every ecosystem pack follows, checked over all of them."""

from __future__ import annotations

import ast
import re
import tomllib
from pathlib import Path

import pytest

from codeatlas.explore.ecosystems import (
    LITERAL_KINDS,
    RUNTIME_KINDS,
    ecosystems,
    kind_is_known,
)

ECO = Path(__file__).resolve().parent.parent / "src" / "codeatlas" / "explore" / "ecosystems"
PACKS = sorted(p.parent for p in ECO.glob("*/pack.toml"))


def _first_args(call_names: set[str]) -> list[tuple[str, str]]:
    """``(kind, where)`` for every call like ``Literal("route", ...)`` written in a pack."""
    out: list[tuple[str, str]] = []
    for file in ECO.rglob("*.py"):
        for node in ast.walk(ast.parse(file.read_text(encoding="utf-8"))):
            if not (isinstance(node, ast.Call) and node.args):
                continue
            name = getattr(node.func, "id", None) or getattr(node.func, "attr", None)
            if name not in call_names:
                continue
            first = node.args[0]
            options = [first.body, first.orelse] if isinstance(first, ast.IfExp) else [first]
            for option in options:
                if isinstance(option, ast.Constant) and isinstance(option.value, str):
                    out.append((option.value, f"{file.relative_to(ECO)}:{node.lineno}"))
    return out


def test_pack_name_is_its_folder_name() -> None:
    for folder in PACKS:
        data = tomllib.loads((folder / "pack.toml").read_text(encoding="utf-8"))
        assert data["name"] == folder.name, folder


def test_packs_share_code_only_through_the_shared_folder() -> None:
    """A pack never imports another pack's detect.py, and shared code never imports a pack."""
    packs = {p.name for p in PACKS}
    for file in ECO.rglob("*.py"):
        tree = ast.parse(file.read_text(encoding="utf-8"))
        for node in ast.walk(tree):
            if isinstance(node, ast.ImportFrom) and node.level >= 2 and node.module:
                first = node.module.split(".")[0]
                assert first not in packs or first == file.parent.name, (
                    f"{file.relative_to(ECO)} imports from the {first} pack: move it to shared/"
                )


def test_literal_kinds_are_shared_or_stack_prefixed() -> None:
    names = list(ecosystems())
    rows = [
        (row["kind"], str(folder.name))
        for folder in PACKS
        for row in tomllib.loads((folder / "pack.toml").read_text(encoding="utf-8")).get(
            "literals", []
        )
    ]
    rows += _first_args({"Literal", "literal"})
    unknown = sorted({(k, w) for k, w in rows if not kind_is_known(k, LITERAL_KINDS, names)})
    assert not unknown, f"Add the kind to LITERAL_KINDS or prefix it with its stack: {unknown}"


def test_runtime_kinds_are_shared_or_stack_prefixed() -> None:
    names = list(ecosystems())
    rows = _first_args({"Runtime", "row"})
    unknown = sorted({(k, w) for k, w in rows if not kind_is_known(k, RUNTIME_KINDS, names)})
    assert not unknown, f"Add the kind to RUNTIME_KINDS or prefix it with its stack: {unknown}"


@pytest.mark.parametrize("kind", ["route", "k8s-host", "aws-state-machine", "unity-scene"])
def test_known_kinds(kind: str) -> None:
    assert kind_is_known(kind, LITERAL_KINDS + RUNTIME_KINDS)


@pytest.mark.parametrize("kind", ["proxy-target", "store", "environment", "k8s-", "routes"])
def test_unknown_kinds(kind: str) -> None:
    assert not kind_is_known(kind, LITERAL_KINDS + RUNTIME_KINDS)


def test_the_extending_doc_lists_the_shared_kinds() -> None:
    doc = (ECO.parents[3] / "docs" / "extending.md").read_text(encoding="utf-8")
    for kind in LITERAL_KINDS + RUNTIME_KINDS:
        assert re.search(rf"`{re.escape(kind)}`", doc), kind
