#!/usr/bin/env python3
"""Generate MapLibre/Mapbox SDF glyph PBFs from a TTF.

Implements the same pipeline as mapbox/sdf-glyph-foundry and @mapbox/tiny-sdf:
render at 24px, 3px buffer, SDF radius 8, cutoff 0.25.
"""
import os, struct, sys
import numpy as np
import freetype
from scipy.ndimage import distance_transform_edt

SIZE = 24        # em size in px
BUFFER = 3       # px of padding around each glyph bitmap
RADIUS = 8.0     # SDF spread in px
CUTOFF = 0.25    # value at the glyph edge -> 1 - 0.25 = 0.75 * 255 ~= 191


# ---------- minimal protobuf writer ----------
def varint(n):
    out = bytearray()
    while True:
        b = n & 0x7F
        n >>= 7
        out.append(b | (0x80 if n else 0))
        if not n:
            return bytes(out)


def zigzag(n):
    return (n << 1) ^ (n >> 31)


def tag(field, wire):
    return varint((field << 3) | wire)


def f_varint(field, value):
    return tag(field, 0) + varint(value)


def f_sint(field, value):
    return tag(field, 0) + varint(zigzag(int(value)))


def f_bytes(field, data):
    return tag(field, 2) + varint(len(data)) + data


def f_string(field, s):
    return f_bytes(field, s.encode("utf-8"))


# ---------- SDF ----------
def sdf_bitmap(alpha):
    """alpha: 2-D uint8 array of the buffered glyph. Returns bytes of SDF."""
    inside = alpha >= 128
    if not inside.any():
        return bytes(np.full(alpha.shape, int(round(255 - 255 * CUTOFF)), dtype=np.uint8).flatten())
    # distance (px) from each outside pixel to the nearest inside pixel, and vice versa
    d_out = distance_transform_edt(~inside)
    d_in = distance_transform_edt(inside)
    d = d_out - d_in                      # positive outside, negative inside
    v = 255.0 - 255.0 * (d / RADIUS + CUTOFF)
    return bytes(np.clip(np.round(v), 0, 255).astype(np.uint8).flatten())


def build_glyph(face, cp):
    face.load_char(cp, freetype.FT_LOAD_RENDER | freetype.FT_LOAD_NO_HINTING)
    slot = face.glyph
    bm = slot.bitmap
    w, h = bm.width, bm.rows
    advance = slot.advance.x >> 6

    body = f_varint(1, cp)
    if w and h:
        src = np.array(bm.buffer, dtype=np.uint8).reshape(h, bm.pitch)[:, :w]
        buf = np.zeros((h + 2 * BUFFER, w + 2 * BUFFER), dtype=np.uint8)
        buf[BUFFER:BUFFER + h, BUFFER:BUFFER + w] = src
        body += f_bytes(2, sdf_bitmap(buf))
    body += f_varint(3, w) + f_varint(4, h)
    body += f_sint(5, slot.bitmap_left) + f_sint(6, slot.bitmap_top)
    body += f_varint(7, advance)
    return body


def build_range(face, name, lo, hi):
    glyphs = b""
    n = 0
    for cp in range(lo, hi + 1):
        if face.get_char_index(cp) == 0:
            continue
        glyphs += f_bytes(3, build_glyph(face, cp))
        n += 1
    stack = f_string(1, name) + f_string(2, f"{lo}-{hi}") + glyphs
    return f_bytes(1, stack), n


def main(ttf, name, outdir, ranges):
    face = freetype.Face(ttf)
    face.set_pixel_sizes(0, SIZE)
    d = os.path.join(outdir, name)
    os.makedirs(d, exist_ok=True)
    total = 0
    for r in ranges:
        lo, hi = r * 256, r * 256 + 255
        data, n = build_range(face, name, lo, hi)
        with open(os.path.join(d, f"{lo}-{hi}.pbf"), "wb") as fh:
            fh.write(data)
        total += n
    print(f"  {name:<20} {total:>5} glyphs across {len(ranges)} ranges")


if __name__ == "__main__":
    # ranges actually used by the Natural Earth label fields, plus a little headroom
    RANGES = [0, 1, 2, 30, 32]
    here = os.path.dirname(os.path.abspath(__file__))
    out = os.path.join(here, "..", "dist", "fonts")
    main(os.path.join(here, "fonts-src", "NotoSans-Regular.ttf"), "NotoSans-Regular", out, RANGES)
    main(os.path.join(here, "fonts-src", "NotoSans-Bold.ttf"), "NotoSans-Bold", out, RANGES)
