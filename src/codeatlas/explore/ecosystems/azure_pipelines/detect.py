"""Azure Pipelines: what the pipeline files and the templates they reach say.

Most of an Azure pipeline lives in templates, which have no fixed name or
folder. So the pipeline files are found by name, and their templates by
following ``template:`` lines from there.
"""

from __future__ import annotations

import re

from ...refs import RefIndex
from ...survey import EntryPoint, Findings, Literal, Runtime, SourceFiles
from .. import resolver

_NAME = re.compile(r"^azure-pipelines(?:[.-][\w.-]+)?\.ya?ml$")
_FOLDERS = (".azure-pipelines/", ".azuredevops/")
_TEMPLATE = re.compile(r"""^\s*(?:-\s*)?template:\s*["']?([^\s"'#]+)""")
_CRON = re.compile(r"""^\s*-\s*cron:\s*["']?([^"'#]+)""")
_DEPLOYMENT = re.compile(r"""^\s*-\s*deployment:\s*["']?([\w.-]+)""")
_ENVIRONMENT = re.compile(r"""^\s*environment:\s*["']?([^\s"'#{]+)""")
_GROUP = re.compile(r"""^\s*-\s*group:\s*["']?([^"'#]+?)["']?\s*(?:#.*)?$""")
#: Task inputs that name a service connection: the pipeline's credentials for something outside.
_CONNECTION = re.compile(
    r"""^\s*(?:azureSubscription|azureResourceManagerConnection|ConnectedServiceName\w*"""
    r"""|connectedServiceName\w*|dockerRegistryServiceConnection|kubernetesServiceConnection"""
    r"""|containerRegistry|serviceConnection|externalFeedCredentials)\s*:\s*["']?([^"'#]+?)["']?\s*(?:#.*)?$"""
)


def is_pipeline(path: str) -> bool:
    low = path.lower()
    return bool(_NAME.match(low.rsplit("/", 1)[-1])) or (
        low.startswith(_FOLDERS) and low.endswith((".yml", ".yaml"))
    )


def _join(folder: str, relative: str) -> str:
    parts: list[str] = []
    for part in f"{folder}/{relative}".replace("\\", "/").split("/"):
        if part in ("", "."):
            continue
        if part == "..":
            if parts:
                parts.pop()
            continue
        parts.append(part)
    return "/".join(parts)


def template_path(origin: str, written: str) -> str | None:
    """A ``template:`` value as a path in this repository. None when it names another one."""
    written, _, repository = written.partition("@")
    if repository and repository != "self":
        return None
    if "$" in written:  # `${{ parameters.x }}` is decided at run time
        return None
    folder = "" if written.startswith("/") else origin.rpartition("/")[0]
    return _join(folder, written)


def pipeline_files(files: SourceFiles) -> list[str]:
    """Pipeline files by name, then every template reachable from them."""
    known = set(files.files)
    found = [f for f in files.files if is_pipeline(f)]
    queue = list(found)
    while queue:
        origin = queue.pop()
        for line in files.lines(origin):
            match = _TEMPLATE.match(line)
            path = template_path(origin, match.group(1)) if match else None
            if path and path in known and path not in found:
                found.append(path)
                queue.append(path)
    return sorted(found)


def _read(found: Findings, files: SourceFiles, path: str) -> None:
    crons: list[tuple[str, int]] = []
    job: Runtime | None = None
    for number, line in enumerate(files.lines(path), start=1):
        if match := _CRON.match(line):
            crons.append((match.group(1).strip(), number))
        elif match := _DEPLOYMENT.match(line):
            job = Runtime(
                "ci-deploy-job", match.group(1), path, number, {"evidence": ["deployment job"]}
            )
            found.runtime.append(job)
        elif match := _ENVIRONMENT.match(line):
            found.literals.append(Literal("deploy-environment", match.group(1), path, number))
            if job and "environment" not in job.detail:
                job.detail["environment"] = match.group(1)
        elif match := _GROUP.match(line):
            found.literals.append(
                Literal("azure-variable-group", match.group(1).strip(), path, number)
            )
        elif match := _CONNECTION.match(line):
            found.literals.append(
                Literal("azure-service-connection", match.group(1).strip(), path, number)
            )
    if crons:
        found.entry_points.append(
            EntryPoint("ci-schedule", path, path, crons[0][1],
                       "Cron (UTC): " + "; ".join(c for c, _ in crons) + ".",
                       count=len(crons), trigger_kind="timer")
        )  # fmt: skip


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    for path in pipeline_files(files):
        _read(found, files, path)
    return found


@resolver("azure-template")
def resolve_template(index: RefIndex, origin: str, target: str) -> str | None:
    if "azure-files" not in index.cache:
        index.cache["azure-files"] = set(pipeline_files(index.files))
    if origin not in index.cache["azure-files"]:
        return None
    path = template_path(origin, target)
    return path if path and index.exists(path) else None
