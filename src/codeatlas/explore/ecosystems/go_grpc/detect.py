"""gRPC in Go: wire names from generated stubs, where no ``.proto`` here already states them.

The protobuf pack owns the contract: it lists every service and method of the ``.proto``
files in the source. A stub repeats those names in Go. It is read only for the names the
contracts here do not declare, so each name has one line.
"""

from __future__ import annotations

import re

from ...survey import Findings, Literal, SourceFiles
from ..shared.proto_files import read_proto

#: Current stubs write ``X_FullMethodName = "/pkg.Svc/Method"``, older ones ``FullMethod: "..."``.
_METHOD = re.compile(r'''(?:FullMethodName\s*=|\bFullMethod:)\s*"(/[\w.]+/\w+)"''')
#: The service name on the wire, from the generated ``ServiceDesc``.
_SERVICE = re.compile(r'''\bServiceName:\s*"([\w.]+)"''')


def declared(files: SourceFiles) -> set[str]:
    """Every service (``pkg.Svc``) and method (``/pkg.Svc/Method``) the ``.proto`` files declare."""
    names: set[str] = set()
    for path in files.with_suffix(".proto"):
        proto = read_proto(files.lines(path))
        prefix = f"{proto.package}." if proto.package else ""
        for service in proto.services:
            names.add(prefix + service.name)
            names.update(f"/{prefix}{service.name}/{rpc}" for rpc, _ in service.rpcs)
    return names


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    known = declared(files)
    for path in files.with_suffix(".pb.go"):
        for number, line in enumerate(files.lines(path), start=1):
            for kind, pattern in (("grpc-method", _METHOD), ("grpc-service", _SERVICE)):
                for value in pattern.findall(line):
                    if value not in known:
                        found.literals.append(Literal(kind, value, path, number))
    return found
