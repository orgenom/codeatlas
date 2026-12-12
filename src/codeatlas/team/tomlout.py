"""Just enough TOML writing to show team file entries a person can paste.

Python reads TOML but does not write it, and the entries here are simple: strings,
numbers, booleans, lists of those, small tables, and lists of tables (guide beats).
"""

from __future__ import annotations

import json
from typing import Any


def _value(value: Any) -> str:
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, int | float):
        return repr(value)
    if isinstance(value, str):
        return json.dumps(value, ensure_ascii=False)
    if isinstance(value, dict):
        return "{ " + ", ".join(f"{_key(k)} = {_value(v)}" for k, v in value.items()) + " }"
    if isinstance(value, list | tuple):
        return "[" + ", ".join(_value(v) for v in value) + "]"
    raise TypeError(f"cannot write {type(value).__name__} as TOML")


def _key(key: str) -> str:
    if key in ("x-find", "x-until", "x-after", "x-nth"):
        key = key[2:]  # a quote kept unresolved by teamfile._quotes
    return key if key.replace("_", "").replace("-", "").isalnum() else json.dumps(key)


def table(section: str, item: dict[str, Any]) -> str:
    """One ``[[section]]`` entry. Lists of tables (such as guide beats) become sub-tables."""
    plain = {
        k: v
        for k, v in item.items()
        if not (isinstance(v, list) and v and all(isinstance(x, dict) for x in v) and k == "beats")
    }
    nested = {k: v for k, v in item.items() if k not in plain}
    lines = [f"[[{section}]]"] + [f"{_key(k)} = {_value(v)}" for k, v in plain.items()]
    for key, rows in nested.items():
        for row in rows:
            lines.append("")
            lines.append(f"[[{section}.{key}]]")
            lines += [f"{_key(k)} = {_value(v)}" for k, v in row.items()]
    return "\n".join(lines)
