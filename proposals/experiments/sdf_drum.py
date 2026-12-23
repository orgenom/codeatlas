"""The SDF route, tried once for the step 4 spike (see docs/notes/shape-generation.md).

A grooved, rounded drum as a signed distance field, meshed on the CPU with
manifold3d's level set, then decimated, and written as GLB files to compare
with the hand-written lathe builder (drum--grooved). Not a project dependency:

    uv run --with manifold3d --with trimesh --with fast-simplification \
        python proposals/experiments/sdf_drum.py /tmp/sdf-out
"""

import sys
import time
from pathlib import Path

import numpy as np
import trimesh
from manifold3d import Manifold

R, H, BANDS = 1.0, 1.0, 3


def sdf(x: float, y: float, z: float) -> float:
    """Positive inside: a rounded cylinder with one torus groove cut per band."""
    r = float(np.hypot(x, z))
    k = 0.08
    dx, dy = r - (R - k), abs(y) - (H / 2 - k)
    d = min(max(dx, dy), 0.0) + float(np.hypot(max(dx, 0.0), max(dy, 0.0))) - k
    for i in range(1, BANDS + 1):
        groove = float(np.hypot(r - R, y - (-H / 2 + H * i / (BANDS + 1)))) - 0.05
        d = max(d, -groove)
    return -d


def main(out: Path) -> None:
    out.mkdir(parents=True, exist_ok=True)
    finest = None
    for edge in (0.08, 0.04, 0.02):
        start = time.perf_counter()
        mesh = Manifold.level_set(sdf, [-1.1, -0.6, -1.1, 1.1, 0.6, 1.1], edge).to_mesh()
        seconds = time.perf_counter() - start
        tm = trimesh.Trimesh(np.asarray(mesh.vert_properties)[:, :3], np.asarray(mesh.tri_verts))
        tm.export(out / f"sdf-drum-{edge}.glb")
        print(f"level set, edge {edge}: {len(tm.faces)} triangles in {seconds:.2f}s")
        finest = tm
    assert finest is not None
    for target in (2000, 600):
        small = finest.simplify_quadric_decimation(face_count=target)
        small.export(out / f"sdf-drum-decimated-{target}.glb")
        print(f"decimated to {len(small.faces)} triangles, watertight={small.is_watertight}")


if __name__ == "__main__":
    main(Path(sys.argv[1] if len(sys.argv) > 1 else "sdf-out"))
