"""The scaffold: the parts, links and regions of a codebase that a script can settle.

Three explorations of the same code by the same model named, grouped and linked it
three different ways. Most of what differed was never a judgement: which folders are
parts, what their ids are, which service calls which, and which parts sit together.
The survey already holds the evidence for all of it. ``codeatlas scaffold`` turns
that evidence into a fragment the model starts from instead of a blank page
("scripts hold the evidence, the model holds the meaning"):

- **Parts.** Every build unit, every folder beside one (``src/*`` when ``src`` holds
  units), every top-level folder, and every compose service with no folder of its
  own. Ids are computed from paths (:mod:`.canonical`), never chosen.
- **Links.** ``depends_on`` from compose, and ``calls`` wherever a service or its
  code reads an address variable (``CART_ADDR=cart:7070``) that names another
  service, or a config file names its host (``http://jaeger:16686``). ``depends_on``
  from imports folded onto parts (the rule ``propose`` uses) and from code generated
  out of a contract (``protoc`` on ``pb/demo.proto``). Tests ``verify`` the unit
  they sit in.
- **Regions.** People, outside services, stores and tooling go to the edges by kind
  and tag. The rest is grouped by its links with a fixed, order-independent
  clustering, into 3 to 7 working regions the model only has to name.
- **Inner parts and data.** Inside each part, folders of 3 or more code files and
  folders of generated code; a table per ``CREATE TABLE``, a topic per name its clients
  read, an outside service per address variable that leaves the stack.
- **Landmarks and flow starts.** The front door and the two parts most others call
  get ``layout.importance`` 1. Flow starts are the places work begins (pages and
  routes, timers, topic consumers, parts no other code calls), each at the module of
  its file, to trace or to set aside with a reason.
- **Roles.** One ``role:*`` tag where a rule settles it, with tie-breaks for the
  calls runs made differently (a load generator is a test tool).

Everything here is a proposal with ``x-prov`` saying which rule made it. The model
names the regions, writes the summaries and flows, and may overrule any of it in
the fragment with a note that says why; ``codeatlas check`` lists what changed.
"""

from __future__ import annotations

import json
import math
import posixpath
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from .canonical import (
    PRODUCTS,
    CanonReport,
    apply_canonical,
    canonical_kinds,
    canonical_order,
    slug,
)
from .parts import Part, Parts, code_files, find_parts, is_test_path, parent_dir
from .regionnames import NO_LINKS, RULE_NAMED, provisional_name
from .surveytext import place_of
from .symbols import symbol_refs
from .workspace import Workspace

#: The file the scaffold fragment is written to, per source.
FRAGMENT = "05-{source}.scaffold.json"
#: Where the flow-start list and the region report go (not a fragment).
REPORT = "scaffold.json"
MIN_REGIONS, MAX_REGIONS = 3, 7
#: Entry points that start work a flow should trace. CI and container start-up do not.
FLOW_TRIGGERS = ("person", "request", "event", "timer")
#: Entry points a person's browser opens: starts even on a part other parts call.
BROWSER_ENTRIES = ("pages", "api-routes")
#: Entry points that start at their part, not at a file: scripts, page and route lists.
PART_ENTRIES = ("script", "task-pipeline", "cli", *BROWSER_ENTRIES)
_VAR = re.compile(r"\$\{([A-Za-z_][A-Za-z0-9_]*)(?:[:-][^}]*)?\}|\$([A-Za-z_][A-Za-z0-9_]*)")
#: Files whose host names are read as links to other services.
CONFIG_SUFFIXES = (
    ".yml",
    ".yaml",
    ".json",
    ".ini",
    ".toml",
    ".conf",
    ".cfg",
    ".properties",
    ".env",
)
#: Edge regions: (id suffix, provisional name, tag), in compass order.
EDGES = (
    ("people", "People", "edge:entries"),
    ("outside", "Outside services", "edge:outside"),
    ("stores", "Data and messaging", "edge:stores"),
    ("tools", "Tests and tooling", "edge:tools"),
)


def _not_config(path: str) -> bool:
    """Lock files, fixtures and recorded traffic name hosts that nothing calls."""
    low = path.lower()
    base = low.rsplit("/", 1)[-1]
    return (
        "lock" in base.split(".")[0].split("-")
        or base.endswith((".lock.json", ".lock"))
        or bool(
            re.search(r"(^|/)(fixtures?|cassettes?|vcr_cassettes|testdata|__snapshots__)/", low)
        )
        or is_test_path(low)
    )


@dataclass
class Scaffold:
    """What ``scaffold`` proposes for one source."""

    source: str
    entities: list[dict[str, Any]] = field(default_factory=list)
    relationships: list[dict[str, Any]] = field(default_factory=list)
    starts: list[dict[str, Any]] = field(default_factory=list)
    regions: dict[str, list[str]] = field(default_factory=dict)
    landmarks: list[str] = field(default_factory=list)
    #: ``(part, topic, file, line)`` for each topic consumer: event flow starts.
    x_consumers: list[tuple[str, str, str, int]] = field(default_factory=list)

    def fragment(self) -> dict[str, Any]:
        # The repository entity is phase 1's; only its id and kind are repeated here, so
        # the fragment merges with whatever name and summary phase 1 wrote.
        repo = {"id": self.source, "kind": "repository"}
        return {"entities": [repo, *self.entities], "relationships": self.relationships}

    def report(self) -> dict[str, Any]:
        parts = sorted(
            e["id"] for e in self.entities if e.get("kind") not in ("cluster", "repository")
        )
        roles = {
            e["id"]: t for e in self.entities for t in e.get("tags", [])
            if str(t).startswith("role:") and e["id"] in parts
        }  # fmt: skip
        return {
            "parts": parts, "regions": self.regions, "landmarks": self.landmarks,
            "starts": self.starts, "roles": dict(sorted(roles.items())),
            "links": sorted({(r["from"], r["to"]) for r in self.relationships}),
            "region_names": {
                e["id"]: e.get("name") for e in self.entities
                if e.get("kind") == "cluster" and e["id"] in self.regions
            },
        }  # fmt: skip


# --------------------------------------------------------------------------- parts


def _entity_for(source: str, part: Part) -> dict[str, Any]:
    path, unit = part.path, part.unit
    name = part.name or path.rsplit("/", 1)[-1]
    prov = {"tier": "scaffold", "source": f"rule:{part.rule}"}
    if part.note:
        prov["note"] = part.note
    entity: dict[str, Any] = {
        "id": f"{source}/{path}",
        "kind": "module" if part.is_file else "package",
        "name": name,
        "source": [{"source": source, "path": p} for p in part.claims()],
        "x-prov": {"entity": prov},
    }
    tags: list[str] = []
    if unit:
        tech = [str(t) for t in unit.get("tech", []) if t]
        if tech:
            entity["tech"] = sorted(set(tech))
        if (unit.get("detail") or {}).get("generated") or unit.get("kind") == "generated-code":
            entity["origin"] = "generated"
            tags.append("role:schema")
        elif unit.get("kind") == "proto-package":
            tags.append("role:schema")
    if part.generated:
        entity["origin"] = "generated"
        tags.append("role:schema")
    lowered = path.lower()
    if lowered.startswith((".github", ".gitlab", ".circleci")) or name in (".github",):
        tags += ["ci", "role:tooling"]
    elif part.place == "vendored":
        entity["origin"] = "vendored"
        tags += ["tooling", "role:library"]
    elif part.place == "tests":
        tags += ["tests", "role:tests"]
    elif part.place or name.startswith(".") or name in ("tools", "scripts", "hack"):
        tags += ["tooling", "role:tooling"]
    elif is_test_path(path, str((unit or {}).get("name") or "")):
        tags += ["tests", "role:tests"]
    if tags:
        entity["tags"] = sorted(set(tags))
    return entity


#: Technologies that make a part a user interface when nothing in its name says otherwise.
UI_TECH = {"react", "react-native", "expo", "vue", "angular", "svelte", "flutter", "nextjs",
           "next.js", "nuxt", "remix", "solid"}  # fmt: skip

def _set_roles(out: Scaffold, code: list[str], files: list[str], final: bool = False) -> None:
    """One role tag on every part that has none yet (:func:`_role_for`).

    A table is storage and a topic a queue. A part inside another that no rule settles
    takes its parent's role (a UI's hooks are UI), so runs do not each pick one.
    """

    def role_of(entity: dict[str, Any]) -> str | None:
        return next((str(t) for t in entity.get("tags", []) if str(t).startswith("role:")), None)

    def give(entity: dict[str, Any], role: str) -> None:
        entity["tags"] = sorted({*entity.get("tags", []), role})

    for entity in out.entities:
        if role_of(entity):
            continue
        if entity.get("kind") == "table":
            topic = (entity.get("attrs") or {}).get("topic")
            give(entity, "role:queue" if topic else "role:storage")
        elif entity.get("kind") in ("package", "module"):
            role = _role_for(entity, code, files)
            if role:
                give(entity, role)
    # A part that consumes a topic is a worker.
    by_id = {e["id"]: e for e in out.entities}
    for part, *_ in out.x_consumers:
        # The consumer and the parts that hold it, up to the top (``fraud-detection``).
        while part in by_id and by_id[part].get("kind") in ("package", "module"):
            if not role_of(by_id[part]):
                give(by_id[part], "role:worker")
            part = str(by_id[part].get("parent"))
    for entity in sorted(out.entities, key=lambda e: (str(e["id"]).count("/"), e["id"])):
        if role_of(entity) or entity.get("kind") not in ("package", "module"):
            continue
        parent = by_id.get(str(entity.get("parent")))
        if parent and parent.get("kind") in ("package", "module") and (up := role_of(parent)):
            give(entity, up)
        elif final:
            give(entity, "role:none")  # nothing fits: the skill's own word for that


def _role_for(entity: dict[str, Any], code: list[str], files: list[str]) -> str | None:
    """The role a part gets when nothing else settled it: tie-breaks first, then the rules.

    The tie-breaks are the calls three runs made three ways: a load generator is a test
    tool, a docs site is tooling, a folder of static files with no code is storage.
    """
    from .propose.builtin import _infer_role
    from .propose.rules import tokens_of

    paths = [str(r.get("path") or "") for r in entity.get("source", []) if not r.get("lines")]
    words = {t for p in paths for t in tokens_of(p.rsplit("/", 1)[-1])}
    words |= set(tokens_of(str(entity.get("name") or "")))
    if entity.get("kind") in ("package", "module") and set(entity.get("tech", [])) & UI_TECH:
        return "role:ui"
    if entity.get("kind") in ("package", "module") and paths:
        if words & _LOAD_WORDS or (
            "load" in words and words & {"generator", "gen", "test", "tests"}
        ):
            return "role:tests"
        if words & {"docs", "doc", "documentation", "mkdocs", "docusaurus"}:
            return "role:tooling"
        folder = paths[0].rstrip("/")
        own_code = [f for f in code if f.startswith(folder + "/") or f == folder]
        own = [f for f in files if f.startswith(folder + "/")]
        if not own_code and own and words & {"static", "assets", "images", "image", "media"}:
            return "role:storage"
        if not own_code and own and any(
            f.rsplit("/", 2)[-2] in ("static", "public", "assets", "images") for f in own
        ) and len([f for f in own if "/static/" in f or "/public/" in f]) * 2 > len(own):
            return "role:storage"
    role, _ = _infer_role(entity)
    return role


# --------------------------------------------------------------------------- services


def _read_env(root: Path) -> dict[str, str]:
    """``KEY=VALUE`` lines of the ``.env`` files compose reads by default."""
    out: dict[str, str] = {}
    for name in (".env", ".env.override"):
        file = root / name
        if not file.is_file():
            continue
        for line in file.read_text(encoding="utf-8", errors="replace").splitlines():
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, _, value = line.partition("=")
            out[key.strip().removeprefix("export ").strip()] = value.strip().strip("'\"")
    return out


def _read(file: Path, most: int = 256_000) -> str:
    try:
        return file.read_text(encoding="utf-8", errors="replace")[:most]
    except OSError:
        return ""


def _expand(value: str, env: dict[str, str], depth: int = 0) -> str:
    if depth > 8:
        return value
    return _VAR.sub(lambda m: _expand(env.get(m.group(1) or m.group(2), ""), env, depth + 1), value)


def _host(value: str) -> str:
    """The host an address names: ``http://user:pw@db:5432/x``, ``db:5432``, ``Host=db;...``."""
    keyed = re.search(r"(?i)(?:^|;)\s*(?:host|server|data source|address)\s*=\s*([^;,\s]+)", value)
    if keyed and "://" not in value:
        value = keyed.group(1)
    value = value.split("://", 1)[-1]
    authority = re.split(r"[/?#]", value, maxsplit=1)[0]
    if "@" in authority:  # user and password in front of the host
        value = value[authority.rindex("@") + 1 :]
    return re.split(r"[:/,;\s]", value, maxsplit=1)[0].lower()


@dataclass
class _Service:
    name: str
    path: str
    line: int
    image: str
    end: int = 10**9
    #: The folder a compose service builds, from the top of the source. ``""``: the top itself.
    build: str | None = None
    platform: str = ""


#: Words that name a program making load, not the product.
_LOAD_WORDS = {"locust", "loadgen", "loadgenerator", "k6", "gatling", "jmeter", "loadtest"}
#: A variable that holds a host even when its value has no port.
_ADDRESS_VAR = re.compile(r"ADDR|HOST|URL|URI|SERVER|ENDPOINT|BROKER|UPSTREAM|SERVICE|TARGET", re.I)
#: A name a template fills in later (``{{ .Values.ad.name }}``, ``${NAME}``) names nothing yet.
_TEMPLATED = re.compile(r"\{\{|\$\{|\$\(")


def _services(survey: dict[str, Any]) -> list[_Service]:
    out: list[_Service] = []
    for row in survey.get("runtime", []):
        name, detail = str(row.get("name") or ""), row.get("detail") or {}
        if row.get("kind") != "workload" or not name or _TEMPLATED.search(name):
            continue
        if detail.get("role") == "cluster":
            continue  # what the services run on, not one of them
        path, build = str(row.get("path")), detail.get("build")
        if isinstance(build, str) and "$" not in build and "://" not in build:
            build = posixpath.normpath(posixpath.join(parent_dir(path), build))
            build = "" if build == "." else build
        else:
            build = None
        out.append(_Service(name, path, int(row.get("line") or 0), str(detail.get("image") or ""),
                            build=build, platform=str(detail.get("platform") or "")))  # fmt: skip
    out.sort(key=lambda s: (s.path, s.line))
    for here, after in zip(out, out[1:], strict=False):
        if here.path == after.path:
            here.end = after.line - 1
    return out


def _own_names(survey: dict[str, Any], root: Path | None) -> set[str]:
    """What the repository calls itself: its folder and the units at its top level."""
    names = {str(u.get("name") or "") for u in survey.get("units", [])
             if str(u.get("path") or "").strip("/") in ("", ".")}  # fmt: skip
    if root is not None:
        names.add(root.name)
    return {slug(n.rsplit("/", 1)[-1]) for n in names if n}


def _main_part(parts: Parts, survey: dict[str, Any]) -> str | None:
    """The part that stands for the repository's own program: the opened one, else the largest."""
    loc = survey.get("files") or {}
    tops = [p for p in parts.tops() if not p.place and not is_test_path(p.path)
            and not p.path.startswith(".")]  # fmt: skip
    code = [p for p in tops if p.unit or any(f in loc for f in p.files) or not p.is_file]

    def lines(part: Part) -> int:
        return sum(n for f, n in loc.items() if f in part.files or f.startswith(part.path + "/"))

    best = min(code, key=lambda p: (not p.opened, -lines(p), p.path), default=None)
    return best.path if best else None


def _service_home(
    service: _Service, env: dict[str, str], parts: Parts, survey: dict[str, Any], own: set[str]
) -> str | None:
    """The part a service runs, if it has one."""
    key = service.name.upper().replace("-", "_")
    by_last: dict[str, list[str]] = {}
    for path in parts:
        by_last.setdefault(path.rsplit("/", 1)[-1].lower(), []).append(path)
    holding = parts.finder()

    dockerfile = _expand(env.get(f"{key}_DOCKERFILE", ""), env).lstrip("./")
    if dockerfile:
        home = holding(parent_dir(dockerfile))
        if home:
            return home
    named = by_last.get(service.name.lower(), [])
    if len(named) == 1:
        return named[0]
    if service.build and (home := holding(service.build)):
        return home
    image = _expand(service.image, env).lower()
    words = set(re.findall(r"[a-z0-9]+", image)) | set(
        re.findall(r"[a-z0-9]+", service.image.lower())
    )
    for word in sorted(words):
        product = PRODUCTS.get(word)
        if product is None:
            continue
        for candidate in (word, product.engine or ""):
            hits = by_last.get(candidate, [])
            if len(hits) == 1:
                return hits[0]
    # A service built from the top of the repository, or named after it, runs its own code.
    name = slug(service.name)
    at_top = service.build == "" and "Dockerfile" in (survey.get("files") or {})
    if not is_test_path(service.name) and (
        at_top or name in own or any(o.endswith(f"-{name}") for o in own)
    ):
        return _main_part(parts, survey)
    return None


# --------------------------------------------------------------------------- regions


def _cluster(nodes: list[str], weights: dict[tuple[str, str], float]) -> list[list[str]]:
    """Greedy modularity agglomeration (Clauset-Newman-Moore), ties broken by name.

    Order-independent: the same nodes and weights always give the same groups.
    """
    if not nodes:
        return []
    groups = {n: [n] for n in nodes}
    total = sum(weights.values()) or 1.0
    strength = {n: 0.0 for n in nodes}
    between: dict[tuple[str, str], float] = {}
    for (a, b), w in weights.items():
        strength[a] += w
        strength[b] += w
        key = (a, b) if a < b else (b, a)
        between[key] = between.get(key, 0.0) + w
    while True:
        best: tuple[float, str, str] | None = None
        for (a, b), w in sorted(between.items()):
            gain = w / total - strength[a] * strength[b] / (2 * total * total)
            if gain > 1e-12 and (best is None or gain > best[0] + 1e-12):
                best = (gain, a, b)
        if best is None:
            break
        _, a, b = best
        groups[a] += groups.pop(b)
        strength[a] += strength.pop(b)
        merged: dict[tuple[str, str], float] = {}
        for (x, y), w in between.items():
            x, y = (a if x == b else x), (a if y == b else y)
            if x == y:
                continue
            key = (x, y) if x < y else (y, x)
            merged[key] = merged.get(key, 0.0) + w
        between = merged
    out = [sorted(g) for g in groups.values()]
    out.sort(key=lambda g: (-len(g), g[0]))
    return out


def _link_weight(
    groups: list[list[str]], weights: dict[tuple[str, str], float], i: int, j: int
) -> float:
    gi, gj = set(groups[i]), set(groups[j])
    return sum(w for (a, b), w in weights.items() if (a in gi and b in gj) or (a in gj and b in gi))


def _settle_sizes(
    groups: list[list[str]], weights: dict[tuple[str, str], float]
) -> list[list[str]]:
    """Lone parts join the group they link to most; then no more than :data:`MAX_REGIONS`."""
    groups = [list(g) for g in groups]

    def merge_into_best(i: int) -> bool:
        scores = [(_link_weight(groups, weights, i, j), -len(groups[j]), groups[j][0], j)
                  for j in range(len(groups)) if j != i]  # fmt: skip
        scores = [s for s in scores if s[0] > 0]
        if not scores:
            return False
        j = max(scores)[3]
        groups[j] = sorted(groups[j] + groups[i])
        del groups[i]
        return True

    changed = True
    while changed:
        changed = False
        for i in sorted(range(len(groups)), key=lambda k: (len(groups[k]), groups[k][0])):
            if len(groups[i]) == 1 and len(groups) > MIN_REGIONS and merge_into_best(i):
                changed = True
                break
    while len(groups) > MAX_REGIONS:
        i = min(range(len(groups)), key=lambda k: (len(groups[k]), groups[k][0]))
        if not merge_into_best(i):
            # Nothing links it anywhere: it joins the next smallest group.
            j = min(
                (k for k in range(len(groups)) if k != i),
                key=lambda k: (len(groups[k]), groups[k][0]),
            )
            groups[j] = sorted(groups[j] + groups[i])
            del groups[i]
    groups.sort(key=lambda g: (-len(g), g[0]))
    return groups


# --------------------------------------------------------------------------- build


def build_scaffold(work: Workspace, source: str) -> Scaffold:
    """The scaffold for one source of a work folder. Needs ``codeatlas survey`` first."""
    survey = work.read_survey(source)
    if survey is None:
        raise FileNotFoundError(f"No survey for {source}. Run: codeatlas survey {work.path}")
    root = work.roots.get(source)
    out = Scaffold(source)
    code = code_files(survey)
    parts = find_parts(survey, code)
    holding = parts.finder()
    loc: dict[str, int] = survey.get("files") or {}
    all_files = sorted(loc)
    entities: dict[str, dict[str, Any]] = {}
    for path, part in sorted(parts.items()):
        entity = entities[path] = _entity_for(source, part)
        above = parts.parent_of(path)
        entity["parent"] = f"{source}/{above}" if above else source
        if part.opened:
            # Its folder also holds the parts made of what was in it: count only the rest.
            entity["metrics"] = {"loc": sum(n for f, n in loc.items() if holding(f) == path)}
    env = _read_env(root) if root is not None else {}
    services = _services(survey)
    own = _own_names(survey, root)
    home: dict[str, str] = {}
    extra: list[dict[str, Any]] = []
    for service in services:
        found = _service_home(service, env, parts, survey, own)
        if found:
            home.setdefault(service.name, f"{source}/{found}")
            continue
        words = re.findall(
            r"[a-z0-9]+", (_expand(service.image, env) + " " + service.image).lower()
        )
        product = next((PRODUCTS[w] for w in sorted(set(words)) if w in PRODUCTS), None)
        kind = product.kind if product and product.kind == "datastore" else "external_service"
        if is_test_path(service.name.lower().replace("tests", "-tests")):
            kind = "package"  # a test runner the stack starts: tooling, not outside
        entity = {
            "id": f"{source}/{slug(service.name)}",
            "kind": kind,
            "name": service.name,
            "parent": source,
            "source": [
                {"source": source, "path": service.path, "lines": [service.line, service.line]}
            ],
            "x-prov": {"entity": {"tier": "scaffold", "source": "rule:compose-service",
                                  "note": "runs from a stock image; no folder of its own"}},
        }  # fmt: skip
        if kind == "package":
            entity["tags"] = ["role:tests", "tests"]
        if kind == "external_service":
            entity["origin"] = "external"
            entity.setdefault("attrs", {})["provider"] = slug(service.name)
        if product and product.engine and kind == "datastore":
            entity["attrs"] = {
                "engine": product.engine,
                **({"family": product.family} if product.family else {}),
            }
        if service.name not in home:
            home[service.name] = entity["id"]
            extra.append(entity)
    out.entities = [*entities.values(), *extra]

    def holder(path: str) -> str | None:
        """The id of the part a file belongs to."""
        found = holding(re.sub(r"^(\./)+", "", path.replace("\\", "/")))
        return f"{source}/{found}" if found else None

    # Links: compose depends_on, address variables in compose and in code, tests.
    links: dict[tuple[str, str], dict[str, Any]] = {}
    owner_of = {f"{source}/{p}": p for p in parts}

    def top(eid: str) -> str:
        """The part right under the repository that holds ``eid``."""
        by_id = {e["id"]: e for e in out.entities}
        current = eid
        while by_id.get(current, {}).get("parent") not in (None, source):
            current = by_id[current]["parent"]
        return current

    def add(a: str, b: str, kind: str, rule: str, path: str, line: int) -> None:
        if a == b or not a or not b:
            return
        if top(a) == top(b) and kind not in ("verifies", "generates"):
            return
        key = (a, b)
        if key in links and (links[key]["kind"] == "calls" or kind != "calls"):
            return
        links[key] = {
            "kind": kind, "from": a, "to": b,
            "evidence": [{"source": source, "path": path, "lines": [line, line]}],
            "x-prov": {"relationship": {"tier": "scaffold", "source": rule}},
        }  # fmt: skip

    names = {s.name.lower(): s.name for s in services}
    for dep in survey.get("dependencies", []):
        if dep.get("kind") != "depends_on":
            continue
        a, b = home.get(str(dep.get("unit"))), home.get(str(dep.get("on")))
        if a and b:
            add(
                a,
                b,
                "depends_on",
                "rule:compose-depends-on",
                str(dep.get("path")),
                int(dep.get("line") or 0),
            )

    file_lines: dict[str, list[str]] = {}

    def written_value(var: str, path: str, line: int) -> str:
        """The value set beside the name, as in ``API_ADDR=api:8080`` or ``API_ADDR: api:8080``."""
        if root is None:
            return ""
        if path not in file_lines:
            try:
                file_lines[path] = (
                    (root / path).read_text(encoding="utf-8", errors="replace").splitlines()
                )
            except OSError:
                file_lines[path] = []
        text = file_lines[path][line - 1] if 0 < line <= len(file_lines[path]) else ""
        found = re.search(re.escape(var) + r"""["']?\s*[=:]\s*["']?([^"'\s#]+)""", text)
        if not found and re.search(rf"\bname:\s*[\"']?{re.escape(var)}[\"']?\s*$", text):
            # Kubernetes writes the value on the line below the name.
            below = file_lines[path][line] if line < len(file_lines[path]) else ""
            found = re.match(r"""\s*value:\s*["']?([^"'\s#]+)""", below)
        return found.group(1) if found else ""

    def service_above(path: str, line: int) -> str | None:
        """The compose service whose block holds ``line``: the nearest key at service depth."""
        written_value("", path, 0)  # reads the file into file_lines
        for text in reversed(file_lines.get(path, [])[: max(line - 1, 0)]):
            found = re.match(r"^ {2}([A-Za-z0-9_.-]+):\s*$", text)
            if found:
                return found.group(1)
            if re.match(r"^\S", text):
                return None
        return None

    def address_target(var: str, path: str = "", line: int = 0) -> str | None:
        value = env.get(var) or (written_value(var, path, line) if path else "")
        value = _expand(value, env) if value else ""
        if not re.search(r"[:/]", value) and not _ADDRESS_VAR.search(var):
            return None  # ``POSTGRES_DB=shop`` names a database, not the service ``shop``
        host = _host(value) if value else ""
        if host in names:
            return home.get(names[host])
        return None

    for literal in survey.get("literals", []):
        if literal.get("kind") != "env":
            continue
        var, path, line = (
            str(literal.get("value")),
            str(literal.get("path")),
            int(literal.get("line") or 0),
        )
        target = address_target(var, path, line)
        if not target:
            continue
        owner = next((s for s in services if s.path == path and s.line <= line <= s.end), None)
        if owner is not None:
            # A file can extend a service another file defines: the key the line sits under
            # names the service, whatever the survey listed before it.
            under = service_above(path, line)
            src = home.get(under if under in home else owner.name)
            rule = "rule:compose-address"
        else:
            src = holder(path)
            rule = "rule:code-address"
        if src:
            add(src, target, "calls", rule, path, line)
    # Code that reads an address variable by name (``mustMapEnv(&a, "CART_ADDR")``,
    # ``const { CART_ADDR } = process.env``): the part holding that code calls the service
    # the variable names. The survey's literals miss many of these spellings.
    addresses = {var: t for var in sorted(env) if (t := address_target(var))}
    if root is not None and addresses:
        word = re.compile(r"\b(" + "|".join(map(re.escape, addresses)) + r")\b")
        for rel in code:
            if _not_config(rel):
                continue
            src = holder(rel)
            if src is None:
                continue
            try:
                text = (root / rel).read_text(encoding="utf-8", errors="replace")[:64_000]
            except OSError:
                continue
            for number, line in enumerate(text.splitlines(), start=1):
                if line.lstrip().startswith(("#", "//", "*", "--")):
                    continue
                for var in sorted(set(word.findall(line))):
                    add(src, addresses[var], "calls", "rule:code-address", rel, number)
    # Imports and includes, folded onto the parts (the same rule ``propose`` uses).
    from .refs import Ref, fold

    refs = [Ref.from_row(row) for row in survey.get("references", [])]
    if root is not None and any(p.rule.startswith("opened") or p.opened for p in parts.values()):
        # An opened folder is one package cut into files: they use each other's names
        # without an import, so the names are read too.
        split_up = [f for f in code if not is_test_path(f) and place_of(f) != "tests"]
        refs += symbol_refs(split_up, lambda rel: _read(root / rel))
    aside = {f"{source}/{p.path}": p.place for p in parts.values() if p.place}
    if refs:
        candidates, _ = fold(refs, {"entities": out.entities}, source)
        for cand in candidates:
            if "path" in cand.bases or cand.count >= 2:
                a, b = aside.get(top(cand.from_)), aside.get(top(cand.to))
                if (a == "vendored" and b != a) or (b in ("tests", "support") and not a):
                    continue  # a file of the same name: neither code can know the other
                first = cand.examples[0] if cand.examples else None
                rule = "rule:refs" if "path" in cand.bases else "rule:names"  # a guess by name
                add(cand.from_, cand.to, "depends_on", rule,
                    first.from_path if first else "", first.line if first else 0)  # fmt: skip

    # Code generated from a contract depends on the contract.
    files = all_files
    for dep in survey.get("dependencies", []):
        if not str(dep.get("kind", "")).startswith("codegen"):
            continue
        on = str(dep.get("on") or "")
        targets = [
            f for f in files if f == on.lstrip("/") or f.endswith("/" + on.rsplit("/", 1)[-1])
        ]
        b = holder(targets[0]) if len(targets) == 1 else None
        a = holder(str(dep.get("unit") or "")) if dep.get("unit") not in (None, ".") else None
        if a and b:
            add(a, b, "depends_on", "rule:codegen", str(dep.get("path")), int(dep.get("line") or 0))
    # A contract generates the code a generator wrote from it (``demo.proto`` makes
    # ``genproto/oteldemo``): matched by file name, so runs need not each draw it their way.
    protos: dict[str, list[str]] = {}
    for f in files:
        if f.endswith(".proto"):
            protos.setdefault(f.rsplit("/", 1)[-1][: -len(".proto")], []).append(f)
    for path in sorted(parts):
        if entities[path].get("origin") != "generated" or not protos:
            continue
        deeper = [p for p in parts if p.startswith(path + "/")]
        mine = [f for f in code if f.startswith(path + "/")]
        if not mine and root is not None and (root / path).is_dir():
            # A build folder the survey leaves out: its files, read from the disk.
            mine = sorted(x.relative_to(root).as_posix() for x in (root / path).rglob("*")
                          if x.is_file())  # fmt: skip
        stems: dict[str, int] = {}
        for f in mine:
            if not any(f.startswith(d + "/") for d in deeper):
                stem = re.sub(r"(_pb2|_pb|_grpc|_mock)+$", "", f.rsplit("/", 1)[-1].split(".")[0])
                stems[stem] = stems.get(stem, 0) + 1
        for stem in sorted(stems, key=lambda x: (-stems[x], x)):
            if len(protos.get(stem, [])) == 1:
                contract = holder(protos[stem][0])
                if contract:
                    add(contract, f"{source}/{path}", "generates", "rule:codegen",
                        protos[stem][0], 1)  # fmt: skip
                break
    # Configuration that names another service's host (``http://jaeger:16686``).
    if root is not None and names:
        alts = "|".join(sorted((re.escape(n) for n in names), key=len, reverse=True))
        # A host is written as an address: ``http://jaeger``, ``jaeger:4317``. A bare word
        # (``"type": "jaeger"``, ``service_name="cart"``, ``x@email.com``) is not one.
        host_re = re.compile(
            rf"(?<![\w@.-])(?:[a-z][a-z0-9+.-]*://)?({alts})(?=:\d{{2,5}}\b)"
            rf"|://({alts})(?=[/\"'\s]|$)",
            re.I,
        )
        for rel in files:
            if not rel.lower().endswith(CONFIG_SUFFIXES) or _not_config(rel):
                continue
            a = holder(rel)
            runs = [s for s in services if s.path == rel and s.platform == "kubernetes"]
            if a is not None and parts[a.split("/", 1)[1]].place:
                a = None  # a deployment folder calls nothing: the workloads it starts do
            if a is None and not runs:
                continue
            try:
                text = (root / rel).read_text(encoding="utf-8", errors="replace")[:64_000]
            except OSError:
                continue
            for number, line in enumerate(text.splitlines(), start=1):
                if line.lstrip().startswith(("#", "//", ";")):
                    continue
                for match in host_re.finditer(line):
                    b = home.get(names[(match.group(1) or match.group(2)).lower()])
                    run = next((s for s in runs if s.line <= number <= s.end), None)
                    user = home.get(run.name) if run else a
                    if user and b:
                        add(user, b, "calls", "rule:config-host", rel, number)
    _data_entities(out, survey, root, source, holder, add, env, names, home, file_lines,
                   service_above, written_value, code)  # fmt: skip
    for entity in out.entities:
        if "tests" in entity.get("tags", []) and entity.get("parent") != source:
            add(
                entity["id"],
                entity["parent"],
                "verifies",
                "rule:tests-beside",
                entity["source"][0]["path"],
                1,
            )
    out.relationships = sorted(links.values(), key=lambda r: (r["from"], r["to"], r["kind"]))

    canonical_kinds(out.fragment())
    _regions(out, source)
    _set_roles(out, code, all_files)
    _landmarks_and_starts(out, survey, source, owner_of, code)
    _set_roles(out, code, all_files, final=True)  # the start modules, and role:none last
    canon = CanonReport()
    doc = apply_canonical(out.fragment(), ids=True, report=canon)
    canonical_order(doc)
    out.entities = [e for e in doc["entities"] if e.get("id") != source]
    out.relationships = doc.get("relationships", [])
    renamed = canon.renamed
    out.regions = {
        renamed.get(r, r): sorted(renamed.get(m, m) for m in ms) for r, ms in out.regions.items()
    }  # fmt: skip
    out.landmarks = [renamed.get(m, m) for m in out.landmarks]
    for start in out.starts:
        start["at"] = renamed.get(start["at"], start["at"])
    # The person's names for the regions (``codeatlas regions``), kept across runs.
    from .regionnames import name_by_person, names_for

    person = names_for(work, out.regions)
    for region in out.entities:
        if region.get("kind") == "cluster" and region["id"] in out.regions:
            name = person.get(region["id"])
            if name:
                name_by_person(region, name)
    return out


#: A variable that holds the address of something outside the stack.
_OUTSIDE_VAR = re.compile(r"^([A-Z][A-Z0-9]*?)_(?:BASE_URL|API_URL|API_BASE|URL|ENDPOINT)$")
_KEY_VAR = re.compile(r"\b([A-Z][A-Z0-9]*)_API_KEY\b")
#: A topic name a client reads from a variable, with the default written beside it.
_TOPIC_VAR = re.compile(r"\b[A-Z][A-Z0-9_]*TOPIC[A-Z0-9_]*\b")
_QUOTED = re.compile(r"[\"']([a-z0-9][a-z0-9._-]{1,63})[\"']")
_CONSUMES = re.compile(r"consum|subscrib|\.poll\(|listener", re.I)
_PRODUCES = re.compile(r"produc|publish|\.send\(", re.I)


def _data_entities(
    out: Scaffold, survey: dict[str, Any], root: Path | None, source: str, holder: Any,
    add: Any, env: dict[str, str], names: dict[str, str], home: dict[str, str],
    file_lines: dict[str, list[str]], service_above: Any, written_value: Any, code: list[str],
) -> None:  # fmt: skip
    """Tables from ``CREATE TABLE``, topics from the clients that use them, outside services
    from the address variables that name them. Each named from the evidence, never chosen:
    ``<store>/<schema>.<table>``, ``<broker>/<topic>``, ``<provider>``."""
    by_id = {e["id"]: e for e in out.entities}

    def product_of(entity: dict[str, Any]) -> str | None:
        engine = str((entity.get("attrs") or {}).get("engine") or "")
        last = str(entity["id"]).rsplit("/", 1)[-1].lower()
        for word in (engine, last, str(entity.get("name") or "").lower()):
            if word in PRODUCTS:
                return PRODUCTS[word].engine or word
        return None

    # Tables: one per CREATE TABLE in a .sql file, under the part that holds the file.
    for row in survey.get("tables", []):
        path = str(row.get("path") or "")
        if not path.lower().endswith(".sql") or _not_config(path):
            continue
        at = holder(path)
        if at is None:
            continue
        schema = str((row.get("detail") or {}).get("schema") or "")
        name = f"{schema}.{row['name']}" if schema else str(row["name"])
        eid = f"{at}/{slug(name)}"
        if eid in by_id:
            continue
        table = {
            "id": eid, "kind": "table", "name": name, "parent": at,
            "source": [{"source": source, "path": path,
                        "lines": [int(row.get("line") or 1), int(row.get("line") or 1)]}],
            "x-prov": {"entity": {"tier": "scaffold", "source": "rule:create-table"}},
        }  # fmt: skip
        by_id[eid] = table
        out.entities.append(table)

    # Topics: a client that reads the topic's name from a variable with a default.
    brokers = sorted(
        e["id"] for e in out.entities
        if (product_of(e) in PRODUCTS and PRODUCTS[product_of(e) or ""].family == "queue")
    )  # fmt: skip
    if root is not None and brokers:
        broker = brokers[0]
        users: dict[str, dict[str, tuple[str, str, int]]] = {}
        for rel in code:
            if _not_config(rel):
                continue
            try:
                text = (root / rel).read_text(encoding="utf-8", errors="replace")[:64_000]
            except OSError:
                continue
            if "TOPIC" not in text:
                continue
            lines = text.splitlines()
            for number, line in enumerate(lines, start=1):
                var = _TOPIC_VAR.search(line)
                if not var:
                    continue
                window = " ".join(lines[number - 1 : number + 4])
                found = [q for q in _QUOTED.findall(window) if q.upper() != q]
                topic = next((q for q in found if q.lower() != var.group(0).lower()), None)
                if not topic:
                    continue
                part = holder(rel)
                if part is None:
                    continue
                how = "consumes" if _CONSUMES.search(text) else (
                    "publishes" if _PRODUCES.search(text) else ""
                )
                if how:
                    users.setdefault(topic, {}).setdefault(part, (how, rel, number))
                break
        for topic, parts_using in sorted(users.items()):
            eid = f"{broker}/{slug(topic)}"
            first = min(parts_using.values(), key=lambda v: (v[1], v[2]))
            if eid not in by_id:
                entity = {
                    "id": eid, "kind": "table", "name": topic, "parent": broker,
                    "attrs": {"topic": True},
                    "source": [{"source": source, "path": first[1], "lines": [first[2], first[2]]}],
                    "x-prov": {"entity": {"tier": "scaffold", "source": "rule:topic",
                                          "note": "a topic on the broker, named by its clients"}},
                }  # fmt: skip
                by_id[eid] = entity
                out.entities.append(entity)
            for part, (how, rel, number) in sorted(parts_using.items()):
                add(part, eid, how, "rule:topic-client", rel, number)
                if how == "consumes":
                    out.x_consumers.append((part, topic, rel, number))

    # Outside services: an address variable whose value is an https URL to no service here.
    # One per URL: every variable and file that names it is the same outside service.
    by_url: dict[str, list[tuple[str, str, int, str | None]]] = {}
    for literal in survey.get("literals", []):
        if literal.get("kind") != "env":
            continue
        var = str(literal.get("value"))
        if not _OUTSIDE_VAR.match(var):
            continue
        path, line = str(literal.get("path")), int(literal.get("line") or 0)
        value = _expand(env.get(var) or written_value(var, path, line), env)
        if not value.startswith("https://"):
            continue
        host = _host(value)
        if host in names or host in ("localhost", "127.0.0.1", "0.0.0.0") or not host:
            continue
        use = (var, path, line, service_above(path, line))
        by_url.setdefault(value.rstrip("/"), []).append(use)
    for _url, uses in sorted(by_url.items()):
        # The provider: an API key a service that uses it is given (OPENAI_API_KEY), else
        # the variable's own prefix (LLM_BASE_URL -> llm).
        keys: set[str] = set()
        for _var, path, _line, under in uses:
            lines = file_lines.get(path, [])
            begin = next((i for i, t in enumerate(lines) if t.rstrip() == f"  {under}:"), None)
            if under is None or begin is None:
                continue
            for text in lines[begin + 1 :]:
                if re.match(r"^ {0,2}\S", text):
                    break
                keys |= set(_KEY_VAR.findall(text))
        keys -= {"API"}
        first = min(uses, key=lambda u: (u[1], u[2]))
        prefix = _OUTSIDE_VAR.match(first[0])
        named = sorted(keys)[0] if len(keys) == 1 else (prefix.group(1) if prefix else "outside")
        provider = slug(named)
        eid = f"{source}/{provider}"
        if eid not in by_id:
            entity = {
                "id": eid, "kind": "external_service", "name": provider, "parent": source,
                "origin": "external", "attrs": {"provider": provider},
                "source": [{"source": source, "path": first[1], "lines": [first[2], first[2]]}],
                "x-prov": {"entity": {"tier": "scaffold", "source": "rule:outside-address",
                                      "note": f"{first[0]} points outside the stack"}},
            }  # fmt: skip
            by_id[eid] = entity
            out.entities.append(entity)
        for _var, path, line, under in sorted(uses, key=lambda u: (u[1], u[2])):
            user = home.get(under) if under else holder(path)
            if user:
                add(user, eid, "calls", "rule:outside-address", path, line)


def _regions(out: Scaffold, source: str) -> None:
    by_id = {e["id"]: e for e in out.entities}
    tops = [e for e in out.entities if e.get("parent") == source]
    edge_of: dict[str, str] = {}
    for entity in tops:
        tags = set(entity.get("tags", []))
        kind = entity.get("kind")
        if kind == "actor":
            edge_of[entity["id"]] = "people"
        elif kind == "external_service":
            edge_of[entity["id"]] = "outside"
        elif kind == "datastore" or (
            (p := next((PRODUCTS[w] for w in [entity["name"].lower()] if w in PRODUCTS), None))
            and p.kind == "datastore"
        ):
            edge_of[entity["id"]] = "stores"
        elif tags & {"tests", "ci", "tooling", "role:tests", "role:tooling"}:
            edge_of[entity["id"]] = "tools"
    working = sorted(e["id"] for e in tops if e["id"] not in edge_of)

    def lift(eid: str) -> str:
        while by_id.get(eid, {}).get("parent") not in (None, source):
            eid = by_id[eid]["parent"]
        return eid

    arrows = {
        (lift(r["from"]), lift(r["to"])) for r in out.relationships if r["kind"] != "verifies"
    }
    arrows = {(a, b) for a, b in arrows if a != b}
    # Shared infrastructure (a part a third or more of the others call, such as a
    # telemetry collector or a flag service) would glue everything into one region: it
    # gets a region of its own, and its links are left out of the grouping.
    callers: dict[str, set[str]] = {}
    for a, b in arrows:
        if a in working:
            callers.setdefault(b, set()).add(a)
    hubs = sorted(n for n in working if len(callers.get(n, ())) * 3 >= max(len(working), 6))
    rest = [n for n in working if n not in hubs]
    raw: dict[tuple[str, str], float] = {}

    def bump(a: str, b: str, w: float) -> None:
        key = (a, b) if a < b else (b, a)
        raw[key] = raw.get(key, 0.0) + w

    for a, b in sorted(arrows):
        if a in rest and b in rest:
            bump(a, b, 1.0)
    # Two parts that use the same store or outside service belong together a little.
    shared: dict[str, list[str]] = {}
    for a, b in sorted(arrows):
        if a in rest and b not in hubs and b not in rest:
            shared.setdefault(b, []).append(a)
    for users_of in shared.values():
        for i, a in enumerate(users_of):
            for b in users_of[i + 1 :]:
                bump(a, b, 0.5)
    degree: dict[str, float] = {}
    for (a, b), w in raw.items():
        degree[a] = degree.get(a, 0.0) + w
        degree[b] = degree.get(b, 0.0) + w
    weights = {k: w / math.sqrt(degree[k[0]] * degree[k[1]]) for k, w in raw.items()}
    alone = [n for n in rest if n not in degree]
    groups = _settle_sizes(_cluster([n for n in rest if n in degree], weights), weights)
    if hubs:
        groups.append(hubs)
    if alone:
        groups.append(alone)  # parts nothing links to: one region, for the model to sort out
    while len(groups) > MAX_REGIONS:
        groups.sort(key=lambda g: (len(g), g[0]))
        smallest = groups.pop(0)
        groups[0] = sorted(groups[0] + smallest)
    groups.sort(key=lambda g: (-len(g), g[0]))
    # A store only one working region uses goes inside it.
    # Code inside a part counts as the part; the shared infrastructure (a collector that
    # reads every store's metrics) does not make a store shared.
    region_of = {m: i for i, g in enumerate(groups) for m in g if m not in hubs}
    users: dict[str, set[int]] = {}
    for rel in out.relationships:
        user = lift(rel["from"])
        if edge_of.get(rel["to"]) == "stores" and user in region_of:
            users.setdefault(rel["to"], set()).add(region_of[user])
    for store, used in sorted(users.items()):
        if len(used) == 1:
            groups[next(iter(used))].append(store)
            edge_of.pop(store)
    regions: list[dict[str, Any]] = []
    linked: dict[str, int] = {}
    for rel in out.relationships:
        for end in {rel["from"], rel["to"]}:
            linked[end] = linked.get(end, 0) + 1
    for i, group in enumerate(groups, start=1):
        rid = f"{source}/zone-{i}"
        leads = sorted(group, key=lambda m: (-linked.get(m, 0), m))
        name = (
            NO_LINKS if len(group) > 1 and not any(linked.get(m) for m in group)
            else provisional_name([str(by_id[m]["name"]) for m in leads])
        )  # fmt: skip
        regions.append({
            "id": rid, "kind": "cluster", "name": name, "parent": source,
            "x-prov": {"entity": {"tier": "scaffold", "source": "rule:regions",
                                  "note": "grouped by links; the person names it"},
                       "name": {"tier": "scaffold", "source": RULE_NAMED}},
        })  # fmt: skip
        out.regions[rid] = sorted(group)
        for member in group:
            by_id[member]["parent"] = rid
    for suffix, name, tag in EDGES:
        members = sorted(m for m, e in edge_of.items() if e == suffix)
        if not members:
            continue
        rid = f"{source}/{suffix}"
        regions.append({
            "id": rid, "kind": "cluster", "name": name, "parent": source, "tags": [tag],
            "x-prov": {"entity": {"tier": "scaffold", "source": "rule:edge-regions"}},
        })  # fmt: skip
        out.regions[rid] = members
        for member in members:
            by_id[member]["parent"] = rid
    out.entities = regions + out.entities


def _landmarks_and_starts(
    out: Scaffold, survey: dict[str, Any], source: str, owner_of: dict[str, str],
    code: list[str] | None = None,
) -> None:  # fmt: skip
    from ..files import is_manifest

    code_set = set(code or [])
    by_id = {e["id"]: e for e in out.entities}
    edge_ids = {f"{source}/{s}" for s, _, _ in EDGES}

    def working(eid: str) -> bool:
        parent = by_id.get(eid, {}).get("parent")
        return (
            bool(parent) and parent not in edge_ids and by_id.get(eid, {}).get("kind") != "cluster"
        )

    def lift(eid: str) -> str:
        seen = {eid}
        while True:
            parent = str(by_id.get(eid, {}).get("parent") or "")
            if parent not in by_id or parent in seen or by_id[parent].get("kind") == "cluster":
                return eid
            seen.add(parent)
            eid = parent

    # A part another part's code calls is a step in someone else's flow, not a start: its
    # request handlers and its own start script are where that flow arrives.
    def tests(eid: str) -> bool:
        tags = set(by_id.get(eid, {}).get("tags", []))
        return bool(tags & {"tests", "role:tests"})

    # Tests and load generators call everything; that does not make a part a step.
    has_code = {
        lift(owner): True
        for owner, path in owner_of.items()
        if any(f.startswith(path + "/") for f in code_set) and not tests(lift(owner))
    }
    called = {
        lift(r["to"]) for r in out.relationships
        if r["kind"] in ("calls", "depends_on") and has_code.get(lift(r["from"]))
        and lift(r["from"]) != lift(r["to"])
    }  # fmt: skip
    parts = {p: eid for eid, p in owner_of.items()}

    def module_for(path: str, part: str) -> str:
        """The start file as a module of its part, so every run starts the flow at it."""
        eid = f"{source}/{path}"
        if eid not in by_id:
            module = {
                "id": eid, "kind": "module", "name": path.rsplit("/", 1)[-1], "parent": part,
                "source": [{"source": source, "path": path}],
                "x-prov": {"entity": {"tier": "scaffold", "source": "rule:start-module",
                                      "note": "the file a flow starts in"}},
            }  # fmt: skip
            by_id[eid] = module
            out.entities.append(module)
        return eid

    seen: set[str] = set()
    candidates = [
        (str(e.get("path") or ""), int(e.get("line") or 0), str(e.get("trigger_kind") or ""),
         str(e.get("name") or e.get("what")), str(e.get("what") or ""))
        for e in survey.get("entry_points", [])
    ]  # fmt: skip
    candidates += [(rel, line, "event", f"consumes {topic}", "consumer")
                   for _, topic, rel, line in out.x_consumers]  # fmt: skip
    for path, line, trigger, what, how in sorted(candidates):
        if trigger not in FLOW_TRIGGERS:
            continue
        if path.endswith(".proto") or "/health/" in path:
            continue  # a contract, or a vendored health check: the handlers are the starts
        holders = [p for p in parts if path == p or path.startswith(p + "/")]
        if not holders:
            continue
        part = parts[max(holders, key=len)]
        if not working(lift(part)):
            continue
        # Pages and API routes are what a browser opens: a start whoever else calls the part.
        browser = how in BROWSER_ENTRIES
        if trigger in ("person", "request") and lift(part) in called and not browser:
            continue
        at = part
        # A start script starts a process, and a list of pages or routes is a folder's:
        # those start at the part. A handler or a loop in one file starts at that file.
        if path in code_set and not is_manifest(path) and how not in PART_ENTRIES:
            at = module_for(path, part)
        if at in seen:
            continue  # one start per place: the gate counts places
        seen.add(at)

        out.starts.append({
            "at": at, "trigger": trigger, "what": what,
            "evidence": {"source": source, "path": path, "line": line or None},
        })  # fmt: skip
    # A start script only starts the process whose handler or loop is already a start.
    deeper = {lift(st["at"]) for st in out.starts if st["at"] not in parts.values()}
    out.starts = [
        st for st in out.starts
        if not (
            st["trigger"] == "person" and st["at"] in parts.values() and lift(st["at"]) in deeper
        )
    ]  # fmt: skip
    # Each start is an entry point with its one trigger, so its flow's first step passes
    # the entry-point lint and every run tags the same places.
    for st in out.starts:
        place = by_id[st["at"]]
        place["tags"] = sorted({*place.get("tags", []), "entry-point"})
        place.setdefault("attrs", {}).setdefault("trigger", st["trigger"])
    # Landmarks: the front door (a person or request entry that calls the most parts),
    # then the two working parts most others call.
    calls_out: dict[str, int] = {}
    calls_in: dict[str, int] = {}
    for rel in out.relationships:
        if rel["kind"] in ("calls", "depends_on"):
            a, b = lift(rel["from"]), lift(rel["to"])
            calls_out[a] = calls_out.get(a, 0) + 1
            calls_in[b] = calls_in.get(b, 0) + 1
    doors = {lift(s["at"]) for s in out.starts if s["trigger"] in ("person", "request")}
    picks: list[str] = []
    if doors:
        picks.append(sorted(doors, key=lambda d: (-calls_out.get(d, 0), d))[0])
    for eid in sorted(calls_in, key=lambda d: (-calls_in[d], d)):
        if len(picks) >= 3:
            break
        if eid not in picks and working(eid):
            picks.append(eid)
    for eid in picks:
        by_id[eid].setdefault("layout", {})["importance"] = 1
    out.landmarks = picks


def write_scaffold(work: Workspace, source: str) -> tuple[Path, Scaffold]:
    """Build the scaffold for ``source`` and write its fragment and report."""
    scaffold = build_scaffold(work, source)
    target = work.fragments_dir / FRAGMENT.format(source=source)
    target.write_text(json.dumps(scaffold.fragment(), indent=2) + "\n", encoding="utf-8")
    report_file = work.path / REPORT
    report: dict[str, Any] = {}
    if report_file.is_file():
        try:
            report = json.loads(report_file.read_text(encoding="utf-8"))
        except ValueError:
            report = {}
    report[source] = scaffold.report()
    report_file.write_text(json.dumps(report, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    return target, scaffold


def compare_to_scaffold(
    doc: dict[str, Any], report: dict[str, Any]
) -> tuple[list[str], list[str], dict[str, int]]:
    """What a finished atlas changed from the scaffold: ``(explained, unexplained, counts)``.

    A change is explained when a ``why`` note on the entity, its region or the
    repository starts with the part's id (with or without the source in front).
    """
    entities = {e["id"]: e for e in doc.get("entities", []) if isinstance(e, dict) and e.get("id")}
    said: dict[str, list[str]] = {}
    for eid, entity in entities.items():
        said[eid] = [
            str(n.get("text", "")).strip()
            for n in entity.get("notes", []) or []
            if isinstance(n, dict) and n.get("aspect") == "why"
        ]

    def explained(part: str, *places: str) -> bool:
        """A ``why`` note on the part, its region or the repository that starts with its id."""
        names = (part, part.split("/", 1)[-1])
        return any(
            text.startswith(names) for place in (part, *places) if place
            for text in said.get(place, [])
        )  # fmt: skip

    def region_of(eid: str) -> str | None:
        found = None
        seen = {eid}
        parent = entities.get(eid, {}).get("parent")
        while isinstance(parent, str) and parent in entities and parent not in seen:
            if entities[parent].get("kind") == "cluster":
                found = parent
            seen.add(parent)
            parent = entities[parent].get("parent")
        return found

    ok: list[str] = []
    todo: list[str] = []
    counts = {"parts": 0, "kept": 0, "moved": 0, "starts": 0, "traced": 0, "landmarks_kept": 0,
              "roles_kept": 0, "off_starts": 0, "finer_links": 0, "inner_links": 0}  # fmt: skip
    top_ids = [e for e, v in entities.items() if v.get("kind") in ("repository", "system")]
    for part in report.get("parts", []):
        counts["parts"] += 1
        if part in entities:
            counts["kept"] += 1
            continue
        line = f"dropped {part}"
        (ok if explained(part, *top_ids) else todo).append(line)
    for region, members in (report.get("regions") or {}).items():
        for member in members:
            if member not in entities:
                continue
            now = region_of(member)
            if now != region:
                counts["moved"] += 1
                line = f"moved {member} from {region} to {now or 'no region'}"
                (ok if explained(member, region, now or "", *top_ids) else todo).append(line)
    starts = {s.get("at") for s in report.get("starts", [])}
    flows_from = {
        str((f.get("steps") or [{}])[0].get("at"))
        for f in doc.get("flows", []) or []
        if f.get("steps")
    }

    # A flow that starts at a module inside the part traces the part's start too.
    def holders(eid: str) -> set[str]:
        out = {eid}
        parent = entities.get(eid, {}).get("parent")
        while isinstance(parent, str) and parent in entities and parent not in out:
            out.add(parent)
            parent = entities[parent].get("parent")
        return out

    flows_within = set().union(*(holders(at) for at in flows_from)) if flows_from else set()
    for at in sorted(x for x in starts if x):
        counts["starts"] += 1
        if at in flows_within:
            counts["traced"] += 1
        else:
            line = f"no flow starts at {at}"
            (ok if explained(at, *top_ids) else todo).append(line)
    # Flows that start somewhere the scaffold did not list.
    listed = set().union(*(holders(at) for at in starts if at)) if starts else set()
    for flow in doc.get("flows", []) or []:
        steps = flow.get("steps") or []
        if not steps or flow.get("forks"):
            continue
        at = str(steps[0].get("at"))
        if starts and at not in listed and not (holders(at) & starts):
            counts["off_starts"] += 1
            line = f"flow {flow.get('id')} starts at {at}, not at a scaffold start"
            (ok if explained(at, *top_ids) else todo).append(line)
    # Links the scaffold already makes, drawn again from a finer start, and links from a part to
    # what it holds (nesting already says that): two runs each add a different few.
    made = {tuple(x) for x in report.get("links") or []}
    if made:
        pairs = sorted({(str(r.get("from")), str(r.get("to")))
                        for r in doc.get("relationships", []) or []})  # fmt: skip
        for a, b in pairs:
            if (a, b) in made or a not in entities or b not in entities:
                continue
            up_a, up_b = holders(a), holders(b)
            if a in up_b or b in up_a:
                counts["inner_links"] += 1
                line = f"link {a} -> {b} joins a part to what it holds"
            else:
                # The same end from a finer start. A finer end (a table inside the store
                # the scaffold links to) is new knowledge, not a repeat.
                cover = sorted((f, t) for f, t in made if f in up_a and t == b)
                if not cover:
                    continue
                counts["finer_links"] += 1
                line = f"link {a} -> {b} repeats scaffold link {cover[0][0]} -> {cover[0][1]}"
            (ok if explained(a, *top_ids) else todo).append(line)
    # Roles the atlas changed.
    for part, role in (report.get("roles") or {}).items():
        if part not in entities:
            continue
        now = [t for t in entities[part].get("tags", []) or [] if str(t).startswith("role:")]
        if role in now:
            counts["roles_kept"] += 1
            continue
        line = f"role of {part} changed from {role} to {now[0] if now else 'none'}"
        (ok if explained(part, *top_ids) else todo).append(line)
    marks = {
        e for e, v in entities.items()
        if isinstance((v.get("layout") or {}).get("importance"), (int, float))
        and v["layout"]["importance"] >= 0.6
    }  # fmt: skip
    for mark in report.get("landmarks", []):
        if mark in marks:
            counts["landmarks_kept"] += 1
        else:
            (ok if explained(mark, *top_ids) else todo).append(f"landmark {mark} dropped")
    return ok, todo, counts
