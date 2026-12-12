"""Tables whose name no line writes: the name comes from the class.

``class Hero(SQLModel, table=True)`` is ``hero`` (SQLModel lower-cases the class name), and
``class OrderItem(db.Model)`` is ``order_item`` (Flask-SQLAlchemy converts CamelCase to
snake_case). A class that sets ``__tablename__`` is the pack.toml row instead, and an
``__abstract__`` one is no table.
"""

from __future__ import annotations

import re

from ...survey import Findings, SourceFiles, Table

_SQLMODEL_TABLE = re.compile(r"^class\s+(\w+)\s*\([^)]*\btable\s*=\s*True\b")
#: A direct Flask-SQLAlchemy model: `class User(db.Model)`. A subclass of another model is
#: single-table inheritance unless it adds a primary key: left out.
_FLASK_MODEL = re.compile(r"^class\s+(\w+)\s*\(\s*(?:\w+\.)?Model\s*\)\s*:")
_OWN_NAME = re.compile(r"^\s+(?:__tablename__|__abstract__\s*=\s*True)\b")
_CAMEL = re.compile(r"((?<=[a-z0-9])[A-Z]|(?!^)[A-Z](?=[a-z]))")


def snake_case(name: str) -> str:
    """Flask-SQLAlchemy's table name for a class: ``OrderItem`` -> ``order_item``."""
    return _CAMEL.sub(r"_\1", name).lower().lstrip("_")


def detect(files: SourceFiles) -> Findings:
    found = Findings()
    for path in files.with_suffix(".py"):
        text = files.text(path) or ""
        sqlmodel = "table=True" in text.replace(" ", "")
        flask = "Model)" in text and ("flask_sqlalchemy" in text or "db.Model" in text)
        if not (sqlmodel or flask):
            continue
        lines = text.splitlines()
        for number, line in enumerate(lines, start=1):
            match = (sqlmodel and _SQLMODEL_TABLE.match(line)) or None
            name = match.group(1).lower() if match else None
            if name is None and flask and (match := _FLASK_MODEL.match(line)):
                name = snake_case(match.group(1))
            if name is None or match is None or _names_itself(lines, number):
                continue
            found.tables.append(Table("table", name, path, number, None, {"model": match.group(1)}))
    return found


def _names_itself(lines: list[str], number: int) -> bool:
    """Whether the class body (until the next top-level line) sets its own name or is abstract."""
    for line in lines[number:]:
        if line and not line[0].isspace():
            return False
        if _OWN_NAME.match(line):
            return True
    return False
