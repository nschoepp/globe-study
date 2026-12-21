#!/usr/bin/env python3
"""Bake NASA Blue Marble into an offline raster PMTiles basemap.

The source is an equirectangular world image (public domain, NASA Blue Marble
Next Generation with bathymetry and shaded relief). MapLibre wants Web
Mercator tiles, so this reprojects the image row by row — Mercator's latitude
spacing is non-linear, everything else is a straight scale — and writes a
z0..MAXZ JPEG pyramid.

Usage:  python3 make_basemap.py [source.jpg]
"""
import io, math, os, sys
import numpy as np
from PIL import Image
from pmtiles.writer import Writer
from pmtiles.tile import TileType, Compression, zxy_to_tileid

Image.MAX_IMAGE_PIXELS = None

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "dist", "data", "basemap.pmtiles")
SRC = sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, "src", "blue-marble.jpg")

MAXZ = 5              # 256 * 2**5 = 8192 px world
TILE = 256
QUALITY = 72
MERC_LAT = 85.0511287798066


def mercator_base(src_path, size):
    """Reproject an equirectangular image into a square Web Mercator canvas."""
    im = Image.open(src_path).convert("RGB")
    sw, sh = im.size
    # scale horizontally first — that axis is linear in both projections
    im = im.resize((size, sh), Image.LANCZOS)
    src = np.asarray(im, dtype=np.float32)

    # for every output row, which source row does it sample?
    y = (np.arange(size, dtype=np.float64) + 0.5) / size          # 0..1 top to bottom
    lat = np.degrees(np.arctan(np.sinh(math.pi * (1 - 2 * y))))   # Mercator inverse
    row = (90.0 - lat) / 180.0 * (sh - 1)
    row = np.clip(row, 0, sh - 1.001)

    r0 = np.floor(row).astype(np.int32)
    frac = (row - r0).astype(np.float32)[:, None, None]
    out = src[r0] * (1 - frac) + src[r0 + 1] * frac
    return Image.fromarray(np.clip(out, 0, 255).astype(np.uint8))


def main():
    if not os.path.exists(SRC):
        sys.exit(f"source image not found: {SRC}\n"
                 "Fetch a Blue Marble equirectangular image and place it there "
                 "(build.sh pulls one from the three-globe npm package).")

    size = TILE * (2 ** MAXZ)
    print(f"reprojecting {SRC} -> {size}x{size} Web Mercator")
    base = mercator_base(SRC, size)

    tiles = {}
    for z in range(MAXZ + 1):
        n = 2 ** z
        level = base if z == MAXZ else base.resize((TILE * n, TILE * n), Image.LANCZOS)
        for x in range(n):
            for y in range(n):
                crop = level.crop((x * TILE, y * TILE, (x + 1) * TILE, (y + 1) * TILE))
                buf = io.BytesIO()
                crop.save(buf, "JPEG", quality=QUALITY, optimize=True, progressive=False)
                tiles[zxy_to_tileid(z, x, y)] = buf.getvalue()
        print(f"  z{z}: {n * n} tiles")

    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "wb") as f:
        w = Writer(f)
        for tid in sorted(tiles):
            w.write_tile(tid, tiles[tid])
        w.finalize(
            {
                "tile_type": TileType.JPEG,
                "tile_compression": Compression.NONE,
                "min_zoom": 0,
                "max_zoom": MAXZ,
                "min_lon_e7": int(-180 * 1e7),
                "min_lat_e7": int(-MERC_LAT * 1e7),
                "max_lon_e7": int(180 * 1e7),
                "max_lat_e7": int(MERC_LAT * 1e7),
                "center_zoom": 0,
                "center_lon_e7": 0,
                "center_lat_e7": 0,
            },
            {
                "name": "Blue Marble",
                "description": "NASA Blue Marble Next Generation, public domain",
                "attribution": "NASA",
                "format": "jpeg",
            },
        )
    mb = os.path.getsize(OUT) / 1048576
    print(f"\n{OUT}: {mb:.2f} MiB across {len(tiles)} tiles")


if __name__ == "__main__":
    main()
