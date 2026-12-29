"""Create the tile summary GeoTally uses for a large tiled GeoTIFF.

Usage: python make_tiles.py population.tif population.tiles.json
"""
import json
import sys

import rasterio
from rasterio.windows import Window

src_path, out_path = sys.argv[1:3]
with rasterio.open(src_path) as src:
    tile = src.block_shapes[0][0]
    cols, rows = -(-src.width // tile), -(-src.height // tile)
    sums, valid = [], []
    for r in range(rows):
        for c in range(cols):
            w = Window(c * tile, r * tile,
                       min(tile, src.width - c * tile), min(tile, src.height - r * tile))
            block = src.read(1, window=w, masked=True)
            valid.append(int(block.count()))
            sums.append(float(block.sum(dtype="float64")) if block.count() else 0)

with open(out_path, "w") as f:
    json.dump({"tile": tile, "cols": cols, "rows": rows, "sum": sums, "valid": valid},
              f, separators=(",", ":"))
