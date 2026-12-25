from __future__ import annotations

from copy import deepcopy
import re
from typing import Any


_MAPPING_STATUS = "USER_CONFIRMED_REVIEW_ASSOCIATION"


def _group(
    code: str,
    name: str,
    aliases: list[str],
    province_code: str,
    city_codes: list[str],
    city_names: list[str],
) -> dict[str, Any]:
    return {
        "groupCode": code,
        "displayName": name,
        "aliases": aliases,
        "provinceCode": province_code,
        "provinceRegionCode": f"CN_P_{province_code}",
        "cityRegionCodes": city_codes,
        "cityNames": city_names,
        "mappingStatus": _MAPPING_STATUS,
    }


# Review UI association only. It neither publishes catalog data nor authorizes calculation.
_REGION_GROUPS = [
    _group("CN_RG_44_PRD5", "珠三角五市", ["广东珠三角五市"], "44",
           ["CN_C_4401", "CN_C_4404", "CN_C_4406", "CN_C_4420", "CN_C_4419"],
           ["广州市", "珠海市", "佛山市", "中山市", "东莞市"]),
    _group("CN_RG_44_EAST_WEST", "东西两翼地区", ["广东东西两翼地区"], "44",
           ["CN_C_4405", "CN_C_4451", "CN_C_4452", "CN_C_4415", "CN_C_4417", "CN_C_4408", "CN_C_4409", "CN_C_4412", "CN_C_4407"],
           ["汕头市", "潮州市", "揭阳市", "汕尾市", "阳江市", "湛江市", "茂名市", "肇庆市", "江门市"]),
    _group("CN_RG_44_NORTH", "粤北地区", ["粤北山区", "广东粤北地区", "广东粤北山区"], "44",
           ["CN_C_4453", "CN_C_4416", "CN_C_4414", "CN_C_4402", "CN_C_4418"],
           ["云浮市", "河源市", "梅州市", "韶关市", "清远市"]),
    _group("CN_RG_13_JIBEI", "冀北地区", ["冀北电网"], "13",
           ["CN_C_1302", "CN_C_1303", "CN_C_1307", "CN_C_1308", "CN_C_1310"],
           ["唐山市", "秦皇岛市", "张家口市", "承德市", "廊坊市"]),
    _group("CN_RG_13_SOUTH", "河北南部", ["河北电网", "河北南网"], "13",
           ["CN_C_1301", "CN_C_1304", "CN_C_1305", "CN_C_1306", "CN_C_1309", "CN_C_1311"],
           ["石家庄市", "邯郸市", "邢台市", "保定市", "沧州市", "衡水市"]),
    _group("CN_RG_15_EAST", "蒙东地区", ["蒙东电网"], "15",
           ["CN_C_1507", "CN_C_1522", "CN_C_1505", "CN_C_1504"],
           ["呼伦贝尔市", "兴安盟", "通辽市", "赤峰市"]),
    _group("CN_RG_15_WEST", "蒙西地区", ["蒙西电网"], "15",
           ["CN_C_1501", "CN_C_1502", "CN_C_1525", "CN_C_1509", "CN_C_1506", "CN_C_1508", "CN_C_1503", "CN_C_1529"],
           ["呼和浩特市", "包头市", "锡林郭勒盟", "乌兰察布市", "鄂尔多斯市", "巴彦淖尔市", "乌海市", "阿拉善盟"]),
]


def list_review_region_groups(
    province_code: str | None = None,
    catalog_records: list[dict[str, Any]] | None = None,
) -> list[dict[str, Any]]:
    groups = {item["groupCode"]: deepcopy(item) for item in _REGION_GROUPS}
    published = [item for item in catalog_records or [] if item.get("release", {}).get("status") == "PUBLISHED"]
    regions = {
        item["release"]["releaseId"]: item
        for item in published
        if item["release"].get("categoryCode") == "ADMIN_REGION"
    }
    grids: dict[str, dict[str, Any]] = {}
    for item in published:
        if item["release"].get("categoryCode") != "GRID_AREA":
            continue
        code = str(item.get("data", {}).get("gridAreaCode", ""))
        if not code.startswith("CN_RG_"):
            continue
        current = grids.get(code)
        if current is None or int(item["release"].get("version", 0)) > int(current["release"].get("version", 0)):
            grids[code] = item
    bindings = [item for item in published if item["release"].get("categoryCode") == "REGION_GRID_BINDING"]
    for code, grid in grids.items():
        match = re.match(r"^CN_RG_(\d{2})_", code)
        if match is None:
            continue
        owner_province = match.group(1)
        linked = []
        for binding in bindings:
            if binding.get("data", {}).get("gridAreaReleaseId") != grid["release"]["releaseId"]:
                continue
            region = regions.get(str(binding.get("data", {}).get("regionReleaseId", "")))
            if region is not None and region.get("data", {}).get("level") == "CITY":
                linked.append(region)
        linked.sort(key=lambda item: str(item["data"].get("regionCode", "")))
        aliases = list(groups.get(code, {}).get("aliases", []))
        groups[code] = _group(
            code,
            str(grid["data"].get("displayName", code)),
            aliases,
            owner_province,
            [str(item["data"].get("regionCode", "")) for item in linked],
            [str(item["data"].get("displayName", "")) for item in linked],
        )
    return [item for item in groups.values() if province_code is None or item["provinceCode"] == province_code]
