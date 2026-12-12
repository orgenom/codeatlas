"""Wails v2: what ``wails.json`` declares, and which Go file a JS binding import means."""

from __future__ import annotations

import json
import re
from typing import Any

from ...refs import RefIndex
from ...survey import Findings, Runtime, SourceFiles, Unit
from .. import resolver

_RUN = re.compile(r"\bwails\.Run\(")
_STRUCT = re.compile(r"^type\s+(\w+)\s+struct\b")
_PACKAGE = re.compile(r"^package\s+(\w+)")
#: wails.json keys worth carrying, and the name they get in the unit's detail.
_KEYS = {
    "outputfilename": "output", "frontend:dir": "frontend_dir", "frontend:install": "frontend_install",
    "frontend:build": "frontend_build", "frontend:dev:watcher": "frontend_dev",
    "frontend:dev:serverUrl": "dev_url", "wailsjsdir": "bindings_dir",
}  # fmt: skip


def _folder(path: str) -> str:
    return path.rpartition("/")[0]


def _under(folder: str, path: str) -> bool:
    return not folder or path.startswith(folder + "/")


def _app(files: SourceFiles, conf: str) -> Findings:
    found = Findings()
    try:
        data = json.loads(files.text(conf) or "")
    except json.JSONDecodeError:
        return found
    if not isinstance(data, dict):
        return found
    folder = _folder(conf)
    name = data.get("name") if isinstance(data.get("name"), str) and data.get("name") else None
    name = name or folder.rsplit("/", 1)[-1] or files.root.name
    detail: dict[str, Any] = {
        new: data[key] for key, new in _KEYS.items() if isinstance(data.get(key), str) and data[key]
    }
    frontend = f"{folder}/frontend".lstrip("/")
    if "frontend_dir" not in detail and any(f.startswith(frontend + "/") for f in files.files):
        detail["frontend_dir"] = "frontend"
    found.units.append(Unit("wails-app", name, folder or ".", conf, ["wails", "go"], detail))
    common = {"shell": "wails", "app": name}
    for path in files.with_suffix(".go"):
        if not _under(folder, path):
            continue
        line = next((n for n, text in enumerate(files.lines(path), 1) if _RUN.search(text)), None)
        if line:
            found.runtime.append(
                Runtime("process", f"{name}:backend", path, line, {**common, "role": "backend"})
            )
            break
    view = {k: detail[k] for k in ("frontend_dir", "dev_url") if k in detail}
    found.runtime.append(
        Runtime("process", f"{name}:webview", conf, 1, {**common, "role": "webview", **view})
    )
    return found


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    for conf in files.named("wails.json"):
        found.extend(_app(files, conf))
    return found


def _structs(index: RefIndex) -> dict[tuple[str, str], list[str]]:
    """``{(package, struct): files declaring it}`` over the source's Go files."""
    if "wails-structs" not in index.cache:
        table: dict[tuple[str, str], list[str]] = {}
        for path in index.files.with_suffix(".go"):
            package = ""
            for line in index.files.lines(path):
                match = _PACKAGE.match(line)
                if match and not package:
                    package = match.group(1)
                match = _STRUCT.match(line)
                if match:
                    table.setdefault((package, match.group(1)), []).append(path)
        index.cache["wails-structs"] = table
    return index.cache["wails-structs"]


@resolver("wails-binding")
def wails_binding(index: RefIndex, origin: str, target: str) -> list[str]:
    """``wailsjs/go/<package>/<Struct>``: the Go file that declares that struct."""
    parts = target.split("/")
    if len(parts) < 2:
        return []
    return _structs(index).get((parts[-2], parts[-1]), [])
