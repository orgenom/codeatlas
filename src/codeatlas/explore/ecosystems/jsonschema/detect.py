"""JSON Schema: ``$ref`` from one contract file to another."""

from __future__ import annotations

from ...refs import RefIndex
from .. import resolver
from ..shared.contract_files import is_url


@resolver("contract-ref")
def resolve_ref(index: RefIndex, origin: str, target: str) -> str | None:
    """``$ref`` to another file is relative to the file that holds it."""
    if is_url(target):
        return None
    path = index.join(origin.rpartition("/")[0], target)
    return path if index.exists(path) else None
