"""OpenAPI: documents found by content, what they publish, and the generators that read them.

The pack answers three questions with evidence: where the contract is (a unit
per document), what it promises (routes, operation ids and servers as
literals), and who turns it into code (a dependency per generator config, a
unit per generated output). Who *implements* it is not in any file.
"""

from __future__ import annotations

import json
import re
import tomllib
from dataclasses import dataclass, field
from typing import Any

from ...survey import Dependency, EntryPoint, Findings, Literal, SourceFiles, Unit
from ..shared.contract_files import ITEM, Item, folder_of, head, join_path, local_path, read_items

METHODS = ("get", "put", "post", "delete", "options", "head", "patch", "trace")
_DOC_SUFFIXES = (".json", ".yaml", ".yml")
#: The version key near the top, in JSON or YAML. Group 1 says which family.
_VERSION_KEY = re.compile(r"""(?m)^\s*\{?\s*["']?(openapi|swagger)["']?\s*:\s*["']?(\d[\w.]*)""")
_SPEC_LIKE = re.compile(r"\.(?:json|ya?ml)(?:[?#].*)?$", re.IGNORECASE)


@dataclass
class Codegen:
    """One generator set-up: the tool, the file that says so, what it reads and writes."""

    tool: str
    path: str
    line: int
    inputs: list[str] = field(default_factory=list)
    outputs: list[str] = field(default_factory=list)
    #: Where relative paths in the file start. None means the file's own folder.
    base: str | None = None


# -- documents ---------------------------------------------------------------------------


def is_document(files: SourceFiles, path: str) -> str | None:
    """``openapi`` or ``swagger`` when the top of the file carries that version key."""
    match = _VERSION_KEY.search(head(files, path))
    return match.group(1) if match else None


def _first(items: list[Item], *path: str) -> Item | None:
    return next((i for i in items if i.path == path), None)


def _named(key: str) -> bool:
    """A real name under a section: not a list item and not an ``x-`` extension."""
    return key != ITEM and not key.startswith("x-")


def _servers(items: list[Item]) -> list[tuple[str, int]]:
    """OpenAPI 3 ``servers[].url``, or Swagger 2 ``host`` + ``basePath``."""
    out = [(i.value, i.line) for i in items if i.path == ("servers", "-", "url") and i.value]
    host, base = _first(items, "host"), _first(items, "basePath")
    if host and host.value:
        out.append((host.value + (base.value if base and base.value else ""), host.line))
    elif base and base.value:
        out.append((base.value, base.line))
    return out


def _document(files: SourceFiles, path: str, family: str) -> Findings:
    found = Findings()
    items = read_items(files, path)
    version = _first(items, family)
    if version is None:  # the key was in a comment or a nested example, not at the top
        return found
    # A path starts with `/`. That also drops `x-` extension keys under `paths`.
    routes = [
        i for i in items if len(i.path) == 2 and i.path[0] == "paths" and i.path[1][:1] == "/"
    ]
    operations = [
        i
        for i in items
        if len(i.path) == 3
        and i.path[0] == "paths"
        and i.path[1][:1] == "/"
        and i.path[2] in METHODS
    ]
    hooks = [i for i in items if len(i.path) == 2 and i.path[0] == "webhooks" and _named(i.path[1])]
    title, api = _first(items, "info", "title"), _first(items, "info", "version")
    generator = _first(items, "x-generator")
    name = (title.value if title else None) or path.rsplit("/", 1)[-1]
    detail: dict[str, Any] = {"spec": f"{family} {version.value}", "operations": len(operations)}
    if api and api.value:
        detail["version"] = api.value
    if hooks:
        detail["webhooks"] = len(hooks)
    if generator and generator.value:  # written by a tool from server code, not by hand
        detail["written_by"] = generator.value
    found.units.append(Unit("openapi-document", name, folder_of(path), path, [family], detail))
    if operations:
        found.entry_points.append(
            EntryPoint("api-operations", name, path, routes[0].line,
                       "A client calls an operation this document describes.",
                       count=len(operations), trigger_kind="request")
        )  # fmt: skip
    if hooks:
        found.entry_points.append(
            EntryPoint("api-webhooks", name, path, hooks[0].line,
                       "The API calls back to a subscriber's URL.",
                       count=len(hooks), trigger_kind="event")
        )  # fmt: skip
    found.literals += [Literal("route", i.path[1], path, i.line) for i in routes]
    found.literals += [Literal("openapi-webhook", i.path[1], path, i.line) for i in hooks]
    found.literals += [
        Literal("operation-id", i.value, path, i.line)
        for i in items
        if len(i.path) == 4 and i.path[0] in ("paths", "webhooks")
        and i.path[3] == "operationId" and i.value
    ]  # fmt: skip
    found.literals += [Literal("openapi-server", url, path, line) for url, line in _servers(items)]
    return found


# -- generator configs -------------------------------------------------------------------


def _json(files: SourceFiles, path: str) -> dict[str, Any]:
    try:
        data = json.loads(files.text(path) or "")
    except ValueError:
        return {}
    return data if isinstance(data, dict) else {}


def _line_of(files: SourceFiles, path: str, needle: str) -> int:
    return next((n for n, text in enumerate(files.lines(path), 1) if needle in text), 1)


def _openapitools(files: SourceFiles, path: str) -> list[Codegen]:
    """``openapitools.json``: the config of ``@openapitools/openapi-generator-cli``."""
    generators = (_json(files, path).get("generator-cli") or {}).get("generators") or {}
    out: list[Codegen] = []
    for name, spec in generators.items() if isinstance(generators, dict) else []:
        if not isinstance(spec, dict):
            continue
        tool = f"openapi-generator:{spec.get('generatorName', name)}"
        run = Codegen(tool, path, _line_of(files, path, f'"{name}"'))
        run.inputs += [_no_cwd(v) for v in [spec.get("inputSpec")] if isinstance(v, str)]
        run.outputs += [_no_cwd(v) for v in [spec.get("output")] if isinstance(v, str)]
        out.append(run)
    return out


def _no_cwd(value: str) -> str:
    return value.replace("#{cwd}/", "").replace("#{cwd}", ".")


_JS_PAIR = re.compile(
    r"""["']?\b(input|output|target|path|schemas)["']?\s*:\s*(?:["'`]([^"'`]+)["'`])?"""
)


def _js_config(files: SourceFiles, path: str, tool: str) -> list[Codegen]:
    """``orval.config.*`` and ``openapi-ts.config.*``: ``input`` and ``output``, as a string or a block.

    Read line by line: ``input`` or ``output`` opens a section and a ``target``
    or ``path`` inside it belongs to that section. Values built from variables
    or ``path.join`` are not seen.
    """
    run = Codegen(tool, path, 1)
    section = ""
    for number, line in enumerate(files.lines(path), start=1):
        if line.lstrip().startswith(("//", "*", "/*")):
            continue
        for key, value in _JS_PAIR.findall(line):
            if key in ("input", "output"):
                section = key
            if not value:
                continue
            if section == "input" and key != "schemas":
                run.inputs.append(value)
                run.line = number if len(run.inputs) == 1 else run.line
            elif section == "output":
                run.outputs.append(value)
    return [run] if run.inputs or run.outputs else []


def _nswag(files: SourceFiles, path: str) -> list[Codegen]:
    """An NSwag document: where the OpenAPI comes from, and each client it writes."""
    data = _json(files, path)
    source = (data.get("documentGenerator") or {}).get("fromDocument") or {}
    run = Codegen("nswag", path, _line_of(files, path, '"fromDocument"'))
    if isinstance(source.get("url"), str) and source["url"]:
        run.inputs.append(source["url"])
    generators = data.get("codeGenerators") or {}
    for spec in generators.values() if isinstance(generators, dict) else []:
        if isinstance(spec, dict) and isinstance(spec.get("output"), str) and spec["output"]:
            run.outputs.append(spec["output"])
    return [run] if run.inputs or run.outputs else []


def _kiota(files: SourceFiles, path: str) -> list[Codegen]:
    """``kiota-lock.json`` sits in the client Kiota generated, and names the description."""
    data = _json(files, path)
    where = data.get("descriptionLocation")
    if not isinstance(where, str):
        return []
    return [Codegen("kiota", path, _line_of(files, path, '"descriptionLocation"'), [where], ["."])]


def _pyproject(files: SourceFiles, path: str) -> list[Codegen]:
    """``[tool.datamodel-codegen]``: models generated from a document."""
    try:
        data = tomllib.loads(files.text(path) or "")
    except tomllib.TOMLDecodeError:
        return []
    table = (data.get("tool") or {}).get("datamodel-codegen")
    if not isinstance(table, dict):
        return []
    run = Codegen("datamodel-codegen", path, _line_of(files, path, "[tool.datamodel-codegen]"))
    run.inputs += [v for key in ("input", "url") if isinstance(v := table.get(key), str)]
    run.outputs += [v for v in [table.get("output")] if isinstance(v, str)]
    return [run] if run.inputs else []


def _redocly(files: SourceFiles, path: str) -> list[Codegen]:
    """``redocly.yaml``: ``apis.<name>.root`` is the document the tooling starts from."""
    roots = [
        i for i in read_items(files, path)
        if len(i.path) == 3 and i.path[0] == "apis" and i.path[2] == "root" and i.value
    ]  # fmt: skip
    return [Codegen("redocly", path, i.line, [i.value or ""]) for i in roots]


_CSPROJ = re.compile(r'<OpenApiReference\s+Include="([^"]+)"')


def _csproj(files: SourceFiles, path: str) -> list[Codegen]:
    """``<OpenApiReference>``: the build generates a typed client from the document."""
    out: list[Codegen] = []
    for number, line in enumerate(files.lines(path), start=1):
        if match := _CSPROJ.search(line):
            out.append(Codegen("openapi-reference", path, number, [match.group(1)]))
    return out


# A command line that runs a generator: (tool, the words that show it, input, output).
# Positional inputs are taken only where the tool's usage fixes their place.
_FLAG_IN = r"""(?:-i|--input-spec|--input|--openapi|-d|--path|--url)[ =]["']?([^\s"'\\]+)"""
_FLAG_OUT = r"""(?:-o|--output)[ =]["']?([^\s"'\\]+)"""
_COMMANDS: list[tuple[str, re.Pattern[str], re.Pattern[str], re.Pattern[str]]] = [
    (tool, re.compile(shows), re.compile(reads), re.compile(_FLAG_OUT))
    for tool, shows, reads in (
        ("openapi-generator", r"\bopenapi-generator(?:-cli)?\b.*\bgenerate\b", _FLAG_IN),
        ("swagger-codegen", r"\bswagger-codegen(?:-cli)?\b.*\bgenerate\b", _FLAG_IN),
        ("openapi-typescript", r"\bopenapi-typescript\s+[^-\s]", r"""\bopenapi-typescript\s+["']?([^\s"'\\]+)"""),
        ("orval", r"\borval\b.*--input\b", _FLAG_IN),
        ("datamodel-codegen", r"\bdatamodel-codegen\b.*--(?:input|url)\b", _FLAG_IN),
        ("kiota", r"\bkiota\s+generate\b", _FLAG_IN),
        ("openapi-python-client", r"\bopenapi-python-client\s+(?:generate|update)\b", _FLAG_IN),
        ("oapi-codegen", r"\boapi-codegen\b", r"""\s["']?([^\s"'\\-][^\s"'\\]*\.(?:ya?ml|json))["']?\s*(?:\\?"\s*,?)?$"""),
    )
]  # fmt: skip
_COMMAND_NAMES = ("package.json", "makefile", "justfile", "taskfile.yml", "taskfile.yaml")
_COMMAND_SUFFIXES = (".sh", ".ps1", ".mk", ".go")


def _command_files(files: SourceFiles) -> list[str]:
    return [
        path for path in files.files
        if path.rsplit("/", 1)[-1].lower() in _COMMAND_NAMES
        or path.lower().endswith(_COMMAND_SUFFIXES)
        or (path.startswith(".github/workflows/") and path.endswith((".yml", ".yaml")))
    ]  # fmt: skip


def _commands(files: SourceFiles, path: str) -> list[Codegen]:
    """Generator runs written as a command: a package script, a make rule, ``go:generate``."""
    out: list[Codegen] = []
    go = path.endswith(".go")
    base = "." if path.startswith(".github/") else None  # a workflow runs from the checkout
    for number, line in enumerate(files.lines(path), start=1):
        if go and not line.startswith("//go:generate"):
            continue
        for tool, shows, reads, writes in _COMMANDS:
            if not shows.search(line):
                continue
            run = Codegen(tool, path, number, base=base)
            run.inputs += [m for m in reads.findall(line)][:1]
            run.outputs += [m for m in writes.findall(line)][:1]
            if run.inputs:
                out.append(run)
    return out


_READERS = {
    "openapitools.json": _openapitools,
    "nswag.json": _nswag,
    "kiota-lock.json": _kiota,
    "pyproject.toml": _pyproject,
    "redocly.yaml": _redocly,
    ".redocly.yaml": _redocly,
}


def codegen_runs(files: SourceFiles) -> list[Codegen]:
    """Every generator set-up the source's files state."""
    out: list[Codegen] = []
    for path in files.files:
        base = path.rsplit("/", 1)[-1].lower()
        if base in _READERS:
            out += _READERS[base](files, path)
        elif base.startswith("orval.config."):
            out += _js_config(files, path, "orval")
        elif base.startswith("openapi-ts.config."):
            out += _js_config(files, path, "openapi-ts")
        elif base.endswith(".nswag"):
            out += _nswag(files, path)
        elif base.endswith(".csproj"):
            out += _csproj(files, path)
    for path in _command_files(files):
        out += _commands(files, path)
    return out


# -- generated code ----------------------------------------------------------------------

#: A folder holding one of these was written by the generator named.
_FOLDER_MARKS = {
    ".openapi-generator/VERSION": "openapi-generator",
    ".openapi-generator-ignore": "openapi-generator",
    ".swagger-codegen/VERSION": "swagger-codegen",
    ".swagger-codegen-ignore": "swagger-codegen",
}
#: What each generator writes at the top of a file. Read in the first lines only.
_HEADERS: list[tuple[re.Pattern[str], str]] = [
    (re.compile(r"openapi-generator\.tech|OpenAPI Generator", re.IGNORECASE), "openapi-generator"),
    (re.compile(r"swagger-codegen|Swagger Codegen"), "swagger-codegen"),
    (re.compile(r"Generated by orval"), "orval"),
    (re.compile(r"auto-generated by openapi-typescript"), "openapi-typescript"),
    (re.compile(r"auto-generated by @hey-api/openapi-ts"), "openapi-ts"),
    (re.compile(r"Generated using the NSwag toolchain"), "nswag"),
    (re.compile(r"generated by datamodel-codegen"), "datamodel-codegen"),
    (re.compile(r"Code generated by .*oapi-codegen"), "oapi-codegen"),
    (re.compile(r"Generated by openapi-python-client", re.IGNORECASE), "openapi-python-client"),
]  # fmt: skip
_CODE = (".ts", ".tsx", ".js", ".mjs", ".cs", ".py", ".go", ".java", ".kt", ".swift", ".rb", ".php", ".dart")  # fmt: skip


def _generated_unit(folder: str, manifest: str, tool: str, **more: Any) -> Unit:
    name = folder.rsplit("/", 1)[-1] if folder != "." else "."
    detail = {"generated": True, "by": tool, **{k: v for k, v in more.items() if v}}
    return Unit("generated-code", name, folder, manifest, [tool.split(":")[0]], detail)


def _marked_folders(files: SourceFiles) -> dict[str, Unit]:
    out: dict[str, Unit] = {}
    for path in files.files:
        for mark, tool in _FOLDER_MARKS.items():
            if path == mark or path.endswith("/" + mark):
                folder = path[: -len(mark)].rstrip("/") or "."
                out.setdefault(folder, _generated_unit(folder, path, tool))
    return out


def _headed_files(files: SourceFiles) -> dict[str, tuple[str, list[str]]]:
    """Folders with files whose header names a generator: folder -> (tool, those files)."""
    out: dict[str, tuple[str, list[str]]] = {}
    for path in files.with_suffix(*_CODE):
        top = head(files, path, 600)
        tool = next((name for rx, name in _HEADERS if rx.search(top)), None)
        if tool:
            out.setdefault(folder_of(path), (tool, []))[1].append(path)
    return out


def _inside(path: str, folder: str) -> bool:
    return folder == "." or path == folder or path.startswith(folder + "/")


def generated_units(files: SourceFiles, runs: list[Codegen]) -> list[Unit]:
    """One unit per folder or file a generator wrote, so it is tagged and not read as authored."""
    units = _marked_folders(files)
    for run in runs:
        base = run.base or folder_of(run.path)
        sources = [local_path(files, base, v) for v in run.inputs]
        for written in run.outputs:
            target = join_path(base, written) or "."
            folder = folder_of(target) if re.search(r"\.\w+$", target) else target
            known = folder in files.folders or folder == "." or target in files.files
            units.setdefault(
                target,
                _generated_unit(folder, run.path, run.tool, **{"from": sources, "file": target if folder != target else None, "absent": not known}),
            )  # fmt: skip
    for folder, (tool, paths) in sorted(_headed_files(files).items()):
        if any(_inside(folder, unit.path) for unit in units.values() if unit.path != "."):
            continue
        code = [f for f in files.with_suffix(*_CODE) if folder_of(f) == folder]
        partial = sorted(paths)[:20] if len(paths) < len(code) else None
        units[folder] = _generated_unit(folder, sorted(paths)[0], tool, only_files=partial)
    return [units[key] for key in sorted(units)]


# -- the detector ------------------------------------------------------------------------


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    for path in files.with_suffix(*_DOC_SUFFIXES):
        family = is_document(files, path)
        if family:
            found.extend(_document(files, path, family))
    runs = codegen_runs(files)
    for run in runs:
        base = run.base or folder_of(run.path)
        for written in run.inputs:
            source = local_path(files, base, written)
            if _SPEC_LIKE.search(source) or source != written or "://" in source:
                found.dependencies.append(
                    Dependency(folder_of(run.path), source, f"codegen:{run.tool}", run.path, run.line)
                )  # fmt: skip
    found.units += generated_units(files, runs)
    return found
