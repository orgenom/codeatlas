"""Dockerfile names and the image name a Dockerfile builds."""

from __future__ import annotations


def is_dockerfile(path: str) -> bool:
    base = path.rsplit("/", 1)[-1].lower()
    return (
        base in ("dockerfile", "containerfile")
        or base.startswith(("dockerfile.", "containerfile."))
        or base.endswith(".dockerfile")
    )


def image_name(path: str, root: str) -> str:
    """``Dockerfile`` is named after its folder, ``Dockerfile.worker`` and ``worker.dockerfile`` after the part that differs."""
    folder, _, base = path.rpartition("/")
    low = base.lower()
    for prefix in ("dockerfile.", "containerfile."):
        if low.startswith(prefix):
            return base[len(prefix) :]
    if low.endswith(".dockerfile"):
        return base[: -len(".dockerfile")]
    return folder.rsplit("/", 1)[-1] if folder else root
