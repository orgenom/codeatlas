"""AsyncAPI: one unit per document, its channels as literals, its brokers as runtime.

Versions 2.x and 3.x differ in where the address and the direction are written,
and both are read. A channel address is the name both ends must agree on.
"""

from __future__ import annotations

import re
from typing import Any

from ...survey import EntryPoint, Findings, Literal, Runtime, SourceFiles, Unit
from ..shared.contract_files import ITEM, Item, folder_of, head, read_items

_VERSION_KEY = re.compile(r"""(?m)^\s*\{?\s*["']?asyncapi["']?\s*:\s*["']?(\d[\w.]*)""")
#: Protocols that mean "there is a broker", and so prove an outside service.
BROKERS = ("kafka", "kafka-secure", "amqp", "amqps", "amqp1", "mqtt", "mqtts", "secure-mqtt", "nats",
           "jms", "sns", "sqs", "stomp", "stomps", "redis", "pulsar", "googlepubsub", "solace",
           "ibmmq", "anypointmq", "mercure")  # fmt: skip


def _addresses(items: list[Item], major: str) -> list[tuple[str, int]]:
    """Channel addresses. 2.x: the key under ``channels``. 3.x: its ``address``, else the key."""
    keys = [
        i for i in items
        if len(i.path) == 2 and i.path[0] == "channels" and i.path[1] != ITEM and i.path[1][:2] != "x-"
    ]  # fmt: skip
    if major != "3":
        return [(i.path[1], i.line) for i in keys]
    written = {
        i.path[1]: (i.value, i.line)
        for i in items
        if len(i.path) == 3 and i.path[0] == "channels" and i.path[2] == "address" and i.value
    }
    return [written.get(i.path[1], (i.path[1], i.line)) for i in keys]


def _directions(items: list[Item], major: str) -> dict[str, int]:
    """How many operations send and how many receive, in the document's own words."""
    if major == "3":
        words = [i.value for i in items
                 if len(i.path) == 3 and i.path[0] == "operations" and i.path[2] == "action"]  # fmt: skip
    else:
        words = [i.path[2] for i in items
                 if len(i.path) == 3 and i.path[0] == "channels" and i.path[2] in ("publish", "subscribe")]  # fmt: skip
    return {word: words.count(word) for word in sorted({w for w in words if w})}


def _brokers(items: list[Item], path: str) -> list[Runtime]:
    out: list[Runtime] = []
    servers = [i for i in items if len(i.path) == 2 and i.path[0] == "servers"]
    for server in servers:
        fields = {i.path[2]: i.value for i in items
                  if len(i.path) == 3 and i.path[:2] == server.path and i.value}  # fmt: skip
        protocol = (fields.get("protocol") or "").lower()
        if protocol in BROKERS:
            where = fields.get("url") or fields.get("host") or ""
            out.append(Runtime("broker", server.path[1], path, server.line,
                               {"protocol": protocol, "address": where}))  # fmt: skip
    return out


def _document(files: SourceFiles, path: str) -> Findings:
    found = Findings()
    items = read_items(files, path)
    version = next((i for i in items if i.path == ("asyncapi",) and i.value), None)
    if version is None:
        return found
    major = (version.value or "")[:1]
    title = next((i.value for i in items if i.path == ("info", "title") and i.value), None)
    name = title or path.rsplit("/", 1)[-1]
    addresses = _addresses(items, major)
    detail: dict[str, Any] = {"spec": f"asyncapi {version.value}", "channels": len(addresses)}
    detail.update(_directions(items, major))
    found.units.append(Unit("asyncapi-document", name, folder_of(path), path, ["asyncapi"], detail))
    if addresses:
        found.entry_points.append(
            EntryPoint("message-channels", name, path, addresses[0][1],
                       "A message arrives on a channel this document describes.",
                       count=len(addresses), trigger_kind="event")
        )  # fmt: skip
    found.literals += [Literal("channel", address, path, line) for address, line in addresses]
    found.literals += [
        Literal("operation-id", i.value, path, i.line)
        for i in items
        if i.path[-1:] == ("operationId",) and i.path[0] == "channels" and i.value
    ]
    if major == "3":
        found.literals += [
            Literal("operation-id", i.path[1], path, i.line)
            for i in items
            if len(i.path) == 2 and i.path[0] == "operations"
        ]
    found.runtime += _brokers(items, path)
    return found


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    for path in files.with_suffix(".json", ".yaml", ".yml"):
        if _VERSION_KEY.search(head(files, path)):
            found.extend(_document(files, path))
    return found
