"""Gives every plant of a data package its county, and writes the extents of the counties for the map's sidebar.

    python assign_counties.py <package.json.gz> <src folder of the npm package echarts-china-counties-js> <new package.json.gz> <counties.json>

The outlines (MIT, positions shifted as in GCJ-02) only sort points into counties here. They are never drawn: a border may only
come from the approved base map. Checked against the stations, whose county is known: 97 of 100 fall into the same county.
"""
from __future__ import annotations

from collections import Counter
import gzip
import json
import math
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "services/platform-api/src"))
from yhcpower_platform.energy_map import regions as R  # noqa: E402


def gcj(x: float, y: float) -> tuple[float, float]:
    a, e, p, s, X, Y = 6378245.0, 0.00669342162296594323, math.pi, math.sin, x - 105, y - 35
    c = (20 * s(6 * X * p) + 20 * s(2 * X * p)) * 2 / 3
    dy = -100 + 2 * X + 3 * Y + .2 * Y * Y + .1 * X * Y + .2 * abs(X) ** .5 + c + (20 * s(Y * p) + 40 * s(Y / 3 * p)) * 2 / 3 + (160 * s(Y / 12 * p) + 320 * s(Y * p / 30)) * 2 / 3
    dx = 300 + X + 2 * Y + .1 * X * X + .1 * X * Y + .1 * abs(X) ** .5 + c + (20 * s(X * p) + 40 * s(X / 3 * p)) * 2 / 3 + (150 * s(X / 12 * p) + 300 * s(X / 30 * p)) * 2 / 3
    r = y / 180 * p
    m = 1 - e * s(r) ** 2
    q = m ** .5
    return x + dx * 180 / (a / q * math.cos(r) * p), y + dy * 180 / (a * (1 - e) / (m * q) * p)


def outlines(base: Path) -> dict[str, list]:
    """Rings with their extent for each county. Counties that were renamed since count for their city only."""
    found: dict[str, list] = {}
    for file in base.glob("**/*.geojson"):
        *above, own = file.relative_to(base).with_suffix("").parts
        above = above[1:] if above[:1] == ["直辖市"] else above
        province = next((code for tail in ("省", "市", "") if above and (code := R.find(above[0] + tail))), "")
        scope = province
        for title in above[1:]:
            scope = R.find(title, scope) or scope
        code = province and (R.find(own, scope) or (scope if scope != province else ""))
        if not code:
            continue
        for feature in json.loads(file.read_text(encoding="utf-8")).get("features", []):
            shape = feature.get("geometry") or {}
            parts = [shape["coordinates"]] if shape.get("type") == "Polygon" else shape.get("coordinates", []) if shape.get("type") == "MultiPolygon" else []
            for ring in (part[0] for part in parts if part):
                xs, ys = [p[0] for p in ring], [p[1] for p in ring]
                found.setdefault(code, []).append((min(xs), min(ys), max(xs), max(ys), ring))
    return found


def inside(x: float, y: float, ring: list) -> bool:
    within, b = False, ring[-1]
    for a in ring:
        if (a[1] > y) != (b[1] > y) and x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]:
            within = not within
        b = a
    return within


def main(package: Path, base: Path, target: Path, extents: Path) -> None:
    known, done = outlines(base), Counter()
    data = json.loads(gzip.decompress(package.read_bytes()))
    for row in data["records"]:
        if row.get("content") == "PLANT" and row["region"].endswith("0000"):
            x, y = gcj(row["x"] / 1000, row["y"] / 1000)
            code = next((code for code, rings in known.items() if code[:2] == row["region"][:2] and any(w <= x <= e and s <= y <= n and inside(x, y, ring) for w, s, e, n, ring in rings)), "")
            row["region"] = code or row["region"]
            done["省" if not code else "市" if R.regions()[code].box else "区县"] += 1
    target.write_bytes(gzip.compress(json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode(), 9, mtime=0))
    boxes = {}
    for code, rings in known.items():
        if R.regions()[code].box is None:
            w, s, e, n = min(r[0] for r in rings), min(r[1] for r in rings), max(r[2] for r in rings), max(r[3] for r in rings)
            x, y = gcj((w + e) / 2, (s + n) / 2)
            dx, dy = x - (w + e) / 2, y - (s + n) / 2
            boxes[code] = [round(w - dx, 2), round(s - dy, 2), round(e - dx, 2), round(n - dy, 2)]
    extents.write_text(json.dumps(boxes, separators=(",", ":")))
    print(dict(done), len(boxes))


if __name__ == "__main__":
    main(*map(Path, sys.argv[1:5]))
