"""Makes an upload for 总后台 → 新能源地图管理 → 导入数据 out of the public dataset of the Chinese grid (figshare 31569094, 2025 layers).

    python package_dataset.py <folder with the shapefiles> <output folder>

Needs `pip install pyshp`. The dataset itself and what comes out are data: they never go into the repository. Nuclear plants,
plant and transformer sizes, and everything finer than a thousandth of a degree are left out here already.
"""
from __future__ import annotations

from collections import Counter
import gzip
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "services/platform-api/src"))
from yhcpower_platform.energy_map import regions  # noqa: E402
from yhcpower_platform.energy_map.cut import simplify  # noqa: E402
from yhcpower_platform.energy_map.intake import PACKAGE  # noqa: E402
from yhcpower_platform.energy_map.models import FORBIDDEN  # noqa: E402

SOURCE = "中国电力基础设施公开数据集 2025（figshare 31569094）"
KINDS = {"coal": "COAL", "oil/gas": "GAS", "hydropower": "HYDRO", "wind": "WIND", "solar": "SOLAR", "bioenergy": "BIOMASS"}
PROVINCES = dict(zip("Inner Mongolia|Xinjiang|Shanxi|Shandong|Hebei|Shaanxi|Gansu|Guangdong|Jiangsu|Henan|Ningxia|Hubei|Yunnan|Guizhou|Anhui|Sichuan|Guangxi|Hunan|Liaoning|Heilongjiang|Qinghai|Jilin|Jiangxi|Zhejiang|Chongqing|Hainan|Tianjin|Fujian|Beijing|Tibet|Shanghai|Hong Kong|Macau|Taiwan".split("|"),
                    "15 65 14 37 13 61 62 44 32 41 64 42 53 52 34 51 45 43 21 23 63 22 36 33 50 46 12 35 11 54 31 81 82 71".split()))
left_out = Counter()


def whole(value) -> int:
    return round(float(value) * 1000)


def region_of(city: str, county: str) -> str:
    """Some cities stand directly below their province, and the dataset names them as a city."""
    code = regions.find(city or "")
    return (regions.find(county or "", code) or code) if code else regions.find(county or "")


def year(value) -> int | None:
    text = str(value or "").strip()[:4]
    return int(text) if text.isdigit() and 1880 <= int(text) <= 2100 else None


def main(folder: Path, out: Path) -> None:
    import shapefile
    read = lambda name: shapefile.Reader(str(folder / name), encoding="utf-8")
    records, stations = [], {}
    for row in read("substation_2025").iterRecords():
        s = row.as_dict()
        if s["adcountry"] != "中国":
            left_out["国外的变电站"] += 1
            continue
        region, name = region_of(s["adcity"], s["addistrict"]), (s["名称"] or "").strip()[:80]
        kv = max(int(float(s[f"voltage_{i}"] or 0)) for i in range(1, 5)) // 1000
        if not region:
            left_out[f"找不到地区的变电站：{s['adcity']}"] += 1
            continue
        if not kv or FORBIDDEN.search(name):
            left_out["没有电压或不能放的变电站"] += 1
            continue
        stations[s["ORIG_FID"]] = regions.path(region)[0]
        records.append({"content": "STATION", "kind": "STATION", "key": f"s{s['ORIG_FID']}", "name": name, "region": region,
                        "x": whole(s["fid_x"]), "y": whole(s["fid_y"]), "voltageKv": kv, "licence": "PUBLIC"})
    for row in read("power_transmission_2025").iterShapeRecords():
        a, shape = row.record.as_dict(), row.shape
        ends = [stations[i] for i in (a["from_id"], a["to_id"]) if i in stations]
        if not ends:
            left_out["两端都不在国内的线路"] += 1
            continue
        breaks = [*shape.parts, len(shape.points)]
        for part, (first, last) in enumerate(zip(breaks, breaks[1:])):
            points = [value for x, y in shape.points[first:last] for value in (whole(x), whole(y))]
            points = simplify(points, 1) if len(points) >= 4 else points
            if len({*zip(points[::2], points[1::2])}) < 2:
                continue
            records.append({"content": "LINE", "kind": "LINE", "key": f"l{row.record.oid}" + (f"-{part}" if part else ""), "region": ends[0],
                            "alsoIn": sorted({*ends} - {ends[0]}), "shape": points, "voltageKv": int(float(a["voltage"])) // 1000, "licence": "OPEN_LINES"})
    for row in read("power_plant_2025").iterRecords():
        p = row.as_dict()
        name, province = (p["Plant____1"] or p["Plant___Pr"] or "").strip()[:80], PROVINCES.get(p["Subnationa"])
        if p["Type"] == "nuclear" or FORBIDDEN.search(name):
            left_out["核电（地图上不能放）"] += 1
            continue
        if p["Type"] not in KINDS or not province:
            left_out[f"找不到省份的电厂：{p['Subnationa']}"] += 1
            continue
        region = regions.find((p["Major_area"] or "").strip(), province + "0000") or province + "0000"
        records.append({"content": "PLANT", "kind": KINDS[p["Type"]], "key": f"p{row.oid}", "name": name, "region": region,
                        "x": whole(p["Longitude"]), "y": whole(p["Latitude"]), "startYear": year(p["Start_year"]), "licence": "PUBLIC"})
    out.mkdir(parents=True, exist_ok=True)
    data = json.dumps({"format": PACKAGE, "source": SOURCE, "sourceDate": "2025-04-30", "records": records}, ensure_ascii=False, separators=(",", ":")).encode()
    target = out / "新能源地图-公开数据-2025.json.gz"
    target.write_bytes(gzip.compress(data, 9, mtime=0))
    print(dict(Counter(record["content"] for record in records)), f"{target.stat().st_size / 1e6:.1f} MB，展开 {len(data) / 1e6:.1f} MB")
    print("没有放进去：", dict(left_out))


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]))
