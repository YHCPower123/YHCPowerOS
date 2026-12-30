from __future__ import annotations

import re
from datetime import datetime, timezone
from typing import Any
from zoneinfo import ZoneInfo

from .models import CatalogRuntimeError


CHINA_TIME = ZoneInfo("Asia/Shanghai")
MONTH_PATTERN = re.compile(r"^[0-9]{4}-(0[1-9]|1[0-2])$")


def _instant(value: str | None) -> datetime | None:
    if value is None:
        return None
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except (AttributeError, ValueError):
        return None
    return parsed.astimezone(timezone.utc) if parsed.tzinfo else None


def _month_bounds(month: str, time_zone: str = CHINA_TIME.key) -> tuple[datetime, datetime]:
    if not MONTH_PATTERN.fullmatch(month):
        raise CatalogRuntimeError("SCHEMA_INVALID", "simulationMonth must be YYYY-MM.", status_code=422)
    year, number = map(int, month.split("-"))
    if year < 1 or year > 9998:
        raise CatalogRuntimeError("SCHEMA_INVALID", "simulationMonth is outside the supported calendar.", status_code=422)
    local_time = ZoneInfo(time_zone)
    start = datetime(year, number, 1, tzinfo=local_time).astimezone(timezone.utc)
    next_year, next_number = (year + 1, 1) if number == 12 else (year, number + 1)
    end = datetime(next_year, next_number, 1, tzinfo=local_time).astimezone(timezone.utc)
    return start, end


def _scope_signature(record: dict[str, Any]) -> tuple[Any, ...]:
    release = record["release"]
    data = record["data"]
    if release.get("schemaVersion") == "2.0.0":
        applicability = tuple(
            tuple(sorted(data.get(key, [])))
            for key in ("applicableCities", "applicableUserCategories", "applicableUserTypes")
        )
    else:
        applicability = (data.get("userCategoryCode"), data.get("voltageLevelCode"))
    return release.get("scopeType"), release.get("ownerOemId"), release.get("schemaVersion"), applicability


def select_tou_for_month(
    records: list[dict[str, Any]],
    *,
    region_release_id: str,
    grid_area_release_id: str | None,
    simulation_month: str,
    time_zone: str = CHINA_TIME.key,
) -> dict[str, str]:
    month_start, next_month_start = _month_bounds(simulation_month, time_zone)
    matching: dict[tuple[Any, ...], list[tuple[datetime, datetime, dict[str, Any]]]] = {}
    for record in records:
        release, data = record["release"], record["data"]
        if release["status"] != "PUBLISHED":
            continue
        if data.get("regionReleaseId") != region_release_id or data.get("gridAreaReleaseId") != grid_area_release_id:
            continue
        valid_from = _instant(release.get("validFrom"))
        valid_to = _instant(release.get("validTo"))
        published_at = _instant(release.get("publishedAt"))
        if valid_from is None or published_at is None or valid_from > month_start:
            continue
        if release.get("validTo") is not None and (valid_to is None or valid_to < next_month_start):
            continue
        matching.setdefault(_scope_signature(record), []).append((valid_from, published_at, record))

    if not matching:
        raise CatalogRuntimeError("NO_EFFECTIVE_RELEASE", "No published TOU release covers the requested scope and full simulation month.", status_code=404)
    if len(matching) > 1:
        raise CatalogRuntimeError("AMBIGUOUS_EFFECTIVE_RELEASE", "Multiple TOU applicability scopes match; select an exact release.", status_code=409)
    selected = max(next(iter(matching.values())), key=lambda item: (item[0], item[1], item[2]["release"]["releaseId"]))[2]["release"]
    return {
        "releaseId": selected["releaseId"],
        "effectiveMonth": _instant(selected["validFrom"]).astimezone(ZoneInfo(time_zone)).strftime("%Y-%m"),
        "publishedAt": selected["publishedAt"],
    }
