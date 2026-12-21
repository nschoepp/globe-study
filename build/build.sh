#!/usr/bin/env bash
# Rebuild data/world.pmtiles from Natural Earth.
#
# Requires: tippecanoe (provides tile-join), python3 with numpy/scipy/
# freetype-py/matplotlib/Pillow, curl.
#
#   brew install tippecanoe            # macOS
#   pip install numpy scipy freetype-py matplotlib Pillow
#
# Run from this directory:  ./build.sh

set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
SRC="$HERE/src"
ND="$HERE/ndjson"
MB="$HERE/mb"
DIST="$(cd "$HERE/.." && pwd)/dist"

mkdir -p "$SRC" "$ND" "$MB" "$DIST/data" "$DIST/fonts" "$DIST/icons"

# ---------------------------------------------------------------- download
BASE=https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson
LAYERS=(
  ne_10m_admin_0_countries
  ne_10m_admin_0_boundary_lines_land
  ne_10m_admin_1_states_provinces
  ne_10m_admin_1_states_provinces_lines
  ne_10m_populated_places
  ne_10m_land
  ne_10m_lakes
  ne_50m_land
)
for n in "${LAYERS[@]}"; do
  if [ ! -s "$SRC/$n.geojson" ]; then
    echo "downloading $n"
    curl -fsSL --retry 3 -o "$SRC/$n.geojson" "$BASE/$n.geojson"
  fi
done

# Natural Earth ships a couple of fonts' worth of accented Latin; Noto covers it.
for f in Regular Bold; do
  if [ ! -s "$HERE/fonts-src/NotoSans-$f.ttf" ]; then
    mkdir -p "$HERE/fonts-src"
    curl -fsSL --retry 3 -o "$HERE/fonts-src/NotoSans-$f.ttf" \
      "https://raw.githubusercontent.com/googlefonts/noto-fonts/main/hinted/ttf/NotoSans/NotoSans-$f.ttf"
  fi
done

# ---------------------------------------------------------------- slim down
python3 "$HERE/prep.py"

# ---------------------------------------------------------------- tile
# Polygons and lines are simplified per layer; point layers carry a
# per-feature minzoom from prep.py, so they use -r1 (drop nothing).
q="--quiet -f"
tippecanoe $q -o "$MB/land.mbtiles"           -l land           -Z0 -z7 --simplification=4 --coalesce-densest-as-needed "$ND/land.geojsonl"
tippecanoe $q -o "$MB/lakes.mbtiles"          -l lakes          -Z2 -z7 --simplification=4 --coalesce-densest-as-needed "$ND/lakes.geojsonl"
tippecanoe $q -o "$MB/countries.mbtiles"      -l countries      -Z0 -z7 --simplification=8 --coalesce-densest-as-needed "$ND/countries.geojsonl"
tippecanoe $q -o "$MB/country_lines.mbtiles"  -l country_lines  -Z0 -z7 --simplification=3 "$ND/country_lines.geojsonl"
tippecanoe $q -o "$MB/provinces.mbtiles"      -l provinces      -Z2 -z7 --simplification=8 --coalesce-densest-as-needed "$ND/provinces.geojsonl"
tippecanoe $q -o "$MB/province_lines.mbtiles" -l province_lines -Z2 -z7 --simplification=4 "$ND/province_lines.geojsonl"
tippecanoe $q -o "$MB/country_pts.mbtiles"    -l country_pts    -Z0 -z7 -r1 "$ND/country_pts.geojsonl"
tippecanoe $q -o "$MB/province_pts.mbtiles"   -l province_pts   -Z2 -z7 -r1 "$ND/province_pts.geojsonl"
tippecanoe $q -o "$MB/cities.mbtiles"         -l cities         -Z0 -z7 -r1 "$ND/cities.geojsonl"

tile-join --quiet -f -pk -o "$DIST/data/world.pmtiles" \
  "$MB/land.mbtiles" "$MB/lakes.mbtiles" "$MB/countries.mbtiles" \
  "$MB/country_lines.mbtiles" "$MB/provinces.mbtiles" "$MB/province_lines.mbtiles" \
  "$MB/country_pts.mbtiles" "$MB/province_pts.mbtiles" "$MB/cities.mbtiles" \
  2>&1 | grep -v 'mismatched maxzooms' || true

# ---------------------------------------------------------------- fonts + icons
python3 "$HERE/make_glyphs.py"
python3 "$HERE/make_basemap.py"
python3 "$HERE/make_quiz.py"        # quiz pools -> dist/data/quiz.json (needs shapely)
python3 "$HERE/make_icons.py"

echo
echo "world.pmtiles: $(du -h "$DIST/data/world.pmtiles" | cut -f1)"
echo "(Cloudflare Pages rejects any single file over 25 MiB — keep an eye on this.)"
