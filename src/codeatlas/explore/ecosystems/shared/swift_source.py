"""Reading Swift source and Package.swift line by line: calls, string and list arguments."""

from __future__ import annotations

import re
from collections.abc import Iterator
from dataclasses import dataclass, field
from typing import Any

from ...refs import RefIndex
from ...survey import SourceFiles

_SKIP = re.compile(r'"(?:\\.|[^"\\\n])*"|//[^\n]*|/\*.*?\*/', re.S)


_STRING = re.compile(r'"((?:\\.|[^"\\\n])*)"')


_PAIRS = {"(": ")", "[": "]", "{": "}"}


def blank_comments(text: str) -> str:
    """Swift source with comments turned into spaces. Offsets and line numbers stay the same."""

    def blank(match: re.Match[str]) -> str:
        found = match.group(0)
        return found if found[0] == '"' else re.sub(r"[^\n]", " ", found)

    return _SKIP.sub(blank, text)


def closing(text: str, start: int) -> int:
    """The index of the bracket that closes the one at ``start``. Strings are stepped over."""
    stack: list[str] = []
    at = start
    while at < len(text):
        char = text[at]
        if char == '"':
            match = _STRING.match(text, at)
            at = match.end() if match else at + 1
            continue
        if char in _PAIRS:
            stack.append(_PAIRS[char])
        elif stack and char == stack[-1]:
            stack.pop()
            if not stack:
                return at
        at += 1
    return len(text) - 1


def calls(text: str, names: tuple[str, ...]) -> Iterator[tuple[str, str, int]]:
    """``(name, the text between its brackets, offset)`` for each ``.name(...)`` or ``Name(...)``.

    A call found inside another is not returned: ``.target(name:)`` in a dependency list
    belongs to the target that lists it.
    """
    pattern = re.compile(r"(?<![\w])\.?\b(" + "|".join(names) + r")\s*\(")
    at = 0
    while match := pattern.search(text, at):
        end = closing(text, match.end() - 1)
        yield match.group(1), text[match.end() : end], match.start()
        at = end + 1


def string_arg(args: str, label: str) -> str | None:
    """The value of ``label: "value"`` in a call's arguments."""
    match = re.search(r"\b" + label + r'\s*:\s*"([^"]*)"', args)
    return match.group(1) if match else None


def list_arg(args: str, label: str) -> str | None:
    """The text inside ``label: [ ... ]``."""
    match = re.search(r"\b" + label + r"\s*:\s*\[", args)
    if not match:
        return None
    return args[match.end() : closing(args, match.end() - 1)]


def line_of(text: str, offset: int) -> int:
    return text.count("\n", 0, offset) + 1


def join(folder: str, relative: str) -> str:
    """A path written in a manifest, seen from the manifest's folder. ``.`` is the root."""
    parts: list[str] = [p for p in folder.split("/") if p not in ("", ".")]
    for part in relative.replace("\\", "/").split("/"):
        if part == "..":
            if parts:
                parts.pop()
        elif part not in ("", "."):
            parts.append(part)
    return "/".join(parts) or "."


def module_name(target: str) -> str:
    """The name ``import`` uses for a target: every character outside an identifier is ``_``."""
    return re.sub(r"\W", "_", target)


def representative(files: SourceFiles, folder: str, module: str) -> str | None:
    """One file standing for a module's folder: ``<Module>.swift`` if there, else the first."""
    prefix = "" if folder == "." else folder + "/"
    inside = sorted(
        p for p in files.files if p.startswith(prefix) and p.endswith((".swift", ".m", ".mm", ".h"))
    )
    named = [p for p in inside if p.rsplit("/", 1)[-1] == f"{module}.swift"]
    return (named or inside or [None])[0]


_NAME = r'\bname\s*:\s*"([^"]+)"'


#: Target declarations of a package manifest, to the kind of unit each one is.
TARGET_KINDS = {
    "executableTarget": "swift-executable",
    "target": "swift-library",
    "testTarget": "swift-tests",
    "plugin": "swift-plugin",
    "macro": "swift-macro",
}


#: Where SwiftPM looks for a target with no ``path:``, in its own order.
_ROOTS = {
    "swift-tests": ("Tests", "Sources", "Source", "Src", "Srcs"),
    "swift-plugin": ("Plugins",),
}


_SOURCE_ROOTS = ("Sources", "Source", "Src", "Srcs")


def strings(text: str | None) -> list[str]:
    return [m.group(1) for m in _STRING.finditer(text or "")]


@dataclass
class Target:
    kind: str
    name: str
    line: int
    #: The folder holding its sources, when it exists in the source.
    path: str | None = None
    #: ``(name, package or None, line)`` for each entry of ``dependencies:``.
    needs: list[tuple[str, str | None, int]] = field(default_factory=list)


@dataclass
class Package:
    manifest: str
    folder: str
    name: str
    targets: list[Target] = field(default_factory=list)
    products: list[dict[str, Any]] = field(default_factory=list)
    #: ``(name, line, local folder or None)`` for each ``.package(...)``.
    packages: list[tuple[str, int, str | None]] = field(default_factory=list)
    tools: str | None = None
    binaries: list[str] = field(default_factory=list)


def _needs(args: str, text: str, base: int) -> list[tuple[str, str | None, int]]:
    """The entries of a target's ``dependencies:`` list, with the line each is written on."""
    match = re.search(r"\bdependencies\s*:\s*\[", args)
    if not match:
        return []
    start = match.end()
    body = args[start : closing(args, start - 1)]
    out: list[tuple[str, str | None, int]] = []
    at = 0
    item = re.compile(r'\.(?:product|target|byName|plugin)\s*\(|"([^"]+)"')
    while found := item.search(body, at):
        line = line_of(text, base + start + found.start())
        if found.group(1):
            out.append((found.group(1), None, line))
            at = found.end()
            continue
        end = closing(body, found.end() - 1)
        inner = body[found.end() : end]
        name = string_arg(inner, "name")
        if name:
            out.append((name, string_arg(inner, "package"), line))
        at = end + 1
    return out


def _target_path(files: SourceFiles, folder: str, kind: str, name: str, written: str | None) -> str | None:  # fmt: skip
    if written:
        return join(folder, written)
    for root in _ROOTS.get(kind, _SOURCE_ROOTS):
        path = join(folder, f"{root}/{name}")
        if path in files.folders:
            return path
    return None


def read_package(files: SourceFiles, manifest: str) -> Package:
    """One ``Package.swift``, as far as its text says."""
    raw = files.text(manifest) or ""
    text = blank_comments(raw)
    folder = manifest.rpartition("/")[0] or "."
    head = re.search(r"\bPackage\s*\(", text)
    named = re.search(_NAME, text[head.end() :]) if head else None
    fallback = files.root.name if folder == "." else folder.rsplit("/", 1)[-1]
    package = Package(manifest, folder, named.group(1) if named else fallback)
    tools = re.match(r"\s*//\s*swift-tools-version\s*:?\s*([\d.]+)", raw)
    package.tools = tools.group(1) if tools else None
    wanted = (*TARGET_KINDS, "binaryTarget", "systemLibrary", "library", "executable", "package")
    seen: set[str] = set()
    for call, args, offset in calls(text, wanted):
        line = line_of(text, offset)
        name = string_arg(args, "name")
        if call == "package":
            _add_package(package, files, args, line)
        elif not name:
            continue
        elif call in ("library", "executable") or (call == "plugin" and "targets:" in args):
            package.products.append(
                {"type": call, "name": name, "targets": strings(list_arg(args, "targets"))}
            )
        elif call in ("binaryTarget", "systemLibrary"):
            package.binaries.append(name)
        elif name not in seen and (call != "plugin" or "capability" in args):
            seen.add(name)
            kind = TARGET_KINDS[call]
            path = _target_path(files, folder, kind, name, string_arg(args, "path"))
            package.targets.append(Target(kind, name, line, path, _needs(args, text, offset)))
    return package


def _add_package(package: Package, files: SourceFiles, args: str, line: int) -> None:
    """``.package(url:)`` names an outside repository, ``.package(path:)`` a folder here."""
    url = string_arg(args, "url") or (strings(args) or [""])[0]
    path = string_arg(args, "path")
    if path:
        local = join(package.folder, path)
        here = f"{local}/Package.swift" if local != "." else "Package.swift"
        name = string_arg(args, "name") or path.rstrip("/").rsplit("/", 1)[-1]
        package.packages.append((name, line, local if here in files.files else None))
    elif url:
        name = url.rstrip("/").rsplit("/", 1)[-1].removesuffix(".git")
        package.packages.append((name, line, None))


def packages(files: SourceFiles) -> list[Package]:
    return [read_package(files, manifest) for manifest in files.named("Package.swift")]


def swift_modules(index: RefIndex) -> dict[str, str]:
    """Module name to one file of the SwiftPM target that builds it. Shared through the cache."""
    if "swift-modules" not in index.cache:
        modules: dict[str, str] = {}
        for package in packages(index.files):
            for target in package.targets:
                file = representative(index.files, target.path, target.name) if target.path else None  # fmt: skip
                if file:
                    modules.setdefault(module_name(target.name), file)
        index.cache["swift-modules"] = modules
    return index.cache["swift-modules"]
