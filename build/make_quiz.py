#!/usr/bin/env python3
"""Build dist/data/quiz.json — the question pools for the Cities, Russia and
Provinces (BR/CN/IN/MX) quizzes.

The pools are taken from Natural Earth like everything else, but each city's
province and country are found by point-in-polygon against the same admin-0 /
admin-1 polygons that are tiled into world.pmtiles. That way the country in a
prompt is the same country the map highlights when you tap it.

Requires: shapely.   Run from build/:  python3 make_quiz.py
"""
import json, os, re
from shapely.geometry import shape, Point
from shapely.strtree import STRtree

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(HERE, "src")
OUT = os.path.join(HERE, "..", "dist", "data", "quiz.json")

# ---------------------------------------------------------------- tuning
CITY_MAX_RANK = 3          # world Cities pool: Natural Earth SCALERANK <= this, plus national capitals
RUSSIA_MAX_RANK = 6        # Russia pool: deeper, it is a single-country drill
PROVINCE_COUNTRIES = ["Brazil", "China", "India", "Mexico"]

# Countries quiz: sovereign states of a reasonable size — keeps dependencies
# and microstates out of the drill without hiding them on the map.
SOVEREIGN_TYPES = {"Sovereign country", "Country", "Sovereignty"}
COUNTRY_MIN_POP = 200_000

# Islands quiz: sovereign states made up entirely of islands (Wikipedia's "List
# of island countries"), including those sharing an island with a neighbour —
# Ireland, UK, Haiti, Dominican Republic, Timor-Leste, PNG, Indonesia, Brunei.
# No population floor: the small Pacific and Caribbean states are the point.
ISLAND_ISO = [
    "ATG", "BHS", "BHR", "BRB", "BRN", "CPV", "COM", "CUB", "CYP", "DMA", "DOM", "TLS",
    "FJI", "GRD", "HTI", "ISL", "IDN", "IRL", "JAM", "JPN", "KIR", "MDG", "MDV", "MLT",
    "MHL", "MUS", "FSM", "NRU", "NZL", "PLW", "PNG", "PHL", "KNA", "LCA", "VCT", "WSM",
    "STP", "SYC", "SGP", "SLB", "LKA", "TON", "TTO", "TUV", "GBR", "VUT", "TWN",
]

# Countries where the state/province is part of how places are normally named.
# Everywhere else the Cities prompt is just "City, Country".
SHOW_PROVINCE_IN = {
    "United States", "Canada", "Mexico", "Brazil", "Argentina",
    "Australia", "India", "China", "Russia",
}

# Natural Earth admin-1 names that are wrong or read badly in a prompt.
# Only the quiz text uses these; matching is always done on the original name.
PROVINCE_DISPLAY = {
    # Russia
    "Maga Buryatdan": "Magadan", "Moskovskaya": "Moscow Oblast", "Moskva": "Moscow",
    "City of St. Petersburg": "Saint Petersburg", "Leningrad": "Leningrad Oblast",
    "Primor'ye": "Primorsky Krai", "Yevrey": "Jewish Autonomous Oblast",
    "Nizhegorod": "Nizhny Novgorod", "Buryat": "Buryatia", "Chuvash": "Chuvashia",
    "Udmurt": "Udmurtia", "Khakass": "Khakassia", "Kalmyk": "Kalmykia",
    "Ingush": "Ingushetia", "Adygey": "Adygea", "Mariy-El": "Mari El",
    "Gorno-Altay": "Altai Republic", "Altay": "Altai Krai", "Khanty-Mansiy": "Khanty-Mansi",
    "Yamal-Nenets": "Yamalo-Nenets", "Chukchi Autonomous Okrug": "Chukotka",
    "Chita": "Zabaykalsky Krai", "Kabardin-Balkar": "Kabardino-Balkaria",
    "Karachay-Cherkess": "Karachay-Cherkessia", "Perm'": "Perm", "Arkhangel'sk": "Arkhangelsk",
    "Astrakhan'": "Astrakhan", "Ryazan'": "Ryazan", "Stavropol'": "Stavropol",
    "Tver'": "Tver", "Tyumen'": "Tyumen", "Ul'yanovsk": "Ulyanovsk", "Yaroslavl'": "Yaroslavl",
    # China / Mexico
    "Inner Mongol": "Inner Mongolia", "Xizang": "Tibet",
}
# Natural Earth's long country names, where they read oddly in a prompt
COUNTRY_DISPLAY = {
    "Russian Federation": "Russia", "Dem. Rep. Korea": "North Korea",
    "Republic of Korea": "South Korea", "Lao PDR": "Laos", "Brunei Darussalam": "Brunei",
    "Kingdom of eSwatini": "Eswatini", "Republic of Cabo Verde": "Cabo Verde",
    "Falkland Islands / Malvinas": "Falkland Islands", "Cyprus U.N. Buffer Zone": "Cyprus",
    "Federated States of Micronesia": "Micronesia", "The Gambia": "Gambia",
}
MEXICO_DISPLAY = {"Distrito Federal": "Mexico City", "México": "México (State)"}

# Natural Earth places Crimea under Russia; it is internationally recognised as
# Ukraine. Rather than pick a side in a study prompt, places there are left out.
EXCLUDE_ADMIN1 = {("Russia", "Crimea"), ("Russia", "Sevastopol")}
EXCLUDE_PROVINCES = {("China", "Paracel Islands")}


def load(name):
    with open(os.path.join(SRC, name + ".geojson")) as fh:
        return json.load(fh)["features"]


def clean(s):
    return re.sub(r"\s+", " ", s or "").strip()


def r4(v):
    return round(float(v), 4)


class Index:
    """point-in-polygon with a nearest-polygon fallback for coastal points
    that sit just outside a simplified shoreline"""
    def __init__(self, feats):
        self.props = [f["properties"] for f in feats]
        self.geoms = [shape(f["geometry"]) for f in feats]
        self.tree = STRtree(self.geoms)

    def find(self, lon, lat):
        pt = Point(lon, lat)
        for i in self.tree.query(pt, predicate="intersects"):
            return self.props[i]
        i = self.tree.nearest(pt)
        if self.geoms[i].distance(pt) < 0.25:          # ~25 km
            return self.props[i]
        return None


def main():
    print("indexing polygons")
    countries = Index(load("ne_10m_admin_0_countries"))
    provinces_raw = load("ne_10m_admin_1_states_provinces")
    provinces = Index(provinces_raw)
    places = load("ne_10m_populated_places")

    def locate(p):
        lon, lat = p["LONGITUDE"], p["LATITUDE"]
        c = countries.find(lon, lat)
        a1 = provinces.find(lon, lat)
        return c, a1

    def display_province(admin, name):
        if admin == "Mexico" and name in MEXICO_DISPLAY:
            return MEXICO_DISPLAY[name]
        return PROVINCE_DISPLAY.get(name, name)

    cities, russia, skipped = [], [], 0
    for f in places:
        p = f["properties"]
        rank = p.get("SCALERANK")
        rank = 10 if rank is None else rank
        is_cap = p.get("ADM0CAP") == 1
        in_world = rank <= CITY_MAX_RANK or is_cap
        in_russia = p.get("ADM0NAME") == "Russia" and rank <= RUSSIA_MAX_RANK
        if not (in_world or in_russia):
            continue
        c, a1 = locate(p)
        if a1 and (a1.get("admin"), a1.get("name")) in EXCLUDE_ADMIN1:
            skipped += 1
            continue
        if not c:
            skipped += 1
            continue
        name = clean(p.get("NAME_EN") or p.get("NAME"))
        country = clean(c.get("NAME_LONG") or c.get("NAME"))
        country = COUNTRY_DISPLAY.get(country, country)
        prov = display_province(a1.get("admin"), clean(a1.get("name"))) if a1 and a1.get("name") else None
        lon, lat = r4(p["LONGITUDE"]), r4(p["LATITUDE"])

        if in_world:
            show = prov if (country in SHOW_PROVINCE_IN and prov and prov != name) else None
            # n=name, p=province shown in prompt (or null), c=country, k=map country name,
            # o=continent, x/y=lon/lat, r=rank, cap=capital
            cities.append({"n": name, "p": show, "c": country, "k": c.get("NAME"),
                           "o": c.get("CONTINENT"), "x": lon, "y": lat, "r": rank,
                           "cap": 1 if is_cap else 0})
        if in_russia and prov:
            russia.append({"n": name, "p": prov, "c": "Russia", "k": c.get("NAME"),
                           "o": c.get("CONTINENT"), "x": lon, "y": lat, "r": rank,
                           "cap": 1 if is_cap else 0})

    provs, bounds = [], {}
    for f in provinces_raw:
        p = f["properties"]
        admin, name = p.get("admin"), p.get("name")
        if admin not in PROVINCE_COUNTRIES or not name or (admin, name) in EXCLUDE_PROVINCES:
            continue
        g = shape(f["geometry"])
        pt = g.representative_point()
        lon = p.get("longitude") if p.get("longitude") is not None else pt.x
        lat = p.get("latitude") if p.get("latitude") is not None else pt.y
        # m=name as in the map tiles (used for matching), n=display name, a=country
        provs.append({"m": name, "n": display_province(admin, name), "a": admin,
                      "t": p.get("type_en"), "x": r4(lon), "y": r4(lat)})
        b = g.bounds
        cur = bounds.get(admin)
        bounds[admin] = list(b) if not cur else [min(cur[0], b[0]), min(cur[1], b[1]),
                                                   max(cur[2], b[2]), max(cur[3], b[3])]

    # m=name as in the map tiles (matching), n=prompt name, x/y=label point
    # Countries quiz: sovereign states over 200k people. Natural Earth marks
    # sovereign states as "Sovereign country", "Country" or — for Cuba and
    # Kazakhstan — "Sovereignty"; all three count.
    countries_q = []
    for f in load("ne_10m_admin_0_countries"):
        p = f["properties"]
        if (p.get("TYPE") in SOVEREIGN_TYPES and (p.get("POP_EST") or 0) >= COUNTRY_MIN_POP
                and p.get("LABEL_X") is not None):
            countries_q.append({"m": p["NAME"], "n": clean(p.get("NAME_LONG") or p["NAME"]),
                                "o": p.get("CONTINENT"), "x": r4(p["LABEL_X"]), "y": r4(p["LABEL_Y"])})

    islands = []
    for f in load("ne_10m_admin_0_countries"):
        p = f["properties"]
        if p.get("ISO_A3") in ISLAND_ISO and p.get("LABEL_X") is not None:
            islands.append({"m": p["NAME"], "n": clean(p.get("NAME_LONG") or p["NAME"]),
                            "o": p.get("CONTINENT"), "x": r4(p["LABEL_X"]), "y": r4(p["LABEL_Y"])})
    missing = set(ISLAND_ISO) - {p["ISO_A3"] for p in (f["properties"] for f in load("ne_10m_admin_0_countries"))}
    assert not missing, f"island ISO codes not in Natural Earth: {missing}"

    # map-name -> display-name, so "That was …" feedback reads the same as prompts
    aliases = {k: v for k, v in PROVINCE_DISPLAY.items()}
    out = {
        "version": 1,
        "source": "Natural Earth 10m (public domain)",
        "cities": sorted(cities, key=lambda c: (c["r"], c["n"])),
        "russia": sorted(russia, key=lambda c: (c["r"], c["n"])),
        "provinces": sorted(provs, key=lambda p: (p["a"], p["n"])),
        "countries": sorted(countries_q, key=lambda p: p["n"]),
        "islands": sorted(islands, key=lambda p: p["n"]),
        "countryBounds": {k: [round(v, 2) for v in b] for k, b in bounds.items()},
        "provinceAliases": aliases,
        "mexicoAliases": MEXICO_DISPLAY,
    }
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w") as fh:
        json.dump(out, fh, ensure_ascii=False, separators=(",", ":"))
    kb = os.path.getsize(OUT) / 1024
    print(f"cities {len(cities)}  russia {len(russia)}  provinces {len(provs)}  islands {len(islands)}  countries {len(countries_q)}  "
          f"skipped {skipped}  ->  {OUT} ({kb:.0f} KB)")


if __name__ == "__main__":
    main()
