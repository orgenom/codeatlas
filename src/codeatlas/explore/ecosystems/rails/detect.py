"""Rails: what the conventions say without a line of code saying it.

A Rails app names almost nothing by path. A route names a controller by a string, a controller
renders the view with its action's name, and a constant is loaded from the file its name maps
to (Zeitwerk). This module turns those conventions back into paths, so the survey can report
them as references. It also reads `config/routes.rb` with its nesting, which a line pattern
cannot do.

Credentials (`config/credentials*.yml.enc`, `master.key`) are never opened.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field

from ...refs import RefIndex
from ...survey import EntryPoint, Findings, Literal, Runtime, SourceFiles, Unit
from .. import resolver
from ..shared.datastores import engine_of
from ..shared.gemfile import gemfile_gems
from ..shared.migration_sets import migration_set

# -- words -----------------------------------------------------------------------------------

_IRREGULAR = {"people": "person", "children": "child", "men": "man", "women": "woman"}
_UNCOUNTABLE = frozenset({"news", "series", "species", "equipment", "information", "data", "sheep"})


def singular(word: str) -> str:
    """`orders` -> `order`. Enough of Rails' inflector for common English names."""
    if word in _IRREGULAR:
        return _IRREGULAR[word]
    if word in _UNCOUNTABLE or word.endswith(("ss", "us", "is")) or not word.endswith("s"):
        return word
    if word.endswith("ies") and len(word) > 3:
        return word[:-3] + "y"
    if re.search(r"(?:ss|x|ch|sh|z)es$", word):
        return word[:-2]
    return word[:-1]


def plural(word: str) -> str:
    for many, one in _IRREGULAR.items():
        if word == one:
            return many
    if word in _UNCOUNTABLE or (word.endswith("s") and not word.endswith(("ss", "us", "is"))):
        return word
    if re.search(r"[^aeiou]y$", word):
        return word[:-1] + "ies"
    if re.search(r"(?:s|x|ch|sh|z)$", word):
        return word + "es"
    return word + "s"


def camel(name: str) -> str:
    """`order_item` -> `OrderItem`. Acronyms (`API`) are spelled by the file's own text instead."""
    return "".join(part[:1].upper() + part[1:] for part in name.split("_"))


def snake(name: str) -> str:
    """`OrderItem` -> `order_item`, `Admin::UsersController` -> `admin/users_controller`."""
    name = name.replace("::", "/")
    name = re.sub(r"([A-Z]+)([A-Z][a-z])", r"\1_\2", name)
    return re.sub(r"([a-z\d])([A-Z])", r"\1_\2", name).lower()


# -- where things are ------------------------------------------------------------------------

#: Folders under app/ that hold no constants.
_NOT_AUTOLOADED = frozenset({"assets", "javascript", "views", "frontend"})
_DECLARED = re.compile(r"^\s*(?:class|module)\s+(?:\w+::)*([A-Z]\w*)")
_LIB_AUTOLOADED = re.compile(r"autoload_lib\b|(?:autoload|eager_load)_paths\b.*\blib\b")
_ENGINE_CLASS = re.compile(r"^\s*class\s+Engine\s*<\s*(?:::)?Rails::Engine\b")
_ISOLATE = re.compile(r"^\s*isolate_namespace\s+([\w:]+)")
_APP_MODULE = re.compile(r"^module\s+(\w+)")
_API_ONLY = re.compile(r"^\s*config\.api_only\s*=\s*true")
_QUEUE_ADAPTER = re.compile(r"\bactive_job\.queue_adapter\s*=\s*:(\w+)")
_ADAPTER = re.compile(r"""^\s*adapter:\s*["']?(\w+)""")
_RECURRING = re.compile(r"^\s*(?:schedule|cron):\s*\S")
#: Adapter names of database.yml that the shared engine table does not know.
_ADAPTERS = {"trilogy": "mysql", "postgis": "postgresql", "jdbcpostgresql": "postgresql",
             "jdbcmysql": "mysql", "sqlserver": "sqlserver"}  # fmt: skip
#: Gems that say how the browser side is built.
_FRONTEND = ("importmap-rails", "jsbundling-rails", "cssbundling-rails", "vite_rails", "shakapacker",
             "webpacker", "turbo-rails", "stimulus-rails", "propshaft", "sprockets-rails",
             "tailwindcss-rails")  # fmt: skip


def _prefix(root: str) -> str:
    return "" if root == "." else root + "/"


def _root_above(path: str, marker: str) -> str | None:
    """The folder above the last `marker` folder of a path: `eng/app/models/x.rb` -> `eng`."""
    head, found, _ = ("/" + path).rpartition(f"/{marker}/")
    return (head.strip("/") or ".") if found else None


def app_roots(files: SourceFiles) -> list[str]:
    """Folders with `config/application.rb`. A dummy app inside an engine's tests is left out."""
    roots = []
    for path in files.files:
        if path.endswith("config/application.rb") and _root_above(path, "config") is not None:
            root = _root_above(path, "config") or "."
            if "dummy" not in root.split("/"):
                roots.append(root)
    return roots


def engine_files(files: SourceFiles) -> dict[str, str]:
    """Engine root folder -> its `lib/<name>/engine.rb`."""
    out: dict[str, str] = {}
    for path in files.named("engine.rb"):
        root = _root_above(path, "lib")
        if root is not None and any(_ENGINE_CLASS.match(line) for line in files.lines(path)):
            out[root] = path
    return out


def _autoload_roots(files: SourceFiles) -> list[str]:
    """Folders whose files are constants by path: app/*, their concerns, and lib/ if configured."""
    roots: set[str] = set()
    owners = app_roots(files) + list(engine_files(files))
    for owner in owners:
        prefix = _prefix(owner)
        for folder in files.folders:
            if not folder.startswith(prefix + "app/"):
                continue
            parts = folder[len(prefix) :].split("/")
            if parts[1] in _NOT_AUTOLOADED:
                continue
            if len(parts) == 2 or (len(parts) == 3 and parts[2] == "concerns"):
                roots.add(folder)
        boot = files.text(prefix + "config/application.rb") or ""
        if _LIB_AUTOLOADED.search(boot):
            roots.add(prefix + "lib")
    return sorted(roots, key=len, reverse=True)


def _spelling(files: SourceFiles, path: str, stem: str) -> str:
    """The constant as the file writes it (`APIClient`), or the camel-cased file name."""
    wanted = stem.replace("_", "").lower()
    for line in files.lines(path):
        match = _DECLARED.match(line)
        if match and match.group(1).lower() == wanted:
            return match.group(1)
    return camel(stem)


def autoloaded(files: SourceFiles) -> dict[str, str]:
    """Constant name (its last segment) -> the file Zeitwerk loads for it. Unique names only."""
    roots = _autoload_roots(files)
    owners: dict[str, list[str]] = {}
    for path in files.with_suffix(".rb"):
        root = next((r for r in roots if path.startswith(r + "/")), None)
        if root is None or path[len(root) + 1 :].startswith("concerns/"):
            continue  # a concerns folder is its own root, taken on its own turn
        stem = path.rsplit("/", 1)[-1][:-3]
        owners.setdefault(_spelling(files, path, stem), []).append(path)
    return {name: paths[0] for name, paths in owners.items() if len(paths) == 1}


def global_names(files: SourceFiles) -> dict[str, str]:
    return autoloaded(files)


# -- config/routes.rb ------------------------------------------------------------------------

_LINE = re.compile(r"^\s*((?:resources?|get|post|put|patch|delete|match|root|mount|draw)\b.*\S)")
_OPENS = re.compile(r"\bdo\s*(?:\|[^|]*\|)?\s*$")
_WORD = re.compile(r"^\s*(\w+)")
_FIRST = re.compile(r"""^\s*\w+\s*\(?\s*(?:["']([^"']*)["']|:(\w+))""")
_NAMES = re.compile(r":(\w+)")
_TARGET = re.compile(r"""(?:\bto:\s*|=>\s*)["']([\w/]*)#(\w*)["']""")
_ROOT = re.compile(r"""^\s*root\s*\(?\s*(?:to:\s*)?["']([\w/]+)#\w+["']""")
_MOUNT = re.compile(
    r"""^\s*mount\s*\(?\s*([\w:]+)(?:\.\w+)*\s*(?:=>\s*|,\s*at:\s*)["']([^"']*)["']"""
)
_DRAW = re.compile(r"""^\s*draw\s*\(?\s*:?["']?(\w+)""")
_VERBS = frozenset({"get", "post", "put", "patch", "delete", "match"})
_MEMBER_ACTIONS = frozenset({"show", "edit", "update", "destroy"})
_COLLECTION_ACTIONS = frozenset({"index", "create", "new"})


def _option(line: str, name: str) -> str | None:
    """`name: "x"` or `name: :x` on a line."""
    match = re.search(rf"""\b{name}:\s*(?:["']([^"']*)["']|:(\w+))""", line)
    return (match.group(1) if match.group(1) is not None else match.group(2)) if match else None


def _listed(line: str, name: str) -> set[str] | None:
    """The symbols of `only: [:index, :show]` or `only: :index`. None when the option is absent."""
    match = re.search(rf"\b{name}:\s*(\[[^\]]*\]|%i\[[^\]]*\]|:\w+)", line)
    return set(re.findall(r"\w+", match.group(1).removeprefix("%i"))) if match else None


def _path(*parts: str) -> str:
    joined = "/".join(p.strip("/") for p in parts if p.strip("/"))
    return "/" + joined


@dataclass
class _Scope:
    indent: int
    path: str = ""
    module: str = ""
    #: The controller routes inside fall to when they name none: a resource's, or `controller :x`.
    controller: str | None = None
    #: Inside `resources`: the paths `on: :collection` and `on: :member` mean.
    collection: str | None = None
    member: str | None = None


@dataclass
class RouteLine:
    """One routing line: the paths it serves and what it hands them to."""

    line: int
    key: str
    paths: list[tuple[str, str]] = field(default_factory=list)  # (path, method)
    controllers: list[str] = field(default_factory=list)  # `admin/users`
    mount: tuple[str, str] | None = None  # (constant, prefix)
    draw: str | None = None


def _resources(text: str, word: str, scope: _Scope, out: RouteLine) -> _Scope:
    """`resources :orders, only: [:index]`. Returns the scope its block opens."""
    head = re.split(r",\s*\w+:|\bdo\b", text, maxsplit=1)[0]
    names = _NAMES.findall(head)
    only, without = _listed(text, "only"), _listed(text, "except")
    actions = (only if only is not None else _MEMBER_ACTIONS | _COLLECTION_ACTIONS) - (
        without or set()
    )
    module = scope.module + (f"{_option(text, 'module')}/" if _option(text, "module") else "")
    inner = scope
    for name in names:
        custom = _option(text, "path")
        segment = name if custom is None else custom
        many = word == "resources"
        base = _path(scope.path, segment)
        member = _path(base, ":" + (_option(text, "param") or "id")) if many else base
        controller = module + (_option(text, "controller") or (name if many else plural(name)))
        if actions & _COLLECTION_ACTIONS or not many:
            out.paths.append((base, word))
        if many and actions & _MEMBER_ACTIONS:
            out.paths.append((member, word))
        out.controllers.append(controller)
        nested = _path(base, f":{singular(name)}_id") if many else base
        inner = _Scope(0, nested, scope.module, controller, base, member)
    return inner


def _verb(text: str, word: str, scope: _Scope, out: RouteLine) -> None:
    """`get "/health", to: "status#show"`, `get :search, on: :collection`, `get "pages/about"`."""
    first = _FIRST.match(text)
    written = (first.group(1) or first.group(2) or "") if first else ""
    on = _option(text, "on")
    base = {"member": scope.member, "collection": scope.collection}.get(on or "") or scope.path
    out.paths.append((_path(base, written), word))
    target = _TARGET.search(text)
    named = _option(text, "controller")
    if target and target.group(1):
        out.controllers.append(_controller(scope.module, target.group(1)))
    elif named:
        out.controllers.append(_controller(scope.module, named))
    elif scope.controller:
        out.controllers.append(scope.controller)
    elif written.strip("/").count("/") >= 1 and ":" not in written:
        out.controllers.append(scope.module + written.strip("/").rpartition("/")[0])


def _controller(module: str, written: str) -> str:
    return written.lstrip("/") if written.startswith("/") else module + written


def _block(text: str, word: str, scope: _Scope) -> _Scope:
    """The scope a `namespace`, `scope`, `member`, `collection` or `controller` block opens."""
    first = _FIRST.match(text)
    name = (first.group(1) if first.group(1) is not None else first.group(2)) if first else None
    path, module = _option(text, "path"), _option(text, "module")
    if word == "namespace" and name:
        segment = path if path is not None else name
        return _Scope(0, _path(scope.path, segment), f"{scope.module}{module or name}/")
    if word == "scope":
        segment = path if path is not None else (name or "")
        extra = f"{module}/" if module else ""
        named = _option(text, "controller")
        control = scope.module + extra + named if named else scope.controller
        return _Scope(0, _path(scope.path, segment), scope.module + extra, control,
                      scope.collection, scope.member)  # fmt: skip
    if word in ("member", "collection"):
        inner = scope.member if word == "member" else scope.collection
        return _Scope(0, inner or scope.path, scope.module, scope.controller,
                      scope.collection, scope.member)  # fmt: skip
    if word == "controller" and name:
        return _Scope(0, scope.path, scope.module, scope.module + name,
                      scope.collection, scope.member)  # fmt: skip
    # constraints, concern, defaults, authenticate, with_options, the draw block itself
    return _Scope(0, scope.path, scope.module, scope.controller, scope.collection, scope.member)


def parse_routes(lines: list[str]) -> list[RouteLine]:
    """Every routing line with its full path, by the indentation of the blocks around it."""
    out: list[RouteLine] = []
    stack: list[_Scope] = []
    for number, raw in enumerate(lines, start=1):
        if not raw.strip() or raw.lstrip().startswith("#"):
            continue
        indent = len(raw) - len(raw.lstrip())
        while stack and stack[-1].indent >= indent:
            stack.pop()  # a block's own `end` sits at its indent and closes it
        scope = stack[-1] if stack else _Scope(-1)
        text = re.sub(r"\s+#\s.*$", "", raw)
        first = _WORD.match(text)
        word = first.group(1) if first else ""
        key = _LINE.match(raw)
        route = RouteLine(number, key.group(1) if key else "")
        inner: _Scope | None = None
        if word in ("resources", "resource"):
            inner = _resources(text, word, scope, route)
        elif word in _VERBS:
            _verb(text, word, scope, route)
        elif word == "root":
            route.paths.append((_path(scope.path), "root"))
            target = _ROOT.match(text)
            if target:
                route.controllers.append(_controller(scope.module, target.group(1)))
        elif word == "mount":
            mount = _MOUNT.match(text)
            if mount:
                route.mount = (mount.group(1), _path(scope.path, mount.group(2)))
        elif word == "draw":
            drawn = _DRAW.match(text)
            route.draw = drawn.group(1) if drawn else None
        if key:
            out.append(route)
        if _OPENS.search(text):
            opened = inner or _block(text, word, scope)
            opened.indent = indent
            stack.append(opened)
    return out


def _route_files(files: SourceFiles) -> dict[str, list[str]]:
    """App or engine root -> its routes files: `config/routes.rb` and `config/routes/*.rb`."""
    out: dict[str, list[str]] = {}
    for path in files.with_suffix(".rb"):
        if path.endswith("config/routes.rb") or "config/routes/" in f"/{path}":
            root = _root_above(path, "config")
            if root is not None and "dummy" not in root.split("/"):
                out.setdefault(root, []).append(path)
    return out


def _routes(files: SourceFiles) -> Findings:
    """One `http-routes` candidate per app, and every path as a `route` literal."""
    found = Findings()
    for root, paths in sorted(_route_files(files).items()):
        total, first = 0, None
        for path in sorted(paths, key=lambda p: (not p.endswith("config/routes.rb"), p)):
            for route in parse_routes(files.lines(path)):
                if route.draw:
                    continue
                total += 1
                first = first or (path, route.line)
                for value, method in route.paths:
                    found.literals.append(
                        Literal("route", value, path, route.line, "producer", {"method": method})
                    )
                if route.mount:
                    detail = {"mounts": route.mount[0]}
                    found.literals.append(
                        Literal(
                            "route-prefix", route.mount[1], path, route.line, "producer", detail
                        )
                    )
        if first:
            name = f"{total} routing lines in {_prefix(root)}config"
            found.entry_points.append(
                EntryPoint(
                    "http-routes",
                    name,
                    first[0],
                    first[1],
                    "A client sends a request and the router picks a controller action.",
                    total,
                    "request",
                )  # fmt: skip
            )
    return found


# -- units, stores, migrations ---------------------------------------------------------------


def _count(files: SourceFiles, folder: str, ending: tuple[str, ...] = (".rb",)) -> int:
    return sum(1 for f in files.files if f.startswith(folder + "/") and f.endswith(ending))


def _app_unit(files: SourceFiles, root: str) -> Unit:
    prefix = _prefix(root)
    boot = prefix + "config/application.rb"
    lines = files.lines(boot)
    detail: dict[str, object] = {}
    module = next((m.group(1) for line in lines if (m := _APP_MODULE.match(line))), None)
    if module:
        detail["module"] = module
    detail["api_only"] = any(_API_ONLY.match(line) for line in lines)
    folders = sorted(f for f in files.folders if f.startswith(prefix + "app/") and f.count("/") == prefix.count("/") + 1)  # fmt: skip
    detail["app"] = {f.rsplit("/", 1)[-1]: n for f in folders if (n := _count(files, f, ("",)))}
    gems = {gem for gem, *_ in gemfile_gems(files.lines(prefix + "Gemfile"))}
    frontend = [gem for gem in _FRONTEND if gem in gems]
    if frontend:
        detail["frontend"] = frontend
    stimulus = _count(files, prefix + "app/javascript/controllers", ("_controller.js", "_controller.ts"))  # fmt: skip
    if stimulus:
        detail["stimulus_controllers"] = stimulus
    configs = [boot] + [f for f in files.files if f.startswith(prefix + "config/environments/")]
    adapter = next((m.group(1) for c in configs for line in files.lines(c) if (m := _QUEUE_ADAPTER.search(line))), None)  # fmt: skip
    if adapter:
        detail["queue_adapter"] = adapter
    if any(f.startswith(prefix + "config/credentials") for f in files.all_files):
        detail["credentials"] = "encrypted file present, not read"
    name = root.rsplit("/", 1)[-1] if root != "." else files.root.name
    return Unit("rails-app", name, root, boot, ["ruby", "rails"], detail)


def _engine_units(files: SourceFiles) -> list[Unit]:
    out: list[Unit] = []
    for root, path in sorted(engine_files(files).items()):
        detail: dict[str, object] = {}
        isolated = next((m.group(1) for line in files.lines(path) if (m := _ISOLATE.match(line))), None)  # fmt: skip
        if isolated:
            detail["isolate_namespace"] = isolated
        name = path.split("/")[-2]
        out.append(Unit("rails-engine", name, root, path, ["ruby", "rails"], detail))
    return out


def _stores(files: SourceFiles) -> list[Runtime]:
    """`adapter:` in database.yml and cable.yml. One row per file and engine."""
    out: list[Runtime] = []
    for path in files.named("database.yml", "cable.yml"):
        if not path.endswith(("config/database.yml", "config/cable.yml")):
            continue
        seen: set[str] = set()
        for number, line in enumerate(files.lines(path), start=1):
            match = _ADAPTER.match(line)
            name = match.group(1).lower() if match else ""
            engine = _ADAPTERS.get(name) or engine_of(name) if name else None
            if engine and engine not in seen:
                seen.add(engine)
                proof = f"{path.rsplit('/', 1)[-1]} adapter"
                out.append(Runtime("datastore", engine, path, number, {"engine": engine, "proof": proof}))  # fmt: skip
    return out


def _migrations(files: SourceFiles) -> Findings:
    """`db/migrate` (and `db/<name>_migrate` of a second database): one unit and one candidate."""
    found = Findings()
    sets: dict[str, list[str]] = {}
    for path in files.with_suffix(".rb"):
        folder = path.rpartition("/")[0]
        parts = folder.split("/")
        if len(parts) >= 2 and parts[-2] == "db" and (parts[-1] == "migrate" or parts[-1].endswith("_migrate")):  # fmt: skip
            sets.setdefault(folder, []).append(path)
    for folder, members in sorted(sets.items()):
        schema = folder.rpartition("/")[0] + "/schema.rb"
        manifest = schema if schema in files.files else min(members)
        found.extend(
            migration_set(
                files,
                "rails-migrations",
                folder,
                manifest,
                members,
                "activerecord",
                "Someone or the deploy runs `bin/rails db:migrate`.",
            )  # fmt: skip
        )
    return found


def _recurring(files: SourceFiles) -> list[EntryPoint]:
    """Solid Queue's `config/recurring.yml`: jobs the dispatcher enqueues on a schedule."""
    out: list[EntryPoint] = []
    for path in files.named("recurring.yml"):
        hits = [n for n, line in enumerate(files.lines(path), start=1) if _RECURRING.match(line)]
        if hits and path.endswith("config/recurring.yml"):
            trigger = "The Solid Queue dispatcher enqueues the job when its schedule is due."
            out.append(EntryPoint("schedule", path, path, hits[0], trigger, len(hits), "timer"))
    return out


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    found.units = [_app_unit(files, root) for root in sorted(app_roots(files))]
    found.units += _engine_units(files)
    found.runtime = _stores(files)
    found.entry_points = _recurring(files)
    found.extend(_routes(files))
    found.extend(_migrations(files))
    return found


# -- resolvers -------------------------------------------------------------------------------


def _views(index: RefIndex) -> dict[str, list[str]]:
    """A view without its extensions (`app/views/orders/show`) -> its files, one per format."""
    cached = index.cache.get("rails-views")
    if cached is None:
        cached = {}
        for path in sorted(index.all):
            if "/app/views/" in f"/{path}":
                folder, _, base = path.rpartition("/")
                cached.setdefault(f"{folder}/{base.split('.', 1)[0]}", []).append(path)
        index.cache["rails-views"] = cached
    return cached


def _constants(index: RefIndex) -> dict[str, str]:
    cached = index.cache.get("rails-constants")
    if cached is None:
        cached = index.cache["rails-constants"] = autoloaded(index.files)
    return cached


def _controller_file(index: RefIndex, root: str, controller: str) -> str | None:
    """`admin/users` -> `app/controllers/admin/users_controller.rb`, or the only file of that name."""
    folder = f"{_prefix(root)}app/controllers/"
    exact = f"{folder}{controller}_controller.rb"
    if index.exists(exact):
        return exact
    ending = f"/{controller.rsplit('/', 1)[-1]}_controller.rb"
    found = [p for p in index.all if p.startswith(folder) and p.endswith(ending)]
    return found[0] if len(found) == 1 else None


def _engine_file(index: RefIndex, constant: str) -> str | None:
    """`Blog::Engine` -> the one `lib/blog/engine.rb` in the source."""
    ending = f"/lib/{snake(constant)}.rb"
    found = [p for p in index.all if f"/{p}".endswith(ending)]
    return found[0] if len(found) == 1 else None


def _route_table(index: RefIndex, origin: str) -> dict[str, list[str]]:
    """Routing line text -> the files it leads to, for one routes file."""
    cache: dict[str, dict[str, list[str]]] = index.cache.setdefault("rails-routes", {})
    if origin not in cache:
        root = _root_above(origin, "config") or "."
        table: dict[str, list[str]] = {}
        for route in parse_routes(index.files.lines(origin)):
            targets = [_controller_file(index, root, c) for c in route.controllers]
            if route.mount:
                targets.append(_engine_file(index, route.mount[0]))
            if route.draw:
                drawn = f"{_prefix(root)}config/routes/{route.draw}.rb"
                targets.append(drawn if index.exists(drawn) else None)
            table.setdefault(route.key, []).extend(
                t for t in targets if t and t not in table[route.key]
            )
        cache[origin] = table
    return cache[origin]


@resolver("rails-route")
def route(index: RefIndex, origin: str, target: str) -> list[str] | None:
    return _route_table(index, origin).get(target)


@resolver("rails-association")
def association(index: RefIndex, origin: str, target: str) -> str | None:
    macro, name, rest = (target.split(":", 2) + ["", ""])[:3]
    root = _root_above(origin, "app/models")
    if root is None or "class_name" in rest or "polymorphic" in rest:
        return None
    one = singular(name) if macro in ("has_many", "has_and_belongs_to_many") else name
    models = f"{_prefix(root)}app/models/"
    beside = origin.rpartition("/")[0] + "/"
    for candidate in (f"{beside}{one}.rb", f"{models}{one}.rb"):
        if index.exists(candidate):
            return candidate
    found = [p for p in index.all if p.startswith(models) and p.endswith(f"/{one}.rb")]
    return found[0] if len(found) == 1 else None


def _view_folder(origin: str) -> str | None:
    """Where a controller's or mailer's views are: `app/views/admin/users` for its file."""
    for kind, ending in (("controllers", "_controller.rb"), ("mailers", ".rb")):
        root = _root_above(origin, f"app/{kind}")
        if root is not None and origin.endswith(ending):
            inner = ("/" + origin).rpartition(f"/app/{kind}/")[2][: -len(ending)]
            return f"{_prefix(root)}app/views/{inner}"
    return None


@resolver("rails-action-view")
def action_view(index: RefIndex, origin: str, target: str) -> list[str] | None:
    folder = _view_folder(origin)
    return _views(index).get(f"{folder}/{target}") if folder else None


@resolver("rails-render")
def render(index: RefIndex, origin: str, target: str) -> list[str] | None:
    """`render "shared/form"`: a partial from a view, a template from a controller. Both are tried."""
    if "/app/views/" in f"/{origin}":
        root = _root_above(origin, "app/views") or "."
        here = origin.rpartition("/")[0]
    else:
        root = _root_above(origin, "app") or "."
        here = _view_folder(origin) or ""
    views = f"{_prefix(root)}app/views"
    folder, _, base = target.rpartition("/")
    place = f"{views}/{folder}" if folder else here
    table = _views(index)
    order = (f"_{base}", base) if "/app/views/" in f"/{origin}" else (base, f"_{base}")
    for name in order:
        found = table.get(f"{place}/{name}") or (table.get(f"{views}/application/{name}") if not folder else None)  # fmt: skip
        if found:
            return found
    return None


@resolver("rails-layout")
def layout(index: RefIndex, origin: str, target: str) -> list[str] | None:
    root = _root_above(origin, "app") or "."
    return _views(index).get(f"{_prefix(root)}app/views/layouts/{target}")


@resolver("rails-stimulus")
def stimulus(index: RefIndex, origin: str, target: str) -> list[str]:
    """`data-controller="cart admin--menu"`: each identifier is a controller file by name."""
    root = _root_above(origin, "app") or "."
    prefix = f"{_prefix(root)}app/"
    out: list[str] = []
    for identifier in target.split():
        path = identifier.replace("--", "/")
        endings = tuple(
            f"/controllers/{name}{ext}"
            for name in (f"{path.replace('-', '_')}_controller", f"{path}-controller", f"{path}_controller")
            for ext in (".js", ".ts")
        )  # fmt: skip
        out += [p for p in sorted(index.all) if p.startswith(prefix) and p.endswith(endings)][:1]
    return out


@resolver("rails-constant")
def constant(index: RefIndex, origin: str, target: str) -> str | None:
    return _constants(index).get(target.rsplit("::", 1)[-1])
