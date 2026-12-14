"""Who answers a packet. The pass itself does not care.

A runner is a function ``(packets, model, options) -> results``, registered with
:func:`runner`. Two ship:

``handoff``
    Writes each packet to ``<work>/lazy/packets/`` and stops. The agent running
    the skill (or a person) answers them and calls ``codeatlas lazy record``.
    Needs no key and works with any model.
``anthropic``
    Sends packets through the Anthropic SDK (``pip install anthropic``), one call
    each, or as one batch at half price with ``batch=True``. Reads the token
    counts off each response.

Add a provider by registering a function. It must return the tokens the provider
counted, since the ledger is only worth keeping if it holds real numbers.
"""

from __future__ import annotations

import time
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from ...registry import Registry
from .packet import Packet
from .store import Usage, parse_answer


@dataclass
class Result:
    packet: Packet
    answer: dict[str, Any] | None
    usage: Usage | None
    error: str | None = None


Runner = Callable[[list[Packet], str, dict[str, Any]], list[Result]]
#: Who reads the packets: a model API, or a hand-off to the agent.
#: Plugins: ``codeatlas.lazy.runners``.
RUNNERS: Registry[Runner] = Registry("lazy runner", group="codeatlas.lazy.runners")


def runner(name: str) -> Callable[[Runner], Runner]:
    return RUNNERS.register(name)


def runners() -> dict[str, Runner]:
    return RUNNERS.as_dict()


@runner("handoff")
def handoff(packets: list[Packet], model: str, options: dict[str, Any]) -> list[Result]:
    """Answer nothing: the caller has saved the packets for someone else to answer."""
    return [
        Result(p, None, None, "left for the agent: answer it, then `lazy record`") for p in packets
    ]


def _usage(packet: Packet, model: str, usage: Any, batch: bool) -> Usage:
    return Usage(
        packet.folder, model, usage.input_tokens, usage.output_tokens,
        cache_read_tokens=getattr(usage, "cache_read_input_tokens", 0) or 0,
        cache_write_tokens=getattr(usage, "cache_creation_input_tokens", 0) or 0,
        batch=batch, estimated_tokens=packet.tokens,
    )  # fmt: skip


def _read(packet: Packet, model: str, message: Any, batch: bool) -> Result:
    use = _usage(packet, model, message.usage, batch)
    if message.stop_reason != "end_turn":
        return Result(packet, None, use, f"stopped: {message.stop_reason}")
    text = "".join(block.text for block in message.content if block.type == "text")
    try:
        return Result(packet, parse_answer(text), use)
    except ValueError as exc:
        return Result(packet, None, use, str(exc))


@runner("anthropic")
def anthropic_runner(packets: list[Packet], model: str, options: dict[str, Any]) -> list[Result]:
    """One call per packet through the Anthropic SDK, or one batch when ``batch`` is set."""
    try:
        import anthropic  # pyright: ignore[reportMissingImports]
    except ImportError as exc:
        raise SystemExit("The anthropic runner needs the SDK: pip install anthropic") from exc
    client = anthropic.Anthropic()
    params = {
        "model": model,
        "max_tokens": int(options.get("max_tokens", 4000)),
        "output_config": {"effort": options.get("effort", "low")},
    }

    def ask(packet: Packet) -> dict[str, Any]:
        return {**params, "messages": [{"role": "user", "content": packet.text}]}

    if not options.get("batch"):
        results = []
        for packet in packets:
            try:
                results.append(_read(packet, model, client.messages.create(**ask(packet)), False))
            except anthropic.APIStatusError as exc:
                results.append(Result(packet, None, None, f"{exc.status_code}: {exc.message}"))
            except anthropic.APIConnectionError as exc:
                results.append(Result(packet, None, None, f"connection: {exc}"))
        return results

    by_id = {f"p{i}": packet for i, packet in enumerate(packets)}
    batch = client.messages.batches.create(
        requests=[{"custom_id": cid, "params": ask(p)} for cid, p in by_id.items()]
    )
    while client.messages.batches.retrieve(batch.id).processing_status != "ended":
        time.sleep(float(options.get("poll_seconds", 30)))
    results = []
    for row in client.messages.batches.results(batch.id):
        packet = by_id[row.custom_id]
        if row.result.type == "succeeded":
            results.append(_read(packet, model, row.result.message, True))
        else:
            results.append(Result(packet, None, None, row.result.type))
    return results
