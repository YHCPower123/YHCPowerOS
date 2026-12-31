"""The files users load, cut by province and by how much somebody may see. Pure functions: rows in, files out."""
from __future__ import annotations

from collections import Counter, defaultdict
import gzip
import hashlib
import json

from . import regions
from .models import NUCLEAR

COARSE = 10     # The national picture drops corners smaller than about a kilometre.


def simplify(shape: list[int], tolerance: float) -> list[int]:
    """Douglas-Peucker on x, y, x, y, …"""
    points = list(zip(shape[::2], shape[1::2]))
    keep, stack = {0, len(points) - 1}, [(0, len(points) - 1)]
    while stack:
        first, last = stack.pop()
        (ax, ay), (bx, by) = points[first], points[last]
        dx, dy = bx - ax, by - ay
        length, far, at = dx * dx + dy * dy, tolerance * tolerance, None
        for index in range(first + 1, last):
            px, py = points[index][0] - ax, points[index][1] - ay
            share = min(1, max(0, (px * dx + py * dy) / length)) if length else 0
            distance = (px - share * dx) ** 2 + (py - share * dy) ** 2
            if distance > far:
                far, at = distance, index
        if at is not None:
            keep.add(at)
            stack += [(first, at), (at, last)]
    return [value for index in sorted(keep) for value in points[index]]


def steps(shape: list[int]) -> list[int]:
    """The first point, then only how far it is to the next: much smaller when compressed."""
    result, px, py = [], 0, 0
    for x, y in zip(shape[::2], shape[1::2]):
        if result and x == px and y == py:
            continue
        result += [x - px, y - py]
        px, py = x, y
    return result


def pack(value) -> tuple[str, bytes]:
    raw = json.dumps(value, ensure_ascii=False, separators=(",", ":"), sort_keys=True).encode()
    return hashlib.sha256(raw).hexdigest()[:32], gzip.compress(raw, 9, mtime=0)


def cut(items, figures, settings: dict, companies=()) -> dict[str, dict]:
    """`items` as the repository lists them, only what is shown. Returns name -> content."""
    backbone_kv = settings["backboneKv"]
    totals = defaultdict(lambda: {"lines": Counter(), "stations": Counter(), "kinds": Counter(), "figures": {}})
    lines, places, provincial = defaultdict(list), defaultdict(list), defaultdict(dict)
    backbone = {"lines": [], "stations": []}
    for item in items:
        province = item["province"]
        if item["content"] == "LINE":
            shape = list(item["shape"])
            totals[province]["lines"][str(item["voltage_kv"])] += 1
            row = [item["item_no"], item["voltage_kv"], *steps(shape)]
            if len(row) >= 6:
                for part in {province, *item["also_in"]}:
                    lines[part].append(row)
            if item["voltage_kv"] >= backbone_kv and len(coarse := steps(simplify(shape, COARSE))) >= 4:
                backbone["lines"].append([item["voltage_kv"], *coarse])
            continue
        if item["content"] == "STATION":
            totals[province]["stations"][str(item["voltage_kv"])] += 1
            if item["voltage_kv"] >= backbone_kv:
                backbone["stations"].append([item["x"], item["y"], item["voltage_kv"]])
        else:
            totals[province]["kinds"][item["kind"]] += 1
        places[province].append([item["item_no"], item["x"], item["y"], item["kind"], item["voltage_kv"] or 0, item["name"],
                                 item["county"] or item["city"], 1 if item["exact"] else 0])
    for row in figures:
        province = regions.path(row["region"])[0]
        if row["figure"] in NUCLEAR and row["region"] != province and not settings.get("localNuclear", True):
            continue
        value = [float(row["value"]), row["as_of"].isoformat(), row["source"]]
        (totals[province]["figures"] if row["region"] == province else provincial[province].setdefault(row["region"], {}))[row["figure"]] = value
    listed = []
    for row in companies:
        totals[regions.path(row["region"])[0]]["kinds"]["COMPANY"] += 1
        listed.append([row["full_name"], row["category"], row["products"], row["region"], list(row["serves"]), row["website"], row["phone"], row["source"]])
    files = {"totals": {"provinces": {code: {key: dict(value) for key, value in row.items()} for code, row in totals.items()}},
             "backbone": backbone}
    if listed:
        files["companies"] = {"companies": listed}
    for code in {*lines, *places, *provincial}:
        # Line shapes stand apart: they are handed on under the licence of OpenStreetMap, the rest is not.
        files[f"lines-{code}"] = {"lines": lines[code]}
        files[f"places-{code}"] = {"places": places[code], "figures": provincial[code]}
    return files
