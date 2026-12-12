"""Symfony: the application unit, its bundles and entities, Doctrine migrations, YAML routes."""

from __future__ import annotations

import re
from typing import Any

from ...refs import RefIndex
from ...survey import EntryPoint, Findings, SourceFiles, Unit
from .. import resolver
from ..shared.migration_sets import migration_set, under
from ..shared.php_composer import Composer, requiring, unit_root

_BUNDLE = re.compile(r"^\s*\\?([\w\\]+)::class\s*=>")
_ENTITY = re.compile(r"^\s*(?:#\[|\*\s*@)ORM\\Entity\b")
_CLASS = re.compile(r"^(?:final\s+|abstract\s+)?class\s+(\w+)")
_ROUTE = re.compile(r"""^\s+(?:path:\s*['"]?/|resource:)""")
_MIGRATE = "Someone or the deploy runs `php bin/console doctrine:migrations:migrate`."
#: How many names a unit carries. The counts are always exact.
NAMES = 12


def _at(folder: str, relative: str) -> str:
    return relative if folder in (".", "") else f"{folder}/{relative}"


def _bundles(files: SourceFiles, app: str) -> list[str]:
    """Short names of the bundles ``config/bundles.php`` switches on."""
    lines = files.lines(_at(app, "config/bundles.php"))
    return [m.group(1).rsplit("\\", 1)[-1] for line in lines if (m := _BUNDLE.match(line))]


def _entities(files: SourceFiles, app: str) -> list[str]:
    """Classes under ``src/`` that carry Doctrine's entity mapping."""
    out: list[str] = []
    prefix = _at(app, "src/")
    for path in files.with_suffix(".php"):
        if not path.startswith(prefix):
            continue
        mapped = False
        for line in files.lines(path):
            mapped = mapped or bool(_ENTITY.match(line))
            named = _CLASS.match(line) if mapped else None
            if named:
                out.append(named.group(1))
                break
    return out


def _unit(files: SourceFiles, composer: Composer) -> Unit:
    app = composer.folder
    bundles, entities = _bundles(files, app), _entities(files, app)
    detail: dict[str, Any] = {
        "framework": composer.require.get("symfony/framework-bundle"),
        "bundles": bundles[:NAMES],
        "bundle_count": len(bundles),
        "entities": entities[:NAMES],
        "entity_count": len(entities),
    }
    extras = {"doctrine/orm": "doctrine", "symfony/messenger": "messenger", "symfony/twig-bundle": "twig",
              "api-platform/core": "api-platform", "symfony/scheduler": "scheduler"}  # fmt: skip
    tech = ["php", "symfony"] + [t for package, t in extras.items() if package in composer.require]
    return Unit("symfony-app", composer.name, app, composer.manifest, tech, detail)


def _route_files(files: SourceFiles, app: str) -> list[EntryPoint]:
    """One candidate per YAML route file that declares a path or imports controllers."""
    out: list[EntryPoint] = []
    config = _at(app, "config/")
    for path in files.with_suffix(".yaml", ".yml"):
        inside = path[len(config) :] if path.startswith(config) else ""
        if not (inside.startswith("routes/") or inside.rsplit(".", 1)[0] == "routes"):
            continue
        hits = [n for n, line in enumerate(files.lines(path), start=1) if _ROUTE.match(line)]
        if hits:
            out.append(
                EntryPoint("http-routes", path, path, hits[0], "A client sends a request.",
                           len(hits), "request")
            )  # fmt: skip
    return out


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    for composer in requiring(files, "symfony/framework-bundle"):
        app = composer.folder
        found.units.append(_unit(files, composer))
        found.entry_points += _route_files(files, app)
        folder = _at(app, "migrations")
        members = [m for m in under(files, folder, (".php",)) if "/Version" in f"/{m}"]
        found.extend(
            migration_set(files, "doctrine-migrations", folder, composer.manifest, members,
                          "doctrine", _MIGRATE)
        )  # fmt: skip
    return found


@resolver("symfony-resource")
def resource(index: RefIndex, origin: str, target: str) -> str | list[str] | None:
    """A file a route file imports, or the PHP files of the folder it imports."""
    path = index.join(origin.rpartition("/")[0], target)
    if index.exists(path):
        return path
    return sorted(p for p in index.all if p.startswith(path + "/") and p.endswith(".php"))


@resolver("symfony-template")
def template(index: RefIndex, origin: str, target: str) -> str | None:
    path = index.join(unit_root(index, origin), f"templates/{target}")
    return path if index.exists(path) else None
