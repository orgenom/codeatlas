"""Neutralinojs: what ``neutralino.config.json`` declares, and the page the window loads."""

from __future__ import annotations

import json
from typing import Any

from ...refs import RefIndex
from ...survey import Findings, Literal, Runtime, SourceFiles, Unit
from .. import resolver


def _folder(path: str) -> str:
    return path.rpartition("/")[0]


def _config(text: str | None) -> dict[str, Any]:
    try:
        data = json.loads(text or "")
    except json.JSONDecodeError:
        return {}
    return data if isinstance(data, dict) else {}


def _line_of(lines: list[str], word: str) -> int | None:
    return next((n for n, text in enumerate(lines, 1) if word in text), None)


def _app(files: SourceFiles, conf: str) -> Findings:
    found = Findings()
    data = _config(files.text(conf))
    if not data:
        return found
    lines = files.lines(conf)
    folder = _folder(conf)
    cli = data.get("cli")
    cli = cli if isinstance(cli, dict) else {}
    name = (
        cli.get("binaryName")
        or data.get("applicationId")
        or folder.rsplit("/", 1)[-1]
        or files.root.name
    )
    detail: dict[str, Any] = {}
    for key, new in (("applicationId", "application_id"), ("defaultMode", "mode"), ("url", "url"),
                     ("documentRoot", "document_root")):  # fmt: skip
        if isinstance(data.get(key), str) and data[key]:
            detail[new] = data[key]
    allow = [a for a in data.get("nativeAllowList") or [] if isinstance(a, str)]
    if allow:
        detail["native_allow_list"] = allow
    extensions = [e for e in data.get("extensions") or [] if isinstance(e, dict) and e.get("id")]
    if extensions:
        detail["extensions"] = [str(e["id"]) for e in extensions]
    found.units.append(
        Unit("neutralino-app", str(name), folder or ".", conf, ["neutralino"], detail)
    )
    common = {"shell": "neutralino", "app": str(name)}
    view = {k: detail[k] for k in ("url", "mode") if k in detail}
    found.runtime.append(
        Runtime(
            "process",
            f"{name}:webview",
            conf,
            _line_of(lines, '"url"'),
            {**common, "role": "webview", **view},
        )
    )
    for extension in extensions:
        ident = str(extension["id"])
        command = extension.get("command") or extension.get("commandLinux") or ""
        found.runtime.append(
            Runtime("process", f"{name}:{ident}", conf, _line_of(lines, ident),
                    {**common, "role": "extension", "command": str(command)})
        )  # fmt: skip
    port = data.get("port")
    if isinstance(port, int) and port > 0:  # 0 means "pick a free port"
        found.literals.append(Literal("port", str(port), conf, _line_of(lines, '"port"')))
    return found


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    for conf in files.named("neutralino.config.json"):
        found.extend(_app(files, conf))
    return found


@resolver("neutralino-page")
def neutralino_page(index: RefIndex, origin: str, target: str) -> str | None:
    """``"url": "/resources/index.html"``: from the config's folder, or its ``documentRoot``."""
    folder = _folder(origin)
    root = _config(index.files.text(origin)).get("documentRoot")
    page = target.split("?", 1)[0].lstrip("/")
    bases = [index.join(folder, root)] if isinstance(root, str) and root else []
    for base in (*bases, folder):
        path = index.join(base, page)
        for candidate in (path, f"{path}/index.html".lstrip("/")):
            if index.exists(candidate):
                return candidate
    return None
