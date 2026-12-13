"""Helpers for writing the shop fragments. Citations are by quote (find)."""
import json
import os
import re
import sys
from pathlib import Path

#: The work folder the fragments are written into, and a clone of the demo at the commit in the README.
WORK = Path(os.environ.get("OTEL_DEMO_WORK") or Path(__file__).resolve().parents[1] / "work")
if os.environ.get("OTEL_DEMO_ROOT"):
    ROOT = Path(os.environ["OTEL_DEMO_ROOT"])
elif (WORK / "workspace.json").exists():
    ROOT = Path(json.loads((WORK / "workspace.json").read_text())["roots"]["shop"])
else:
    sys.exit("Set OTEL_DEMO_ROOT to a clone of open-telemetry/opentelemetry-demo, or run `codeatlas init` on the work folder.")
SID = "shop"
problems = []
_cache = {}

def _norm(s):
    return re.sub(r"\s+", " ", s).strip()

def _text(path):
    if path not in _cache:
        _cache[path] = _norm((ROOT / path).read_text(errors="replace"))
    return _cache[path]

def S(path):
    """What an entity accounts for."""
    if not any(ch in path for ch in "*?") and not (ROOT / path).exists():
        problems.append(f"missing path {path}")
    return {"source": SID, "path": path}

def C(path, find=None, until=None, after=None, nth=None, note=None):
    """A citation by quote."""
    ref = {"source": SID, "path": path}
    if not (ROOT / path).exists():
        problems.append(f"missing file {path}")
        return ref
    if find:
        t = _text(path)
        n = t.count(_norm(find))
        if after:
            i = t.find(_norm(after))
            n = t[i:].count(_norm(find)) if i >= 0 else 0
            if i < 0:
                problems.append(f"{path}: after not found: {after!r}")
        if n == 0 or (n > 1 and not nth):
            problems.append(f"{path}: {n} matches for {find!r}")
        if until and _norm(until) not in t:
            problems.append(f"{path}: until not found: {until!r}")
        ref["find"] = find
        for k, v in (("until", until), ("after", after), ("nth", nth)):
            if v:
                ref[k] = v
    if note:
        ref["note"] = note
    return ref

LIMITS = {"name": 40, "summary": 160, "text": 240, "caption": 120, "carries": 40}
def lim(kind, s, where):
    if s and len(s) > LIMITS[kind]:
        problems.append(f"{where}: {kind} is {len(s)} > {LIMITS[kind]}: {s[:50]}")
    return s

def write(name, **sections):
    out = WORK / "fragments" / name
    out.write_text(json.dumps({k: v for k, v in sections.items() if v}, indent=1) + "\n", newline="\n")
    print(f"{name}: " + ", ".join(f"{len(v)} {k}" for k, v in sections.items() if v))

def done():
    for p in problems:
        print("PROBLEM", p)
    sys.exit(1 if problems else 0)
