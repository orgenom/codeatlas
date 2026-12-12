"""Protocol Buffers files: package, services and RPCs."""

from __future__ import annotations

import re
from dataclasses import dataclass, field

_PACKAGE = re.compile(r"^\s*package\s+([\w.]+)\s*;")


_SERVICE = re.compile(r"^\s*service\s+(\w+)")


_RPC = re.compile(r"^\s*rpc\s+(\w+)")


_STREAM = re.compile(r"\(\s*stream\s")


@dataclass
class Service:
    name: str
    line: int
    rpcs: list[tuple[str, int]] = field(default_factory=list)
    streaming: int = 0


@dataclass
class ProtoFile:
    package: str = ""
    package_line: int = 1
    services: list[Service] = field(default_factory=list)


def read_proto(lines: list[str]) -> ProtoFile:
    """The package and the services of one ``.proto`` file."""
    out = ProtoFile()
    for number, line in enumerate(lines, start=1):
        if match := _PACKAGE.match(line):
            out.package, out.package_line = match.group(1), number
        elif match := _SERVICE.match(line):
            out.services.append(Service(match.group(1), number))
        elif (match := _RPC.match(line)) and out.services:
            service = out.services[-1]
            service.rpcs.append((match.group(1), number))
            service.streaming += bool(_STREAM.search(line))
    return out
