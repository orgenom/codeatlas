"""One shared site: the viewer, the atlas and its overlays as static files.

``codeatlas publish team.atlas.json --out site`` writes a folder any static host can
serve (GitHub Pages, an internal web server, a shared drive opened in a browser
through a local server). The whole team opens one link; nothing runs on a server.

What goes in:

* the built viewer;
* the atlas, the child atlases it links to, its overlay (``<name>.overlay.json``) and
  its saved layout (``<name>.layout.json``) as the starting arrangement;
* ``vocab.json``: core and every extra pack, so pack kinds and lenses work offline;
* ``changes.json``, when asked for one: a branch or a pull request to show on the map;
* ``site.json``: where the atlas is, when it was published, and for each source the
  revision the atlas describes against the revision of the code it was published
  from, so the viewer can say when the map is behind.

Source links in the published viewer go through each source's ``url_template`` to the
git host, so no local server is needed to read code.

``--one-file`` writes all of that as a single HTML file instead: the one-file viewer
(``viewer/dist/one/index.html``, everything inlined) with the site's files in a JSON
block it reads before anything else (``viewer/src/pack.ts``). A teammate opens it by
double-clicking: no server, no install, and it stays as private as wherever it was
sent. It does not update itself; publish again to refresh it.
"""

from __future__ import annotations

import html
import json
import re
import shutil
from dataclasses import dataclass, field
from datetime import UTC, datetime
from importlib import resources
from pathlib import Path
from typing import Any

from . import WHEEL_URL
from .changes import ChangeError, Changes, find_roots
from .export import vocab_bundle
from .validate import Options, validate_file
from .viewer import find_viewer_dir, sidecar_path
from .vocab import Registry

SITE_VERSION = 1


@dataclass
class PublishOptions:
    atlas: Path
    out: Path
    roots: dict[str, Path] = field(default_factory=dict)
    viewer_dir: Path | None = None
    force: bool = False
    title: str | None = None
    now: datetime | None = None
    #: A comparison to show on the map as it opens (see :mod:`codeatlas.changes.compare`).
    changes: str | None = None
    #: Write one self-contained HTML file at ``out`` instead of a folder.
    one_file: bool = False


@dataclass
class Published:
    out: Path
    files: list[str]
    behind: list[str]
    problems: list[str]


def overlay_path(atlas: Path) -> Path:
    name = atlas.name
    for suffix in (".atlas.json", ".json"):
        if name.endswith(suffix):
            name = name[: -len(suffix)]
            break
    return atlas.with_name(f"{name}.overlay.json")


def _children(atlas: Path, doc: dict[str, Any], seen: set[Path]) -> list[Path]:
    """Child atlases an atlas links to, relative ones only, depth first."""
    out: list[Path] = []
    for entity in doc.get("entities", []):
        href = (entity.get("child_atlas") or {}).get("href")
        if not href or "://" in href:
            continue
        child = (atlas.parent / href).resolve()
        if child in seen or not child.is_file():
            continue
        seen.add(child)
        out.append(child)
        try:
            out += _children(child, json.loads(child.read_text(encoding="utf-8")), seen)
        except (OSError, ValueError):
            continue
    return out


def freshness(
    doc: dict[str, Any], roots: dict[str, Path], atlas: Path | None = None
) -> list[dict[str, Any]]:
    """For each source: the revision the atlas describes, the code's now, and whether anything
    on the map changed in between (``says`` is that in words)."""
    known = {f.source: f for f in Changes(doc, roots, atlas).fresh()}
    out = []
    for source in doc.get("sources", []):
        item: dict[str, Any] = {"id": source["id"], "atlas": source.get("revision")}
        if source["id"] in roots:
            fresh = known.get(source["id"])
            item["code"] = fresh.code if fresh else None
            item["behind"] = fresh is not None and fresh.behind
            if fresh and fresh.behind:
                item["says"] = fresh.words()
        out.append(item)
    return out


def _check(atlas: Path, options: PublishOptions, registry: Registry) -> list[str]:
    report = validate_file(atlas, registry=registry, options=Options(roots=options.roots))
    problems = [
        f"{d.code} {d.path}: {d.message}" for d in report.diagnostics if d.severity == "error"
    ]
    if problems and not options.force:
        raise SystemExit(
            "The atlas has errors, so it was not published (pass --force to publish anyway):\n  "
            + "\n  ".join(problems[:10])
        )
    return problems


def site_files(
    atlas: Path, options: PublishOptions, registry: Registry, problems: list[str]
) -> dict[str, Path | str]:
    """Everything beside the viewer: path in the site -> a file to copy, or text."""
    files: dict[str, Path | str] = {}
    doc = json.loads(atlas.read_text(encoding="utf-8"))
    files[f"atlas/{atlas.name}"] = atlas
    for child in _children(atlas, doc, {atlas}):
        try:
            relative = child.relative_to(atlas.parent)
        except ValueError:
            problems.append(f"{child}: a child atlas outside the atlas's folder was left out")
            continue
        files[f"atlas/{relative.as_posix()}"] = child
    extras: dict[str, str] = {}
    for kind, path in (("overlay", overlay_path(atlas)), ("layout", sidecar_path(atlas))):
        if path.is_file():
            extras[kind] = f"atlas/{path.name}"
            files[extras[kind]] = path
    if options.changes:
        roots = find_roots(doc, atlas, options.roots)
        try:
            made = Changes(doc, roots, atlas).of(options.changes)
        except ChangeError as exc:
            raise SystemExit(str(exc)) from exc
        extras["changes"] = "changes.json"
        files["changes.json"] = json.dumps(made.to_dict()) + "\n"
    files["vocab.json"] = json.dumps(vocab_bundle(registry)) + "\n"
    site = {
        "site_version": SITE_VERSION,
        "title": options.title or (doc.get("meta") or {}).get("title") or atlas.stem,
        "atlas": f"atlas/{atlas.name}",
        "vocab": "vocab.json",
        **extras,
        "published_at": (options.now or datetime.now(UTC)).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "generated_at": (doc.get("meta") or {}).get("generated_at"),
        "sources": freshness(doc, options.roots, atlas),
    }
    files["site.json"] = json.dumps(site, indent=2) + "\n"
    return files


def _behind(files: dict[str, Path | str]) -> list[str]:
    site = json.loads(str(files["site.json"]))
    return [s["id"] for s in site["sources"] if s.get("behind")]


def publish(options: PublishOptions, registry: Registry) -> Published:
    atlas = options.atlas.resolve()
    if not atlas.is_file():
        raise SystemExit(f"{options.atlas}: no such file")
    problems = _check(atlas, options, registry)
    viewer = find_viewer_dir(options.viewer_dir)
    files = site_files(atlas, options, registry, problems)
    if options.one_file:
        return _one_file(viewer, files, options, problems)
    out = options.out
    out.mkdir(parents=True, exist_ok=True)
    written: list[str] = []

    for item in viewer.iterdir():
        if item.name in ("examples", "site.json", "one"):
            continue
        target = out / item.name
        if item.is_dir():
            shutil.copytree(item, target, dirs_exist_ok=True)
        else:
            shutil.copy2(item, target)
        written.append(item.name)

    for name, content in files.items():
        target = out / name
        target.parent.mkdir(parents=True, exist_ok=True)
        if isinstance(content, Path):
            shutil.copy2(content, target)
        else:
            target.write_text(content, encoding="utf-8")
        written.append(name)
    # GitHub Pages runs Jekyll unless told not to, and Jekyll drops folders that start with _.
    (out / ".nojekyll").write_text("", encoding="utf-8")
    return Published(out, written, _behind(files), problems)


ONE_FILE = Path("one") / "index.html"


def one_file_name(title: str) -> str:
    """A file name a person recognises: the site's title, safe on every system."""
    name = re.sub(r'[<>:"/\\|?*\x00-\x1f]+', " ", title)
    name = re.sub(r"\s+", " ", name).strip(" .") or "CodeAtlas"
    return f"{name}.html"


def _one_file(
    viewer: Path, files: dict[str, Path | str], options: PublishOptions, problems: list[str]
) -> Published:
    template = viewer / ONE_FILE
    if not template.is_file():
        raise SystemExit(
            f"{template}: the one-file viewer is missing. In the repository run:\n"
            "  cd viewer && npm run build"
        )
    texts = {
        name: content.read_text(encoding="utf-8") if isinstance(content, Path) else content
        for name, content in files.items()
    }
    site = json.loads(texts["site.json"])
    # A script block ends at `</script` and misreads `<!--`; `<` only occurs inside JSON
    # strings, where `\u003c` reads the same.
    block = json.dumps({"files": texts}, separators=(",", ":")).replace("<", "\\u003c")
    page = template.read_text(encoding="utf-8")
    page = page.replace(
        "<title>CodeAtlas</title>", f"<title>{html.escape(site['title'])} · CodeAtlas</title>", 1
    )
    pack = f'<script type="application/json" id="codeatlas-pack">{block}</script>\n'
    head = page.find("</head>")
    if head < 0:
        raise SystemExit(f"{template}: no </head> to put the atlas before")
    page = page[:head] + pack + page[head:]
    out = options.out
    if out.is_dir() or not out.suffix:
        out = out / one_file_name(site["title"])
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(page, encoding="utf-8")
    return Published(out, [out.name], _behind(files), problems)


#: CI templates by name. Each is a file in codeatlas/templates.
CI_TEMPLATES = {"github": "github-pages.yml", "cloudflare": "cloudflare-pages.yml"}


def ci_template(name: str) -> str:
    try:
        file = CI_TEMPLATES[name]
    except KeyError as exc:
        raise SystemExit(f"No CI template '{name}'. Known: {', '.join(CI_TEMPLATES)}") from exc
    text = (resources.files("codeatlas") / "templates" / file).read_text(encoding="utf-8")
    return text.replace("@WHEEL_URL@", WHEEL_URL)
