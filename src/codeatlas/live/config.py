"""``<name>.live.json``: where live data comes from and how to place it.

It sits beside the atlas and holds no secrets. A secret is named, as
``env:NAME`` (an environment variable) or ``keyring:service/user`` (the OS
keychain, when the ``keyring`` package is installed), and read when the
adapter starts. Nothing secret is ever sent to the page.
"""

from __future__ import annotations

import json
import os
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

LIVE_VERSION = "0.1.0"


class ConfigError(Exception):
    pass


@dataclass
class Rule:
    """``match`` attribute globs (all must hold) place an event on ``entity``, or drop it."""

    match: dict[str, str]
    entity: str | None = None
    ignore: bool = False
    kinds: list[str] = field(default_factory=list)
    index: int = 0


@dataclass
class SourceConfig:
    id: str
    adapter: str
    options: dict[str, Any]


@dataclass
class LiveConfig:
    sources: list[SourceConfig] = field(default_factory=list)
    rules: list[Rule] = field(default_factory=list)
    redact: list[re.Pattern[str]] = field(default_factory=list)
    #: Known limits for things with a level, such as a database's disk: entity id to number.
    capacity: dict[str, float] = field(default_factory=dict)
    #: Error rate (0 to 1) over which a station is drawn hot.
    error_threshold: float = 0.01
    path: Path | None = None

    @classmethod
    def empty(cls) -> LiveConfig:
        return cls()


def config_path(atlas: Path) -> Path:
    name = atlas.name
    for suffix in (".atlas.json", ".json"):
        if name.endswith(suffix):
            name = name[: -len(suffix)]
            break
    return atlas.with_name(f"{name}.live.json")


def parse(data: Any, path: Path | None = None) -> LiveConfig:
    if not isinstance(data, dict):
        raise ConfigError("the live file must hold a JSON object")
    where = f"{path}: " if path else ""
    sources: list[SourceConfig] = []
    seen: set[str] = set()
    for i, raw in enumerate(data.get("sources") or []):
        if not isinstance(raw, dict) or not raw.get("adapter"):
            raise ConfigError(f"{where}sources[{i}] needs an 'adapter'")
        ident = str(raw.get("id") or raw["adapter"])
        if ident in seen:
            raise ConfigError(f"{where}two sources are called '{ident}'")
        seen.add(ident)
        options = {k: v for k, v in raw.items() if k not in ("id", "adapter")}
        sources.append(SourceConfig(ident, str(raw["adapter"]), options))
    rules: list[Rule] = []
    for i, raw in enumerate(data.get("rules") or []):
        if not isinstance(raw, dict) or not isinstance(raw.get("match"), dict) or not raw["match"]:
            raise ConfigError(f"{where}rules[{i}] needs a non-empty 'match' object")
        if not raw.get("entity") and not raw.get("ignore"):
            raise ConfigError(f"{where}rules[{i}] needs 'entity' or 'ignore': true")
        rules.append(
            Rule(
                match={str(k): str(v) for k, v in raw["match"].items()},
                entity=raw.get("entity"),
                ignore=bool(raw.get("ignore")),
                kinds=[str(k) for k in raw.get("kinds") or []],
                index=i + 1,
            )
        )
    redact: list[re.Pattern[str]] = []
    for i, pattern in enumerate(data.get("redact") or []):
        try:
            redact.append(re.compile(str(pattern)))
        except re.error as exc:
            raise ConfigError(f"{where}redact[{i}] is not a regular expression: {exc}") from exc
    capacity = {str(k): float(v) for k, v in (data.get("capacity") or {}).items()}
    threshold = float(data.get("error_threshold", 0.01))
    return LiveConfig(sources, rules, redact, capacity, threshold, path)


def load(path: Path) -> LiveConfig:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except OSError as exc:
        raise ConfigError(f"{path}: {exc}") from exc
    except json.JSONDecodeError as exc:
        raise ConfigError(f"{path}: not JSON: {exc}") from exc
    return parse(data, path)


def secret(value: Any) -> str | None:
    """Resolve ``env:NAME`` or ``keyring:service/user``. Plain text is refused: it would end up in a
    shared file.
    """
    if value is None or value == "":
        return None
    text = str(value)
    if text.startswith("env:"):
        found = os.environ.get(text[4:])
        if found is None:
            raise ConfigError(f"environment variable {text[4:]} is not set")
        return found
    if text.startswith("keyring:"):
        try:
            import keyring  # type: ignore[import-not-found]
        except ImportError as exc:
            raise ConfigError("keyring: secrets need the 'keyring' package") from exc
        service, _, user = text[8:].partition("/")
        found = keyring.get_password(service, user)
        if found is None:
            raise ConfigError(f"no keychain entry for {text[8:]}")
        return str(found)
    raise ConfigError(
        "secrets must be written as env:NAME or keyring:service/user, never in the file itself"
    )
