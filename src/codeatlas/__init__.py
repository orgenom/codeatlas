"""CodeAtlas: the atlas schema, shape vocabulary and validator."""

from __future__ import annotations

__version__ = "0.5.0"

#: Version of the atlas document format this package reads and writes.
ATLAS_VERSION = "0.2.1"

#: Where this version is installed from. The name `codeatlas` on PyPI is another project,
#: so nothing printed for a user may say `pip install codeatlas`.
WHEEL_URL = (
    "https://github.com/orgenom/codeatlas/releases/download/"
    f"v{__version__}/codeatlas-{__version__}-py3-none-any.whl"
)
