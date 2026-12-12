"""JSON with comments and trailing commas: tsconfig, turbo.json, the files Nx reads."""

from __future__ import annotations

import json
import re
from typing import Any

_COMMENT = re.compile(r'"(?:\\.|[^"\\])*"|//[^\n]*|/\*.*?\*/', re.DOTALL)
_TRAILING = re.compile(r'"(?:\\.|[^"\\])*"|,(?=\s*[}\]])')


def _keep_strings(match: re.Match[str]) -> str:
    return match.group(0) if match.group(0).startswith('"') else ""


def read_jsonc(text: str | None) -> dict[str, Any] | None:
    """JSON with ``//`` and ``/* */`` comments and trailing commas. None if it is not an object."""
    bare = _TRAILING.sub(_keep_strings, _COMMENT.sub(_keep_strings, text or ""))
    try:
        data = json.loads(bare)
    except json.JSONDecodeError:
        return None
    return data if isinstance(data, dict) else None
