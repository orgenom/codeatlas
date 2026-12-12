"""GitHub Actions: what the ``ci`` pack's one line per workflow leaves out.

A cron schedule is a timer, not a push. A workflow with ``workflow_call`` is
started by other workflows. A job that publishes or deploys is where the
repository reaches the outside. ``action.yml`` makes a folder an action.

There is no YAML library here on purpose (standard library only). ``read_yaml``
understands the subset workflows use. Anchors and expressions are not evaluated.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field

from ...refs import RefIndex
from ...survey import Dependency, EntryPoint, Findings, Literal, Runtime, SourceFiles, Unit
from .. import resolver

_PAIR = re.compile(r"""^([\w.$/{}<-]+|"[^"]*"|'[^']*')\s*:(?:\s+(.*))?$""")
_SECRET = re.compile(r"\b(secrets|vars)\.([A-Za-z_]\w*)")
#: Secrets GitHub provides itself. They tie the workflow to nothing outside.
_BUILT_IN = {"GITHUB_TOKEN"}
_SHIPS = re.compile(r"(?:^|[-_ ])(deploy\w*|publish\w*|release\w*)(?:$|[-_ ])", re.IGNORECASE)
#: Commands that put something somewhere else. A match is evidence, the job name is a hint.
_COMMANDS = re.compile(
    r"\b(npm publish|pnpm publish|yarn (?:npm )?publish|twine upload|poetry publish|uv publish"
    r"|cargo publish|dotnet nuget push|gem push|docker push|docker buildx build [^\n]*--push"
    r"|kubectl (?:apply|rollout|set image)|helm (?:upgrade|install)|terraform apply|pulumi up"
    r"|aws (?:s3 sync|s3 cp|ecs update-service|lambda update-function-code|cloudformation deploy)"
    r"|sam deploy|cdk deploy|serverless deploy|sls deploy|gcloud [\w-]+(?: [\w-]+)? deploy"
    r"|az (?:webapp|functionapp|containerapp|staticwebapp) [\w-]+|flyctl deploy|fly deploy"
    r"|vercel deploy|vercel --prod|netlify deploy|wrangler (?:deploy|publish|pages deploy)"
    r"|firebase deploy|gh release (?:create|upload)|goreleaser release|mvn [^\n]*\bdeploy\b"
    r"|gradlew? [^\n]*\bpublish\w*|ansible-playbook)"
)
#: Actions whose purpose is to publish or deploy, as ``owner/repo`` in lower case.
_SHIPPING_ACTIONS = {
    "pypa/gh-action-pypi-publish", "docker/build-push-action", "actions/deploy-pages",
    "peaceiris/actions-gh-pages", "jamesives/github-pages-deploy-action",
    "softprops/action-gh-release", "ncipollo/release-action", "goreleaser/goreleaser-action",
    "changesets/action", "js-devtools/npm-publish", "rubygems/release-gem",
    "helm/chart-releaser-action", "aws-actions/amazon-ecs-deploy-task-definition",
    "aws-actions/aws-cloudformation-github-deploy", "azure/webapps-deploy",
    "azure/functions-action", "azure/k8s-deploy", "azure/static-web-apps-deploy",
    "azure/container-apps-deploy-action", "google-github-actions/deploy-cloudrun",
    "google-github-actions/deploy-appengine", "google-github-actions/deploy-cloud-functions",
    "cloudflare/wrangler-action", "cloudflare/pages-action", "superfly/flyctl-actions",
    "amondnet/vercel-action", "nwtgck/actions-netlify", "akhileshns/heroku-deploy",
    "firebaseextended/action-hosting-deploy", "appleboy/ssh-action",
}  # fmt: skip


@dataclass
class Node:
    """One line of YAML: a key, a list item, or both, with what is nested under it."""

    key: str
    value: str
    line: int
    indent: int
    item: bool = False
    raw: str = ""
    children: list[Node] = field(default_factory=list)

    def get(self, key: str) -> Node | None:
        return next((c for c in self.children if c.key == key), None)

    def text(self, key: str) -> str:
        child = self.get(key)
        return child.value if child else ""

    def values(self) -> list[str]:
        """The scalars of a list, however it is written: ``[a, b]``, ``- a`` or one value."""
        if self.value.startswith("[") and self.value.endswith("]"):
            return [p for p in (scalar(p) for p in self.value[1:-1].split(",")) if p]
        if self.value:
            return [self.value]
        return [c.value for c in self.children if c.item and c.value]

    def block(self) -> list[str]:
        """This line's value and every line nested under it, as written."""
        out = [self.value] if self.value else []
        for child in self.children:
            out += [child.raw, *child.block()[1 if child.value else 0 :]]
        return out


def scalar(text: str) -> str:
    """A value without its quotes or a trailing comment."""
    text = text.strip()
    if text[:1] in ("'", '"') and text[0] in text[1:]:
        return text[1 : text.index(text[0], 1)]
    return text.split(" #", 1)[0].strip()


def read_yaml(lines: list[str]) -> Node:
    """The nesting of a YAML file by indentation. Good enough for workflows, not a parser."""
    root = Node("", "", 0, -1)
    stack = [root]
    for number, raw in enumerate(lines, start=1):
        text = raw.strip()
        if not text or text.startswith("#") or text == "---":
            continue
        indent = len(raw) - len(raw.lstrip())
        item = text == "-" or text.startswith("- ")
        while len(stack) > 1 and stack[-1].indent >= indent:
            top = stack[-1]
            # `key:` followed by `- item` at the same depth is still that key's list.
            if item and not top.item and top.indent == indent and not top.value:
                break
            stack.pop()
        if item:
            rest = text[1:].strip()
            pair = _PAIR.match(rest)
            node = Node("", "" if pair else scalar(rest), number, indent, item=True, raw=text)
            stack[-1].children.append(node)
            stack.append(node)
            if not pair:
                continue
            indent += len(text) - len(rest)
            text = rest
        pair = _PAIR.match(text)
        if pair:
            node = Node(
                scalar(pair.group(1)), scalar(pair.group(2) or ""), number, indent, raw=text
            )
        else:  # a line of a block scalar: kept as text
            node = Node("", scalar(text), number, indent, raw=text)
        stack[-1].children.append(node)
        stack.append(node)
    return root


def is_workflow(path: str) -> bool:
    low = path.lower()
    return low.startswith(".github/workflows/") and low.endswith((".yml", ".yaml"))


def is_action(path: str) -> bool:
    return path.rsplit("/", 1)[-1].lower() in ("action.yml", "action.yaml")


def _events(on: Node | None) -> dict[str, Node]:
    """Event name to its node. ``on: push`` and ``on: [push]`` have no node of their own."""
    if on is None:
        return {}
    events = {name: on for name in on.values()}
    events.update({c.key: c for c in on.children if c.key and not c.item})
    return events


def _crons(schedule: Node) -> list[tuple[str, int]]:
    return [(c.text("cron"), c.line) for c in schedule.children if c.item and c.text("cron")]


def _evidence(job: Node) -> tuple[list[str], str]:
    """Why a job looks like it ships something, strongest first, and its environment."""
    why: list[str] = []
    environment = job.get("environment")
    target = (environment.value or environment.text("name")) if environment else ""
    if target:
        why.append(f"environment: {target}")
    steps = job.get("steps")
    for step in steps.children if steps else []:
        action = step.text("uses").split("@", 1)[0]
        if "/".join(action.lower().split("/")[:2]) in _SHIPPING_ACTIONS:
            why.append(f"uses {action}")
        run = step.get("run")
        for line in run.block() if run else []:
            if match := _COMMANDS.search(line):
                why.append(f"runs `{match.group(1)}`")
    if not why and (_SHIPS.search(job.key) or _SHIPS.search(job.text("name"))):
        why.append("job name only")
    return list(dict.fromkeys(why)), target


def _names(found: Findings, files: SourceFiles, path: str) -> None:
    """Secret and variable names: what the repository's settings must hold for this to run."""
    seen: set[tuple[str, str]] = set()
    for number, line in enumerate(files.lines(path), start=1):
        for scope, name in _SECRET.findall(line):
            if name not in _BUILT_IN and (scope, name) not in seen:
                seen.add((scope, name))
                kind = "secret" if scope == "secrets" else "ci-variable"
                found.literals.append(Literal(kind, name, path, number))


def _workflow(found: Findings, files: SourceFiles, path: str) -> None:
    tree = read_yaml(files.lines(path))
    name = tree.text("name") or path.rsplit("/", 1)[-1]
    events = _events(tree.get("on"))
    crons = _crons(events["schedule"]) if "schedule" in events else []
    if crons:
        found.entry_points.append(
            EntryPoint("ci-schedule", name, path, crons[0][1],
                       "Cron (UTC): " + "; ".join(c for c, _ in crons) + ".",
                       count=len(crons), trigger_kind="timer")
        )  # fmt: skip
    if "workflow_call" in events:
        found.entry_points.append(
            EntryPoint("reusable-workflow", name, path, events["workflow_call"].line,
                       "Another workflow calls it with `uses:`.", trigger_kind="pipeline")
        )  # fmt: skip
    jobs = tree.get("jobs")
    for job in jobs.children if jobs else []:
        if not job.key or job.item:
            continue
        called = job.text("uses")
        if called and not called.startswith("./"):
            uses = job.get("uses")
            found.dependencies.append(
                Dependency(path, called, "reusable-workflow", path, uses.line if uses else job.line)
            )
        why, environment = _evidence(job)
        if environment:
            node = job.get("environment")
            found.literals.append(
                Literal("deploy-environment", environment, path, node.line if node else job.line)
            )
        if why:
            detail: dict[str, object] = {"workflow": name, "evidence": why}
            if environment:
                detail["environment"] = environment
            found.runtime.append(Runtime("ci-deploy-job", job.key, path, job.line, detail))
    _names(found, files, path)


def _action(found: Findings, files: SourceFiles, path: str) -> None:
    tree = read_yaml(files.lines(path))
    runs = tree.get("runs")
    using = runs.text("using") if runs else ""
    if not runs or not using:
        return  # some other tool's `action.yml`
    folder = path.rpartition("/")[0]
    detail = {"using": using}
    for key in ("main", "image"):
        if runs.text(key):
            detail[key] = runs.text(key)
    label = tree.text("name") or (folder.rsplit("/", 1)[-1] if folder else files.root.name)
    found.units.append(
        Unit("github-action", label, folder or ".", path, ["github-actions"], detail)
    )
    _names(found, files, path)


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    for path in files.files:
        if is_workflow(path):
            _workflow(found, files, path)
        elif is_action(path):
            _action(found, files, path)
    return found


@resolver("gha-uses")
def resolve_uses(index: RefIndex, origin: str, target: str) -> str | None:
    """``uses: ./x`` from the repository root: a workflow file, or a folder with ``action.yml``."""
    if not (is_workflow(origin) or is_action(origin)):
        return None
    path = index.join("", target)
    candidates = [path] if path.endswith((".yml", ".yaml")) else [
        f"{path}/action.yml", f"{path}/action.yaml"
    ]  # fmt: skip
    return next((c for c in candidates if index.exists(c)), None)


@resolver("gha-script")
def resolve_script(index: RefIndex, origin: str, target: str) -> str | None:
    """A script a step runs. Steps start in the repository root, composite actions name their own folder."""
    if not (is_workflow(origin) or is_action(origin)):
        return None
    folders = ["", origin.rpartition("/")[0]] if is_action(origin) else [""]
    for folder in folders:
        path = index.join(folder, target)
        if index.exists(path):
            return path
    return None
