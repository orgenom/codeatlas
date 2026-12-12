"""Guidance files: what a repository says about itself. Read these first.

A fixed list of names misses the documents that matter most in a mature
repository: its own code map, its rule files. So documents are ranked by three
signals, each of which a script can measure, and each is printed as the reason:

1. a well-known name (README, AGENTS.md, a conventions or rules file);
2. a link from one of those, one hop: the repository's own pointer;
3. how many real paths the document names, which is what makes a code map.
"""

from __future__ import annotations

import re

from ...survey import Findings, Guidance, SourceFiles

DOC_SUFFIXES = (".md", ".mdc", ".rst", ".txt", ".adoc")

#: Base name without extension, to ``(role, score)``. Found up to two folders deep.
NAMES: dict[str, tuple[str, int]] = {
    "readme": ("overview", 100), "agents": ("rules", 98), "claude": ("rules", 98),
    "copilot-instructions": ("rules", 96), "gemini": ("rules", 96),
    "architecture": ("map", 95), "codemap": ("map", 95), "code_map": ("map", 95),
    "code-map": ("map", 95), "map": ("map", 90), "structure": ("map", 90),
    "overview": ("overview", 90), "design": ("overview", 88), "contributing": ("rules", 85),
    "conventions": ("rules", 85), "rules": ("rules", 85), "laws": ("rules", 85),
    "principles": ("rules", 85), "guidelines": ("rules", 85), "standards": ("rules", 85),
    "styleguide": ("rules", 80), "style-guide": ("rules", 80), "glossary": ("overview", 80),
    "llms": ("overview", 80),
}  # fmt: skip
#: Files with no extension or an unusual one that are still guidance.
EXACT: dict[str, tuple[str, int]] = {
    ".cursorrules": ("rules", 96), ".windsurfrules": ("rules", 96), "codeowners": ("map", 60),
}  # fmt: skip
#: Folder prefixes whose documents are guidance, to ``(role, score, reason)``.
FOLDERS: list[tuple[str, str, int, str]] = [
    ("docs/adr/", "decision", 70, "a decision record"),
    ("docs/decisions/", "decision", 70, "a decision record"),
    ("adr/", "decision", 70, "a decision record"),
    ("docs/architecture", "map", 75, "under docs/architecture"),
    (".cursor/rules/", "rules", 90, "an agent rule file"),
    (".claude/rules/", "rules", 90, "an agent rule file"),
    (".github/instructions/", "rules", 90, "an agent rule file"),
]
#: Words in a file name that suggest a role, for documents found by the other signals.
WORDS: list[tuple[str, str]] = [
    (r"map|structure|layout|tree|architecture|modules|components", "map"),
    (r"rule|law|convention|principle|guideline|standard|policy|style|invariant", "rules"),
    (r"adr|decision|rfc", "decision"),
]
#: A document naming at least this many real paths is treated as a code map.
MAP_PATHS = 8
#: How many documents found only by the paths they name are listed. Work logs name paths too.
MAP_LIMIT = 8
#: Folder names that hold house rules. With several documents, the folder is listed once.
RULE_FOLDERS = ("law", "laws", "rules", "conventions", "standards", "policies", "principles")
_NUMBERED = re.compile(r"^\d+[-_.]")

_LINK = re.compile(r"\]\(([^)#\s]+)(?:#[^)]*)?\)")
#: A linked document named like this is itself a list of pointers.
_HUB = re.compile(r"start|index|overview|contents|architecture|readme")
_TICK = re.compile(r"`([^`\s]+)`")
_PATHISH = re.compile(r"(?<![\w./-])((?:[\w.-]+/)+[\w.-]*)")


def _stem(path: str) -> str:
    """The file name without its extension or a leading number (``01-rules.md`` is ``rules``)."""
    base = path.rsplit("/", 1)[-1].lower()
    stem = base.rsplit(".", 1)[0] if "." in base[1:] else base
    return _NUMBERED.sub("", stem)


def _role_by_words(path: str, default: str) -> str:
    stem = _stem(path)
    for words, role in WORDS:
        if re.search(words, stem):
            return role
    return default


def _resolve(target: str, origin: str, known: set[str]) -> str | None:
    """A link target as a path in the source, if it is one."""
    target = target.strip().strip("<>").replace("\\", "/")
    if "://" in target or target.startswith(("mailto:", "#")):
        return None
    folder = origin.rpartition("/")[0]
    for base in [""] if target.startswith("/") else [folder, ""]:
        parts: list[str] = []
        for part in f"{base}/{target}".split("/"):
            if part in ("", "."):
                continue
            if part == "..":
                if parts:
                    parts.pop()
                continue
            parts.append(part)
        candidate = "/".join(parts)
        if candidate in known:
            return candidate
    return None


def real_paths(text: str, known: set[str]) -> int:
    """How many different files or folders of this source a document names."""
    seen: set[str] = set()
    for token in [*_TICK.findall(text), *_PATHISH.findall(text)]:
        token = token.strip("`'\"()[],:;").replace("\\", "/").removeprefix("./").rstrip("/")
        if "/" in token and token in known:
            seen.add(token)
    return len(seen)


def detect(files: SourceFiles) -> Findings:
    docs = [f for f in files.all_files if f.lower().endswith(DOC_SUFFIXES)]
    known_docs = set(docs)
    found: dict[str, Guidance] = {}

    def add(path: str, role: str, reason: str, score: int) -> None:
        if path not in found or found[path].score < score:
            found[path] = Guidance(path, role, reason, score)

    for path in files.all_files:
        base = path.rsplit("/", 1)[-1].lower()
        depth = path.count("/")
        if base in EXACT:
            add(path, *_swap(EXACT[base], "a well-known name"))
        elif path in known_docs and _stem(path) in NAMES and depth <= 2:
            role, score = NAMES[_stem(path)]
            add(path, role, "a well-known name", score - 5 * depth)
        for prefix, role, score, reason in FOLDERS:
            if path.lower().startswith(prefix) and (path in known_docs or prefix.startswith(".")):
                add(path, role, reason, score)

    # Folders of house rules. Listed once when they hold several documents.
    by_folder: dict[str, list[str]] = {}
    for path in docs:
        parts = path.lower().split("/")[:-1]
        hit = next((i for i, part in enumerate(parts) if part in RULE_FOLDERS), None)
        if hit is not None:
            by_folder.setdefault("/".join(path.split("/")[: hit + 1]), []).append(path)
    for folder, paths in by_folder.items():
        name = folder.rsplit("/", 1)[-1]
        if len(paths) > 3:
            add(folder + "/", "rules", f"{len(paths)} documents in a `{name}` folder", 78)
        else:
            for path in paths:
                add(path, "rules", f"in a `{name}` folder", 72)

    # Links out of the best-known files are the repository's own pointers. A
    # second hop is followed only out of a document named like an index, or the
    # list fills with whatever a status report happened to mention.
    frontier = [g.path for g in found.values() if g.score >= 80 and not g.path.endswith("/")]
    for score in (65, 55):
        reached: list[str] = []
        for origin in frontier:
            text = files.text(origin) or ""
            for target in [*_LINK.findall(text), *_TICK.findall(text)]:
                path = _resolve(target, origin, known_docs)
                if not path or path == origin or path in found:
                    continue
                if any(path.startswith(f) for f in found if f.endswith("/")):
                    continue
                add(path, _role_by_words(path, "overview"), f"linked from {origin}", score)
                reached.append(path)
        frontier = [path for path in reached if _HUB.search(_stem(path))]

    # Documents that name many real paths: code maps, whatever they are called.
    known = set(files.all_files) | files.folders
    dense: list[tuple[int, str]] = []
    for path in docs:
        count = real_paths(files.text(path) or "", known)
        if count < MAP_PATHS:
            continue
        if path in found:
            entry = found[path]
            entry.reason += f", names {count} real paths"
            if entry.reason.startswith("linked from") and entry.role == "overview":
                entry.role = "map"
        else:
            dense.append((count, path))
    for count, path in sorted(dense, reverse=True)[:MAP_LIMIT]:
        add(
            path, _role_by_words(path, "map"), f"names {count} real paths", min(54, 30 + count // 2)
        )

    out = Findings()
    out.guidance = list(found.values())
    return out


def _swap(spec: tuple[str, int], reason: str) -> tuple[str, str, int]:
    role, score = spec
    return role, reason, score
