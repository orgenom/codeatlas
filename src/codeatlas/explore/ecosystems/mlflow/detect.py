"""MLflow: the script an ``MLproject`` entry point runs."""

from __future__ import annotations

from ...refs import RefIndex
from .. import resolver


@resolver("mlflow-command")
def mlflow_command(index: RefIndex, origin: str, target: str) -> str | None:
    """A command in ``MLproject`` runs in the project folder, which is where the file is."""
    path = index.join(origin.rpartition("/")[0], target)
    return path if index.exists(path) else None
