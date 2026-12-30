from __future__ import annotations

from collections import defaultdict
from datetime import date
from typing import Any, Iterable


EXCLUDED_VERSION_IDS = frozenset({"SH-2023-S"})
TIER_CODES = {"尖峰": "SHARP", "高峰": "PEAK", "平段": "FLAT", "低谷": "VALLEY", "深谷": "DEEP_VALLEY"}
PROVINCE_LABELS = {
    "北京电网": "11", "天津电网": "12", "河北南网": "13", "山西省网": "14",
    "蒙西电网": "15", "辽宁省网": "21", "吉林省网": "22", "黑龙江省网": "23",
    "上海电网": "31", "江苏省网": "32", "浙江省网": "33", "安徽省网": "34",
    "福建省网": "35", "江西省网": "36", "山东省网": "37", "河南省网": "41",
    "湖北省网": "42", "湖南省网": "43", "广东省网（不含深圳）": "44",
    "广西电网": "45", "海南电网": "46", "重庆电网": "50", "四川省网": "51",
    "贵州电网": "52", "云南电网": "53", "西藏电网": "54", "陕西省网": "61",
    "甘肃省网": "62", "青海省网": "63", "宁夏电网": "64", "新疆电网": "65",
}
COMBINATION_LABELS = {
    "深圳电网": ("44", "PA_SHENZHEN", ("CN_C_4403",)),
    "冀北电网": ("13", "PA_JIBEI", ("CN_C_1302", "CN_C_1303", "CN_C_1307", "CN_C_1308", "CN_C_1310")),
    "蒙东电网": ("15", "PA_MENGDONG", ("CN_C_1507", "CN_C_1522", "CN_C_1505", "CN_C_1504")),
}


def resolve_area_label(label: str) -> tuple[str, str, tuple[str, ...]]:
    if label in COMBINATION_LABELS:
        return COMBINATION_LABELS[label]
    province_code = PROVINCE_LABELS.get(label)
    if province_code is None:
        raise ValueError(f"Unmapped approved actual price-area label: {label}")
    return province_code, f"PA_PROVINCE_{province_code}", ()


def _source_date(value: Any, *, optional: bool = False) -> str | None:
    if value is None and optional:
        return None
    if isinstance(value, date):
        return value.isoformat()
    if isinstance(value, str):
        return date.fromisoformat(value).isoformat()
    raise ValueError(f"Unsupported workbook date: {value!r}")


def _minute(value: Any) -> int:
    if not isinstance(value, str) or len(value) != 5 or value[2] != ":":
        raise ValueError(f"Unsupported workbook time: {value!r}")
    hour, minute = (int(part) for part in value.split(":"))
    if hour < 0 or hour > 24 or minute not in (0, 30) or (hour == 24 and minute != 0):
        raise ValueError(f"Unsupported workbook time: {value!r}")
    return hour * 60 + minute


def _user_types(text: str) -> list[str]:
    values = [name for name in ("单一制", "两部制") if name in text]
    return values or ["单一制", "两部制"]


def parse_approved_tou_rows(
    version_rows: Iterable[tuple[Any, ...]], interval_rows: Iterable[tuple[Any, ...]],
) -> list[dict[str, Any]]:
    versions: dict[str, dict[str, Any]] = {}
    selected_order: list[str] = []
    for row in version_rows:
        if not row or row[0] is None:
            continue
        version_id = str(row[0]).strip()
        if version_id in versions:
            raise ValueError(f"Duplicate version identity: {version_id}")
        if version_id in EXCLUDED_VERSION_IDS:
            continue
        source_from = _source_date(row[4])
        source_to = _source_date(row[5], optional=True)
        effective_from = "2023-11-01" if version_id == "QH-2023-A" else source_from
        effective_to = "2023-10-31" if version_id == "QH-2023-FILL" else source_to
        applicability = str(row[2])
        versions[version_id] = {
            "versionId": version_id,
            "priceAreaLabel": str(row[1]),
            "applicabilitySource": applicability,
            "policyReference": None if row[3] is None else str(row[3]),
            "ordinaryDateNotes": None if len(row) <= 6 or row[6] is None else str(row[6]),
            "specialDateRules": None if len(row) <= 7 or row[7] is None else str(row[7]),
            "policyArchive": None if len(row) <= 8 or row[8] is None else str(row[8]),
            "supplementaryMaterial": None if len(row) <= 9 or row[9] is None else str(row[9]),
            "sourceValidation": None if len(row) <= 10 or row[10] is None else str(row[10]),
            "sourceEffectiveFrom": source_from,
            "sourceEffectiveTo": source_to,
            "effectiveFrom": effective_from,
            "effectiveTo": effective_to,
            "applicableUserCategories": ["工商业用电"],
            "applicableUserTypes": _user_types(applicability),
            "periods": [],
        }
        selected_order.append(version_id)

    source_rows_by_version: dict[str, int] = defaultdict(int)
    for source_row_number, row in enumerate(interval_rows, start=2):
        if not row or row[0] is None:
            continue
        version_id = str(row[0]).strip()
        if version_id in EXCLUDED_VERSION_IDS:
            continue
        entry = versions.get(version_id)
        if entry is None:
            raise ValueError(f"Interval row {source_row_number} has no version metadata: {version_id}")
        if str(row[1]) != entry["priceAreaLabel"] or str(row[2]) != entry["applicabilitySource"]:
            raise ValueError(f"Interval row {source_row_number} changes area or applicability: {version_id}")
        if _source_date(row[3]) != entry["sourceEffectiveFrom"] or _source_date(row[4], optional=True) != entry["sourceEffectiveTo"]:
            raise ValueError(f"Interval row {source_row_number} changes source effective dates: {version_id}")
        month = int(row[5])
        start, end = _minute(row[6]), _minute(row[7])
        if not 1 <= month <= 12 or not 0 <= start < end <= 1440:
            raise ValueError(f"Interval row {source_row_number} cannot be represented: {version_id}")
        tier = TIER_CODES.get(str(row[8]))
        if tier is None:
            raise ValueError(f"Interval row {source_row_number} has an unsupported tier: {version_id}")
        source_rows_by_version[version_id] += 1
        entry["periods"].append({
            "month": month, "dayTypeCode": "ALL_DAYS", "startMinute": start,
            "endMinute": end, "tierCode": tier, "order": source_rows_by_version[version_id],
        })

    for version_id in selected_order:
        if not source_rows_by_version[version_id]:
            raise ValueError(f"Version has no interval rows: {version_id}")
    return [versions[version_id] for version_id in selected_order]
