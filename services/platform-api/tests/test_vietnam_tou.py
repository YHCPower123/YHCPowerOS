from __future__ import annotations

import asyncio
from datetime import datetime, timezone

import pytest

from yhcpower_platform.catalog_runtime.models import CatalogRuntimeError
from yhcpower_platform.catalog_runtime.repository import InMemoryCatalogRepository
from yhcpower_platform.catalog_runtime.service import CatalogService
from yhcpower_platform.catalog_runtime.tou_selection import _month_bounds, select_tou_for_month


def _record(release_id: str, valid_from: str, valid_to: str | None) -> dict:
    return {
        "release": {
            "releaseId": release_id,
            "status": "PUBLISHED",
            "scopeType": "GLOBAL",
            "ownerOemId": None,
            "schemaVersion": "3.0.0",
            "validFrom": valid_from,
            "validTo": valid_to,
            "publishedAt": "2026-01-01T00:00:00Z",
        },
        "data": {
            "regionReleaseId": "hanoi",
            "gridAreaReleaseId": None,
            "userCategoryCode": None,
            "voltageLevelCode": None,
        },
    }


def test_hanoi_month_boundary_uses_local_midnight_without_changing_china_default() -> None:
    assert _month_bounds("2026-06", "Asia/Ho_Chi_Minh")[0] == datetime(2026, 5, 31, 17, tzinfo=timezone.utc)
    assert _month_bounds("2026-06")[0] == datetime(2026, 5, 31, 16, tzinfo=timezone.utc)


def test_hanoi_old_and_new_tou_select_by_local_effective_month() -> None:
    records = [
        _record("old", "2014-06-01T00:00:00+07:00", "2026-06-01T00:00:00+07:00"),
        _record("new", "2026-06-01T00:00:00+07:00", None),
    ]
    may = select_tou_for_month(records, region_release_id="hanoi", grid_area_release_id=None,
                               simulation_month="2026-05", time_zone="Asia/Ho_Chi_Minh")
    june = select_tou_for_month(records, region_release_id="hanoi", grid_area_release_id=None,
                                simulation_month="2026-06", time_zone="Asia/Ho_Chi_Minh")
    assert (may["releaseId"], may["effectiveMonth"]) == ("old", "2014-06")
    assert (june["releaseId"], june["effectiveMonth"]) == ("new", "2026-06")


def test_existing_v2_effective_query_uses_formal_area_country_and_time_zone() -> None:
    area = "00000000-0000-0000-0000-000000000501"

    def tou_record(release_id: str, object_id: str, valid_from: str, valid_to: str | None) -> dict:
        return {
            "release": {
                "releaseId": release_id, "objectId": object_id, "status": "PUBLISHED",
                "scopeType": "GLOBAL", "ownerOemId": None, "schemaVersion": "3.0.0",
                "version": 1, "validFrom": valid_from, "validTo": valid_to,
                "publishedAt": "2025-06-01T00:00:00Z", "sourceRefs": [],
            },
            "data": {
                "priceAreaObjectId": area, "applicableCities": [],
                "applicableUserCategories": [], "applicableUserTypes": [],
                "periods": [
                    {"month": month, "dayTypeCode": "MON_SAT", "startMinute": 0,
                     "endMinute": 1440, "tierCode": "FLAT", "order": 1}
                    for month in (5, 6)
                ],
            },
        }

    records = [
        tou_record("old", "old-object", "2025-07-01T00:00:00+07:00", "2026-06-01T00:00:00+07:00"),
        tou_record("new", "new-object", "2026-06-01T00:00:00+07:00", None),
    ]

    class Repo:
        async def get_price_area_locale(self, price_area_object_id: str) -> dict[str, str] | None:
            assert price_area_object_id == area
            return {"countryCode": "VN", "timeZone": "Asia/Ho_Chi_Minh"}

        async def get_country_time_zone(self, country_code: str) -> str | None:
            return {"VN": "Asia/Ho_Chi_Minh", "CN": "Asia/Shanghai"}.get(country_code)

        async def get_tou_effective_snapshot(self, price_area_object_id: str):
            assert price_area_object_id == area
            return area, records, []

    async def scenario() -> None:
        service = CatalogService(Repo())
        may = await service.select_price_area_effective("tou-plans", area, "2026-05", country_code="VN")
        june = await service.select_price_area_effective("tou-plans", area, "2026-06", country_code="VN")
        assert may["record"]["release"]["releaseId"] == "old"
        assert june["record"]["release"]["releaseId"] == "new"
        assert (june["countryCode"], june["timeZone"]) == ("VN", "Asia/Ho_Chi_Minh")
        year = await service.select_tou_effective_year(area, 2026, country_code="VN")
        assert year["countryCode"] == "VN"
        assert year["months"][4]["releaseId"] == "old"
        assert year["months"][5]["releaseId"] == "new"
        assert year["months"][5]["effectiveMonth"] == "2026-06"
        with pytest.raises(CatalogRuntimeError) as missing_country:
            await service.select_price_area_effective("tou-plans", area, "2026-06")
        assert missing_country.value.code == "COUNTRY_REQUIRED"
        with pytest.raises(CatalogRuntimeError) as error:
            await service.select_price_area_effective(
                "tou-plans", area, "2026-06", country_code="CN")
        assert error.value.code == "COUNTRY_SCOPE_CONFLICT"

    asyncio.run(scenario())


def test_formal_tou_uses_explicit_business_month_without_country_time_zone() -> None:
    area = "00000000-0000-0000-0000-000000000503"

    def record(release_id: str, month: str, start: str, end: str | None) -> dict:
        return {
            "release": {"releaseId": release_id, "objectId": release_id,
                        "status": "PUBLISHED", "scopeType": "GLOBAL", "ownerOemId": None,
                        "schemaVersion": "3.0.0", "version": 1,
                        "businessMonth": month, "validFrom": start, "validTo": end,
                        "publishedAt": "2026-01-01T00:00:00Z",
                        "sourceRefs": [{"sourceTypeCode": "APPROVED_BASE_TABLE"}]},
            "data": {"priceAreaObjectId": area, "applicableCities": ["ALL"],
                     "applicableUserCategories": [], "applicableUserTypes": [],
                     "periods": [{"month": month_number, "dayTypeCode": "ALL_DAYS",
                                  "startMinute": 0, "endMinute": 1440,
                                  "tierCode": "FLAT", "order": 1}
                                 for month_number in range(1, 13)]},
        }

    records = [
        record("legacy", "2025-07", "2025-06-30T17:00:00Z", "2026-05-31T17:00:00Z"),
        record("utc", "2026-06", "2026-06-01T00:00:00Z", None),
        record("partial", "2026-07", "2026-07-01T00:00:00Z", "2026-07-15T00:00:00Z"),
    ]

    class Repo:
        async def get_price_area_locale(self, price_area_object_id: str) -> dict:
            assert price_area_object_id == area
            return {"countryCode": "VN"}

        async def get_tou_effective_snapshot(self, price_area_object_id: str):
            assert price_area_object_id == area
            return area, records, []

    async def scenario() -> None:
        service = CatalogService(Repo())
        may = await service.select_price_area_effective("tou-plans", area, "2026-05", country_code="VN")
        june = await service.select_price_area_effective("tou-plans", area, "2026-06", country_code="VN")
        july = await service.select_price_area_effective("tou-plans", area, "2026-07", country_code="VN")
        assert may["record"]["release"]["releaseId"] == "legacy"
        assert june["record"]["release"]["releaseId"] == "utc"
        assert july["record"]["release"]["releaseId"] == "utc"
        year = await service.select_tou_effective_year(area, 2026, country_code="VN")
        assert year["months"][5]["effectiveMonth"] == "2026-06"

    asyncio.run(scenario())


@pytest.mark.parametrize("country_code,time_zone", [
    ("CN", "Asia/Shanghai"), ("VN", "Asia/Ho_Chi_Minh"),
])
def test_utc_month_stop_matches_online_and_distributed_tou_with_display_zone(
    country_code: str, time_zone: str,
) -> None:
    area = "00000000-0000-0000-0000-000000000503"
    record = {
        "release": {"releaseId": "source", "objectId": "source", "status": "PUBLISHED",
                    "scopeType": "GLOBAL", "ownerOemId": None, "schemaVersion": "3.0.0",
                    "version": 1, "businessMonth": "2026-01",
                    "validFrom": "2026-01-01T00:00:00Z", "validTo": None,
                    "publishedAt": "2026-01-02T00:00:00Z", "sourceRefs": []},
        "data": {"priceAreaObjectId": area, "applicableCities": ["ALL"],
                 "applicableUserCategories": [], "applicableUserTypes": [],
                 "periods": [{"month": month, "dayTypeCode": "ALL_DAYS",
                              "startMinute": 0, "endMinute": 1440,
                              "tierCode": "FLAT", "order": month}
                             for month in range(1, 13)]},
    }
    stops = [{"reason": "STOPPED", "matchType": "AREA_DEFAULT",
              "scopeType": "GLOBAL", "ownerOemId": None,
              "validFrom": "2026-06-01T00:00:00Z", "validTo": "2026-07-01T00:00:00Z",
              "sourcePriceAreaObjectId": area, "targetPriceAreaObjectId": area,
              "stopOrder": 2},
             {"reason": "DELETED", "matchType": "AREA_DEFAULT",
              "scopeType": "GLOBAL", "ownerOemId": None,
              "validFrom": "2026-07-01T00:00:00Z", "validTo": "2026-08-01T00:00:00Z",
              "deletedAt": "2026-07-02T00:00:00Z",
              "sourcePriceAreaObjectId": area, "targetPriceAreaObjectId": area}]

    class Repo:
        async def get_price_area_locale(self, price_area_object_id: str) -> dict:
            return {"countryCode": country_code, "timeZone": time_zone}

        async def get_tou_effective_snapshot(self, price_area_object_id: str):
            return area, [record], stops

    async def scenario() -> None:
        service = CatalogService(Repo())
        for month, expected in (("2026-05", "RESOLVED"),
                                ("2026-06", "STOPPED"),
                                ("2026-07", "MISSING"),
                                ("2026-08", "RESOLVED")):
            online = await service.select_price_area_effective(
                "tou-plans", area, month, country_code=country_code)
            distributed = service._select_price_area_effective_from_records(
                [record], "tou-plans", area, month, absences=stops,
                time_zone=None, country_code=country_code)
            assert (online["status"], distributed["status"]) == (expected, expected)

    asyncio.run(scenario())


def test_unknown_area_is_missing_in_selected_country_without_inheriting_other_values() -> None:
    repo = InMemoryCatalogRepository()
    unknown = "00000000-0000-0000-0000-000000000999"
    assert asyncio.run(repo.get_price_area_locale(unknown)) is None

    class NoIdentityRepo:
        async def get_tou_effective_snapshot(self, price_area_object_id: str):
            return price_area_object_id, [], []

        async def get_price_area_locale(self, price_area_object_id: str):
            return None

        async def get_country_time_zone(self, country_code: str) -> str | None:
            return {"CN": "Asia/Shanghai", "VN": "Asia/Ho_Chi_Minh"}.get(country_code)

    missing = asyncio.run(CatalogService(NoIdentityRepo()).select_price_area_effective(
        "tou-plans", unknown, "2026-06", country_code="CN"))
    assert (missing["status"], missing["record"], missing["countryCode"]) == ("MISSING", None, "CN")


def test_deleted_vietnam_price_area_returns_missing_instead_of_country_error() -> None:
    deleted_area = "00000000-0000-0000-0000-000000000998"

    class DeletedAreaRepo:
        async def get_tou_effective_snapshot(self, price_area_object_id: str):
            return price_area_object_id, [], []

        async def get_price_area_locale(self, price_area_object_id: str):
            return None

        async def get_country_time_zone(self, country_code: str) -> str | None:
            return {"VN": "Asia/Ho_Chi_Minh", "CN": "Asia/Shanghai"}.get(country_code)

    async def scenario() -> None:
        service = CatalogService(DeletedAreaRepo())
        month = await service.select_price_area_effective(
            "tou-plans", deleted_area, "2026-06", country_code="VN")
        year = await service.select_tou_effective_year(
            deleted_area, 2026, country_code="VN")
        assert month["status"] == "MISSING"
        assert month["record"] is None
        assert (month["countryCode"], month["timeZone"]) == ("VN", "Asia/Ho_Chi_Minh")
        assert all(item["status"] == "MISSING" for item in year["months"])
        wrong_country = await service.select_price_area_effective(
            "tou-plans", deleted_area, "2026-06", country_code="CN")
        assert (wrong_country["status"], wrong_country["record"]) == ("MISSING", None)

    asyncio.run(scenario())


def test_chinese_price_area_requires_explicit_country_too() -> None:
    area = "00000000-0000-0000-0000-000000000502"

    class ChinaRepo:
        async def get_price_area_locale(self, price_area_object_id: str):
            return {"countryCode": "CN", "timeZone": "Asia/Shanghai"}

        async def get_tou_effective_snapshot(self, price_area_object_id: str):
            return area, [], []

    async def scenario() -> None:
        service = CatalogService(ChinaRepo())
        with pytest.raises(CatalogRuntimeError) as missing_country:
            await service.select_price_area_effective("tou-plans", area, "2026-06")
        assert missing_country.value.code == "COUNTRY_REQUIRED"
        month = await service.select_price_area_effective("tou-plans", area, "2026-06", country_code="CN")
        year = await service.select_tou_effective_year(area, 2026, country_code="CN")
        assert month["status"] == "MISSING"
        assert (month["countryCode"], month["timeZone"]) == ("CN", "Asia/Shanghai")
        assert (year["countryCode"], year["timeZone"]) == ("CN", "Asia/Shanghai")

    asyncio.run(scenario())
