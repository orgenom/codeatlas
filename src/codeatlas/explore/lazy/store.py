"""What has been asked and answered, so nothing unchanged is paid for twice.

Everything lives under ``<work>/lazy/``::

    plan.json                 the last plan
    packets/<folder>.md       each packet as it was sent
    answers/<folder>.json     each answer, with the fingerprint of the packet it answers
    ledger.jsonl              one line per model call: tokens in and out, model, when

An answer is fresh while its packet's fingerprint is unchanged. A changed file
changes the interface, which changes the packet, which makes the answer stale.
A change inside a function body changes nothing here, and costs nothing.
"""

from __future__ import annotations

import json
import re
from dataclasses import asdict, dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from .packet import Packet
from .plan import Plan


def slug(folder: str) -> str:
    return re.sub(r"[^A-Za-z0-9._-]", "-", folder.replace("/", "__")) or "_root"


@dataclass
class Usage:
    """One model call, as the provider counted it."""

    folder: str
    model: str
    input_tokens: int
    output_tokens: int
    #: Input tokens the provider served from its prompt cache, and wrote to it.
    cache_read_tokens: int = 0
    cache_write_tokens: int = 0
    batch: bool = False
    estimated_tokens: int = 0
    mode: str = "full"
    at: str = ""


class Store:
    def __init__(self, work: Path) -> None:
        self.dir = Path(work) / "lazy"

    def _file(self, kind: str, folder: str, ext: str) -> Path:
        return self.dir / kind / f"{slug(folder)}.{ext}"

    # --- plan -------------------------------------------------------------------------
    def save_plan(self, plan: Plan) -> Path:
        self.dir.mkdir(parents=True, exist_ok=True)
        file = self.dir / "plan.json"
        file.write_text(json.dumps(plan.to_dict(), indent=1), encoding="utf-8")
        return file

    def load_plan(self) -> Plan | None:
        file = self.dir / "plan.json"
        return (
            Plan.from_dict(json.loads(file.read_text(encoding="utf-8"))) if file.is_file() else None
        )

    # --- packets and answers ----------------------------------------------------------
    def save_packet(self, packet: Packet) -> Path:
        file = self._file("packets", packet.folder, "md")
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_text(packet.text, encoding="utf-8")
        return file

    def answer(self, folder: str) -> dict[str, Any] | None:
        """The stored answer and its fingerprint: ``{"fingerprint": ..., "answer": {...}}``."""
        file = self._file("answers", folder, "json")
        if not file.is_file():
            return None
        try:
            return json.loads(file.read_text(encoding="utf-8"))
        except json.JSONDecodeError:
            return None

    def status(self, packet: Packet) -> str:
        """``fresh``, ``stale`` (the folder changed since it was answered) or ``missing``."""
        saved = self.answer(packet.folder)
        if saved is None:
            return "missing"
        return "fresh" if saved.get("fingerprint") == packet.fingerprint else "stale"

    def save_answer(self, packet: Packet, answer: dict[str, Any], usage: Usage) -> Path:
        file = self._file("answers", packet.folder, "json")
        file.parent.mkdir(parents=True, exist_ok=True)
        record = {"folder": packet.folder, "fingerprint": packet.fingerprint,
                  "model": usage.model, "answer": answer}  # fmt: skip
        file.write_text(json.dumps(record, indent=1), encoding="utf-8")
        self.log(packet, usage)
        return file

    def log(self, packet: Packet, usage: Usage) -> None:
        """Add one model call to the ledger. Also used alone, to measure a second model on a
        folder without replacing the answer that is kept."""
        self.dir.mkdir(parents=True, exist_ok=True)
        usage.at = usage.at or datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")
        usage.estimated_tokens = usage.estimated_tokens or packet.tokens
        with (self.dir / "ledger.jsonl").open("a", encoding="utf-8") as ledger:
            ledger.write(json.dumps(asdict(usage)) + "\n")

    def answers(self) -> dict[str, dict[str, Any]]:
        out = {}
        for file in sorted((self.dir / "answers").glob("*.json")):
            try:
                record = json.loads(file.read_text(encoding="utf-8"))
            except json.JSONDecodeError:
                continue
            out[record["folder"]] = record
        return out

    def ledger(self) -> list[Usage]:
        file = self.dir / "ledger.jsonl"
        if not file.is_file():
            return []
        rows = [json.loads(line) for line in file.read_text(encoding="utf-8").splitlines() if line]
        return [Usage(**row) for row in rows]


def parse_answer(text: str) -> dict[str, Any]:
    """The JSON object in a model's reply, with or without a code fence around it."""
    start, end = text.find("{"), text.rfind("}")
    if start < 0 or end <= start:
        raise ValueError("no JSON object in the answer")
    found = json.loads(text[start : end + 1])
    if not isinstance(found, dict):
        raise ValueError("the answer is not a JSON object")
    return found
