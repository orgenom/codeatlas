"""Laravel: the application unit, its models, migrations, listeners, and the stores it names.

The tables in ``pack.toml`` find lines. This module finds what needs a folder or a count
(one candidate for all migrations, one for all listeners), what needs two files read together
(``config/database.php`` and ``.env.example``), and resolves Laravel's string conventions:
``'UserController@show'``, ``view('users.index')``, ``<x-alert>``, ``Inertia::render('Users/Index')``.
"""

from __future__ import annotations

import re
from typing import Any

from ...refs import RefIndex
from ...survey import EntryPoint, Findings, Runtime, SourceFiles, Unit
from .. import resolver
from ..shared.datastores import engine_of
from ..shared.migration_sets import migration_set, under
from ..shared.php_composer import Composer, class_file, requiring, unit_root

#: Laravel's driver names that the datastore pack does not already know.
_DRIVERS = {"pgsql": "postgresql", "sqlsrv": "sqlserver"}
#: Queue connections that are a broker of their own. `sync` and `database` are not.
_BROKERS = ("redis", "sqs", "beanstalkd", "rabbitmq", "kafka")
_MODEL = re.compile(
    r"^(?:final\s+|abstract\s+)?class\s+(\w+)\s+extends\s+(?:Model|Authenticatable|Pivot|MorphPivot)\b"
)
_DEFAULT = r"""^\s*['"]default['"]\s*=>\s*(?:env\(\s*['"]%s['"]\s*,\s*)?['"]([\w-]+)['"]"""
_ENV_LINE = r"^%s=[\"']?([\w-]+)"
_MIGRATE = "Someone or the deploy runs `php artisan migrate`."
_LISTEN = "An event is dispatched and the dispatcher calls the listeners mapped to it."
#: How many model names a unit carries. The count is always exact.
MODEL_NAMES = 12
PAGE_SUFFIXES = (".vue", ".tsx", ".jsx", ".svelte", ".ts", ".js")


def _at(folder: str, relative: str) -> str:
    return relative if folder in (".", "") else f"{folder}/{relative}"


def _setting(
    files: SourceFiles, app: str, config: str, variable: str
) -> tuple[str, str, int, str] | None:
    """``(value, path, line, proof)`` of one setting. ``.env.example`` is what a deployment is
    told to set, so it wins over the fallback written in the config file."""
    sources = (
        (_at(app, ".env.example"), re.compile(_ENV_LINE % variable), f".env.example {variable}"),
        (_at(app, f"config/{config}.php"), re.compile(_DEFAULT % variable), f"config/{config}.php default"),
    )  # fmt: skip
    for path, pattern, proof in sources:
        for number, line in enumerate(files.lines(path), start=1):
            match = pattern.match(line)
            if match:
                return match.group(1), path, number, proof
    return None


def _store(files: SourceFiles, app: str) -> list[Runtime]:
    """The default database connection, when its driver names an engine."""
    setting = _setting(files, app, "database", "DB_CONNECTION")
    engine = (_DRIVERS.get(setting[0]) or engine_of(setting[0])) if setting else None
    if not setting or not engine:
        return []
    value, path, line, proof = setting
    detail = {"engine": engine, "connection": value, "proof": proof}
    return [Runtime("datastore", engine, path, line, detail)]


def _broker(files: SourceFiles, app: str) -> tuple[list[Runtime], str | None]:
    """The queue connection, and a broker row when the connection is one."""
    setting = _setting(files, app, "queue", "QUEUE_CONNECTION")
    if not setting:
        return [], None
    value, path, line, proof = setting
    if value not in _BROKERS:
        return [], value
    detail = {"engine": value, "role": "queue", "proof": proof}
    return [Runtime("broker", value, path, line, detail)], value


def _models(files: SourceFiles, app: str) -> list[str]:
    prefix = _at(app, "app/")
    return [
        match.group(1)
        for path in files.with_suffix(".php")
        if path.startswith(prefix)
        for line in files.lines(path)
        if (match := _MODEL.match(line))
    ]


def _structure(files: SourceFiles, app: str) -> str:
    """Which of the two application layouts this is. It decides where middleware and schedules live."""
    if "Application::configure" in (files.text(_at(app, "bootstrap/app.php")) or ""):
        return "bootstrap/app.php (Laravel 11+)"
    if _at(app, "app/Http/Kernel.php") in files.files:
        return "app/Http/Kernel.php (Laravel 10 and earlier)"
    return "unknown"


def _unit(files: SourceFiles, composer: Composer, queue: str | None) -> Unit:
    app = composer.folder
    models = _models(files, app)
    prefix = _at(app, "routes/")
    detail: dict[str, Any] = {
        "framework": composer.require.get("laravel/framework"),
        "structure": _structure(files, app),
        "route_files": sorted(f[len(prefix) :] for f in files.with_suffix(".php") if f.startswith(prefix)),
        "models": models[:MODEL_NAMES],
        "model_count": len(models),
    }  # fmt: skip
    if queue:
        detail["queue_connection"] = queue
    extras = {"livewire/livewire": "livewire", "inertiajs/inertia-laravel": "inertia",
              "laravel/horizon": "horizon", "laravel/reverb": "reverb", "laravel/octane": "octane"}  # fmt: skip
    tech = ["php", "laravel"] + [t for package, t in extras.items() if package in composer.require]
    return Unit("laravel-app", composer.name, app, composer.manifest, tech, detail)


def _listeners(files: SourceFiles, app: str) -> list[EntryPoint]:
    """One candidate for every class under ``app/Listeners``: Laravel finds them by folder."""
    prefix = _at(app, "app/Listeners/")
    paths = sorted(f for f in files.with_suffix(".php") if f.startswith(prefix))
    if not paths:
        return []
    name = f"{len(paths)} listeners in {prefix.rstrip('/')}"
    return [EntryPoint("event-listeners", name, paths[0], 1, _LISTEN, len(paths), "event")]


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    for composer in requiring(files, "laravel/framework"):
        app = composer.folder
        brokers, queue = _broker(files, app)
        found.units.append(_unit(files, composer, queue))
        found.runtime += _store(files, app) + brokers
        found.entry_points += _listeners(files, app)
        folder = _at(app, "database/migrations")
        members = under(files, folder, (".php",))
        found.extend(
            migration_set(files, "laravel-migrations", folder, composer.manifest, members,
                          "laravel", _MIGRATE)
        )  # fmt: skip
    return found


# -- Laravel's string conventions ------------------------------------------------------------


def _first(index: RefIndex, candidates: list[str]) -> str | None:
    return next((path for path in candidates if index.exists(path)), None)


def _studly(name: str) -> str:
    """``orders.line-item`` as Laravel turns it into a class path: ``Orders/LineItem``."""
    parts = [
        "".join(w[:1].upper() + w[1:] for w in re.split(r"[-_]", part)) for part in name.split(".")
    ]
    return "/".join(parts)


@resolver("laravel-controller")
def controller(index: RefIndex, origin: str, target: str) -> str | None:
    """A controller named in a string: under ``App\\Http\\Controllers`` unless it is a full name."""
    name = target.lstrip("\\")
    return class_file(index, f"App\\Http\\Controllers\\{name}") or class_file(index, name)


@resolver("laravel-view")
def view(index: RefIndex, origin: str, target: str) -> str | None:
    stem = index.join(unit_root(index, origin), "resources/views/" + target.replace(".", "/"))
    return _first(index, [f"{stem}.blade.php", f"{stem}.php", f"{stem}/index.blade.php"])


@resolver("laravel-component")
def component(index: RefIndex, origin: str, target: str) -> str | None:
    root = unit_root(index, origin)
    stem = index.join(root, "resources/views/components/" + target.replace(".", "/"))
    last = stem.rsplit("/", 1)[-1]
    return _first(index, [
        index.join(root, f"app/View/Components/{_studly(target)}.php"),
        f"{stem}.blade.php", f"{stem}/index.blade.php", f"{stem}/{last}.blade.php",
    ])  # fmt: skip


@resolver("laravel-livewire")
def livewire(index: RefIndex, origin: str, target: str) -> str | None:
    """Livewire 3 keeps classes in ``app/Livewire``, Livewire 2 in ``app/Http/Livewire``. Volt has only a view."""
    root = unit_root(index, origin)
    return _first(index, [
        index.join(root, f"app/Livewire/{_studly(target)}.php"),
        index.join(root, f"app/Http/Livewire/{_studly(target)}.php"),
        index.join(root, f"resources/views/livewire/{target.replace('.', '/')}.blade.php"),
    ])  # fmt: skip


@resolver("laravel-inertia")
def inertia(index: RefIndex, origin: str, target: str) -> str | None:
    root = unit_root(index, origin)
    return _first(index, [
        index.join(root, f"resources/js/{pages}/{target}{suffix}")
        for pages in ("Pages", "pages")
        for suffix in PAGE_SUFFIXES
    ])  # fmt: skip
