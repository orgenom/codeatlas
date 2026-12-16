"""Which files belong to a source, and which were left out and why.

The repository already says what its source is: what git tracks, plus new
files git does not ignore. That is the list, unless the source says otherwise
with ``ignore`` (leave these out) or ``include`` (bring these back).

Without git, a list of well-known folder names stands in. A guess by name is
right most of the time and invisible when it is wrong, so nothing is ever
dropped silently: every rule that removed something is reported.
"""

from __future__ import annotations

import subprocess
from collections.abc import Callable, Iterable
from dataclasses import asdict, dataclass, field
from pathlib import Path

from .paths import covers, glob_to_regex, normalise

#: Never part of a source, with or without git. ``.codeatlas`` holds the map's own files (the
#: team file, proposals, a work folder): facts about the code, not code to map.
ALWAYS_IGNORE = [".git", ".hg", ".svn", ".DS_Store", ".codeatlas"]

#: Stands in for ``.gitignore`` when a source is not a git checkout. Only names that mean
#: the same thing everywhere. ``bin`` and ``build`` are source folders in some stacks, so the
#: ecosystem packs drop them only beside the manifest that makes them output.
FALLBACK_IGNORE = [
    "node_modules", "__pycache__", ".venv", "venv", "obj", "dist", ".astro",
    ".vs", ".idea", ".vscode", ".pytest_cache", ".ruff_cache", ".mypy_cache", "*.pyc", "*.log",
    ".env", ".env.local", ".env.*.local", ".env.development", ".env.production", ".env.staging",
    ".env.test", ".env.dev", ".env.prod",
]  # fmt: skip

#: What ``init`` writes as each new source's ``ignore``: files no reader of the code needs.
#: The same list on every run, so two runs of one codebase count the same files. A run adds
#: globs only for more of the same (a docs site, exported dashboards), never for code.
STANDARD_IGNORE = [
    "**/*.md", "**/*.markdown", "**/*.rst", "**/LICENSE", "**/LICENSE.*", "**/NOTICE",
    "**/CODEOWNERS", "**/.gitignore", "**/.gitattributes", "**/.dockerignore", ".chloggen/**",
    ".github/ISSUE_TEMPLATE/**", ".github/PULL_REQUEST_TEMPLATE*",
    "**/*.lock", "**/*.lockfile", "**/package-lock.json", "**/packages.lock.json",
    "**/pnpm-lock.yaml", "**/go.sum", "**/Gemfile.lock", "**/composer.lock", "**/gradlew",
    "**/gradlew.bat", "**/gradle/wrapper/**",
    "**/*.png", "**/*.jpg", "**/*.jpeg", "**/*.gif", "**/*.ico", "**/*.svg", "**/*.webp",
    "**/*.ttf", "**/*.otf", "**/*.woff", "**/*.woff2", "**/*.eot",
    "**/.markdownlint*", "**/.yamllint*", "**/.yamlignore", "**/.licenserc*", "**/.editorconfig",
    "**/.prettierrc*", "**/.prettierignore", "**/.eslintignore", "**/robots.txt",
]  # fmt: skip

#: Files that declare a unit: what it is called, what it needs, how it builds. An ignore glob
#: never removes one (a run that ignored ``requirements.txt`` lost every Python unit), and the
#: survey says which it kept.
MANIFEST_NAMES = {
    "requirements.txt", "pyproject.toml", "setup.py", "setup.cfg", "Pipfile", "package.json",
    "go.mod", "Cargo.toml", "pom.xml", "build.gradle", "build.gradle.kts", "settings.gradle",
    "settings.gradle.kts", "Gemfile", "composer.json", "mix.exs", "CMakeLists.txt",
    "pubspec.yaml", "Package.swift", "Dockerfile", "project.godot", "deno.json", "rebar.config",
}  # fmt: skip
MANIFEST_SUFFIXES = (".csproj", ".fsproj", ".vbproj", ".sln", ".gemspec", ".cabal", ".nimble")


def is_manifest(path: str) -> bool:
    """Whether a file declares a unit (``requirements*.txt`` and ``Dockerfile.*`` too)."""
    name = path.rsplit("/", 1)[-1]
    if name in MANIFEST_NAMES or name.endswith(MANIFEST_SUFFIXES):
        return True
    return (name.startswith("requirements") and name.endswith(".txt")) or name.startswith(
        "Dockerfile."
    )


#: ``(rule name, glob)`` pairs an ecosystem adds once it has seen the source's files.
PackIgnore = Callable[[list[str]], list[tuple[str, str]]]


@dataclass
class Dropped:
    """One thing left out of a source, and the rule that left it out."""

    path: str
    rule: str
    #: How many files. None for a folder that was not opened.
    files: int | None = None

    def to_dict(self) -> dict[str, object]:
        return asdict(self)


@dataclass
class Listing:
    files: list[str]
    #: ``git`` when git supplied the list, ``names`` when the fallback list did.
    mode: str
    dropped: list[Dropped] = field(default_factory=list)
    #: Files an ecosystem rule removed. Not counted, and still readable (engine metadata).
    generated: list[str] = field(default_factory=list)
    #: Manifests the source's ``ignore`` matched and that were kept anyway.
    kept: list[Dropped] = field(default_factory=list)


def matching(patterns: Iterable[str], path: str) -> str | None:
    """The first ignore glob that matches a path or one of its folders.

    A glob with no ``/`` is a name, matched at any depth. A leading ``/`` pins it to the root.
    """
    parts = path.split("/")
    for raw in patterns:
        pattern = normalise(raw)
        if raw.startswith("/"):
            if covers(pattern, path):
                return raw
        elif "/" not in pattern and not pattern.startswith("**"):
            if any(glob_to_regex(pattern).fullmatch(part) for part in parts):
                return raw
        elif covers(pattern, path):
            return raw
    return None


def _walk(root: Path, patterns: list[str], dropped: list[Dropped] | None = None) -> list[str]:
    """Every file under ``root`` that no pattern matches. Matched folders are not opened."""
    out: list[str] = []
    stack = [root]
    while stack:
        current = stack.pop()
        try:
            entries = sorted(current.iterdir())
        except OSError:
            continue
        for entry in entries:
            rel = entry.relative_to(root).as_posix()
            rule = matching(patterns, rel)
            if rule is not None:
                if dropped is not None and rule not in ALWAYS_IGNORE:
                    is_dir = entry.is_dir()
                    dropped.append(
                        Dropped(rel + ("/" if is_dir else ""), rule, None if is_dir else 1)
                    )
                continue
            if entry.is_dir():
                stack.append(entry)
            else:
                out.append(rel)
    return sorted(out)


def git_files(root: Path) -> list[str] | None:
    """Tracked files plus untracked files git does not ignore. None if git cannot say."""
    try:
        done = subprocess.run(
            [
                "git",
                "-C",
                str(root),
                "ls-files",
                "-z",
                "--cached",
                "--others",
                "--exclude-standard",
            ],
            capture_output=True,
            timeout=120,
            check=False,
        )
    except (OSError, subprocess.SubprocessError):
        return None
    if done.returncode != 0:
        return None
    names = [n for n in done.stdout.decode("utf-8", errors="replace").split("\0") if n]
    return sorted({n for n in names if (root / n).is_file()})


def _left_out_by_git(root: Path, kept: set[str]) -> list[Dropped]:
    """What is on disk and not in git's list. A folder with nothing kept is not opened."""
    folders = {""}
    for path in kept:
        parts = path.split("/")[:-1]
        folders.update("/".join(parts[:n]) for n in range(1, len(parts) + 1))
    out: list[Dropped] = []
    stack = [""]
    while stack:
        current = stack.pop()
        try:
            entries = sorted((root / current).iterdir()) if current else sorted(root.iterdir())
        except OSError:
            continue
        for entry in entries:
            rel = f"{current}/{entry.name}" if current else entry.name
            if entry.name in ALWAYS_IGNORE:
                continue
            if entry.is_dir():
                if rel in folders:
                    stack.append(rel)
                else:
                    out.append(Dropped(rel + "/", "gitignore"))
            elif rel not in kept:
                out.append(Dropped(rel, "gitignore", 1))
    return sorted(out, key=lambda d: d.path)


def _apply(
    files: list[str],
    rules: list[tuple[str, str]],
    dropped: list[Dropped],
    spared: list[Dropped] | None = None,
) -> list[str]:
    """Remove files matching ``(rule name, glob)`` pairs, one report line per rule.

    With ``spared``, a manifest a rule matches stays, and is reported there instead.
    """
    counts: dict[tuple[str, str], int] = {}
    kept: list[str] = []
    for path in files:
        hit = next(((name, glob) for name, glob in rules if matching([glob], path)), None)
        if hit and spared is not None and is_manifest(path):
            spared.append(Dropped(path, hit[1], 1))
            kept.append(path)
        elif hit:
            counts[hit] = counts.get(hit, 0) + 1
        else:
            kept.append(path)
    dropped += [Dropped(glob, name, n) for (name, glob), n in counts.items()]
    return kept


def list_files(
    root: Path,
    *,
    ignore: Iterable[str] = (),
    include: Iterable[str] = (),
    pack_ignore: PackIgnore | None = None,
    use_git: bool = True,
) -> Listing:
    """The files of a source, and a report of everything that was left out.

    Order of authority: ``include`` beats everything, then the source's own
    ``ignore``, then what an ecosystem generates, then git or the name list.
    """
    dropped: list[Dropped] = []
    tracked = git_files(root) if use_git else None
    if tracked is not None:
        mode = "git"
        files = [f for f in tracked if matching(ALWAYS_IGNORE, f) is None]
        dropped += _left_out_by_git(root, set(files))
    else:
        mode = "names"
        files = _walk(root, ALWAYS_IGNORE + FALLBACK_IGNORE, dropped)
    before = set(files)
    if pack_ignore is not None:
        files = _apply(files, pack_ignore(files), dropped)
    generated = sorted(before - set(files))
    spared: list[Dropped] = []
    files = _apply(files, [("source ignore", glob) for glob in ignore], dropped, spared)
    wanted = list(include)
    if wanted:
        everything = _walk(root, ALWAYS_IGNORE)
        back = [f for f in everything if matching(wanted, f) and f not in set(files)]
        files = sorted({*files, *back})
        gone = set(back)
        dropped = [d for d in dropped if d.path.rstrip("/") not in gone]
    return Listing(sorted(files), mode, dropped, generated, spared)
