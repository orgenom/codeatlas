"""Django: the project, its installed apps as units, and one line each for migrations and admin."""

from __future__ import annotations

import re

from ...survey import Dependency, EntryPoint, Findings, SourceFiles, Unit

_SETTINGS = re.compile(r"""DJANGO_SETTINGS_MODULE["']\s*,\s*["']([\w.]+)["']""")
#: The list itself, and the partial lists that split settings add together.
_APPS = re.compile(r"^\s*(?:INSTALLED|LOCAL|PROJECT|THIRD_PARTY|DJANGO)_APPS\s*\+?=\s*[\[(]")
_STRING = re.compile(r"""["']([\w.]+)["']""")
_MODEL = re.compile(r"^class\s+(\w+)\((?:[\w.]+,\s*)*(?:models\.Model|Abstract(?:Base)?User)\b")
_ADMIN = re.compile(r"^\s*@admin\.register\(|\badmin\.site\.register\(")
_MIGRATION = re.compile(r"(?:^|/)migrations/\d[^/]*\.py$")
#: How many model names a unit carries. The count is always exact.
MODEL_NAMES = 12


def _installed(lines: list[str]) -> list[tuple[str, int]]:
    """``(dotted app, line)`` for every string inside an ``*_APPS = [...]`` list."""
    out: list[tuple[str, int]] = []
    inside = False
    for number, line in enumerate(lines, start=1):
        if not inside and not _APPS.match(line):
            continue
        body = line.split("#", 1)[0]
        if not inside:
            body = body.split("=", 1)[1]
        inside = True
        out += [(name, number) for name in _STRING.findall(body)]
        if "]" in body or ")" in body:
            inside = False
    return out


def _app_folder(files: SourceFiles, bases: list[str], dotted: str) -> str | None:
    """The folder of an installed app, if it is in this source. ``blog.apps.BlogConfig`` is ``blog``."""
    parts = dotted.split(".")
    if len(parts) > 2 and parts[-2] == "apps":
        parts = parts[:-2]
    for base in bases:
        folder = "/".join(([base] if base != "." else []) + parts)
        if folder in files.folders:
            return folder
    return None


def _models(files: SourceFiles, folder: str) -> list[str]:
    out: list[str] = []
    for path in files.with_suffix(".py"):
        if path == f"{folder}/models.py" or path.startswith(f"{folder}/models/"):
            out += [m.group(1) for line in files.lines(path) if (m := _MODEL.match(line))]
    return out


def _app_unit(files: SourceFiles, folder: str, dotted: str) -> Unit:
    present = [n for n in ("apps.py", "models.py", "__init__.py") if f"{folder}/{n}" in files.files]
    manifest = f"{folder}/{present[0]}" if present else folder
    models = _models(files, folder)
    detail = {"label": dotted, "models": models[:MODEL_NAMES], "model_count": len(models)}
    return Unit(
        "django-app", folder.rsplit("/", 1)[-1], folder, manifest, ["python", "django"], detail
    )


def _projects(files: SourceFiles) -> list[Unit]:
    out: list[Unit] = []
    for manage in files.named("manage.py"):
        match = _SETTINGS.search(files.text(manage) or "")
        if not match:
            continue  # a file that happens to be called manage.py
        folder = manage.rpartition("/")[0] or "."
        name = folder.rsplit("/", 1)[-1] if folder != "." else files.root.name
        out.append(
            Unit("django-project", name, folder, manage, ["python", "django"],
                 {"settings": match.group(1)})
        )  # fmt: skip
    return out


def _settings_files(files: SourceFiles) -> list[str]:
    """Settings modules: ``settings.py`` or anything in a ``settings`` or ``config`` package."""
    return [
        p for p in files.with_suffix(".py")
        if re.search(r"(?:^|/)(?:settings|config)(?:/[^/]+)?\.py$|(?:^|/)settings/", p)
        and "_APPS" in (files.text(p) or "")
    ]  # fmt: skip


def _apps(files: SourceFiles, projects: list[Unit]) -> Findings:
    """Installed apps that live here become units. The rest are what the project depends on."""
    found = Findings()
    bases = [u.path for u in projects] or ["."]
    owner = projects[0].name if projects else files.root.name
    seen: set[str] = set()
    for settings in _settings_files(files):
        for dotted, line in _installed(files.lines(settings)):
            if dotted in seen:
                continue
            seen.add(dotted)
            folder = _app_folder(files, bases, dotted)
            if folder:
                found.units.append(_app_unit(files, folder, dotted))
            else:
                found.dependencies.append(Dependency(owner, dotted, "django-app", settings, line))
    return found


def _summed(files: SourceFiles) -> list[EntryPoint]:
    """Migrations and admin registrations, one candidate each for the whole source."""
    out: list[EntryPoint] = []
    migrations = sorted(p for p in files.files if _MIGRATION.search(p))
    if migrations:
        apps = len({p.rsplit("/migrations/", 1)[0] for p in migrations})
        out.append(
            EntryPoint("migration", f"{len(migrations)} migrations in {apps} apps", migrations[0], 1,
                       "Someone runs `manage.py migrate`.", len(migrations), "pipeline")
        )  # fmt: skip
    admins = [
        (path, number)
        for path in files.named("admin.py")
        for number, line in enumerate(files.lines(path), start=1)
        if _ADMIN.search(line)
    ]
    if admins:
        modules = len({path for path, _ in admins})
        out.append(
            EntryPoint("admin-site", f"{len(admins)} models in {modules} admin modules", admins[0][0],
                       admins[0][1], "A staff member opens the Django admin.", len(admins), "person")
        )  # fmt: skip
    return out


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    projects = _projects(files)
    found.units.extend(projects)
    found.extend(_apps(files, projects))
    found.entry_points.extend(_summed(files))
    return found
