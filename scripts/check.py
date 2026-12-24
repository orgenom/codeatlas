"""Runs every check the project has, in order, and says which passed.

Run from anywhere; it works from the repository root:

    python scripts/check.py            # lint, types, tests, drift checks, viewer build
    python scripts/check.py --smoke    # also the end-to-end browser check

Python tools run through ``uv run`` when uv is on PATH, else with this
interpreter (``python -m ...``), so activate the project's environment first.
The viewer steps need ``npm ci`` (or ``npm install``) in ``viewer/`` once. The smoke
check also needs Playwright with Chromium, once per machine:
``npm install -g playwright`` then ``npx playwright install chromium``.
Uses the standard library only, and works on Windows and Linux.
Exit status: 0 when every step passed, 1 otherwise.
"""

from __future__ import annotations

import argparse
import io
import os
import shutil
import subprocess
import sys
import time
from dataclasses import dataclass
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
VIEWER = REPO / "viewer"
WINDOWS = os.name == "nt"
NPM = "npm.cmd" if WINDOWS else "npm"
NPX = "npx.cmd" if WINDOWS else "npx"


@dataclass
class Step:
    name: str
    command: list[str]
    cwd: Path
    env: dict[str, str] | None = None


def python_tool(module: str, *args: str) -> list[str]:
    """A Python tool from the project's environment."""
    if shutil.which("uv"):
        return ["uv", "run", "--quiet", module, *args]
    if module == "codeatlas":
        return [sys.executable, "-m", "codeatlas.cli", *args]
    return [sys.executable, "-m", module, *args]


def smoke_env() -> dict[str, str]:
    """Lets the smoke script find a globally installed Playwright."""
    env = dict(os.environ)
    if not env.get("NODE_PATH"):
        try:
            root = subprocess.run(
                [NPM, "root", "-g"], capture_output=True, text=True, check=True
            ).stdout.strip()
        except (OSError, subprocess.CalledProcessError):
            root = ""
        if root:
            env["NODE_PATH"] = root
    return env


def steps(smoke: bool) -> list[Step]:
    out = [
        Step("ruff", python_tool("ruff", "check", "."), REPO),
        Step("pyright", python_tool("pyright"), REPO),
        Step("pytest", python_tool("pytest", "-q"), REPO),
        Step("schema drift", python_tool("codeatlas", "schema", "export", "--check"), REPO),
        Step("vocabulary drift", python_tool("codeatlas", "docs", "vocabulary", "--check"), REPO),
        Step("pack list drift", python_tool("codeatlas", "docs", "packs", "--check"), REPO),
        Step("shipped maps", [sys.executable, "scripts/refresh_maps.py", "--check"], REPO),
        Step("viewer gen:check", [NPM, "run", "--silent", "gen:check"], VIEWER),
        Step("viewer reference drift", [NPM, "run", "--silent", "docs:check"], VIEWER),
        Step("viewer typecheck", [NPM, "run", "--silent", "typecheck"], VIEWER),
        Step("viewer tests", [NPM, "test", "--silent"], VIEWER),
        Step("viewer build", [NPM, "run", "--silent", "build"], VIEWER),
    ]
    if smoke:
        out.append(Step("viewer smoke", ["node", "scripts/smoke.mjs"], VIEWER, smoke_env()))
    return out


def run(step: Step, verbose: bool) -> tuple[bool, float, str]:
    started = time.perf_counter()
    try:
        done = subprocess.run(
            step.command,
            cwd=step.cwd,
            env=step.env,
            stdout=None if verbose else subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            encoding="utf-8",
            errors="replace",
        )
    except OSError as err:
        return False, time.perf_counter() - started, f"could not start {step.command[0]}: {err}"
    return done.returncode == 0, time.perf_counter() - started, done.stdout or ""


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--smoke", action="store_true", help="Also run viewer/scripts/smoke.mjs.")
    parser.add_argument("--fail-fast", action="store_true", help="Stop at the first failure.")
    parser.add_argument("-v", "--verbose", action="store_true", help="Show every step's output.")
    args = parser.parse_args(argv)
    # A failing step's output (vitest prints ✓) must reach the log even on a
    # Windows console whose code page cannot spell it.
    if isinstance(sys.stdout, io.TextIOWrapper):
        sys.stdout.reconfigure(errors="replace")

    todo = steps(args.smoke)
    if not (VIEWER / "node_modules").is_dir():
        print("viewer/node_modules is missing. Run `npm ci` in viewer/ first.", file=sys.stderr)
        return 1
    results: list[tuple[str, bool, float]] = []
    width = max(len(s.name) for s in todo)
    for index, step in enumerate(todo, start=1):
        print(f"[{index}/{len(todo)}] {step.name} ...", flush=True)
        ok, seconds, output = run(step, args.verbose)
        results.append((step.name, ok, seconds))
        print(f"[{index}/{len(todo)}] {step.name}: {'pass' if ok else 'FAIL'} ({seconds:.1f}s)")
        if not ok:
            print(f"--- {' '.join(step.command)} (in {step.cwd.name}/)")
            print(output.rstrip())
            print("---", flush=True)
            if args.fail_fast:
                break

    print()
    for name, ok, seconds in results:
        print(f"  {'pass' if ok else 'FAIL'}  {name:<{width}}  {seconds:6.1f}s")
    skipped = len(todo) - len(results)
    failed = [name for name, ok, _ in results if not ok]
    total = sum(seconds for _, _, seconds in results)
    summary = f"{len(results) - len(failed)} passed, {len(failed)} failed"
    if skipped:
        summary += f", {skipped} not run"
    print(f"{summary} in {total:.1f}s")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
