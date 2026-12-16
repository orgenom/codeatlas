"""Turn a capture (out/manifest.json + out/img) into the files the static tuner page serves.

    python3 pack.py out page

- Thumbnails of one row go into one sprite (sprites/<row>.webp), stacked top to bottom, so a
  row's film strip is one request and the page holds a few dozen files instead of hundreds.
- Full pictures of one row in one situation go into one file (full/<row>--<situation>.webp),
  loaded when looked at.
- manifest.json is rewritten with each cell's place in its sprite.
"""

from __future__ import annotations

import json
import shutil
import sys
from pathlib import Path

from PIL import Image

out, page = Path(sys.argv[1]), Path(sys.argv[2])
manifest = json.loads((out / "manifest.json").read_text())
for sub in ("sprites", "full"):
    shutil.rmtree(page / sub, ignore_errors=True)
    (page / sub).mkdir(parents=True)

THUMB_W = 400
for section in manifest["sections"]:
    for row in section["rows"]:
        slug = row["id"].replace(".", "-")
        tiles: list[tuple[dict, Image.Image]] = []
        for sit, cells in row["cells"].items():
            # Every option of one row in one situation is one file, so flipping between options
            # never waits.
            fulls = [Image.open(out / cell["full"]).convert("RGB") for cell in cells]
            sheet = Image.new("RGB", (max(i.width for i in fulls), sum(i.height for i in fulls)))
            y = 0
            src = f"full/{slug}--{sit}.webp"
            for cell, img in zip(cells, fulls, strict=True):
                sheet.paste(img, (0, y))
                cell["full"] = {"src": src, "y": y, "w": img.width, "h": img.height}
                y += img.height
            sheet.save(page / src, "WEBP", quality=84, method=5)
            for cell in cells:
                tiles.append((cell, Image.open(out / cell.pop("thumb")).convert("RGB")))
        if not tiles:
            continue
        # WebP stops at 16383 px a side: a long strip wraps into more columns, each cell keeps
        # its x and y.
        LIMIT = 16000
        columns: list[list[tuple[dict, Image.Image]]] = [[]]
        for cell, img in tiles:
            if columns[-1] and sum(i.height for _, i in columns[-1]) + img.height > LIMIT:
                columns.append([])
            columns[-1].append((cell, img))
        height = max(sum(i.height for _, i in col) for col in columns)
        sheet = Image.new("RGB", (THUMB_W * len(columns), height))
        for c, col in enumerate(columns):
            y = 0
            for cell, img in col:
                sheet.paste(img, (c * THUMB_W, y))
                cell["tx"], cell["ty"], cell["th"] = c * THUMB_W, y, img.height
                y += img.height
        sprite = f"sprites/{slug}.webp"
        sheet.save(page / sprite, "WEBP", quality=74, method=5)
        row["sprite"] = sprite

(page / "manifest.json").write_text(json.dumps(manifest, separators=(",", ":")))
files = [f for f in page.rglob("*") if f.is_file()]
print(f"{len(files)} files, {sum(f.stat().st_size for f in files) / 1e6:.1f} MB")
