"""The asset map: non-code files as asset sets, and what loads them.

Artists, audio and level designers think in folders of textures, sounds, models and
levels, not in files of code. This module groups asset files into sets (the highest
folder whose assets are all one family), counts them, and scans code and scene files
for their names to find what loads each set and which files nothing loads.

It is a script: it finds and counts. The model names each set in plain words, and
decides which loads links are worth drawing.
"""

from __future__ import annotations

import re
from collections import Counter, defaultdict
from collections.abc import Callable, Iterable
from dataclasses import dataclass, field
from pathlib import Path, PurePosixPath
from typing import Any

#: Extensions by family. Add to it (or call `register`) for an engine's own formats.
FAMILIES: dict[str, set[str]] = {
    "image": {
        "png",
        "jpg",
        "jpeg",
        "gif",
        "webp",
        "svg",
        "bmp",
        "tga",
        "psd",
        "exr",
        "hdr",
        "ktx",
        "ktx2",
        "dds",
        "ico",
        "avif",
        "tif",
        "tiff",
        "aseprite",
        "kra",
    },
    "audio": {"ogg", "wav", "mp3", "flac", "aiff", "aif", "opus", "m4a", "bank"},
    "model": {"fbx", "obj", "gltf", "glb", "blend", "dae", "3ds", "usd", "usdz", "vox"},
    "level": {"tscn", "scn", "unity", "prefab", "umap", "tmx", "tmj", "ldtk", "level"},
    "font": {"ttf", "otf", "woff", "woff2", "fnt"},
    "video": {"mp4", "webm", "mov", "ogv", "avi"},
    "shader": {"gdshader", "shader", "hlsl", "glsl", "frag", "vert", "wgsl", "shadergraph"},
    "material": {"tres", "mat", "material", "uasset", "res"},
    "animation": {"anim", "controller", "overridecontroller"},
}
#: Files that only describe another file to an engine; they never count as loading it.
SIDECARS = {"import", "meta", "uid"}
#: Text files scanned for asset names.
READS = {
    "py",
    "js",
    "mjs",
    "ts",
    "tsx",
    "jsx",
    "cs",
    "gd",
    "cpp",
    "cc",
    "h",
    "hpp",
    "c",
    "rs",
    "go",
    "java",
    "kt",
    "lua",
    "html",
    "css",
    "scss",
    "less",
    "vue",
    "svelte",
    "astro",
    "json",
    "yaml",
    "yml",
    "toml",
    "xml",
    "xaml",
    "axaml",
    "csproj",
    "resx",
    "tscn",
    "tres",
    "scn",
    "godot",
    "unity",
    "prefab",
    "mat",
    "md",
    "mdx",
    "tmx",
    "ldtk",
}
MIN_SET = 3
#: What an asset set's metrics mean. Put them in the atlas's `metric_defs`.
METRIC_DEFS = {
    "files": {"label": "Files", "unit": "files", "description": "Asset files in the set."},
    "bytes": {"label": "Size", "unit": "bytes", "description": "All its files together."},
    "unused": {
        "label": "Unused",
        "unit": "files",
        "description": (
            "Files no code or scene file names. "
            "Check before deleting: names can be built at run time."
        ),
    },
}
MAX_READ = 2 * 1024 * 1024


def register(family: str, extensions: Iterable[str]) -> None:
    FAMILIES.setdefault(family, set()).update(e.lower().lstrip(".") for e in extensions)


def family_of(path: str) -> str | None:
    ext = PurePosixPath(path).suffix[1:].lower()
    for family, exts in FAMILIES.items():
        if ext in exts:
            return family
    return None


@dataclass
class AssetSet:
    folder: str
    family: str
    files: list[str]
    bytes: int = 0
    formats: list[str] = field(default_factory=list)
    unused: list[str] = field(default_factory=list)
    #: Text files that name a file in this set, with how many of its files each names.
    loaded_by: dict[str, int] = field(default_factory=dict)

    def to_dict(self, sample: int = 8) -> dict[str, Any]:
        return {
            "folder": self.folder,
            "family": self.family,
            "files": len(self.files),
            "bytes": self.bytes,
            "formats": self.formats,
            "unused": len(self.unused),
            "unused_sample": self.unused[:sample],
            "loaded_by": dict(sorted(self.loaded_by.items(), key=lambda kv: -kv[1])[:sample]),
        }

    def metrics(self) -> dict[str, float]:
        return {"files": len(self.files), "bytes": self.bytes, "unused": len(self.unused)}


def sets(files: Iterable[str], size: Callable[[str], int] = lambda p: 0) -> list[AssetSet]:
    """Asset files grouped at the highest folder whose assets are all one family."""
    family: dict[str, str] = {}
    # Every folder, with the families of the files under it ("" for files that are not assets).
    under: dict[str, Counter[str]] = defaultdict(Counter)
    for path in files:
        f = family_of(path)
        if f:
            family[path] = f
        elif PurePosixPath(path).suffix[1:].lower() in SIDECARS:
            continue
        parts = PurePosixPath(path).parts[:-1]
        for i in range(len(parts) + 1):
            under["/".join(parts[:i])][f or ""] += 1

    def pure(folder: str) -> bool:
        """Only assets of one family under it: a folder an artist owns outright."""
        return len(under[folder]) == 1 and "" not in under[folder]

    chosen: dict[str, str] = {}
    for path in family:
        parts = PurePosixPath(path).parts[:-1]
        folder = "/".join(parts)
        if not pure(folder):
            chosen[path] = folder  # mixed already where it sits: the folder itself
            continue
        top = folder
        for i in range(len(parts) - 1, 0, -1):
            parent = "/".join(parts[:i])
            if pure(parent):
                top = parent
            else:
                break
        chosen[path] = top
    grouped: dict[tuple[str, str], list[str]] = defaultdict(list)
    for path, folder in chosen.items():
        grouped[(folder, family[path])].append(path)
    out: list[AssetSet] = []
    for (folder, fam), paths in grouped.items():
        if len(paths) < MIN_SET:
            continue
        formats = [
            e for e, _ in Counter(PurePosixPath(p).suffix[1:].lower() for p in paths).most_common()
        ]
        out.append(AssetSet(folder, fam, sorted(paths), sum(size(p) for p in paths), formats))
    out.sort(key=lambda s: (-len(s.files), s.folder))
    return out


def find_loads(root: Path, files: list[str], found: list[AssetSet]) -> None:
    """Fill each set's `loaded_by` and `unused` by scanning text files for asset names."""
    if not found:
        return
    by_name: dict[str, list[tuple[AssetSet, str]]] = defaultdict(list)
    for s in found:
        for path in s.files:
            by_name[PurePosixPath(path).name.lower()].append((s, path))
    exts = sorted({PurePosixPath(n).suffix[1:] for n in by_name}, key=len, reverse=True)
    token = re.compile(r"[\w\-. ]+?\.(?:" + "|".join(re.escape(e) for e in exts) + r")\b", re.I)
    used: set[str] = set()
    for reader in files:
        ext = PurePosixPath(reader).suffix[1:].lower()
        if ext not in READS or ext in SIDECARS:
            continue
        try:
            path = root / reader
            if path.stat().st_size > MAX_READ:
                continue
            text = path.read_text(encoding="utf-8", errors="ignore")
        except OSError:
            continue
        hits: Counter[int] = Counter()
        sets_hit: dict[int, AssetSet] = {}
        for match in token.finditer(text):
            name = match.group(0).strip().rsplit("/", 1)[-1].lower()
            for s, asset in by_name.get(name, []):
                if asset == reader:
                    continue
                used.add(asset)
                hits[id(s)] += 1
                sets_hit[id(s)] = s
        for s, n in _folder_refs(text, found, used):
            hits[id(s)] += n
            sets_hit[id(s)] = s
        for key, n in hits.items():
            sets_hit[key].loaded_by[reader] = n
    for s in found:
        s.unused = [p for p in s.files if p not in used]


def _squash(text: str) -> str:
    return re.sub(r"[^a-z0-9]", "", text.lower())


def _folder_refs(text: str, found: list[AssetSet], used: set[str]) -> list[tuple[AssetSet, int]]:
    """Sets a text names by their folder, not by a file name.

    WPF names a font by its family inside a folder (`.../Themes/Fonts/#Exo 2`), and many
    engines load a whole folder. A folder named with `#Family` marks the font files of that
    family used; a folder named alone counts as a load without marking any file used.
    """
    out: list[tuple[AssetSet, int]] = []
    for s in found:
        parts = PurePosixPath(s.folder).parts
        if not parts:
            continue
        tail = "/".join(parts[-2:])
        # The set's folder or one inside it, never a file in it (those are matched by name).
        pattern = re.compile(re.escape(tail) + r"(?:/[\w\- ]+)*/?(?:#([\w \-]+))?(?![\w/.])", re.I)
        n = 0
        for match in pattern.finditer(text):
            n += 1
            family = match.group(1)
            if not family:
                continue
            want = _squash(family)
            for path in s.files:
                stem = PurePosixPath(path).stem
                if _squash(stem.split("-")[0]) == want or _squash(stem).startswith(want):
                    used.add(path)
        if n:
            out.append((s, n))
    return out


def scan(root: Path, files: list[str]) -> list[AssetSet]:
    def size(path: str) -> int:
        try:
            return (root / path).stat().st_size
        except OSError:
            return 0

    found = sets(files, size)
    find_loads(root, files, found)
    return found


def apply_metrics(doc: dict[str, Any], roots: dict[str, Path], files: dict[str, list[str]]) -> int:
    """Count files, bytes and unused files for every `asset_set` entity that has no counts yet.

    Counts are measured, never typed. Returns how many entities were counted.
    """
    from ..paths import covers

    wanted = [e for e in doc.get("entities", []) if e.get("kind") == "asset_set"]
    if not wanted:
        return 0
    found: dict[str, dict[str, AssetSet]] = {}
    for source, root in roots.items():
        if source in files:
            found[source] = {s.folder: s for s in scan(root, files[source])}
    counted = 0
    for entity in wanted:
        metrics = entity.setdefault("metrics", {})
        if "files" in metrics:
            continue
        mine: list[str] = []
        unused: set[str] = set()
        total = 0
        for ref in entity.get("source", []):
            source, path = ref.get("source"), ref.get("path", "")
            for s in found.get(source, {}).values():
                for f in s.files:
                    if covers(path, f) and f not in mine:
                        mine.append(f)
                        unused |= {f} if f in s.unused else set()
                        root = roots[source]
                        try:
                            total += (root / f).stat().st_size
                        except OSError:
                            pass
        if mine:
            metrics.update({"files": len(mine), "bytes": total, "unused": len(unused)})
            counted += 1
        elif not metrics:
            entity.pop("metrics")
    if any("files" in e.get("metrics", {}) for e in wanted):
        defs = doc.setdefault("metric_defs", {})
        for key, value in METRIC_DEFS.items():
            defs.setdefault(key, dict(value))
    return counted
