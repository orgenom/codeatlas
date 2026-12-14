"""The shared path and line helpers every pack uses (ecosystems/shared/paths.py)."""

from __future__ import annotations

import pytest

from codeatlas.explore.ecosystems.shared import paths


@pytest.mark.parametrize(
    ("folder", "relative", "root", "want"),
    [
        ("src", "a.py", ".", "src/a.py"),
        ("src/app", "../lib/b.py", ".", "src/lib/b.py"),
        (".", "./x/y", ".", "x/y"),
        ("", "x\\y.txt", "", "x/y.txt"),
        ("src", "..", ".", "."),
        ("src", "..", "", ""),
        ("", "../../out", ".", "out"),  # a `..` above the root stays at the root
    ],
)
def test_join(folder: str, relative: str, root: str, want: str) -> None:
    assert paths.join(folder, relative, root=root) == want


def test_resolve_strict_refuses_to_climb_out() -> None:
    assert paths.resolve("a", "../../b", strict=True) is None
    assert paths.resolve("a/b", "../c", root="", strict=True) == "a/c"


def test_folders_and_inside() -> None:
    assert paths.folder_of("a.py") == "." and paths.parent("a.py") == ""
    assert paths.folder_of("src/a.py") == paths.parent("src/a.py") == "src"
    assert paths.under("", "x/y") and paths.under(".", "x/y") and paths.under("x", "x/y")
    assert not paths.under("x", "xy/z")
    assert paths.relative_to("x", "x/y/z") == "y/z" and paths.relative_to("x", "q") is None
    assert paths.nearest("a/b/c.ts", ["", "a", "a/b", "a/bc"]) == "a/b"
    assert paths.child(".", "x") == "x" and paths.child("a", "x") == "a/x"
    assert paths.join_parts("", "a", "", "b") == "a/b"


def test_lines() -> None:
    lines = ["{", '  "name": "x",', '  "scripts": {}', "}"]
    assert paths.key_line(lines, "scripts") == 3
    assert paths.line_of(lines, "name") == 2 and paths.line_of(lines, "nope") is None
    assert paths.match_line(lines, r"\s*\"scripts\"") == 3
