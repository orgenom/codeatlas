"""Built-in checks, one module per rule family. Importing this package registers them."""

from __future__ import annotations

from . import lint, references, sources, vocabulary

__all__ = ["lint", "references", "sources", "vocabulary"]
