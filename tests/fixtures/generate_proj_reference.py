"""Generates proj-reference.json: reference coordinates computed with PROJ (via pyproj).

Usage: pip install pyproj && python tests/fixtures/generate_proj_reference.py
"""

import json
from pathlib import Path

from pyproj import Geod, Transformer

POINTS = [
    ("Kiryat Shmona", 33.2775, 35.5794),
    ("Haifa", 32.7940, 34.9896),
    ("Tel Aviv", 32.0853, 34.7818),
    ("Ein Rashash", 32.0409754, 35.3724705),
    ("Jerusalem", 31.7683, 35.2137),
    ("Beersheba", 31.2518, 34.7913),
    ("Gaza coast", 31.5300, 34.4700),
    ("Golan east", 33.0000, 35.9000),
    ("Eilat", 29.5577, 34.9519),
]

utm = Transformer.from_crs(4326, 32636, always_xy=True)
itm = Transformer.from_crs(4326, 2039, always_xy=True)
geod = Geod(ellps="WGS84")

points = []
for name, lat, lon in POINTS:
    e, n = utm.transform(lon, lat)
    ie, i_n = itm.transform(lon, lat)
    points.append({"name": name, "lat": lat, "lon": lon, "utm36": [round(e, 4), round(n, 4)], "itm": [round(ie, 4), round(i_n, 4)]})

pairs = []
for i in range(len(POINTS) - 1):
    (_, lat1, lon1), (_, lat2, lon2) = POINTS[i], POINTS[i + 1]
    az, _, dist = geod.inv(lon1, lat1, lon2, lat2)
    pairs.append({"from": i, "to": i + 1, "distance": round(dist, 4), "bearing": round(az % 360, 7)})

out = {"generator": "pyproj, EPSG:4326 -> EPSG:32636 / EPSG:2039 (default operation), Geod WGS84", "points": points, "pairs": pairs}
Path(__file__).with_name("proj-reference.json").write_text(json.dumps(out, indent=2, ensure_ascii=False) + "\n")
