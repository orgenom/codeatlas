"""Vapor: route paths. A route is written as components, ``app.get("users", ":id")``.

Only components that are string literals on the line of the call are read, and joined with
``/`` as Vapor does. A route with no string (the group's root) and components held in
constants are left out. A group prefix is collected on its own, as ``route-prefix``: it is
not joined onto the routes registered under it.
"""

from __future__ import annotations

import re

from ...survey import Findings, Literal, SourceFiles

_PARTS = r'(?P<parts>"[^"]*"(?:\s*,\s*"[^"]*")*)'
_ROUTE = re.compile(
    r"\b(?!Environment\.|client\.)\w+\.(?P<method>get|post|put|patch|delete)\(\s*" + _PARTS
)
_ON = re.compile(r"\b\w+\.on\(\s*\.(?P<method>GET|POST|PUT|PATCH|DELETE)\s*,\s*" + _PARTS)
_GROUP = re.compile(r"\.(?:grouped|group)\(\s*" + _PARTS)


def _path(parts: str) -> str:
    return "/" + "/".join(p.strip("/") for p in re.findall(r'"([^"]*)"', parts) if p.strip("/"))


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    for path in files.with_suffix(".swift"):
        if "/Tests/" in f"/{path}" or "Vapor" not in (files.text(path) or ""):
            continue
        for number, line in enumerate(files.lines(path), start=1):
            for match in (*_ROUTE.finditer(line), *_ON.finditer(line)):
                detail = {"method": match.group("method").upper()}
                found.literals.append(
                    Literal("route", _path(match.group("parts")), path, number, "producer", detail)
                )
            for match in _GROUP.finditer(line):
                found.literals.append(
                    Literal("route-prefix", _path(match.group("parts")), path, number, "producer")
                )
    return found
