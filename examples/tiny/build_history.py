"""Build a made-up git history for the tiny example, then its two overlays.

The tiny project has no history of its own, so this replays it into a
throwaway git repository as if it had been written over fourteen months by
three people, then runs ``codeatlas metrics`` and ``codeatlas history`` on it.
The story is invented so the time scrubber and the history arcs have
something to show; nothing here describes a real project.

    uv run python examples/tiny/build_history.py
"""

from __future__ import annotations

import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
PROJECT = HERE / "project"
ATLAS = HERE / "tiny.atlas.json"

PEOPLE = [
    ("Ada", "ada@example.invalid"),
    ("Bo", "bo@example.invalid"),
    ("Cy", "cy@example.invalid"),
]

# (day offset, author index, files touched, message). Files appear when first touched.
STORY: list[tuple[int, int, list[str], str]] = [
    (0, 0, ["app/store.py", "app/service.py"], "Store and service"),
    (6, 0, ["app/api.py", "app/service.py"], "HTTP api"),
    (20, 1, ["tests/test_service.py", "app/service.py"], "First tests"),
    (41, 0, ["app/store.py"], "SQLite store"),
    (63, 1, ["contract/todo.openapi.json", "app/api.py"], "Contract"),
    (70, 1, ["tools/gen_models.py", "app/models_gen.py"], "Generate models from the contract"),
    (96, 0, ["app/api.py", "app/models_gen.py", "tools/gen_models.py"], "Regenerate"),
    (130, 2, ["app/mailer.py", "app/service.py"], "Send a mail on add"),
    (151, 2, ["app/mailer.py", "app/service.py"], "Mail retries"),
    (170, 2, ["app/mailer.py", "app/service.py"], "Mail templates"),
    (202, 0, ["app/store.py", "app/service.py"], "Store returns ids"),
    (233, 2, ["app/mailer.py", "app/service.py"], "Mail on update too"),
    (261, 1, ["tests/test_service.py"], "More tests"),
    (290, 2, ["app/audit.py", "app/service.py"], "Audit log"),
    (318, 2, ["app/mailer.py", "app/service.py", "app/audit.py"], "Audit mails"),
    (340, 0, ["app/api.py", "app/service.py"], "Validation"),
    (352, 2, ["app/mailer.py", "app/service.py"], "Mail batching"),
    (366, 2, ["app/mailer.py", "app/service.py", "app/audit.py"], "Mail batching fix"),
    (
        380,
        1,
        ["contract/todo.openapi.json", "tools/gen_models.py", "app/models_gen.py"],
        "Contract v2",
    ),
    (395, 0, ["app/store.py", "app/api.py"], "Paging"),
    (405, 2, ["app/mailer.py", "app/service.py"], "Mail rate limit"),
    (412, 2, ["app/mailer.py", "app/service.py", "app/audit.py"], "Mail rate limit fix"),
    (418, 1, ["tests/test_service.py", "app/service.py"], "Test the mailer path"),
]
START = "2025-10-02T10:00:00+00:00"
NOW = "2026-12-01T12:00:00+00:00"


def git(repo: Path, *args: str, env: dict[str, str] | None = None) -> None:
    subprocess.run(["git", "-C", str(repo), *args], check=True, capture_output=True, env=env)


def main() -> int:
    from datetime import datetime, timedelta

    start = datetime.fromisoformat(START)
    with tempfile.TemporaryDirectory() as tmp:
        repo = Path(tmp) / "tinytodo"
        repo.mkdir()
        git(repo, "init", "-q", "-b", "main")
        seen: dict[str, int] = {}
        for day, who, files, message in STORY:
            for rel in files:
                lines = (PROJECT / rel).read_text(encoding="utf-8").splitlines(keepends=True)
                # Each touch reveals more of the file, so it grows over time like real code.
                seen[rel] = seen.get(rel, 0) + 1
                touches = sum(1 for _, _, f, _ in STORY if rel in f)
                keep = max(1, round(len(lines) * seen[rel] / touches))
                target = repo / rel
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_text("".join(lines[:keep]), encoding="utf-8")
            name, email = PEOPLE[who]
            when = (start + timedelta(days=day)).isoformat()
            env = {**os.environ, "GIT_AUTHOR_NAME": name, "GIT_AUTHOR_EMAIL": email,
                   "GIT_AUTHOR_DATE": when, "GIT_COMMITTER_NAME": name,
                   "GIT_COMMITTER_EMAIL": email, "GIT_COMMITTER_DATE": when}  # fmt: skip
            git(repo, "add", "-A", env=env)
            git(repo, "commit", "-q", "-m", message, env=env)
        # Measure the real files, then read the made-up history.
        cli = [sys.executable, "-m", "codeatlas.cli"]
        root = f"tinytodo={PROJECT}"
        subprocess.run(
            [*cli, "metrics", str(ATLAS), "--root", root],
            check=True,
            env={**os.environ, "CODEATLAS_NOW": NOW},
        )
        subprocess.run(
            [*cli, "history", str(ATLAS), "--root", f"tinytodo={repo}", "--min-shared", "2"],
            check=True,
            env={**os.environ, "CODEATLAS_NOW": NOW},
        )
    shutil.rmtree(Path(tmp), ignore_errors=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
