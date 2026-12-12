"""NestJS: applications from ``nest-cli.json`` and the module graph from ``@Module``.

A Nest program is a tree of modules. Each ``@Module({...})`` names the modules it
imports and the controllers and providers it owns, as plain identifiers in a literal,
which a small bracket reader can list without understanding TypeScript. What a provider
is injected into is decided by constructor types at run time and is not read here.
"""

from __future__ import annotations

import json
import re
from collections.abc import Iterator

from ...survey import Dependency, Findings, SourceFiles, Unit

_MODULE = re.compile(r"^\s*@Module\(", re.MULTILINE)
#: The class a decorator belongs to: right after it, past other decorators and modifiers.
#: Anything else between them (`@Module(` quoted in an error message, then prose saying
#: "class that ...") means the decorator was text, not code.
_CLASS = re.compile(
    r"\)\s*(?:@\w+(?:\([^()]*\))?\s*)*(?:export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+(\w+)"
)
_KEY = re.compile(r"\b(imports|controllers|providers|exports)\s*:\s*\[")
_NAME = re.compile(r"[A-Za-z_$][\w$]*")
_PROVIDE = re.compile(r"\bprovide\s*:\s*([\w$.]+)")
_USE = re.compile(r"\buse(?:Class|Existing|Factory|Value)\s*:\s*([\w$]+)")
_FORWARD = re.compile(r"forwardRef\(\s*\(\s*\)\s*=>\s*(\w+)")
_PAIRS = {"(": ")", "[": "]", "{": "}"}


def _closing(text: str, start: int) -> int:
    """The index of the bracket that closes the one at ``start``, or the end of the text."""
    stack: list[str] = []
    quote = ""
    for i in range(start, len(text)):
        c = text[i]
        if quote:
            quote = "" if c == quote and text[i - 1] != "\\" else quote
        elif c in "'\"`":
            quote = c
        elif c in _PAIRS:
            stack.append(_PAIRS[c])
        elif stack and c == stack[-1]:
            stack.pop()
            if not stack:
                return i
    return len(text) - 1


def _items(body: str) -> Iterator[str]:
    """The top-level, comma-separated items of a list literal's inside."""
    depth = 0
    start = 0
    for i, c in enumerate(body):
        if c in _PAIRS:
            depth += 1
        elif c in ")]}":
            depth -= 1
        elif c == "," and depth == 0:
            yield body[start:i].strip()
            start = i + 1
    yield body[start:].strip()


def _named(item: str) -> str | None:
    """What one list item names: ``Users``, ``Orm`` of ``Orm.forRoot()``, ``TOKEN: Class``."""
    if not item or item.startswith(("...", "//", "/*")):
        return None
    if item.startswith("{"):
        provide, use = _PROVIDE.search(item), _USE.search(item)
        if not provide:
            return None
        return f"{provide.group(1)}: {use.group(1)}" if use else provide.group(1)
    forward = _FORWARD.match(item)
    name = forward.group(1) if forward else (_NAME.match(item) or [None])[0]
    return name


def read_modules(text: str) -> Iterator[tuple[str, int, dict[str, list[str]]]]:
    """``(class name, line, {imports, controllers, providers, exports})`` per ``@Module``."""
    for match in _MODULE.finditer(text):
        open_at = match.end() - 1
        close_at = _closing(text, open_at)
        declared = _CLASS.match(text, close_at)
        if not declared:
            continue
        literal = text[open_at : close_at + 1]
        parts: dict[str, list[str]] = {}
        for key in _KEY.finditer(literal):
            inside = literal[key.end() : _closing(literal, key.end() - 1)]
            parts[key.group(1)] = [name for item in _items(inside) if (name := _named(item))]
        yield declared.group(1), text.count("\n", 0, match.start()) + 1, parts


def _applications(files: SourceFiles) -> Iterator[Unit]:
    """One unit per thing the Nest CLI builds: the app, or each project of a monorepo."""
    for manifest in files.named("nest-cli.json"):
        folder = manifest.rpartition("/")[0]
        try:
            data = json.loads(files.text(manifest) or "")
        except json.JSONDecodeError:
            continue
        if not isinstance(data, dict):
            continue
        projects = data.get("projects")
        if not isinstance(projects, dict) or not projects:
            projects = {folder.rsplit("/", 1)[-1] or files.root.name: {"root": "", **data}}
        for name, project in projects.items():
            if not isinstance(project, dict):
                continue
            root = "/".join(p for p in (folder, str(project.get("root", "")).strip("./")) if p)
            # `root` and `sourceRoot` are both written from the folder of nest-cli.json.
            written = str(project.get("sourceRoot") or "").strip("./")
            source = "/".join(p for p in (folder, written) if p) if written else f"{root}/src"
            source = source.lstrip("/")
            library = project.get("type") == "library"
            detail = {"source_root": source}
            if not library:
                detail["entry"] = f"{source}/{project.get('entryFile', 'main')}.ts"
            yield Unit(
                "nestjs-library" if library else "nestjs-app",
                str(name), root or ".", manifest, ["typescript", "nestjs"], detail,
                refines=True,
            )  # fmt: skip


def detect(files: SourceFiles) -> Findings:
    found = Findings(units=list(_applications(files)))
    for path in files.with_suffix(".ts"):
        text = files.text(path) or ""
        if "@Module(" not in text:
            continue
        for name, line, parts in read_modules(text):
            imports = parts.pop("imports", [])
            detail = {key: names for key, names in parts.items() if names}
            folder = path.rpartition("/")[0] or "."
            found.units.append(Unit("nestjs-module", name, folder, path, ["nestjs"], detail))
            for imported in imports:
                found.dependencies.append(Dependency(name, imported, "nestjs-import", path, line))
    return found
