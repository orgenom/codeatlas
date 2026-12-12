"""Sidekiq's process file: the queues one worker process serves, and cron entries in YAML."""

from __future__ import annotations

import re

from ...survey import EntryPoint, Findings, Literal, Runtime, SourceFiles

_QUEUES = re.compile(r"^\s*:?queues:\s*$")
_ITEM = re.compile(r"""^\s+-\s*\[?\s*["']?([\w.-]+)""")
_CONCURRENCY = re.compile(r"^\s*:?concurrency:\s*(\d+)")
_CRON = re.compile(r"^\s+:?(?:cron|every):\s*\S")
#: Where sidekiq-cron and sidekiq-scheduler keep their schedule, by their READMEs.
_SCHEDULES = ("sidekiq.yml", "schedule.yml", "sidekiq_cron.yml", "sidekiq_schedule.yml")


def _queues(lines: list[str]) -> list[tuple[str, int]]:
    """``(queue, line)`` for the list under `:queues:`. `[name, weight]` gives the name."""
    out: list[tuple[str, int]] = []
    inside = False
    for number, line in enumerate(lines, start=1):
        if _QUEUES.match(line):
            inside = True
        elif inside:
            item = _ITEM.match(line)
            if item:
                out.append((item.group(1), number))
            elif line.strip() and not line.lstrip().startswith("#"):
                inside = False
    return out


def _in_config(path: str) -> bool:
    return path.rpartition("/")[0].rsplit("/", 1)[-1] == "config"


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    for path in files.named("sidekiq.yml"):
        lines = files.lines(path)
        queues = _queues(lines)
        found.literals += [
            Literal("queue", name, path, number, "consumer") for name, number in queues
        ]
        detail: dict[str, object] = {"queues": [name for name, _ in queues]}
        limit = next((m.group(1) for line in lines if (m := _CONCURRENCY.match(line))), None)
        if limit:
            detail["concurrency"] = int(limit)
        found.runtime.append(Runtime("process", "sidekiq", path, 1, {"role": "worker", **detail}))
    for path in files.named(*_SCHEDULES):
        if not _in_config(path):
            continue
        hits = [n for n, line in enumerate(files.lines(path), start=1) if _CRON.match(line)]
        if hits:
            trigger = "The Sidekiq scheduler enqueues the job when its cron line is due."
            found.entry_points.append(
                EntryPoint("schedule", path, path, hits[0], trigger, len(hits), "timer")
            )
    return found
