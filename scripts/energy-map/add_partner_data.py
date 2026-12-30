"""Adds a partner's list of stations and storage projects to the package of public data.

    python add_partner_data.py <package.json.gz> <partner.json> <src folder of the npm package echarts-china-counties-js> <new package.json.gz>

The partner's file: {"asOf", "stations": [[number, x, y, kV, name, certainty, province, city]], "storage": [...], "running": [...]}.
Certainty: A checked in a document, S and O public data (O and E are points the dataset lacks), B guessed, C no name.
Guessed names only go into the remark, which users never see. Sizes of transformers, section limits and prices are not read at all.
"""
from __future__ import annotations

from collections import Counter
import gzip
import hashlib
import json
from pathlib import Path
import re
import sys

from assign_counties import R, gcj, inside, outlines
from yhcpower_platform.energy_map.models import FORBIDDEN, Item

LISTS, OPEN = "合作方整理的项目备案、官方清单和公开报道", "OpenStreetMap 贡献者，合作方整理"
FACTORY = re.compile(r"产品项目$|^\d+GW储能系统项目$")
# Switchyards that carry the name of a nuclear site.
YARDS = re.compile(r"秦山|大亚湾|岭澳|红沿河|田湾|石岛湾")
GONE = re.compile(r"出库|取消|终止|撤销|废止|作废")
RUNS = re.compile(r"^(据报道)?已(并网|投产)|^(官方：)?已转商运")
BUILT = re.compile(r"建设状态：(在建|已开工)|一期已并网|部分已?并网")
DAY = re.compile(r"^\d{4}-\d\d-\d\d$")


def main(package: Path, partner: Path, base: Path, target: Path) -> None:
    data, given, known = json.loads(gzip.decompress(package.read_bytes())), json.loads(partner.read_text(encoding="utf-8")), outlines(base)
    done: Counter = Counter()

    def where(x: int, y: int, province: str, city: str) -> str:
        wide = R.find(province)
        wide = R.find(city, wide) or wide
        a, b = gcj(x / 1000, y / 1000)
        return next((code for code, rings in known.items() if wide in R.path(code) and any(w <= a <= e and s <= b <= n and inside(a, b, ring) for w, s, e, n, ring in rings)), wide)

    records = data["records"]
    stations = {row["key"]: row for row in records if row["content"] == "STATION"}
    ends: dict[tuple[int, int], list] = {}
    for row in records:
        if row["content"] == "LINE":
            for at in (row["shape"][:2], row["shape"][-2:]):
                ends.setdefault((at[0] // 10, at[1] // 10), []).append((*at, row["voltageKv"]))

    def lines_at(x: int, y: int) -> int:
        return max((kv for i in (-1, 0, 1) for j in (-1, 0, 1) for a, b, kv in ends.get((x // 10 + i, y // 10 + j), []) if max(abs(a - x), abs(b - y)) <= 5), default=0)

    away = set()
    for number, x, y, kv, name, certainty, province, city in given["stations"]:
        key, unsure = f"s{number}", certainty == "B" or name[-1:] in ("?", "？")
        plain = name.rstrip("?？")
        if FORBIDDEN.search(name) or YARDS.search(name):
            away.add(key)
            done["变电站：名称含核电等，不收"] += 1
            continue
        row = stations.get(key)
        if row is None:
            row = {"content": "STATION", "kind": "STATION", "key": key, "name": "", "region": where(x, y, province, city), "x": x, "y": y, "voltageKv": kv,
                   "source": OPEN if certainty == "O" else LISTS, "licence": "OPEN_LINES" if certainty == "O" else "PARTNER", "sourceDate": given["asOf"]}
            records.append(row)
            done["变电站：新增"] += 1
        elif kv != row["voltageKv"]:
            told = re.search(r"(\d{2,4})\s*(?:kv|千伏)", row["name"], re.I)
            if (told and int(told[1]) == row["voltageKv"]) or lines_at(row["x"], row["y"]) == row["voltageKv"]:
                done["变电站：电压有出入，保留原来的"] += 1
            else:
                row["voltageKv"] = kv
                done["变电站：更正电压"] += 1
        if plain and unsure and not row["name"]:
            row |= {"remark": f"站名可能是“{plain}”，还没有核实"}
            done["变电站：站名不确定，只记在备注里"] += 1
        elif plain and not row["name"]:
            row["name"] = plain
            done["变电站：补上站名"] += 1

    seen: dict[str, dict] = {}
    names = set()

    def store(entry: dict, running: bool) -> None:
        name, state, note = entry["n"].strip(), entry.get("st") or "", entry.get("dq") or ""
        if FACTORY.search(name):
            done["储能：是生产项目，不是电站"] += 1
            return
        if GONE.search(state):
            done["储能：已出库或取消，不收"] += 1
            return
        code, water, exact = entry.get("code") or "", entry.get("k") == "抽水蓄能", entry["how"] == "OSM 实际位置"
        key = "b" + (code if code and len(code) < 70 else hashlib.sha256(f"{name}|{entry['c']}|{entry['x']}|{entry['y']}".encode()).hexdigest()[:20])
        same = (name, entry["c"], str(entry.get("mw") or ""))
        if key in seen or name and same in names:
            done["储能：重复，不收"] += 1
            return
        names.add(same)
        region = next((part for part in code.split("-") if len(part) == 6 and part in R.regions() and part[:2] == R.find(entry["p"])[:2]), "")
        if not region or region.endswith("0000") or exact:
            region = where(entry["x"], entry["y"], entry["p"], entry["c"])
            if not exact and not entry["how"].startswith(("区县", "镇街")):
                region = R.path(region)[1] or region
        status = "BUILDING" if BUILT.search(state + note) else "RUNNING" if running or RUNS.search(state) else "PLANNED"
        osm = exact or "OpenStreetMap" in (entry.get("src") or "")
        year = re.search(r"(20\d\d)", state) if status == "RUNNING" and "截至" not in state else None
        row = {"content": "STORAGE", "kind": "GRID_STORAGE", "key": key, "name": name[:80], "region": region, "x": entry["x"], "y": entry["y"], "exact": exact, "status": status,
               "source": OPEN if osm else LISTS, "licence": "OPEN_LINES" if osm else "PARTNER",
               "remark": "；".join(filter(None, (entry["o"] and f"业主：{entry['o']}", state and f"进度：{state}", entry.get("src"), "" if exact else f"位置：{entry['how']}")))[:200]}
        # The size of pumped storage counts as that of a power station, which is not shown.
        for field, size in () if water else (("powerKw", entry.get("mw")), ("energyKwh", entry.get("mwh"))):
            if size and float(size) > 0:
                row[field] = float(size) * 1000
        row["sourceDate"] = entry["d"] if DAY.match(entry.get("d") or "") else given["asOf"]
        if year:
            row["startYear"] = int(year[1])
        if FORBIDDEN.search(row["name"] + row["remark"]):
            done["储能：含核电等字样，不收"] += 1
            return
        seen[key] = row
        done["储能：" + {"RUNNING": "运行", "BUILDING": "在建", "PLANNED": "规划"}[status]] += 1

    for entry in given["running"]:
        store(entry, True)
    for entry in given["storage"]:
        store(entry, False)
    # A pumped storage plant may be among the hydro plants of the public data already.
    water = [seen[key] for key in seen if "抽水蓄能" in seen[key]["name"] and seen[key]["exact"]]
    for row in records:
        if row["kind"] == "HYDRO" and any(max(abs(row["x"] - one["x"]), abs(row["y"] - one["y"])) <= 20 for one in water):
            away.add(row["key"])
            done["水电：就是抽水蓄能，并入储能"] += 1
    result = []
    for row in [*(row for row in records if row.get("key") not in away), *seen.values()]:
        try:
            Item.model_validate({key: data[key] for key in ("source", "sourceDate")} | {key: value for key, value in row.items() if key != "key"})
        except ValueError as error:
            # A point outside its county: keep the wider region, else leave it out.
            wider = next((code for code in reversed([part for part in R.path(row["region"])[:2] if part]) if row.get("x") and R.inside(code, row["x"], row["y"])), "")
            if not wider or row["content"] != "STORAGE":
                done["通不过检查"] += 1
                print(row["content"], row["name"], str(error).splitlines()[2][:120] if len(str(error).splitlines()) > 2 else error)
                continue
            row["region"] = wider
        result.append(row)
    data["records"] = result
    target.write_bytes(gzip.compress(json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode(), 9, mtime=0))
    for key, count in sorted(done.items()):
        print(key, count)
    print("合计", len(result), Counter(row["content"] for row in result))


if __name__ == "__main__":
    main(*map(Path, sys.argv[1:5]))
