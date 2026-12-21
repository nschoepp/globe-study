#!/usr/bin/env python3
"""Slim Natural Earth GeoJSON down to just what the globe app needs,
emitting line-delimited GeoJSON for tippecanoe."""
import json, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(HERE, "src")
OUT = os.path.join(HERE, "ndjson")
os.makedirs(OUT, exist_ok=True)


def load(name):
    with open(f"{SRC}/{name}.geojson") as fh:
        return json.load(fh)["features"]


def write(name, feats):
    path = f"{OUT}/{name}.geojsonl"
    with open(path, "w") as fh:
        for f in feats:
            fh.write(json.dumps(f, separators=(",", ":")) + "\n")
    mb = os.path.getsize(path) / 1e6
    print(f"  {name:<16} {len(feats):>6} features  {mb:7.1f} MB")
    return path


def geom_only(feats):
    return [{"type": "Feature", "properties": {}, "geometry": f["geometry"]} for f in feats]


def props(f, mapping):
    p = f["properties"]
    out = {}
    for dest, src in mapping.items():
        v = p.get(src)
        if v not in (None, "", -99, "-99"):
            out[dest] = v
    return {"type": "Feature", "properties": out, "geometry": f["geometry"]}


def point(lon, lat, properties, minzoom=None):
    f = {
        "type": "Feature",
        "properties": properties,
        "geometry": {"type": "Point", "coordinates": [round(float(lon), 4), round(float(lat), 4)]},
    }
    if minzoom is not None:
        # tippecanoe honours this per-feature hint, which lets us stage label
        # density by importance instead of letting the tiler drop at random
        f["tippecanoe"] = {"minzoom": int(minzoom)}
    return f


# how early a feature is allowed to appear, by Natural Earth importance rank
CITY_MZ = {0: 0, 1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 5, 7: 6, 8: 7, 9: 7, 10: 7}
PROV_MZ = {0: 2, 2: 2, 3: 3, 4: 3, 5: 4, 6: 4, 7: 5, 8: 5, 9: 6, 10: 6, 20: 7}


print("physical")
write("land", geom_only(load("ne_10m_land")))
lakes = [f for f in load("ne_10m_lakes") if (f["properties"].get("scalerank") or 99) <= 3]
write("lakes", geom_only(lakes))

print("countries")
countries = load("ne_10m_admin_0_countries")
write("countries", [props(f, {"name": "NAME", "long": "NAME_LONG", "iso": "ISO_A3",
                             "cont": "CONTINENT", "rank": "LABELRANK"}) for f in countries])
write("country_lines", geom_only(load("ne_10m_admin_0_boundary_lines_land")))

cpts = []
for f in countries:
    p = f["properties"]
    if p.get("LABEL_X") is None or p.get("LABEL_Y") is None:
        continue
    cpts.append(point(p["LABEL_X"], p["LABEL_Y"], {
        "name": p.get("NAME"),
        "long": p.get("NAME_LONG"),
        "iso": p.get("ISO_A3"),
        "cont": p.get("CONTINENT"),
        "rank": p.get("LABELRANK") or 5,
        "pop": p.get("POP_EST") or 0,
        # Natural Earth tags Cuba and Kazakhstan "Sovereignty"; they are sovereign too
        "sov": 1 if p.get("TYPE") in ("Sovereign country", "Country", "Sovereignty") else 0,
    }))
write("country_pts", cpts)

print("provinces")
provs = load("ne_10m_admin_1_states_provinces")
write("provinces", [props(f, {"name": "name", "admin": "admin", "type": "type_en",
                              "code": "iso_3166_2"}) for f in provs])
write("province_lines", geom_only(load("ne_10m_admin_1_states_provinces_lines")))

ppts = []
for f in provs:
    p = f["properties"]
    lon, lat = p.get("longitude"), p.get("latitude")
    if lon is None or lat is None:
        continue
    rank = p.get("labelrank")
    rank = 7 if rank is None else rank
    ppts.append(point(lon, lat, {
        "name": p.get("name"),
        "admin": p.get("admin"),
        "code": (p.get("iso_3166_2") or "").split("-")[-1],
        "rank": rank,
    }, minzoom=PROV_MZ.get(rank, 6)))
write("province_pts", ppts)

print("cities")
cities = []
for f in load("ne_10m_populated_places"):
    p = f["properties"]
    rank = p.get("SCALERANK")
    rank = 10 if rank is None else rank
    cap = 1 if p.get("ADM0CAP") == 1 else 0
    mz = CITY_MZ.get(rank, 7)
    if cap:
        mz = min(mz, 3)          # national capitals earn an early appearance
    cities.append(point(p["LONGITUDE"], p["LATITUDE"], {
        "name": p.get("NAME"),
        "adm0": p.get("ADM0NAME"),
        "adm1": p.get("ADM1NAME"),
        "pop": p.get("POP_MAX") or 0,
        "rank": rank,
        "cap": cap,
    }, minzoom=mz))
write("cities", cities)
print("done")
