#!/usr/bin/env python3
"""Render the app icon: a real orthographic globe drawn from Natural Earth land."""
import json, math, os
import numpy as np
from PIL import Image, ImageDraw, ImageFilter
from matplotlib.path import Path

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(HERE, "src", "ne_50m_land.geojson")
OUT = os.path.join(HERE, "..", "dist", "icons")
os.makedirs(OUT, exist_ok=True)

LON0, LAT0 = 12.0, 26.0          # centre of the projection
BG_OUT = (5, 8, 15)              # page background
BG_SEA = (9, 25, 45)             # ocean
LAND = (92, 124, 160)            # land
GRID = (111, 211, 255)           # graticule


def rings():
    feats = json.load(open(SRC))["features"]
    out = []
    for f in feats:
        g = f["geometry"]
        polys = g["coordinates"] if g["type"] == "MultiPolygon" else [g["coordinates"]]
        for poly in polys:
            for i, ring in enumerate(poly):
                arr = np.asarray(ring, dtype=float)
                if len(arr) >= 4:
                    out.append((arr, i > 0))   # (points, is_hole)
    return out


def land_mask(size):
    """Boolean mask of land over an orthographic hemisphere of `size` px."""
    r = size / 2.0
    ys, xs = np.mgrid[0:size, 0:size]
    x = (xs + 0.5 - r) / r
    y = -(ys + 0.5 - r) / r
    rho2 = x * x + y * y
    inside = rho2 <= 1.0

    rho = np.sqrt(np.clip(rho2, 0, 1))
    c = np.arcsin(np.clip(rho, 0, 1))
    lat0 = math.radians(LAT0)
    sinc, cosc = np.sin(c), np.cos(c)
    with np.errstate(invalid="ignore", divide="ignore"):
        lat = np.arcsin(np.clip(cosc * math.sin(lat0) + np.where(rho == 0, 0, y * sinc * math.cos(lat0) / np.where(rho == 0, 1, rho)), -1, 1))
        lon = math.radians(LON0) + np.arctan2(
            x * sinc, rho * math.cos(lat0) * cosc - y * math.sin(lat0) * sinc)
    lon = (np.degrees(lon) + 180) % 360 - 180
    lat = np.degrees(lat)

    pts = np.column_stack([lon[inside], lat[inside]])
    hit = np.zeros(len(pts), dtype=bool)
    for arr, is_hole in rings():
        lo, la = arr[:, 0], arr[:, 1]
        bb = (pts[:, 0] >= lo.min()) & (pts[:, 0] <= lo.max()) & \
             (pts[:, 1] >= la.min()) & (pts[:, 1] <= la.max())
        if not bb.any():
            continue
        inring = Path(arr).contains_points(pts[bb])
        idx = np.where(bb)[0][inring]
        hit[idx] = ~is_hole if is_hole else True
    mask = np.zeros((size, size), dtype=bool)
    mask[inside] = hit
    return mask, inside


def globe(size, pad_ratio):
    """RGBA icon of `size` px with the globe occupying (1-2*pad_ratio) of it."""
    SS = 2
    S = size * SS
    d = int(S * (1 - 2 * pad_ratio))
    mask, inside = land_mask(d)

    img = Image.new("RGB", (S, S), BG_OUT)
    px = np.zeros((d, d, 3), dtype=float)
    px[:] = BG_SEA
    px[mask] = LAND
    # smooth spherical shading: lit from the upper left, falling off to the limb
    yy, xx = np.mgrid[0:d, 0:d].astype(float)
    nx = (xx + 0.5 - d / 2) / (d / 2)
    ny = (yy + 0.5 - d / 2) / (d / 2)
    nz = np.sqrt(np.clip(1 - nx * nx - ny * ny, 0, 1))
    lam = np.clip((-0.45 * nx - 0.5 * ny + 0.9 * nz) / 1.1, 0, 1)
    shade = (0.55 + 0.75 * lam)[..., None]
    sphere = Image.fromarray(np.clip(px * shade, 0, 255).astype(np.uint8))

    circle = Image.new("L", (d, d), 0)
    ImageDraw.Draw(circle).ellipse([0, 0, d - 1, d - 1], fill=255)

    ov = Image.new("RGBA", (d, d), (0, 0, 0, 0))
    g = ImageDraw.Draw(ov)
    w = max(2, int(d * 0.012))
    g.ellipse([w, w, d - 1 - w, d - 1 - w], outline=GRID + (150,), width=w)
    for f in (0.34, 0.66):                     # meridians
        g.ellipse([d * (0.5 - f / 2), w, d * (0.5 + f / 2), d - 1 - w], outline=GRID + (70,), width=max(1, w // 2))
    for fy in (0.30, 0.5, 0.70):               # parallels
        g.line([(d * 0.055, d * fy), (d * 0.945, d * fy)], fill=GRID + (55,), width=max(1, w // 2))
    sphere = Image.alpha_composite(sphere.convert("RGBA"), ov).convert("RGB")

    off = (S - d) // 2
    img.paste(sphere, (off, off), circle)
    img = img.filter(ImageFilter.GaussianBlur(0.4)).resize((size, size), Image.LANCZOS)
    return img.convert("RGBA")


for size, pad, name in [(180, 0.06, "icon-180.png"),
                        (192, 0.06, "icon-192.png"),
                        (512, 0.06, "icon-512.png"),
                        (512, 0.19, "icon-maskable-512.png")]:
    globe(size, pad).save(os.path.join(OUT, name))
    print("  wrote", name)
