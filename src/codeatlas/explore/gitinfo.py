"""Reading a repository's revision and home without needing the git program."""

from __future__ import annotations

import re
from dataclasses import asdict, dataclass
from pathlib import Path

_TEMPLATES = {
    "github.com": "{url}/blob/{revision}/{path}#L{start}-L{end}",
    "gitlab.com": "{url}/-/blob/{revision}/{path}#L{start}-{end}",
    "bitbucket.org": "{url}/src/{revision}/{path}#lines-{start}:{end}",
}


@dataclass
class GitInfo:
    revision: str | None = None
    branch: str | None = None
    url: str | None = None
    url_template: str | None = None

    def to_dict(self) -> dict[str, str | None]:
        return asdict(self)


def public_url(remote: str) -> str | None:
    """Turn a remote address into an https address with no credentials in it."""
    remote = remote.strip()
    scp = re.fullmatch(r"(?:[\w.-]+@)?([\w.-]+):(?!//)(.+)", remote)
    if scp:
        host, path = scp.groups()
    else:
        match = re.fullmatch(r"(?:https?|ssh|git)://(?:[^@/]+@)?([^/:]+)(?::\d+)?/(.+)", remote)
        if not match:
            return None
        host, path = match.groups()
    return f"https://{host}/{path.removesuffix('/').removesuffix('.git')}"


def _git_dirs(root: Path) -> tuple[Path, Path] | None:
    """A checkout's own git folder, and the one it shares with its other worktrees."""
    git = root / ".git"
    try:
        if git.is_file():  # A worktree or a submodule: the file says where its folder is.
            git = root / git.read_text(encoding="utf-8").strip().removeprefix("gitdir:").strip()
        common = git / "commondir"
        shared = git / common.read_text(encoding="utf-8").strip() if common.is_file() else git
    except OSError:
        return None
    return (git, shared) if git.is_dir() else None


def _resolve(git_dir: Path, ref: str) -> str | None:
    loose = git_dir / ref
    if loose.is_file():
        return loose.read_text(encoding="utf-8").strip()
    packed = git_dir / "packed-refs"
    if packed.is_file():
        for line in packed.read_text(encoding="utf-8").splitlines():
            sha, _, name = line.partition(" ")
            if name.strip() == ref:
                return sha
    return None


def read_git(root: Path) -> GitInfo:
    """What ``.git`` says about a checkout. Every field is None when it cannot be read."""
    info = GitInfo()
    dirs = _git_dirs(root)
    if dirs is None:
        return info
    git_dir, shared = dirs
    try:
        head = (git_dir / "HEAD").read_text(encoding="utf-8").strip()
        if head.startswith("ref:"):
            ref = head.removeprefix("ref:").strip()
            info.branch = ref.removeprefix("refs/heads/")
            sha = _resolve(shared, ref)
        else:
            sha = head
        info.revision = sha[:7] if sha else None
        config = (shared / "config").read_text(encoding="utf-8")
    except OSError:
        return info
    section = re.search(r'\[remote "origin"\]([^\[]*)', config)
    remote = re.search(r"^\s*url\s*=\s*(.+)$", section.group(1), re.M) if section else None
    if remote:
        info.url = public_url(remote.group(1))
        if info.url:
            host = info.url.split("/")[2]
            info.url_template = _TEMPLATES.get(host)
    return info
