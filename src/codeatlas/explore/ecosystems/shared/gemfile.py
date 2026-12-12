"""The gems a Gemfile names, with groups and path options."""

from __future__ import annotations

import re

_GEM = re.compile(r"""^\s*gem\s*\(?\s*["']([\w.-]+)["'](.*)""")


_GROUP_BLOCK = re.compile(r"^\s*group\s*\(?\s*(.+?)\)?\s+do\b")


_BLOCK = re.compile(r"\bdo\s*(?:\|[^|]*\|)?\s*$")


_SYMBOLS = re.compile(r""":(\w+)|["'](\w+)["']""")


_GROUP_OPTION = re.compile(r"\bgroups?:\s*(\[[^\]]*\]|:\w+|[\"']\w+[\"'])")


_PATH_OPTION = re.compile(r"""\bpath:\s*["']([^"']+)["']""")


def _symbols(text: str) -> list[str]:
    return [a or b for a, b in _SYMBOLS.findall(text)]


def gemfile_gems(lines: list[str]) -> list[tuple[str, int, list[str], str | None]]:
    """``(gem, line, groups, path option)`` for every `gem` line. No groups means the default one."""
    out: list[tuple[str, int, list[str], str | None]] = []
    blocks: list[tuple[int, list[str]]] = []  # indent of an open block, and the groups it adds
    for number, raw in enumerate(lines, start=1):
        line = raw.split(" #", 1)[0].rstrip()
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        indent = len(line) - len(line.lstrip())
        while blocks and blocks[-1][0] >= indent:
            blocks.pop()  # the block's own `end` is at its indent and closes it
        group = _GROUP_BLOCK.match(line)
        if group:
            blocks.append((indent, _symbols(group.group(1))))
            continue
        if _BLOCK.search(line):
            blocks.append((indent, []))  # source, platforms, path, git, install_if
            continue
        gem = _GEM.match(line)
        if not gem:
            continue
        groups = [name for _, names in blocks for name in names]
        option = _GROUP_OPTION.search(gem.group(2))
        if option:
            groups += _symbols(option.group(1))
        path = _PATH_OPTION.search(gem.group(2))
        out.append((gem.group(1), number, groups, path.group(1) if path else None))
    return out
