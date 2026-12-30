"""Provinces, cities and counties with their codes: the same list as the map itself uses (packages/ui-components/src/map)."""
from __future__ import annotations

from dataclasses import dataclass
from functools import cache
import json
from pathlib import Path
import re

SHORT = re.compile(r"(特别行政区|维吾尔自治区|壮族自治区|回族自治区|自治区|自治州|自治县|自治旗|地区|新区|省|市|盟|区|县|旗)$")


@dataclass(frozen=True)
class Region:
    code: str
    name: str
    parent: str = ""
    center: tuple[float, float] | None = None
    box: tuple[float, float, float, float] | None = None   # west, south, east, north


@cache
def regions() -> dict[str, Region]:
    found: dict[str, Region] = {}

    def add(code, name, parent, place=None):
        found[str(code)] = Region(str(code), name, parent, tuple(place[:2]) if place else None, tuple(place[2:]) if place else None)
    for code, name, place, cities, counties in json.loads(Path(__file__).with_name("regions.json").read_text(encoding="utf-8")):
        add(code, name, "", place)
        for county, title in counties:
            add(county, title, str(code))
        for city, title, where, below in cities:
            add(city, title, str(code), where)
            for county, name_ in below:
                add(county, name_, str(city))
    return found


def path(code: str) -> tuple[str, str, str]:
    """Province, city and county of a code; '' for what it does not have. Unknown codes have none at all."""
    region = regions().get(code)
    if region is None:
        return "", "", ""
    above = []
    while region is not None:
        above.insert(0, region.code)
        region = regions().get(region.parent)
    province, rest = above[0], above[1:]
    city = next((item for item in rest if regions()[item].center), "")
    return province, city, next((item for item in rest if not regions()[item].center), "")


def name(code: str) -> str:
    return regions()[code].name if code in regions() else ""


def full_name(code: str) -> str:
    return "".join(name(part) for part in path(code) if part)


@cache
def _by_name() -> dict[tuple[str, str], tuple[str, ...]]:
    index: dict[tuple[str, str], list[str]] = {}
    for region in regions().values():
        for parent in {"", *(part for part in path(region.code) if part and part != region.code)}:
            for title in {region.name, SHORT.sub("", region.name)}:
                if len(title) >= 2:
                    index.setdefault((parent, title), []).append(region.code)
    return {key: tuple(codes) for key, codes in index.items()}


def find(title: str, inside: str = "") -> str:
    """The code of a name or a code inside another region; '' when nothing or more than one fits."""
    title = title.strip()
    if title in regions():
        return title if not inside or inside in path(title) else ""
    for wanted in (title, SHORT.sub("", title)):
        codes = _by_name().get((inside, wanted), ())
        # A prefecture and a county of the same name: the larger one was meant.
        largest = [code for code in codes if code.endswith("00")] or codes
        if len(largest) == 1:
            return largest[0]
    return ""


def locate(province: str, city: str = "", county: str = "") -> str:
    """The smallest region these names give. ValueError says which of them is unknown."""
    code = find(province)
    if not code.endswith("0000"):
        raise ValueError(f"没有找到省份“{province}”" if province.strip() else "没有填写省份")
    for title, label in ((city, "城市"), (county, "区县")):
        # 北京, 上海 and so on have no city between the province and its districts.
        if title.strip() and SHORT.sub("", title.strip()) != SHORT.sub("", name(code)):
            found = find(title, code)
            if not found:
                raise ValueError(f"{name(code)}里没有找到{label}“{title.strip()}”")
            code = found
    return code


def inside(code: str, x: int, y: int, margin: float = .3) -> bool:
    """Whether a point can lie in the region: a check of the extent, with some room, not of the border."""
    region = regions().get(code)
    while region is not None and region.box is None:
        region = regions().get(region.parent)
    if region is None:
        return False
    west, south, east, north = region.box
    return west - margin <= x / 1000 <= east + margin and south - margin <= y / 1000 <= north + margin
