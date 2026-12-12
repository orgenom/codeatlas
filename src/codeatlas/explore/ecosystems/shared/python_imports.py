"""Python imports to the files they load: `import a.b` and `from a import b`."""

from __future__ import annotations

from ...refs import RefIndex


def _modules(index: RefIndex) -> dict[str, list[str]]:
    """Dotted module name to the files that could be it.

    A file's name is read off its package chain: walk up while each folder has
    an ``__init__.py``. Folders without one (namespace packages, scripts) are
    also named from the nearest ``pyproject.toml``, with a leading ``src`` dropped.
    """
    if "python" in index.cache:
        return index.cache["python"]
    files = [f for f in index.all if f.endswith(".py")]
    inits = {f.rpartition("/")[0] for f in files if f.endswith("/__init__.py")}
    roots = sorted(
        (f.rpartition("/")[0] for f in index.all if f.rsplit("/", 1)[-1] == "pyproject.toml"),
        key=len,
        reverse=True,
    )
    out: dict[str, list[str]] = {}
    for path in files:
        stem = path[:-3].removesuffix("/__init__")
        parts = stem.split("/")
        start = len(parts) - 1
        while start > 0 and "/".join(parts[:start]) in inits:
            start -= 1
        names = {".".join(parts[start:])}
        root = next((r for r in roots if r == "" or stem.startswith(r + "/")), None)
        if root is not None:
            rest = stem[len(root) :].strip("/").split("/")
            names.add(".".join(rest[1:] if rest[0] == "src" and len(rest) > 1 else rest))
        for name in names:
            if name:
                out.setdefault(name, []).append(path)
    index.cache["python"] = out
    return out


def _one(index: RefIndex, name: str) -> str | None:
    found = _modules(index).get(name, [])
    return found[0] if len(found) == 1 else None


def resolve_import(index: RefIndex, origin: str, target: str) -> str | None:
    """``import a.b.c``: the longest prefix that is a module of this source."""
    parts = target.split(".")
    for n in range(len(parts), 0, -1):
        found = _one(index, ".".join(parts[:n]))
        if found:
            return found
    return None


def resolve_from(index: RefIndex, origin: str, target: str) -> list[str]:
    """``from a.b import c, d``: each name that is a submodule, else the module itself."""
    module, _, names = target.partition(":")
    dots = len(module) - len(module.lstrip("."))
    module = module.lstrip(".")
    if dots:
        folder = origin.rpartition("/")[0]
        for _ in range(dots - 1):
            folder = folder.rpartition("/")[0]
        base = "/".join(p for p in (folder, module.replace(".", "/")) if p)
        out = []
        for name in [n.strip() for n in names.split(",")]:
            for candidate in (f"{base}/{name}.py", f"{base}/{name}/__init__.py"):
                if index.exists(candidate):
                    out.append(candidate)
                    break
            else:
                for candidate in (f"{base}.py", f"{base}/__init__.py"):
                    if index.exists(candidate):
                        out.append(candidate)
                        break
        return sorted(set(out))
    out = []
    for name in [n.strip() for n in names.split(",")]:
        found = _one(index, f"{module}.{name}") or resolve_import(index, origin, module)
        if found:
            out.append(found)
    return sorted(set(out))
