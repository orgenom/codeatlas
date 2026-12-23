"""The few questions a change map asks git. Nothing here writes to a checkout except
:meth:`Repo.fetch_pull`, which downloads a pull request's commits and changes no file or branch.

Names from outside (a branch somebody typed) are turned into commit ids first, by
:meth:`Repo.commit`, and only ids are passed on, so a name can never be read as an option.
"""

from __future__ import annotations

import os
import subprocess
from dataclasses import dataclass
from functools import cached_property, lru_cache
from pathlib import Path

from ..history import _is_partial_clone

#: Refs a host keeps for a proposed change, by a word in the host's name. GitHub's is the default.
PULL_REFS = {"gitlab": "refs/merge-requests/{n}/head", "": "refs/pull/{n}/head"}
#: Names a default branch goes by, when the remote does not say.
DEFAULTS = ("origin/main", "origin/master", "main", "master", "trunk")
#: Untracked files over this are not opened to count their lines.
COUNT_BYTES = 1_000_000
STATUS = {"A": "added", "D": "removed", "R": "moved"}


class ChangeError(Exception):
    """A comparison that cannot be made. The message says why, for a person."""


@dataclass(frozen=True)
class FileChange:
    """One file of one source, before and after."""

    path: str
    #: ``added``, ``changed``, ``removed`` or ``moved``.
    status: str
    added: int = 0
    removed: int = 0
    #: Where a moved file was.
    was: str | None = None
    source: str = ""


class Repo:
    """A checkout, or a folder inside one. Paths are relative to ``root``."""

    def __init__(self, root: Path) -> None:
        self.root = Path(root)

    def run(self, *args: str, timeout: float = 60) -> str | None:
        """What git prints, or None when it fails or is not installed."""
        env = {**os.environ, "GIT_TERMINAL_PROMPT": "0", "GIT_OPTIONAL_LOCKS": "0"}
        try:
            done = subprocess.run(  # noqa: S603 - fixed program; names are resolved to ids first
                ["git", "-C", str(self.root), *args],  # noqa: S607
                capture_output=True, text=True, check=False, encoding="utf-8", errors="replace",
                env=env, timeout=timeout,
            )  # fmt: skip
        except (OSError, subprocess.TimeoutExpired):
            return None
        return done.stdout if done.returncode == 0 else None

    # -- names -------------------------------------------------------------------------

    def commit(self, name: str | None) -> str | None:
        """The commit a branch, tag or id names, or None. ``origin/`` is tried for a bare branch."""
        if not name:
            return None
        for ref in (name, f"origin/{name}"):
            found = self.run("rev-parse", "--verify", "--quiet", "--end-of-options",
                             f"{ref}^{{commit}}")  # fmt: skip
            if found:
                return found.strip()
        return None

    @property
    def head(self) -> str | None:
        return self.commit("HEAD")

    @property
    def branch(self) -> str | None:
        return (self.run("symbolic-ref", "--quiet", "--short", "HEAD") or "").strip() or None

    @cached_property
    def top(self) -> str:
        """The repository's own folder: two sources of one repository share it."""
        return (self.run("rev-parse", "--show-toplevel") or str(self.root)).strip()

    @cached_property
    def default(self) -> str | None:
        """The branch work goes into, such as ``origin/main``."""
        named = self.run("symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD")
        names = (named.strip(), *DEFAULTS) if named else DEFAULTS
        return next((n for n in names if self.run("rev-parse", "--verify", "--quiet", n)), None)

    @cached_property
    def shallow(self) -> bool:
        return (self.run("rev-parse", "--is-shallow-repository") or "").strip() == "true"

    # -- history -----------------------------------------------------------------------

    def fork(self, a: str, b: str) -> str | None:
        """Where two commits parted."""
        return (self.run("merge-base", a, b) or "").strip() or None

    def contains(self, old: str, new: str) -> bool:
        """Whether ``new`` has ``old`` in its history."""
        return self.run("merge-base", "--is-ancestor", old, new) is not None

    def count(self, old: str, new: str) -> int:
        """Commits in ``new`` that ``old`` does not have."""
        return int(self.run("rev-list", "--count", f"{old}..{new}") or 0)

    def before_merge(self, head: str, into: str) -> str | None:
        """Where a branch started that is already merged: its fork from what it was merged into."""
        merges = self.run("rev-list", "--ancestry-path", "--first-parent", "--merges",
                          f"{head}..{into}") or ""  # fmt: skip
        first = merges.split()[-1:]
        parent = self.commit(f"{first[0]}^1") if first else None
        return self.fork(parent, head) if parent else self.commit(f"{head}^1")

    def last_change(self, path: Path) -> str | None:
        """The last commit that touched a file, when it is tracked here."""
        found = self.run("log", "-1", "--format=%H", "--", str(path))
        return (found or "").strip() or None

    def fetch_pull(self, number: int) -> str:
        """Download a pull request's commits and return its last one."""
        url = self.run("remote", "get-url", "origin") or ""
        if not url:
            raise ChangeError("There is no `origin` to fetch the pull request from.")
        ref = next(r for word, r in PULL_REFS.items() if word in url).format(n=number)
        if self.run("fetch", "--quiet", "--no-tags", "origin", ref, timeout=120) is None:
            raise ChangeError(f"Pull request #{number} could not be fetched from origin.")
        found = self.commit("FETCH_HEAD")
        if found is None:
            raise ChangeError(f"Pull request #{number} has no commits.")
        return found

    # -- files -------------------------------------------------------------------------

    def files(self, at: str | None) -> list[str]:
        """Every file at a commit, or tracked now with None."""
        args = ("ls-tree", "-r", "-z", "--name-only", at) if at else ("ls-files", "-z")
        return [p for p in (self.run(*args) or "").split("\0") if p]

    def diff(self, base: str, head: str | None) -> list[FileChange]:
        """What changed from ``base`` to ``head``, or to the files as they are now with None.

        New files that git does not track yet count, unless git is told to ignore them.
        """
        if head:
            return list(_between(str(self.root), base, head))
        out = _parse(self._diff(base))
        new = self.run("ls-files", "--others", "--exclude-standard", "-z") or ""
        out += [FileChange(p, "added", _lines(self.root / p)) for p in new.split("\0") if p]
        return sorted(out, key=lambda f: f.path)

    def _diff(self, *commits: str) -> str:
        # Counting lines in a partial clone would download every file it left out.
        stat = () if _is_partial_clone(self.root) else ("--numstat",)
        text = self.run("diff", "--raw", *stat, "-z", "-M", "--no-ext-diff", "--no-textconv",
                        "--ignore-submodules=dirty", "--relative", *commits, "--", ".",
                        timeout=300)  # fmt: skip
        if text is None:
            raise ChangeError(f"git could not compare {' and '.join(c[:7] for c in commits)}.")
        return text


@lru_cache(maxsize=32)
def _between(root: str, base: str, head: str) -> tuple[FileChange, ...]:
    """Two commits never change, so what lies between them is worked out once."""
    return tuple(sorted(_parse(Repo(Path(root))._diff(base, head)), key=lambda f: f.path))


def _parse(text: str) -> list[FileChange]:
    """``git diff --raw --numstat -z``: every file's status, then every file's line counts."""
    cells = iter(text.split("\0"))
    status: dict[str, tuple[str, str | None]] = {}
    lines: dict[str, tuple[int, int]] = {}
    for cell in cells:
        if cell.startswith(":"):
            letter = cell.rsplit(" ", 1)[-1][:1]
            path = next(cells, "")
            was = None
            if letter in "RC":
                was, path = path, next(cells, "")
            status[path] = (
                "added" if letter == "C" else STATUS.get(letter, "changed"),
                was if letter == "R" else None,
            )
        elif cell.count("\t") == 2:
            plus, minus, path = cell.split("\t")
            if not path:  # A moved file: its two names follow.
                next(cells, "")
                path = next(cells, "")
            lines[path] = (int(plus) if plus != "-" else 0, int(minus) if minus != "-" else 0)
    return [
        FileChange(path, what, *lines.get(path, (0, 0)), was=was)
        for path, (what, was) in status.items()
    ]


def _lines(file: Path) -> int:
    try:
        if file.stat().st_size > COUNT_BYTES:
            return 0
        data = file.read_bytes()
    except OSError:
        return 0
    if b"\0" in data:
        return 0
    return data.count(b"\n") + (bool(data) and not data.endswith(b"\n"))
