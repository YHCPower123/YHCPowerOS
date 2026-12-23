from __future__ import annotations

import asyncio
from copy import deepcopy
from datetime import datetime, timezone
import inspect
import os
from urllib.parse import quote
from uuid import UUID

import pytest

from yhcpower_platform.catalog_runtime.models import CatalogDraftRequest, CatalogMonthRangeRequest, CatalogRuntimeError
from yhcpower_platform.catalog_runtime.repository import (
    InMemoryCatalogRepository as RuntimeInMemoryCatalogRepository,
    PostgresCatalogRepository,
    _catalog_ui_types_for_records,
)
from yhcpower_platform.catalog_runtime.service import CatalogService
from yhcpower_platform.geo_grid import resolve_actual_price_area


def uid(value: int) -> str:
    return f"00000000-0000-4000-8000-{value:012d}"


class InMemoryCatalogRepository(RuntimeInMemoryCatalogRepository):
    """Legacy CN selector fixtures explicitly identify their synthetic areas."""

    def __init__(self) -> None:
        super().__init__(country_time_zones={"CN": "Asia/Shanghai"})
        self._price_area_countries.update({uid(value): "CN" for value in
                                           (700, 701, 702, 720, 721, 725, 730, 735, 880)})


def request(category: str, data: dict[str, object]) -> CatalogDraftRequest:
    return CatalogDraftRequest.model_validate({
        "categoryCode": category, "objectId": None, "scopeType": "GLOBAL", "ownerOemId": None,
        "validFrom": "2026-01-01T00:00:00Z", "validTo": None,
        "businessMonth": data.get("billingPeriod") or "2026-01",
        "sourceRefs": [{"sourceId": uid(800), "sourceTypeCode": "SYNTHETIC_SOURCE", "locator": "synthetic://catalog/service-test"}],
        "data": data,
    })


def normalized_tou(number: int, area: str, start: str, end: str | None = None,
                   stop: str | None = None, months: tuple[int, ...] = tuple(range(1, 13))) -> dict[str, object]:
    """Synthetic formal projection with explicit business facts, no timestamp inference."""
    return {"release": {"categoryCode": "TOU_PLAN", "objectId": uid(number + 100),
            "releaseId": uid(number), "version": 1, "scopeType": "GLOBAL", "ownerOemId": None,
            "status": "PUBLISHED", "schemaVersion": "3.0.0", "businessMonth": start,
            "businessEndMonth": end, "stoppedFromMonth": stop,
            "validFrom": "2099-12-31T16:00:00Z", "validTo": None,
            "publishedAt": "2000-01-01T00:00:00Z", "sourceRefs": []},
            "data": {"priceAreaObjectId": area, "applicableCities": [],
            "applicableUserCategories": [], "applicableUserTypes": [],
            "periods": [{"month": month, "dayTypeCode": "ALL_DAYS", "startMinute": 0,
                         "endMinute": 1440, "tierCode": "FLAT", "order": month} for month in months]}}


def test_generation_mapping_expands_shared_geo_records_only() -> None:
    def record(category: str) -> dict[str, object]:
        return {"release": {"categoryCode": category}}

    assert _catalog_ui_types_for_records([record("ADMIN_REGION")]) == [
        "geo-grid",
        "tou-plans",
        "proxy-tariffs",
        "retail-tou-tariffs",
    ]
    assert _catalog_ui_types_for_records([record("PRICE_AREA")]) == ["geo-grid", "tou-plans", "proxy-tariffs", "retail-tou-tariffs"]
    assert _catalog_ui_types_for_records([record("REGION_PRICE_AREA_BINDING")]) == ["geo-grid", "tou-plans", "proxy-tariffs", "retail-tou-tariffs"]
    assert _catalog_ui_types_for_records([
        record("PRICE_AREA"),
        record("TOU_PLAN"),
        record("PROXY_TARIFF"),
    ]) == ["geo-grid", "tou-plans", "proxy-tariffs", "retail-tou-tariffs"]


async def build_published_region(service: CatalogService) -> dict[str, object]:
    draft = await service.create_draft("geo-grid", request("ADMIN_REGION", {"regionCode": "REGION_SYNTHETIC", "displayName": "Synthetic region", "level": "COUNTRY", "parentRegionReleaseId": None, "active": True}), uid(900))
    return await service.publish("geo-grid", draft["release"]["releaseId"], uid(900))


def test_service_lifecycle_is_immutable_and_copy_creates_next_draft() -> None:
    async def scenario() -> None:
        service = CatalogService(InMemoryCatalogRepository())
        region = await build_published_region(service)
        tou = await service.create_draft("tou-plans", request("TOU_PLAN", {
            "regionReleaseId": region["release"]["releaseId"], "gridAreaReleaseId": None, "displayName": "Synthetic TOU", "userCategoryCode": "INDUSTRIAL_GENERAL", "voltageLevelCode": "VOLTAGE_SYNTHETIC",
            "periods": [{"month": 1, "dayTypeCode": "ALL_DAYS", "startMinute": 0, "endMinute": 1440, "tierCode": "FLAT", "order": 1}],
        }), uid(900))
        published = await service.publish("tou-plans", tou["release"]["releaseId"], uid(901))
        assert published["release"]["status"] == "PUBLISHED"
        with pytest.raises(CatalogRuntimeError) as immutable:
            await service.update_draft("tou-plans", published["release"]["releaseId"], request("TOU_PLAN", published["data"]), uid(902))
        assert immutable.value.code == "PUBLISHED_RELEASE_IMMUTABLE"
        copied = await service.copy_to_draft("tou-plans", published["release"]["releaseId"], uid(903))
        assert copied["release"]["version"] == 2
        assert copied["release"]["status"] == "DRAFT"
        assert copied["release"]["releaseId"] != published["release"]["releaseId"]
    asyncio.run(scenario())


def test_copy_v2_release_preserves_schema_version() -> None:
    async def scenario() -> None:
        repository = InMemoryCatalogRepository()
        service = CatalogService(repository)
        region = await build_published_region(service)
        record = {
            "release": {"contractVersion":"1.0.0","categoryCode":"TOU_PLAN","objectId":uid(710),"releaseId":uid(711),"version":1,"scopeType":"GLOBAL","ownerOemId":None,"status":"PUBLISHED","validFrom":"2026-01-01T00:00:00Z","validTo":None,"sourceRefs":[{"sourceId":uid(712),"sourceTypeCode":"SYNTHETIC_SOURCE","locator":"synthetic://v2"}],"createdAt":"2026-01-01T00:00:00Z","createdBy":uid(900),"publishedAt":"2026-01-01T00:00:00Z","publishedBy":uid(900),"schemaVersion":"2.0.0"},
            "data": {"regionReleaseId":region["release"]["releaseId"],"gridAreaReleaseId":None,"displayName":"V2 TOU","applicableCities":["ALL"],"applicableUserCategories":["工商业用电"],"applicableUserTypes":["两部制"],"periods":[{"month":1,"dayTypeCode":"ALL_DAYS","startMinute":0,"endMinute":1440,"tierCode":"FLAT","order":1}]},
        }
        await repository.publish_review_batch({"publicationId":uid(713),"targetCatalogType":"tou-plans"},[record])
        copied = await service.copy_to_draft("tou-plans",uid(711),uid(901))
        assert copied["release"]["schemaVersion"] == "2.0.0"
        assert copied["data"]["applicableUserTypes"] == ["两部制"]
    asyncio.run(scenario())


def test_create_v2_price_area_binding_draft_keeps_object_identity() -> None:
    async def scenario() -> None:
        service = CatalogService(InMemoryCatalogRepository())
        draft = await service.create_draft(
            "geo-grid",
            request("REGION_PRICE_AREA_BINDING", {
                "regionObjectId": uid(10), "gridAreaObjectId": None,
                "priceAreaObjectId": uid(20), "coverageType": "PROVINCE_DEFAULT",
                "isDefault": True,
            }),
            uid(900), schema_version="2.0.0",
        )
        assert draft["release"]["schemaVersion"] == "2.0.0"
        assert draft["data"]["priceAreaObjectId"] == uid(20)

    asyncio.run(scenario())


def test_v2_price_area_binding_publish_requires_published_region_and_price_area() -> None:
    async def scenario() -> None:
        service = CatalogService(InMemoryCatalogRepository())
        binding = await service.create_draft(
            "geo-grid", request("REGION_PRICE_AREA_BINDING", {
                "regionObjectId": uid(10), "gridAreaObjectId": None,
                "priceAreaObjectId": uid(20), "coverageType": "PROVINCE_DEFAULT", "isDefault": True,
            }), uid(900), schema_version="2.0.0",
        )
        with pytest.raises(CatalogRuntimeError) as missing:
            await service.publish("geo-grid", binding["release"]["releaseId"], uid(900))
        assert any(issue.code == "CATALOG_REFERENCE_NOT_PUBLISHED" for issue in missing.value.issues)

    asyncio.run(scenario())


def test_v2_price_area_binding_publishes_with_exact_published_objects() -> None:
    async def scenario() -> None:
        service = CatalogService(InMemoryCatalogRepository())
        country = await build_published_region(service)
        province = await service.create_draft("geo-grid", request("ADMIN_REGION", {"regionCode": "CN_P_11", "displayName": "北京市", "level": "PROVINCE", "parentRegionReleaseId": country["release"]["releaseId"], "active": True}), uid(900))
        province = await service.publish("geo-grid", province["release"]["releaseId"], uid(900))
        area = await service.create_draft("geo-grid", request("PRICE_AREA", {"priceAreaCode": "PA_PROVINCE_11", "displayName": "北京市省级默认"}), uid(900))
        area = await service.publish("geo-grid", area["release"]["releaseId"], uid(900))
        binding = await service.create_draft("geo-grid", request("REGION_PRICE_AREA_BINDING", {
            "regionObjectId": province["release"]["objectId"], "gridAreaObjectId": None,
            "priceAreaObjectId": area["release"]["objectId"], "coverageType": "PROVINCE_DEFAULT", "isDefault": True,
        }), uid(900), schema_version="2.0.0")
        published = await service.publish("geo-grid", binding["release"]["releaseId"], uid(900))
        assert published["release"]["status"] == "PUBLISHED"

    asyncio.run(scenario())


def test_v3_tou_and_partial_tariff_publish_against_one_price_area() -> None:
    async def scenario() -> None:
        repository = InMemoryCatalogRepository()
        service = CatalogService(repository)
        area = await service.create_draft("geo-grid", request("PRICE_AREA", {
            "priceAreaCode": "PA_PROVINCE_11", "displayName": "北京市省级默认",
        }), uid(900))
        area = await service.publish("geo-grid", area["release"]["releaseId"], uid(900))
        repository._price_area_countries[area["release"]["objectId"]] = "CN"
        area_id = area["release"]["objectId"]
        area_release_id = area["release"]["releaseId"]
        tou = await service.create_draft("tou-plans", request("TOU_PLAN", {
            "priceAreaObjectId": area_id, "priceAreaReleaseId": area_release_id,
            "displayName": "北京分时时段", "applicableCities": [],
            "applicableUserCategories": [], "applicableUserTypes": [], "periods": [],
        }), uid(900), schema_version="3.0.0")
        assert (await service.publish("tou-plans", tou["release"]["releaseId"], uid(900)))["release"]["status"] == "PUBLISHED"
        tariff = await service.create_draft("proxy-tariffs", request("PROXY_TARIFF", {
            "priceAreaObjectId": area_id, "priceAreaReleaseId": area_release_id,
            "city": None, "gridZone": None, "userCategory": None, "userType": None,
            "voltageLevel": None, "billingMode": None, "capacityBand": None,
            "billingPeriod": "2026-09", "touPlanReleaseId": None,
            "currency": "CNY", "energyUnit": "CNY/kWh", "taxIncluded": True,
            "rates": [{"tierCode": "FLAT", "energyPrice": 0}],
            "capacityPriceCnyPerKvaMonth": None, "demandPriceCnyPerKwMonth": None,
            "components": [], "priceComponent": None, "dataStatus": None,
            "sourceLevel": None, "sourceName": None, "sourceUrl": None,
            "publishDate": None, "collectDate": None,
        }), uid(900), schema_version="3.0.0")
        published = await service.publish("proxy-tariffs", tariff["release"]["releaseId"], uid(900))
        assert published["data"]["rates"] == [{"tierCode": "FLAT", "energyPrice": 0}]
        assert published["data"]["capacityPriceCnyPerKvaMonth"] is None

    asyncio.run(scenario())


def test_v3_tou_rejects_price_area_release_from_other_object() -> None:
    async def scenario() -> None:
        service = CatalogService(InMemoryCatalogRepository())
        areas = []
        for code in ("PA_11", "PA_12"):
            draft = await service.create_draft("geo-grid", request("PRICE_AREA", {
                "priceAreaCode": code, "displayName": code,
            }), uid(900))
            areas.append(await service.publish("geo-grid", draft["release"]["releaseId"], uid(900)))
        tou = await service.create_draft("tou-plans", request("TOU_PLAN", {
            "priceAreaObjectId": areas[0]["release"]["objectId"],
            "priceAreaReleaseId": areas[1]["release"]["releaseId"],
            "displayName": "wrong object", "applicableCities": [],
            "applicableUserCategories": [], "applicableUserTypes": [], "periods": [],
        }), uid(900), schema_version="3.0.0")
        with pytest.raises(CatalogRuntimeError) as error:
            await service.publish("tou-plans", tou["release"]["releaseId"], uid(900))
        assert any(issue.code == "PRICE_AREA_IDENTITY_MISMATCH" for issue in error.value.issues)

    asyncio.run(scenario())


def test_v3_new_project_uses_latest_revision_but_missing_month_does_not_fallback() -> None:
    async def scenario() -> None:
        repository = InMemoryCatalogRepository()
        service = CatalogService(repository)
        area = await service.create_draft("geo-grid", request("PRICE_AREA", {
            "priceAreaCode": "PA_11", "displayName": "Beijing",
        }), uid(900))
        area = await service.publish("geo-grid", area["release"]["releaseId"], uid(900))
        repository._price_area_countries[area["release"]["objectId"]] = "CN"
        data = {
            "priceAreaObjectId": area["release"]["objectId"],
            "priceAreaReleaseId": area["release"]["releaseId"],
            "displayName": "TOU", "applicableCities": [],
            "applicableUserCategories": [], "applicableUserTypes": [],
            "periods": [{"month": 6, "dayTypeCode": "ALL_DAYS", "startMinute": 0,
                         "endMinute": 1440, "tierCode": "FLAT", "order": 1}],
        }
        draft = await service.create_draft("tou-plans", request("TOU_PLAN", data), uid(900), schema_version="3.0.0")
        old = await service.publish("tou-plans", draft["release"]["releaseId"], uid(900))
        copied = await service.copy_to_draft("tou-plans", old["release"]["releaseId"], uid(900))
        copied_request = request("TOU_PLAN", {**data, "displayName": "Revised TOU"}).model_copy(update={"object_id": UUID(old["release"]["objectId"])})
        revised = await service.update_draft("tou-plans", copied["release"]["releaseId"], copied_request, uid(900))
        revised = await service.publish("tou-plans", revised["release"]["releaseId"], uid(900))
        current = await service.select_price_area_effective("tou-plans", area["release"]["objectId"], "2026-06", country_code="CN")
        missing = await service.select_price_area_effective("tou-plans", area["release"]["objectId"], "2026-07", country_code="CN")
        assert current["status"] == "RESOLVED"
        assert current["record"]["release"]["releaseId"] == revised["release"]["releaseId"]
        # Same-range correction removes the incorrect formal record; saved project values are independent.
        with pytest.raises(CatalogRuntimeError) as removed:
            await service.get_consumer("tou-plans", old["release"]["releaseId"])
        assert removed.value.code == "NO_EFFECTIVE_RELEASE"
        assert old["data"]["displayName"] == "TOU"
        assert missing["status"] == "MISSING"
        assert missing["record"]["release"]["releaseId"] == revised["release"]["releaseId"]
        assert (await service.list_consumer("tou-plans"))["items"] == []

    asyncio.run(scenario())


def test_v3_selection_uses_latest_review_across_source_objects_and_full_tariff_dimensions() -> None:
    async def scenario() -> None:
        repository = InMemoryCatalogRepository()
        service = CatalogService(repository)
        area_id = uid(700)
        def record(category: str, object_number: int, release_number: int, data: dict[str, object], published_at: str) -> dict[str, object]:
            return {"release": {"businessMonth": "2026-01", "categoryCode": category, "objectId": uid(object_number), "releaseId": uid(release_number), "version": 1, "scopeType": "GLOBAL", "ownerOemId": None, "status": "PUBLISHED", "schemaVersion": "3.0.0", "validFrom": "2025-12-31T16:00:00Z", "validTo": None, "publishedAt": published_at}, "data": data}
        tou = {"priceAreaObjectId": area_id, "applicableCities": ["ALL"], "applicableUserCategories": ["工商业用电"], "applicableUserTypes": ["单一制"], "periods": [{"month": 1}]}
        await repository.save("tou-plans", record("TOU_PLAN", 800, 801, tou, "2026-01-01T00:00:00Z"))
        await repository.save("tou-plans", record("TOU_PLAN", 810, 811, tou, "2026-02-01T00:00:00Z"))
        with pytest.raises(CatalogRuntimeError) as ambiguous_tou:
            await service.select_price_area_effective("tou-plans", area_id, "2026-01", country_code="CN", user_category="工商业用电", user_type="单一制")
        assert ambiguous_tou.value.code == "AMBIGUOUS_EFFECTIVE_RELEASE"
        for voltage, object_number, release_number in (("10千伏", 900, 901), ("35千伏", 910, 911)):
            await repository.save("proxy-tariffs", record("PROXY_TARIFF", object_number, release_number, {"priceAreaObjectId": area_id, "billingPeriod": "2026-01", "city": "北京", "gridZone": None, "userCategory": "工商业用电", "userType": "单一制", "voltageLevel": voltage, "billingMode": "ENERGY_ONLY", "capacityBand": None, "rates": []}, "2026-02-01T00:00:00Z"))
        with pytest.raises(CatalogRuntimeError) as ambiguous:
            await service.select_price_area_effective("proxy-tariffs", area_id, "2026-01", user_category="工商业用电", user_type="单一制")
        assert ambiguous.value.code == "AMBIGUOUS_EFFECTIVE_RELEASE"
        selected = await service.select_price_area_effective("proxy-tariffs", area_id, "2026-01", user_category="工商业用电", user_type="单一制", city="北京", voltage_level="35千伏", billing_mode="ENERGY_ONLY")
        assert selected["record"]["release"]["releaseId"] == uid(911)
    asyncio.run(scenario())


def test_v3_canonical_tou_2023_history_switches_only_at_new_effective_month_and_keeps_exact_old_release() -> None:
    async def scenario() -> None:
        repository = InMemoryCatalogRepository()
        service = CatalogService(repository)
        area_id = uid(700)

        async def add(release_number: int, effective: str, published: str, tier: str, month: str, end: str | None = None) -> str:
            release_id = uid(release_number)
            await repository.save("tou-plans", {"release": {"categoryCode": "TOU_PLAN", "objectId": uid(release_number + 100), "releaseId": release_id, "version": 1, "scopeType": "GLOBAL", "ownerOemId": None, "status": "PUBLISHED", "schemaVersion": "3.0.0", "businessMonth": month, "businessEndMonth": end, "validFrom": effective, "validTo": None, "publishedAt": published}, "data": {"priceAreaObjectId": area_id, "applicableCities": ["ALL"], "applicableUserCategories": ["工商业用电"], "applicableUserTypes": ["单一制"], "periods": [{"month": month, "tierCode": tier} for month in range(1, 13)]}})
            return release_id

        first = await add(801, "2022-12-31T16:00:00Z", "2026-09-01T00:00:00Z", "FLAT", "2023-01", "2024-07")
        async def selected(month: str) -> str:
            result = await service.select_price_area_effective("tou-plans", area_id, month, country_code="CN", user_category="工商业用电", user_type="单一制")
            assert result["status"] == "RESOLVED"
            return result["record"]["release"]["releaseId"]

        assert await selected("2023-01") == first
        assert await selected("2024-06") == first
        revised = await add(802, "2024-06-30T16:00:00Z", "2026-09-02T00:00:00Z", "PEAK", "2024-07")
        assert await selected("2024-06") == first
        assert await selected("2024-07") == revised
        reviewed_again = await add(803, "2024-06-30T16:00:00Z", "2026-09-03T00:00:00Z", "VALLEY", "2024-07")
        with pytest.raises(CatalogRuntimeError) as duplicate:
            await selected("2024-07")
        assert duplicate.value.code == "AMBIGUOUS_EFFECTIVE_RELEASE"
        old_review = (await repository.get(revised))[1]
        old_review["release"].update(status="INACTIVE", stoppedFromMonth="2024-07", businessEndMonth="2024-08")
        await repository.replace("tou-plans", old_review)
        with pytest.raises(CatalogRuntimeError) as overlapping_stop:
            await selected("2024-07")
        assert overlapping_stop.value.code == "AMBIGUOUS_EFFECTIVE_RELEASE"
        assert (await service.get_consumer("tou-plans", first))["record"]["data"]["periods"][0]["tierCode"] == "FLAT"
        assert (await service.get_consumer("tou-plans", revised))["record"]["data"]["periods"][0]["tierCode"] == "PEAK"

    asyncio.run(scenario())


def test_v3_tou_year_timeline_switches_each_month_and_ignores_approved_source_user_labels() -> None:
    async def scenario() -> None:
        class CountingRepository(InMemoryCatalogRepository):
            reads = 0

            async def list_published_price_area_records(self, catalog_type: str, price_area_object_id: str, simulation_month: str) -> list[dict[str, object]]:
                self.reads += 1
                return await super().list_published_price_area_records(catalog_type, price_area_object_id, simulation_month)

        repository = CountingRepository()
        service = CatalogService(repository)
        area_id = uid(700)

        async def add(release_number: int, effective: str, version: str, tier: str, user_type: str, month: str, end: str | None = None) -> None:
            await repository.save("tou-plans", {
                "release": {"categoryCode": "TOU_PLAN", "objectId": uid(release_number + 100),
                            "releaseId": uid(release_number), "version": 1, "scopeType": "GLOBAL",
                            "ownerOemId": None, "status": "PUBLISHED", "schemaVersion": "3.0.0",
                            "businessMonth": month, "businessEndMonth": end, "validFrom": effective, "validTo": None,
                            "publishedAt": f"2026-09-{release_number - 800:02d}T00:00:00Z",
                            "sourceRefs": [{"sourceTypeCode": "APPROVED_BASE_TABLE", "version": version}]},
                "data": {"priceAreaObjectId": area_id, "applicableCities": ["ALL"],
                         "applicableUserCategories": ["工商业用电"], "applicableUserTypes": [user_type],
                         "periods": [{"month": month, "dayTypeCode": "ALL_DAYS", "startMinute": 0,
                                      "endMinute": 1440, "tierCode": tier, "order": month} for month in range(1, 13)]},
            })

        await add(801, "2022-12-31T16:00:00Z", "A", "FLAT", "单一制", "2023-01", "2025-06")
        await add(802, "2025-05-31T16:00:00Z", "B", "PEAK", "两部制", "2025-06")
        year_2024 = await service.select_tou_effective_year(area_id, 2024, country_code="CN", user_type="单一制")
        year_2025 = await service.select_tou_effective_year(area_id, 2025, country_code="CN", user_type="单一制")
        assert repository.reads == 2
        assert [(item["sourceVersion"], item["releaseId"]) for item in year_2024["months"]] == [("A", uid(801))] * 12
        assert [(item["sourceVersion"], item["releaseId"]) for item in year_2025["months"]] == [("A", uid(801))] * 5 + [("B", uid(802))] * 7
        assert year_2025["months"][4]["periods"][0]["tierCode"] == "FLAT"
        assert year_2025["months"][5]["periods"][0]["tierCode"] == "PEAK"
        assert (await service.select_price_area_effective("tou-plans", area_id, "2025-06", country_code="CN", user_type="单一制"))["record"]["release"]["releaseId"] == uid(802)

    asyncio.run(scenario())


def test_tou_effective_month_and_year_carry_the_same_source_warning() -> None:
    async def scenario() -> None:
        area_id = uid(700)
        repository = RuntimeInMemoryCatalogRepository(country_time_zones={"VN": "Asia/Ho_Chi_Minh"})
        repository._price_area_countries[area_id] = "VN"
        service = CatalogService(repository)
        discrepancy_id = uid(805)
        refs = [
            {"sourceId": uid(803), "sourceTypeCode": "OFFICIAL_PUBLICATION", "locator": "synthetic://policy"},
            {"sourceId": uid(804), "sourceTypeCode": "USER_CONFIRMED_EFFECTIVE_DATE", "locator": "C:/private/project/evidence.png"},
            {"sourceId": discrepancy_id, "sourceTypeCode": "PUBLIC_IMPLEMENTATION_DISCREPANCY", "locator": "synthetic://notice"},
        ]
        await repository.save("tou-plans", {
            "release": {"businessMonth": "2026-06", "categoryCode": "TOU_PLAN", "objectId": uid(801), "releaseId": uid(802),
                        "version": 1, "scopeType": "GLOBAL", "ownerOemId": None,
                        "status": "PUBLISHED", "schemaVersion": "3.0.0",
                        "validFrom": "2026-05-31T17:00:00Z", "validTo": None,
                        "publishedAt": "2026-06-01T00:00:00Z", "sourceRefs": refs},
            "data": {"priceAreaObjectId": area_id, "applicableCities": [],
                     "applicableUserCategories": [], "applicableUserTypes": [],
                     "periods": [{"month": month, "dayTypeCode": "ALL_DAYS", "startMinute": 0,
                                  "endMinute": 1440, "tierCode": "FLAT", "order": month}
                                 for month in range(1, 13)]},
        })
        month = await service.select_price_area_effective("tou-plans", area_id, "2026-06", country_code="VN")
        year = await service.select_tou_effective_year(area_id, 2026, country_code="VN")
        expected = [{"severity": "WARNING", "code": "EFFECTIVE_DATE_USER_CONFIRMED_PUBLIC_NOTICE_DIFF",
                     "sourceId": discrepancy_id}]
        assert month["sourceIssues"] == expected
        assert year["months"][5]["sourceIssues"] == expected
        assert "sourceRefs" not in year["months"][5]
        assert "C:/private/project/evidence.png" not in str(year)
        assert year["months"][4]["sourceIssues"] == []

    asyncio.run(scenario())


def test_shared_tou_price_area_uses_one_published_source_for_month_and_year() -> None:
    async def scenario() -> None:
        source_area, linked_area, unrelated_area = uid(700), uid(701), uid(702)

        class SharedTouRepository(InMemoryCatalogRepository):
            async def resolve_tou_source_area(self, price_area_object_id: str) -> str:
                return source_area if price_area_object_id == linked_area else price_area_object_id

        repository = SharedTouRepository()
        service = CatalogService(repository)
        await repository.save("tou-plans", {
            "release": {"businessMonth": "2023-01", "categoryCode": "TOU_PLAN", "objectId": uid(800), "releaseId": uid(801),
                        "version": 1, "scopeType": "GLOBAL", "ownerOemId": None, "status": "PUBLISHED",
                        "schemaVersion": "3.0.0", "validFrom": "2022-12-31T16:00:00Z", "validTo": None,
                        "publishedAt": "2023-01-01T00:00:00Z", "sourceRefs": [{"sourceTypeCode": "APPROVED_BASE_TABLE", "version": "GD-2023-A"}]},
            "data": {"priceAreaObjectId": source_area, "applicableCities": ["ALL"],
                     "applicableUserCategories": ["工商业用电"], "applicableUserTypes": ["常规代理购电"],
                     "periods": [{"month": month, "dayTypeCode": "ALL_DAYS", "startMinute": 0,
                                  "endMinute": 1440, "tierCode": "FLAT", "order": month} for month in range(1, 13)]},
        })
        month = await service.select_price_area_effective("tou-plans", linked_area, "2026-06", country_code="CN")
        year = await service.select_tou_effective_year(linked_area, 2026, country_code="CN")
        missing = await service.select_price_area_effective("tou-plans", unrelated_area, "2026-06", country_code="CN")
        assert month["status"] == "RESOLVED"
        assert month["priceAreaObjectId"] == linked_area
        assert month["sourcePriceAreaObjectId"] == source_area
        assert month["record"]["release"]["releaseId"] == uid(801)
        assert year["priceAreaObjectId"] == linked_area
        assert year["sourcePriceAreaObjectId"] == source_area
        assert [item["releaseId"] for item in year["months"]] == [uid(801)] * 12
        assert missing["status"] == "MISSING"

    asyncio.run(scenario())


def test_deleted_tou_effective_window_does_not_fall_back_to_older_base() -> None:
    async def scenario() -> None:
        area_id, linked_area = uid(720), uid(721)

        class GapRepository(InMemoryCatalogRepository):
            async def resolve_tou_source_area(self, price_area_object_id: str) -> str:
                return area_id if price_area_object_id == linked_area else price_area_object_id

            async def list_tou_current_absences(self, price_area_object_id: str) -> list[dict[str, object]]:
                assert price_area_object_id == area_id
                return [{"scopeType": "GLOBAL", "ownerOemId": None,
                         "validFrom": "2026-06-30T16:00:00Z", "validTo": "2026-09-30T16:00:00Z",
                         "deletedAt": "2026-09-28T00:00:00Z"}]

        repository = GapRepository()
        service = CatalogService(repository)
        for number, start, published, tier in (
            (821, "2025-12-31T16:00:00Z", "2026-01-02T00:00:00Z", "FLAT"),
            (823, "2026-09-30T16:00:00Z", "2026-10-02T00:00:00Z", "PEAK"),
        ):
            await repository.save("tou-plans", {"release": {
                "categoryCode": "TOU_PLAN", "objectId": uid(number + 100),
                "releaseId": uid(number), "version": 1, "scopeType": "GLOBAL",
                "ownerOemId": None, "status": "PUBLISHED", "schemaVersion": "3.0.0",
                "businessMonth": "2026-01" if number == 821 else "2026-10", "businessEndMonth": "2026-07" if number == 821 else None, "validFrom": start, "validTo": None, "publishedAt": published,
                "sourceRefs": [{"sourceTypeCode": "APPROVED_BASE_TABLE"}],
            }, "data": {"priceAreaObjectId": area_id, "applicableCities": ["ALL"],
                        "applicableUserCategories": [], "applicableUserTypes": [],
                        "periods": [{"month": month, "dayTypeCode": "ALL_DAYS",
                                     "startMinute": 0, "endMinute": 1440, "tierCode": tier,
                                     "order": month} for month in range(1, 13)]}})
        for queried_area in (area_id, linked_area):
            assert (await service.select_price_area_effective("tou-plans", queried_area, "2026-06", country_code="CN"))["record"]["release"]["releaseId"] == uid(821)
            for missing_month in ("2026-07", "2026-08", "2026-09"):
                assert (await service.select_price_area_effective("tou-plans", queried_area, missing_month, country_code="CN"))["status"] == "MISSING"
            assert (await service.select_price_area_effective("tou-plans", queried_area, "2026-10", country_code="CN"))["record"]["release"]["releaseId"] == uid(823)
            year = await service.select_tou_effective_year(queried_area, 2026, country_code="CN")
            assert [item["status"] for item in year["months"]][5:10] == ["RESOLVED", "MISSING", "MISSING", "MISSING", "RESOLVED"]

    asyncio.run(scenario())


def test_detached_shared_tou_source_does_not_revive_old_local_plan() -> None:
    async def scenario() -> None:
        repository = InMemoryCatalogRepository()
        service = CatalogService(repository)
        # Delete the actual source month before reading; no shadow review may supply it.
        removed = normalized_tou(826, uid(725), "2026-01", "2026-02")
        await repository.save("tou-plans", removed)
        selection = CatalogMonthRangeRequest.model_validate(dict(countryCode="CN", month="2026-01",
            scopeType="GLOBAL", ownerOemId=None, priceAreaObjectIds=[uid(725)], dimensions={}))
        preview = await service.preview_month_range("tou-plans", selection, "DELETE")
        await service.delete_month_range("tou-plans", selection, preview["fingerprint"], uid(900))
        assert await repository.get(uid(826)) is None
        assert (await service.select_price_area_effective("tou-plans", uid(725), "2026-01", country_code="CN"))["status"] == "MISSING"
        await repository.save("tou-plans", normalized_tou(827, uid(725), "2026-10"))
        assert (await service.select_price_area_effective("tou-plans", uid(725), "2026-01", country_code="CN"))["status"] == "MISSING"
        restored = await service.select_price_area_effective("tou-plans", uid(725), "2026-10", country_code="CN")
        assert restored["record"]["release"]["releaseId"] == uid(827)
        assert removed["release"]["businessMonth"] == "2026-01"
    asyncio.run(scenario())


def test_deleted_first_tou_window_does_not_hide_later_formal_month() -> None:
    async def scenario() -> None:
        area_id = uid(730)

        class GapRepository(InMemoryCatalogRepository):
            async def list_tou_current_absences(self, price_area_object_id: str) -> list[dict[str, object]]:
                assert price_area_object_id == area_id
                return [{"scopeType": "GLOBAL", "ownerOemId": None,
                         "validFrom": "2025-12-31T16:00:00Z", "validTo": "2026-06-30T16:00:00Z",
                         "deletedAt": "2026-09-28T00:00:00Z"}]

        repository = GapRepository()
        await repository.save("tou-plans", {"release": {"businessMonth": "2026-07",
            "categoryCode": "TOU_PLAN", "objectId": uid(831), "releaseId": uid(832),
            "version": 1, "scopeType": "GLOBAL", "ownerOemId": None,
            "status": "PUBLISHED", "schemaVersion": "3.0.0",
            "validFrom": "2026-06-30T16:00:00Z", "validTo": None,
            "publishedAt": "2026-07-02T00:00:00Z", "sourceRefs": [],
        }, "data": {"priceAreaObjectId": area_id, "applicableCities": ["ALL"],
                    "applicableUserCategories": [], "applicableUserTypes": [],
                    "periods": [{"month": month, "dayTypeCode": "ALL_DAYS", "startMinute": 0,
                                 "endMinute": 1440, "tierCode": "FLAT", "order": month}
                                for month in range(1, 13)]}})
        service = CatalogService(repository)
        for month in ("2026-01", "2026-06"):
            assert (await service.select_price_area_effective("tou-plans", area_id, month, country_code="CN"))["status"] == "MISSING"
        assert (await service.select_price_area_effective("tou-plans", area_id, "2026-07", country_code="CN"))["record"]["release"]["releaseId"] == uid(832)

    asyncio.run(scenario())


def test_monthly_tou_stop_preserves_history_and_requires_a_later_formal_release_to_restore() -> None:
    async def scenario() -> None:
        repository = InMemoryCatalogRepository()
        service = CatalogService(repository)
        await repository.save("tou-plans", normalized_tou(881, uid(880), "2026-01", "2026-10", "2026-07"))
        await repository.save("tou-plans", normalized_tou(883, uid(880), "2026-10"))
        year = await service.select_tou_effective_year(uid(880), 2026, country_code="CN")
        assert [item["status"] for item in year["months"]][5:10] == ["RESOLVED", "STOPPED", "STOPPED", "STOPPED", "RESOLVED"]
        for month in ("2026-07", "2026-08", "2026-09"):
            stopped = await service.select_price_area_effective("tou-plans", uid(880), month, country_code="CN")
            assert stopped["status"] == "STOPPED" and stopped["record"] is None
        # Restoration must update the formal window; a later audit timestamp alone cannot restore it.
        old = (await repository.get(uid(881)))[1]
        old["release"]["businessEndMonth"] = "2026-07"
        await repository.replace("tou-plans", old)
        await repository.save("tou-plans", normalized_tou(885, uid(880), "2026-07", "2026-10"))
        assert (await service.select_price_area_effective("tou-plans", uid(880), "2026-07", country_code="CN"))["record"]["release"]["releaseId"] == uid(885)
    asyncio.run(scenario())


def test_backdated_tou_publication_cannot_fill_deleted_later_month() -> None:
    async def scenario() -> None:
        area_id = uid(735)

        class GapRepository(InMemoryCatalogRepository):
            async def list_tou_current_absences(self, price_area_object_id: str) -> list[dict[str, object]]:
                assert price_area_object_id == area_id
                return [{"scopeType": "GLOBAL", "ownerOemId": None,
                         "validFrom": "2026-06-30T16:00:00Z", "validTo": None,
                         "deletedAt": "2026-09-28T00:00:00Z"}]

        repository = GapRepository()
        for number, start, published in (
            (836, "2025-12-31T16:00:00Z", "2026-01-02T00:00:00Z"),
            (837, "2026-05-31T16:00:00Z", "2026-10-02T00:00:00Z"),
        ):
            await repository.save("tou-plans", {"release": {
                "categoryCode": "TOU_PLAN", "objectId": uid(number + 100),
                "releaseId": uid(number), "version": 1, "scopeType": "GLOBAL",
                "ownerOemId": None, "status": "PUBLISHED", "schemaVersion": "3.0.0",
                "businessMonth": "2026-01" if number == 836 else "2026-06", "businessEndMonth": "2026-06" if number == 836 else "2026-07", "validFrom": start, "validTo": None, "publishedAt": published,
                "sourceRefs": [{"sourceTypeCode": "APPROVED_BASE_TABLE"}],
            }, "data": {"priceAreaObjectId": area_id, "applicableCities": ["ALL"],
                        "applicableUserCategories": [], "applicableUserTypes": [],
                        "periods": [{"month": month, "dayTypeCode": "ALL_DAYS",
                                     "startMinute": 0, "endMinute": 1440, "tierCode": "FLAT",
                                     "order": month} for month in range(1, 13)]}})
        service = CatalogService(repository)
        assert (await service.select_price_area_effective("tou-plans", area_id, "2026-06", country_code="CN"))["record"]["release"]["releaseId"] == uid(837)
        assert (await service.select_price_area_effective("tou-plans", area_id, "2026-07", country_code="CN"))["status"] == "MISSING"
        assert (await service.select_price_area_effective("tou-plans", area_id, "2026-10", country_code="CN"))["status"] == "MISSING"

    asyncio.run(scenario())


def test_postgres_tou_snapshot_reads_mapping_records_and_gaps_in_one_transaction() -> None:
    async def scenario() -> None:
        class SnapshotConnection:
            def __init__(self, countries: tuple[str, str] = ("CN", "CN")) -> None:
                self.active = False
                self.closed = False
                self.reads: list[str] = []
                self.countries = countries

            def transaction(self, *, isolation: str, readonly: bool):
                assert isolation == "repeatable_read" and readonly is True
                connection = self

                class Transaction:
                    async def __aenter__(self):
                        connection.active = True

                    async def __aexit__(self, *_):
                        connection.active = False

                return Transaction()

            async def fetchrow(self, query: str, *_):
                assert self.active
                self.reads.append("mapping")
                return {"source_price_area_object_id": uid(741)}

            async def fetchval(self, query: str, *_):
                assert self.active
                if "to_regclass('public.catalog_price_area_country')" in query:
                    self.reads.append("identity-table")
                    return "catalog_price_area_country"
                assert "FROM public.catalog_object" in query
                self.reads.append("source-live")
                return True

            async def fetch(self, query: str, *_):
                assert self.active
                if "FROM public.catalog_price_area_country" in query:
                    self.reads.append("country-pair")
                    return [{"country_code": country} for country in self.countries]
                if "tou_v4_boundary" in query:
                    self.reads.append("exact-boundary")
                    return []
                if "catalog_current_absence" in query:
                    self.reads.append("gap")
                    return []
                if "catalog_tou_monthly_stop" in query:
                    self.reads.append("stop")
                    return [{"scope_type": "GLOBAL", "owner_oem_id": None,
                             "valid_from": datetime(2026, 7, 1, tzinfo=timezone.utc),
                             "stopped_at": datetime(2026, 9, 1, tzinfo=timezone.utc),
                             "stop_order": 8}]
                self.reads.append("formal")
                return [{"release_id": uid(742), "tou_publish_order": 7}]

            async def close(self) -> None:
                assert not self.active
                self.closed = True

        connection = SnapshotConnection()
        repository = PostgresCatalogRepository("unused")

        async def connect():
            return connection

        async def hydrate(conn, rows):
            assert conn is connection and conn.active
            return [{"release": {"releaseId": row["release_id"]}} for row in rows]

        repository._connection = connect
        repository._hydrate_many = hydrate
        source, records, gaps = await repository.get_tou_effective_snapshot(uid(740))
        assert source == uid(741)
        assert records == [{"release": {"releaseId": uid(742), "touPublishOrder": 7}}]
        assert gaps == [{"categoryCode": "TOU_PLAN", "reason": "STOPPED", "scopeType": "GLOBAL",
                         "ownerOemId": None, "validFrom": "2026-07-01T00:00:00Z",
                         "validTo": None, "stoppedAt": "2026-09-01T00:00:00Z",
                         "stopOrder": 8}]
        assert connection.reads == ["mapping", "identity-table", "source-live", "country-pair", "formal", "gap", "stop", "exact-boundary"]
        assert connection.closed
        cross_country = SnapshotConnection(("CN", "VN"))

        async def cross_connect():
            return cross_country

        repository._connection = cross_connect
        with pytest.raises(CatalogRuntimeError) as error:
            await repository.get_tou_effective_snapshot(uid(740))
        assert error.value.code == "COUNTRY_SCOPE_CONFLICT"
        assert cross_country.reads == ["mapping", "identity-table", "source-live", "country-pair"]
        assert cross_country.closed

    asyncio.run(scenario())


def test_legacy_inactivate_cannot_reactivate_older_current_tou() -> None:
    async def scenario() -> None:
        repository = InMemoryCatalogRepository()
        await repository.save("tou-plans", {"release": {
            "categoryCode": "TOU_PLAN", "objectId": uid(751), "releaseId": uid(752),
            "version": 1, "scopeType": "GLOBAL", "ownerOemId": None,
            "status": "PUBLISHED", "schemaVersion": "3.0.0",
            "validFrom": "2026-09-30T16:00:00Z", "validTo": None,
            "publishedAt": "2026-10-02T00:00:00Z", "sourceRefs": [],
        }, "data": {"priceAreaObjectId": uid(750), "applicableCities": ["ALL"],
                    "applicableUserCategories": [], "applicableUserTypes": [],
                    "periods": [{"month": month, "dayTypeCode": "ALL_DAYS", "startMinute": 0,
                                 "endMinute": 1440, "tierCode": "FLAT", "order": month}
                                for month in range(1, 13)]}})
        with pytest.raises(CatalogRuntimeError) as caught:
            await CatalogService(repository).inactivate("tou-plans", uid(752), uid(900))
        assert caught.value.code == "TOU_MONTHLY_INACTIVATION_REQUIRED"
        assert (await repository.get(uid(752)))[1]["release"]["status"] == "PUBLISHED"

    asyncio.run(scenario())


@pytest.mark.parametrize("category,data,schema_version", [
    ("ADMIN_REGION", {"regionCode": "REGION_SYNTHETIC", "displayName": "Synthetic", "level": "COUNTRY", "parentRegionReleaseId": None, "active": True}, "1.0.0"),
    ("PRICE_AREA", {"priceAreaCode": "PA_SYNTHETIC", "displayName": "Synthetic"}, "1.0.0"),
    ("REGION_PRICE_AREA_BINDING", {"regionObjectId": uid(755), "gridAreaObjectId": None,
                                    "priceAreaObjectId": uid(756), "coverageType": "PROVINCE_DEFAULT", "isDefault": True}, "2.0.0"),
])
def test_geo_current_inactivate_requires_monthly_semantics(category: str, data: dict[str, object], schema_version: str) -> None:
    async def scenario() -> None:
        repository = InMemoryCatalogRepository()
        await repository.save("geo-grid", {"release": {
            "contractVersion": "1.0.0", "categoryCode": category, "objectId": uid(753), "releaseId": uid(754),
            "version": 1, "scopeType": "GLOBAL", "ownerOemId": None,
            "status": "PUBLISHED", "schemaVersion": schema_version,
            "validFrom": "2026-01-01T00:00:00Z", "validTo": None,
            "sourceRefs": [{"sourceId": uid(757), "sourceTypeCode": "SYNTHETIC_SOURCE", "locator": "synthetic://geo-stop-guard"}],
            "createdAt": "2026-01-01T00:00:00Z", "createdBy": uid(900),
            "publishedAt": "2026-01-01T00:00:00Z", "publishedBy": uid(900),
        }, "data": data})
        with pytest.raises(CatalogRuntimeError) as caught:
            await CatalogService(repository).inactivate("geo-grid", uid(754), uid(900))
        assert caught.value.code == "GEO_MONTHLY_INACTIVATION_REQUIRED"
        assert (await repository.get(uid(754)))[1]["release"]["status"] == "PUBLISHED"

    asyncio.run(scenario())


def test_deleted_geo_binding_gap_does_not_fall_back_to_older_area() -> None:
    province_id, city_id, area_id = uid(760), uid(761), uid(762)

    def release(category: str, object_id: str, release_id: str, start: str, schema: str = "1.0.0") -> dict[str, object]:
        return {"categoryCode": category, "objectId": object_id, "releaseId": release_id,
                "version": 1, "scopeType": "GLOBAL", "ownerOemId": None,
                "status": "PUBLISHED", "schemaVersion": schema,
                "validFrom": start, "validTo": None, "publishedAt": "2026-01-02T00:00:00Z"}

    regions = [
        {"release": release("ADMIN_REGION", province_id, uid(763), "2025-12-31T16:00:00Z"),
         "data": {"regionCode": "CN_P_TEST", "level": "PROVINCE", "parentRegionReleaseId": None, "active": True}},
        {"release": release("ADMIN_REGION", city_id, uid(764), "2025-12-31T16:00:00Z"),
         "data": {"regionCode": "CN_C_TEST", "level": "CITY", "parentRegionReleaseId": uid(763), "active": True}},
    ]
    areas = [
        {"release": release("PRICE_AREA", area_id, uid(765), "2025-12-31T16:00:00Z"),
         "data": {"priceAreaCode": "PA_TEST", "displayName": "Test area"}},
        {"release": release("PRICE_AREA", uid(768), uid(769), "2025-12-31T16:00:00Z"),
         "data": {"priceAreaCode": "PA_PROVINCE_DEFAULT", "displayName": "Province default"}},
    ]
    bindings = []
    bindings.append({"release": release("REGION_PRICE_AREA_BINDING", uid(870), uid(770),
                                         "2025-12-31T16:00:00Z", "2.0.0"),
                     "data": {"regionObjectId": province_id, "gridAreaObjectId": None,
                              "priceAreaObjectId": uid(768), "coverageType": "PROVINCE_DEFAULT",
                              "isDefault": True}})
    for number, start in ((766, "2025-12-31T16:00:00Z"), (767, "2026-09-30T16:00:00Z")):
        bindings.append({"release": release("REGION_PRICE_AREA_BINDING", uid(number + 100), uid(number), start, "2.0.0"),
                         "data": {"regionObjectId": city_id, "gridAreaObjectId": None,
                                  "priceAreaObjectId": area_id, "coverageType": "COMBINATION", "isDefault": False}})
    gaps = [{"categoryCode": "REGION_PRICE_AREA_BINDING", "scopeType": "GLOBAL", "ownerOemId": None,
             "regionObjectId": city_id, "coverageType": "COMBINATION",
             "validFrom": "2026-06-30T16:00:00Z", "validTo": "2026-09-30T16:00:00Z"}]

    def resolved(month_start: str) -> dict[str, object]:
        return resolve_actual_price_area(
            province_object_id=province_id, city_object_id=city_id, county_object_id=None,
            grid_area_object_id=None, effective_at=month_start,
            admin_regions=regions, price_areas=areas, bindings=bindings,
            absences=gaps,
        )

    assert resolved("2026-06-01T00:00:00Z")["status"] == "RESOLVED"
    assert resolved("2026-07-01T00:00:00Z")["status"] == "NO_EFFECTIVE_RELEASE"
    assert resolved("2026-10-01T00:00:00Z")["status"] == "RESOLVED"
    area_gap = [{"categoryCode": "PRICE_AREA", "scopeType": "GLOBAL", "ownerOemId": None,
                 "priceAreaCode": "PA_TEST", "validFrom": "2026-06-30T16:00:00Z",
                 "validTo": "2026-09-30T16:00:00Z"}]
    assert resolve_actual_price_area(
        province_object_id=province_id, city_object_id=city_id, county_object_id=None,
        grid_area_object_id=None, effective_at="2026-07-01T00:00:00Z",
        admin_regions=regions, price_areas=areas, bindings=bindings,
        absences=area_gap,
    )["status"] == "NO_EFFECTIVE_RELEASE"

    async def scenario() -> None:
        from yhcpower_platform.catalog_runtime.geo_read import GeoReadSnapshot
        service = CatalogService(GeoReadSnapshot(regions + areas + bindings, gaps, {area_id: 'CN'}))
        async def cn_options(country_code: str, effective_at: str, **selection) -> dict[str, object]:
            assert country_code == "CN"
            return {"regions": [{"regionObjectId": province_id}, {"regionObjectId": city_id}],
                    "priceAreas": [{"priceAreaObjectId": area["release"]["objectId"]} for area in areas]}
        service.list_published_geo_options = cn_options
        result = await service.resolve_price_area(
            country_code="CN", province_object_id=province_id, city_object_id=city_id,
            county_object_id=None, grid_area_object_id=None,
            effective_at="2026-07-01T00:00:00Z")
        assert result["status"] == "NO_EFFECTIVE_RELEASE"

    asyncio.run(scenario())


def test_geo_reference_validation_ignores_price_area_hidden_by_current_gap() -> None:
    async def scenario() -> None:
        class Connection:
            def __init__(self) -> None:
                self.active = False
                self.closed = False
                self.gap_checked = False

            def transaction(self, *, isolation: str, readonly: bool):
                assert isolation == "repeatable_read" and readonly is True
                connection = self

                class Transaction:
                    async def __aenter__(self):
                        connection.active = True

                    async def __aexit__(self, *_):
                        connection.active = False

                return Transaction()

            async def fetch(self, query: str, *_):
                assert self.active
                return [{"release_id": uid(779), "status": "PUBLISHED", "valid_from": datetime(2026, 1, 1, tzinfo=timezone.utc),
                         "valid_to": None, "category_code": "PRICE_AREA", "scope_type": "GLOBAL",
                         "owner_oem_id": None, "price_area_code": "PA_TEST", "version": 1,
                         "published_at": datetime(2026, 1, 2, tzinfo=timezone.utc)}]

            async def fetchval(self, query: str, *_):
                assert self.active and "catalog_current_absence" in query
                self.gap_checked = True
                return True

            async def close(self) -> None:
                assert not self.active
                self.closed = True

        connection = Connection()
        repository = PostgresCatalogRepository("unused")

        async def connect():
            return connection

        repository._connection = connect
        assert await repository.get_latest_published_geo_object(uid(778)) is None
        assert connection.gap_checked and connection.closed

    asyncio.run(scenario())


def test_approved_tou_expired_successor_does_not_reactivate_old_base() -> None:
    async def scenario() -> None:
        repository = InMemoryCatalogRepository()
        service = CatalogService(repository)
        area_id = uid(700)
        for object_number, start, end in ((800, "2023-01-01T00:00:00Z", None),
                                           (810, "2025-06-01T00:00:00Z", "2026-01-01T00:00:00Z")):
            await repository.save("tou-plans", {"release": {
                "categoryCode": "TOU_PLAN", "objectId": uid(object_number),
                "releaseId": uid(object_number + 1), "version": 1,
                "scopeType": "GLOBAL", "ownerOemId": None, "status": "PUBLISHED",
                "schemaVersion": "3.0.0", "businessMonth": "2023-01" if object_number == 800 else "2025-06", "businessEndMonth": "2025-06" if object_number == 800 else "2026-01", "validFrom": start, "validTo": end,
                "publishedAt": "2026-09-27T00:00:00Z",
                "sourceRefs": [{"sourceTypeCode": "APPROVED_BASE_TABLE"}],
            }, "data": {"priceAreaObjectId": area_id, "applicableCities": ["ALL"],
                         "applicableUserCategories": [], "applicableUserTypes": [],
                         "periods": [{"month": month, "dayTypeCode": "ALL_DAYS",
                                      "startMinute": 0, "endMinute": 1440, "tierCode": "FLAT", "order": month}
                                     for month in range(1, 13)]}})
        assert (await service.select_price_area_effective("tou-plans", area_id, "2024-07", country_code="CN"))["record"]["release"]["releaseId"] == uid(801)
        assert (await service.select_price_area_effective("tou-plans", area_id, "2025-07", country_code="CN"))["record"]["release"]["releaseId"] == uid(811)
        assert (await service.select_price_area_effective("tou-plans", area_id, "2026-07", country_code="CN"))["status"] == "MISSING"

    asyncio.run(scenario())




def test_v3_tou_all_and_city_specific_applicability_is_ambiguous() -> None:
    async def scenario() -> None:
        repository = InMemoryCatalogRepository()
        service = CatalogService(repository)
        for object_number, cities in ((800, ["ALL"]), (810, ["北京市"])):
            await repository.save("tou-plans", {"release": {"businessMonth": "2026-01", "categoryCode": "TOU_PLAN", "objectId": uid(object_number), "releaseId": uid(object_number + 1), "version": 1, "scopeType": "GLOBAL", "ownerOemId": None, "status": "PUBLISHED", "schemaVersion": "3.0.0", "validFrom": "2025-12-31T16:00:00Z", "validTo": None, "publishedAt": "2026-01-01T00:00:00Z"}, "data": {"priceAreaObjectId": uid(700), "applicableCities": cities, "applicableUserCategories": ["工商业用电"], "applicableUserTypes": ["单一制"], "periods": [{"month": 1}]}})
        with pytest.raises(CatalogRuntimeError) as error:
            await service.select_price_area_effective("tou-plans", uid(700), "2026-01", country_code="CN", city="北京市", user_category="工商业用电", user_type="单一制")
        assert error.value.code == "AMBIGUOUS_EFFECTIVE_RELEASE"

    asyncio.run(scenario())


def test_tou_cross_format_overlap_is_conflict_for_every_enterprise_dimension() -> None:
    async def scenario() -> None:
        repository = InMemoryCatalogRepository()
        service = CatalogService(repository)
        area_id = uid(700)
        base = {"release": {"businessMonth": "2026-01", "categoryCode": "TOU_PLAN", "objectId": uid(800), "releaseId": uid(801),
                "version": 1, "scopeType": "GLOBAL", "ownerOemId": None, "status": "PUBLISHED",
                "schemaVersion": "3.0.0", "validFrom": "2025-12-31T16:00:00Z", "validTo": None,
                "publishedAt": "2026-01-01T00:00:00Z", "sourceRefs": [{"sourceTypeCode": "APPROVED_BASE_TABLE"}]},
                "data": {"priceAreaObjectId": area_id, "applicableCities": ["ALL"],
                         "applicableUserCategories": [], "applicableUserTypes": [],
                         "periods": [{"month": 1, "tierCode": "FLAT"}]}}
        exception = {"release": {**base["release"], "objectId": uid(810), "releaseId": uid(811),
                    "schemaVersion": "4.0.0", "sourceRefs": [{"sourceTypeCode": "POLICY_DOCUMENT"}]},
                    "data": {"priceAreaObjectId": area_id, "userCategory": "大工业用电",
                             "userType": "常规代理购电", "billingMode": "两部制", "voltageLevel": "35千伏",
                             "periods": [{"month": 1, "tierCode": "PEAK"}]}}
        await repository.save("tou-plans", base)
        await repository.save("tou-plans", exception)
        for voltage in ("35千伏", "110千伏", None):
            with pytest.raises(CatalogRuntimeError) as conflict:
                await service.select_price_area_effective("tou-plans", area_id, "2026-01", country_code="CN", voltage_level=voltage)
            assert conflict.value.code == "AMBIGUOUS_EFFECTIVE_RELEASE"

    asyncio.run(scenario())


def test_tou_same_month_correction_replaces_previous_formal_value() -> None:
    async def scenario() -> None:
        repository = InMemoryCatalogRepository()
        service = CatalogService(repository)
        data = {"priceAreaObjectId": uid(700), "priceAreaReleaseId": uid(701),
                "displayName": "例外时段", "userCategory": "大工业用电", "userType": "常规代理购电",
                "billingMode": "两部制", "voltageLevel": "35千伏", "periods": []}
        first_request = request("TOU_PLAN", data).model_dump(by_alias=True)
        first_request["validFrom"] = "2026-01-01T00:00:00Z"
        first = await service.create_draft("tou-plans", CatalogDraftRequest.model_validate(first_request), uid(900), schema_version="4.0.0")
        await service.publish("tou-plans", first["release"]["releaseId"], uid(900))
        second = await service.create_draft("tou-plans", CatalogDraftRequest.model_validate(first_request), uid(901), schema_version="4.0.0")
        published = await service.publish("tou-plans", second["release"]["releaseId"], uid(901))
        assert published["release"]["releaseId"] == second["release"]["releaseId"]
        assert await repository.get(first["release"]["releaseId"]) is None
        assert len([r for r in await repository.list("tou-plans") if r["release"]["status"] == "PUBLISHED"]) == 1

    asyncio.run(scenario())


@pytest.mark.parametrize("valid_from,valid_to", [
    ("2026-07-14T16:00:00Z", None),
    ("2026-06-30T16:00:00Z", "2026-07-14T16:00:00Z"),
])
def test_tou_explicit_business_month_ignores_partial_technical_timestamps(valid_from: str, valid_to: str | None) -> None:
    async def scenario() -> None:
        repository = InMemoryCatalogRepository()
        service = CatalogService(repository)
        data = {"priceAreaObjectId": uid(700), "priceAreaReleaseId": uid(701),
                "displayName": "例外时段", "userCategory": "工商业用电",
                "userType": "常规代理购电", "billingMode": "单一制",
                "voltageLevel": "1-10千伏", "periods": []}
        payload = request("TOU_PLAN", data).model_dump(by_alias=True)
        payload["validFrom"] = valid_from
        payload["validTo"] = valid_to
        draft = await service.create_draft("tou-plans", CatalogDraftRequest.model_validate(payload),
            uid(900), schema_version="4.0.0")
        published = await service.publish("tou-plans", draft["release"]["releaseId"], uid(900))
        assert published["release"]["businessMonth"] == "2026-01"
        assert published["release"].get("businessEndMonth") is None
        assert published["release"]["validFrom"] == valid_from
        assert published["release"]["validTo"] == valid_to

    asyncio.run(scenario())


def test_tou_shared_source_does_not_use_enterprise_exception_override() -> None:
    class SharedSourceRepository(InMemoryCatalogRepository):
        async def resolve_tou_source_area(self, price_area_object_id: str) -> str:
            return uid(700) if price_area_object_id in (uid(701), uid(702)) else price_area_object_id

    async def scenario() -> None:
        repository = SharedSourceRepository()
        service = CatalogService(repository)
        common = {"businessMonth": "2026-01", "categoryCode": "TOU_PLAN", "version": 1, "scopeType": "GLOBAL",
                  "ownerOemId": None, "status": "PUBLISHED", "validFrom": "2025-12-31T16:00:00Z",
                  "validTo": None, "publishedAt": "2026-01-02T00:00:00Z", "sourceRefs": []}
        await repository.save("tou-plans", {"release": {**common, "objectId": uid(800),
            "releaseId": uid(801), "schemaVersion": "3.0.0", "sourceRefs": [{"sourceTypeCode": "APPROVED_BASE_TABLE"}]},
            "data": {"priceAreaObjectId": uid(700), "applicableCities": ["ALL"],
                     "applicableUserCategories": [], "applicableUserTypes": [],
                     "periods": [{"month": 1, "tierCode": "FLAT"}]}})
        await repository.save("tou-plans", {"release": {**common, "objectId": uid(810),
            "releaseId": uid(811), "schemaVersion": "4.0.0"},
            "data": {"priceAreaObjectId": uid(701), "userCategory": "工商业用电",
                     "userType": "常规代理购电", "billingMode": "单一制", "voltageLevel": "1-10千伏",
                     "periods": [{"month": 1, "tierCode": "PEAK"}]}})
        dimensions = {"country_code": "CN", "user_category": "工商业用电", "user_type": "常规代理购电",
                      "billing_mode": "单一制", "voltage_level": "1-10千伏"}
        target = await service.select_price_area_effective("tou-plans", uid(701), "2026-01", **dimensions)
        neighbor = await service.select_price_area_effective("tou-plans", uid(702), "2026-01", **dimensions)
        partial = await service.select_price_area_effective("tou-plans", uid(701), "2026-01", country_code="CN",
            user_category="工商业用电", user_type="常规代理购电")
        assert (target["record"]["release"]["releaseId"], target["matchType"], target["sourcePriceAreaObjectId"]) == (uid(801), "AREA_DEFAULT", uid(700))
        assert (neighbor["record"]["release"]["releaseId"], neighbor["matchType"]) == (uid(801), "AREA_DEFAULT")
        assert partial["record"]["release"]["releaseId"] == uid(801)

    asyncio.run(scenario())


def test_normalized_tou_missing_month_and_stop_never_borrow_old_format() -> None:
    async def scenario() -> None:
        repository = InMemoryCatalogRepository()
        service = CatalogService(repository)
        await repository.save("tou-plans", normalized_tou(801, uid(701), "2026-01", "2026-07"))
        current = normalized_tou(811, uid(701), "2026-07", "2026-11", "2026-10", (7, 9))
        current["release"]["schemaVersion"] = "4.0.0"
        current["data"].update(userCategory="source only", voltageLevel="source only")
        await repository.save("tou-plans", current)
        for month, status in (("2026-07", "RESOLVED"), ("2026-08", "MISSING"), ("2026-10", "STOPPED"), ("2026-11", "MISSING")):
            result = await service.select_price_area_effective("tou-plans", uid(701), month, country_code="CN", voltage_level="different")
            assert result["status"] == status
            if month in ("2026-07", "2026-08"):
                assert result["record"]["release"]["releaseId"] == uid(811)
            else: assert result["record"] is None
    asyncio.run(scenario())


def test_tou_current_projection_ignores_source_city_labels() -> None:
    async def scenario() -> None:
        repository = InMemoryCatalogRepository()
        service = CatalogService(repository)
        for version, release_number, cities in ((2, 802, ["北京市"]),):
            await repository.save("tou-plans", {"release": {"businessMonth": "2023-01", "categoryCode": "TOU_PLAN", "objectId": uid(800), "releaseId": uid(release_number), "version": version, "scopeType": "GLOBAL", "ownerOemId": None, "status": "INACTIVE" if version == 1 else "PUBLISHED", "schemaVersion": "3.0.0", "validFrom": "2022-12-31T16:00:00Z", "validTo": None, "publishedAt": f"2026-09-0{version}T00:00:00Z"}, "data": {"priceAreaObjectId": uid(700), "applicableCities": cities, "applicableUserCategories": ["工商业用电"], "applicableUserTypes": ["单一制"], "periods": [{"month": 1}]}})
        beijing = await service.select_price_area_effective("tou-plans", uid(700), "2023-01", country_code="CN", city="北京市", user_category="工商业用电", user_type="单一制")
        assert beijing["record"]["release"]["releaseId"] == uid(802)
        other = await service.select_price_area_effective("tou-plans", uid(700), "2023-01", country_code="CN", city="天津市", user_category="工商业用电", user_type="单一制")
        assert other["status"] == "RESOLVED"
        assert other["record"]["release"]["releaseId"] == uid(802)  # TOU source city labels are nonbinding.

    asyncio.run(scenario())


def test_tou_normalized_stop_does_not_reactivate_removed_review() -> None:
    async def scenario() -> None:
        repository = InMemoryCatalogRepository()
        service = CatalogService(repository)
        for version, release_number, status in ((2, 802, "INACTIVE"),):
            await repository.save("tou-plans", {"release": {"businessMonth": "2023-01", "stoppedFromMonth": "2023-01", "categoryCode": "TOU_PLAN", "objectId": uid(800), "releaseId": uid(release_number), "version": version, "scopeType": "GLOBAL", "ownerOemId": None, "status": status, "schemaVersion": "3.0.0", "validFrom": "2022-12-31T16:00:00Z", "validTo": None, "publishedAt": f"2026-09-0{version}T00:00:00Z"}, "data": {"priceAreaObjectId": uid(700), "applicableCities": ["ALL"], "applicableUserCategories": ["工商业用电"], "applicableUserTypes": ["单一制"], "periods": [{"month": 1}]}})
        result = await service.select_price_area_effective("tou-plans", uid(700), "2023-01", country_code="CN", city="北京市", user_category="工商业用电", user_type="单一制")
        assert result["status"] == "STOPPED" and result["record"] is None
        with pytest.raises(CatalogRuntimeError) as removed:
            await service.get_consumer("tou-plans", uid(801))
        assert removed.value.code == "NO_EFFECTIVE_RELEASE"

    asyncio.run(scenario())


def test_v3_proxy_grid_zone_is_nonbinding_source_information() -> None:
    async def scenario() -> None:
        repository = InMemoryCatalogRepository()
        service = CatalogService(repository)
        await repository.save("proxy-tariffs", {"release": {"businessMonth": "2026-01", "categoryCode": "PROXY_TARIFF", "objectId": uid(800), "releaseId": uid(801), "version": 1, "scopeType": "GLOBAL", "ownerOemId": None, "status": "PUBLISHED", "schemaVersion": "3.0.0", "validFrom": "2025-12-31T16:00:00Z", "validTo": None, "publishedAt": "2026-01-01T00:00:00Z"}, "data": {"priceAreaObjectId": uid(700), "billingPeriod": "2026-01", "city": "北京市", "gridZone": "来源电网说明", "userCategory": "工商业用电", "userType": "单一制", "voltageLevel": "10千伏", "billingMode": "ENERGY_ONLY", "capacityBand": None, "priceComponent": None, "taxIncluded": True, "rates": [{"tierCode": "FLAT", "energyPrice": 0}]}})
        selected = await service.select_price_area_effective("proxy-tariffs", uid(700), "2026-01", city="北京市", grid_zone="不相同的电网说明", user_category="工商业用电", user_type="单一制", voltage_level="10千伏", billing_mode="ENERGY_ONLY")
        assert selected["status"] == "RESOLVED"
        assert selected["record"]["data"]["gridZone"] == "来源电网说明"

    asyncio.run(scenario())


def test_inactivated_proxy_key_is_stopped_without_hiding_another_voltage() -> None:
    async def scenario() -> None:
        repository = InMemoryCatalogRepository()
        service = CatalogService(repository)
        for object_number, release_number, status, voltage, price in (
            (800, 801, "INACTIVE", "10千伏", 0.31),
            (810, 811, "PUBLISHED", "35千伏", 0.29),
        ):
            await repository.save("proxy-tariffs", {
                "release": {"businessMonth": "2026-06", "stoppedFromMonth": "2026-06" if status == "INACTIVE" else None, "categoryCode": "PROXY_TARIFF", "objectId": uid(object_number),
                            "releaseId": uid(release_number), "version": 1, "scopeType": "GLOBAL",
                            "ownerOemId": None, "status": status, "schemaVersion": "3.0.0",
                            "validFrom": "2026-05-31T16:00:00Z", "validTo": None,
                            "publishedAt": "2026-06-01T00:00:00Z"},
                "data": {"priceAreaObjectId": uid(700), "billingPeriod": "2026-06",
                         "userCategory": "工商业用电", "userType": "常规代理购电",
                         "billingMode": "单一制", "voltageLevel": voltage, "taxIncluded": True,
                         "rates": [{"tierCode": "FLAT", "energyPrice": price}]},
            })
        selected = await service.select_price_area_effective(
            "proxy-tariffs", uid(700), "2026-06", user_category="工商业用电",
            user_type="常规代理购电", billing_mode="单一制", voltage_level="10千伏",
        )
        assert selected["status"] == "STOPPED" and selected["record"] is None
        other = await service.select_price_area_effective(
            "proxy-tariffs", uid(700), "2026-06", user_category="工商业用电",
            user_type="常规代理购电", billing_mode="单一制", voltage_level="35千伏",
        )
        assert other["status"] == "RESOLVED"
        assert other["record"]["release"]["releaseId"] == uid(811)

    asyncio.run(scenario())


def test_v3_proxy_missing_month_does_not_choose_one_of_multiple_empty_placeholders() -> None:
    async def scenario() -> None:
        repository = InMemoryCatalogRepository()
        service = CatalogService(repository)
        for object_number in (800, 810):
            await repository.save("proxy-tariffs", {"release": {"businessMonth": "2026-01", "categoryCode": "PROXY_TARIFF", "objectId": uid(object_number), "releaseId": uid(object_number + 1), "version": 1, "scopeType": "GLOBAL", "ownerOemId": None, "status": "PUBLISHED", "schemaVersion": "3.0.0", "validFrom": "2025-12-31T16:00:00Z", "validTo": None, "publishedAt": "2026-01-01T00:00:00Z"}, "data": {"priceAreaObjectId": uid(700), "billingPeriod": None}})
        result = await service.select_price_area_effective("proxy-tariffs", uid(700), "2026-01")
        assert result["status"] == "MISSING" and result["record"] is None

    asyncio.run(scenario())


@pytest.mark.parametrize("category,schema_version,payload", [
    ("TOU_PLAN", "3.0.0", {"priceAreaObjectId": uid(700), "applicableCities": ["ALL"], "applicableUserCategories": ["工商业用电"], "applicableUserTypes": ["常规代理购电"]}),
    ("PROXY_TARIFF", "3.0.0", {"priceAreaObjectId": uid(700), "billingPeriod": "2026-06", "userCategory": "工商业用电", "userType": "常规代理购电", "voltageLevel": "10千伏", "billingMode": "单一制", "taxIncluded": True}),
    ("REGION_PRICE_AREA_BINDING", "2.0.0", {"regionObjectId": uid(700), "priceAreaObjectId": uid(701), "coverageType": "PROVINCE_DEFAULT"}),
])
def test_publication_rejects_second_current_formal_business_key(category: str, schema_version: str, payload: dict[str, object]) -> None:
    async def scenario() -> None:
        repository = InMemoryCatalogRepository()
        catalog_type = "geo-grid" if category == "REGION_PRICE_AREA_BINDING" else ("tou-plans" if category == "TOU_PLAN" else "proxy-tariffs")
        for object_number, status in ((800, "PUBLISHED"), (810, "DRAFT")):
            await repository.save(catalog_type, {"release": {"categoryCode": category, "objectId": uid(object_number), "releaseId": uid(object_number + 1), "version": 1, "scopeType": "GLOBAL", "ownerOemId": None, "status": status, "schemaVersion": schema_version, "validFrom": "2026-06-01T00:00:00Z", "validTo": None}, "data": dict(payload)})
        draft = (await repository.get(uid(811)))[1]
        draft["release"]["status"] = "PUBLISHED"
        with pytest.raises(CatalogRuntimeError) as conflict:
            await repository.replace(catalog_type, draft)
        assert conflict.value.code == "CURRENT_FORMAL_VALUE_CONFLICT"
        assert (await repository.get(uid(811)))[1]["release"]["status"] == "DRAFT"

    asyncio.run(scenario())


def test_tou_publication_key_ignores_source_applicability_labels() -> None:
    async def scenario() -> None:
        repository = InMemoryCatalogRepository()
        for object_number, status, cities in ((800, "PUBLISHED", ["ALL"]), (810, "DRAFT", ["北京市"])):
            await repository.save("tou-plans", {"release": {
                "categoryCode": "TOU_PLAN", "objectId": uid(object_number),
                "releaseId": uid(object_number + 1), "version": 1,
                "scopeType": "GLOBAL", "ownerOemId": None, "status": status,
                "schemaVersion": "3.0.0", "validFrom": "2026-06-01T00:00:00Z",
                "validTo": None, "sourceRefs": [{"sourceTypeCode": "APPROVED_BASE_TABLE"}],
            }, "data": {"priceAreaObjectId": uid(700), "applicableCities": cities,
                         "applicableUserCategories": [], "applicableUserTypes": []}})
        draft = (await repository.get(uid(811)))[1]
        draft["release"]["status"] = "PUBLISHED"
        with pytest.raises(CatalogRuntimeError) as conflict:
            await repository.replace("tou-plans", draft)
        assert conflict.value.code == "CURRENT_FORMAL_VALUE_CONFLICT"
        assert (await repository.get(uid(811)))[1]["release"]["status"] == "DRAFT"

    asyncio.run(scenario())


def test_non_base_tou_disjoint_applicability_can_publish_for_same_area_and_start() -> None:
    async def scenario() -> None:
        repository = InMemoryCatalogRepository()
        for object_number, status, city in ((800, "PUBLISHED", "北京市"), (810, "DRAFT", "天津市")):
            await repository.save("tou-plans", {"release": {
                "categoryCode": "TOU_PLAN", "objectId": uid(object_number),
                "releaseId": uid(object_number + 1), "version": 1,
                "scopeType": "GLOBAL", "ownerOemId": None, "status": status,
                "schemaVersion": "3.0.0", "validFrom": "2026-06-01T00:00:00Z",
                "validTo": None, "sourceRefs": [{"sourceTypeCode": "MANUAL"}],
            }, "data": {"priceAreaObjectId": uid(700), "applicableCities": [city],
                         "applicableUserCategories": [], "applicableUserTypes": []}})
        draft = (await repository.get(uid(811)))[1]
        draft["release"]["status"] = "PUBLISHED"
        await repository.replace("tou-plans", draft)
        assert (await repository.get(uid(811)))[1]["release"]["status"] == "PUBLISHED"

    asyncio.run(scenario())


def test_review_batch_rejects_duplicate_formal_keys_atomically() -> None:
    async def scenario() -> None:
        repository = InMemoryCatalogRepository()
        records = [{"release": {"categoryCode": "PROXY_TARIFF", "objectId": uid(object_number), "releaseId": uid(object_number + 1), "version": 1, "scopeType": "GLOBAL", "ownerOemId": None, "status": "PUBLISHED", "schemaVersion": "3.0.0", "validFrom": "2026-06-01T00:00:00Z", "validTo": None}, "data": {"priceAreaObjectId": uid(700), "billingPeriod": "2026-06", "userCategory": "工商业用电", "userType": "常规代理购电", "billingMode": "单一制", "voltageLevel": "10千伏", "taxIncluded": True}} for object_number in (800, 810)]
        with pytest.raises(CatalogRuntimeError) as conflict:
            await repository.publish_review_batch({"publicationId": uid(900), "targetCatalogType": "proxy-tariffs"}, records)
        assert conflict.value.code == "CURRENT_FORMAL_VALUE_CONFLICT"
        assert await repository.get(uid(801)) is None
        assert await repository.get(uid(811)) is None

    asyncio.run(scenario())


def test_v3_proxy_same_query_identity_different_objects_never_silently_choose_latest() -> None:
    async def scenario() -> None:
        repository = InMemoryCatalogRepository()
        service = CatalogService(repository)
        area_id = uid(700)
        for object_number, release_number, price, published_at in (
            (800, 801, 0, "2026-01-01T00:00:00Z"),
            (810, 811, 0.2, "2026-02-01T00:00:00Z"),
        ):
            await repository.save("proxy-tariffs", {"release": {"businessMonth": "2026-01",
                "categoryCode": "PROXY_TARIFF", "objectId": uid(object_number), "releaseId": uid(release_number),
                "version": 1, "scopeType": "GLOBAL", "ownerOemId": None, "status": "PUBLISHED",
                "schemaVersion": "3.0.0", "validFrom": "2025-12-31T16:00:00Z", "validTo": None,
                "publishedAt": published_at,
            }, "data": {
                "priceAreaObjectId": area_id, "billingPeriod": "2026-01", "city": None,
                "userCategory": "工商业用电", "userType": None, "voltageLevel": None,
                "billingMode": None, "capacityBand": None, "priceComponent": "ENERGY",
                "taxIncluded": True, "rates": [{"tierCode": "FLAT", "energyPrice": price}],
            }})
        with pytest.raises(CatalogRuntimeError) as ambiguous:
            await service.select_price_area_effective(
                "proxy-tariffs", area_id, "2026-01", user_category="工商业用电", price_component="ENERGY",
            )
        assert ambiguous.value.code == "AMBIGUOUS_EFFECTIVE_RELEASE"
        assert (await service.get_consumer("proxy-tariffs", uid(801)))["record"]["data"]["rates"][0]["energyPrice"] == 0

    asyncio.run(scenario())


def test_v22_identical_price_rows_do_not_select_one_source_as_formal_value() -> None:
    async def scenario() -> None:
        repository = InMemoryCatalogRepository()
        service = CatalogService(repository)
        for object_number, sheet_row in ((800, 21), (810, 22)):
            await repository.save("proxy-tariffs", {"release": {"businessMonth": "2026-08", "businessEndMonth": "2026-09",
                "categoryCode": "PROXY_TARIFF", "objectId": uid(object_number),
                "releaseId": uid(object_number + 1), "version": 1, "scopeType": "GLOBAL",
                "ownerOemId": None, "status": "PUBLISHED", "schemaVersion": "3.0.0",
                "validFrom": "2026-07-31T16:00:00Z", "validTo": "2026-08-31T16:00:00Z",
                "publishedAt": "2026-09-27T00:00:00Z",
            }, "data": {
                "priceAreaObjectId": uid(700), "billingPeriod": "2026-08",
                "userCategory": "一般工商业用电", "userType": "常规代理购电",
                "voltageLevel": "不满1千伏", "billingMode": "单一制",
                "capacityBand": None, "priceComponent": "TOTAL_RETAIL_TOU", "taxIncluded": True,
                "agencyPurchasePriceCnyPerKwh": 0, "rates": [{"tierCode": "FLAT", "energyPrice": 0.3}],
                "components": [{"componentCode": "LINE_LOSS_FEE", "energyPrice": -0.01}],
                "sourceWorkbookSha256": "a" * 64, "sourceSheetRow": sheet_row,
                "sourceLocator": f"article#{sheet_row}",
            }})
        with pytest.raises(CatalogRuntimeError) as conflict:
            await service.select_price_area_effective("proxy-tariffs", uid(700), "2026-08",
                user_category="一般工商业用电", user_type="常规代理购电", billing_mode="单一制", voltage_level="不满1千伏", price_component="TOTAL_RETAIL_TOU", tax_included=True)
        assert conflict.value.code == "AMBIGUOUS_EFFECTIVE_RELEASE"

    asyncio.run(scenario())


def test_v22_different_formal_price_rows_raise_explicit_conflict() -> None:
    async def scenario() -> None:
        repository = InMemoryCatalogRepository()
        service = CatalogService(repository)
        for object_number, price in ((800, 0.3), (810, 0.4)):
            await repository.save("proxy-tariffs", {"release": {"businessMonth": "2026-08", "businessEndMonth": "2026-09",
                "categoryCode": "PROXY_TARIFF", "objectId": uid(object_number),
                "releaseId": uid(object_number + 1), "version": 1, "scopeType": "GLOBAL",
                "ownerOemId": None, "status": "PUBLISHED", "schemaVersion": "3.0.0",
                "validFrom": "2026-07-31T16:00:00Z", "validTo": "2026-08-31T16:00:00Z",
                "publishedAt": "2026-09-27T00:00:00Z",
            }, "data": {
                "priceAreaObjectId": uid(700), "billingPeriod": "2026-08",
                "userCategory": "一般工商业用电", "userType": "常规代理购电",
                "voltageLevel": "不满1千伏", "billingMode": "单一制",
                "capacityBand": None, "priceComponent": "TOTAL_RETAIL_TOU", "taxIncluded": True,
                "agencyPurchasePriceCnyPerKwh": 0, "rates": [{"tierCode": "FLAT", "energyPrice": price}],
                "sourceWorkbookSha256": "a" * 64, "sourceSheetRow": object_number,
            }})
        with pytest.raises(CatalogRuntimeError) as conflict:
            await service.select_price_area_effective("proxy-tariffs", uid(700), "2026-08",
                user_category="一般工商业用电", user_type="常规代理购电", billing_mode="单一制", voltage_level="不满1千伏", price_component="TOTAL_RETAIL_TOU", tax_included=True)
        assert conflict.value.code == "AMBIGUOUS_EFFECTIVE_RELEASE"

    asyncio.run(scenario())


def test_v22_unbound_special_price_area_is_explicit_admin_option() -> None:
    from yhcpower_platform.catalog_runtime.repository import _project_ui_price_areas

    result = _project_ui_price_areas([{"release": {
        "categoryCode": "PRICE_AREA", "objectId": uid(700), "releaseId": uid(701),
        "version": 1, "status": "PUBLISHED", "scopeType": "GLOBAL", "ownerOemId": None,
        "validFrom": "2022-12-31T16:00:00Z", "validTo": None,
    }, "data": {"displayName": "深汕特别合作区", "sourceProvinceCode": "CN_P_44"}}])
    assert result == [{"provinceCode": "44", "objectId": uid(700), "displayName": "深汕特别合作区",
                       "cityNames": [], "isDefault": False}]


def test_admin_historical_combination_area_keeps_its_five_city_labels() -> None:
    from yhcpower_platform.catalog_runtime.repository import _project_ui_price_areas

    old_area, new_area = uid(760), uid(761)
    rows = [{"release": {"categoryCode": "PRICE_AREA", "objectId": area,
            "releaseId": uid(762 + offset), "version": 1, "status": "PUBLISHED",
            "scopeType": "GLOBAL", "ownerOemId": None, "validFrom": "2023-01-01T00:00:00Z",
            "validTo": None}, "data": {"displayName": name, "sourceProvinceCode": "CN_P_44"}}
            for offset, (area, name) in enumerate(((old_area, "珠三角5市"), (new_area, "珠三角6市")))]
    for index, city in enumerate(("广州市", "佛山市", "中山市", "东莞市", "珠海市")):
        region_id = uid(770 + index)
        rows.append({"release": {"categoryCode": "ADMIN_REGION", "objectId": region_id,
            "releaseId": uid(780 + index), "version": 1, "status": "PUBLISHED",
            "scopeType": "GLOBAL", "ownerOemId": None, "validFrom": "2023-01-01T00:00:00Z",
            "validTo": None}, "data": {"regionCode": f"CN_C_44{index:02d}",
            "displayName": city, "level": "CITY", "active": True}})
        for offset, (area, status, start) in enumerate(((old_area, "PUBLISHED", "2023-01-01T00:00:00Z"),
                                                       (old_area, "INACTIVE", "2026-08-01T00:00:00Z"),
                                                       (new_area, "PUBLISHED", "2026-08-01T00:00:00Z"))):
            rows.append({"release": {"categoryCode": "REGION_PRICE_AREA_BINDING",
                "objectId": uid(790 + index * 3 + offset), "releaseId": uid(810 + index * 3 + offset),
                "version": 1, "status": status, "scopeType": "GLOBAL", "ownerOemId": None,
                "schemaVersion": "2.0.0", "validFrom": start, "validTo": None},
                "data": {"regionObjectId": region_id, "priceAreaObjectId": area,
                         "coverageType": "COMBINATION", "isDefault": False}})
    options = _project_ui_price_areas(rows)
    five = next(item for item in options if item["objectId"] == old_area)
    assert set(five["cityNames"]) == {"广州市", "佛山市", "中山市", "东莞市", "珠海市"}


def test_five_city_area_uses_six_city_successor_only_from_transition_month() -> None:
    from datetime import datetime, timezone
    from yhcpower_platform.catalog_runtime.repository import _resolved_combination_area

    five, six = uid(760), uid(761)
    old_start = datetime(2023, 1, 1, tzinfo=timezone.utc)
    switch = datetime(2026, 8, 1, tzinfo=timezone.utc)
    cities = [uid(770 + index) for index in range(5)]
    bindings = []
    for region_id in cities:
        bindings.extend((
            {"region_object_id": region_id, "price_area_object_id": five,
             "status": "PUBLISHED", "valid_from": old_start},
            {"region_object_id": region_id, "price_area_object_id": five,
             "status": "INACTIVE", "valid_from": switch},
            {"region_object_id": region_id, "price_area_object_id": six,
             "status": "PUBLISHED", "valid_from": switch},
        ))
    assert _resolved_combination_area(cities, bindings, datetime(2026, 7, 1, tzinfo=timezone.utc)) == five
    assert _resolved_combination_area(cities, bindings, datetime(2026, 8, 1, tzinfo=timezone.utc)) == six
    assert _resolved_combination_area(cities, bindings, datetime(2026, 9, 1, tzinfo=timezone.utc)) == six
    bindings.append({"region_object_id": cities[0], "price_area_object_id": uid(799),
                     "status": "PUBLISHED", "valid_from": switch})
    assert _resolved_combination_area(cities, bindings, switch) is None


def test_effective_tariff_keeps_requested_area_but_reads_resolved_successor() -> None:
    async def scenario() -> None:
        five, six = uid(760), uid(761)
        class SuccessorRepository(InMemoryCatalogRepository):
            async def list_published_price_area_records(self, catalog_type, price_area_object_id, simulation_month):
                return await super().list_published_price_area_records(catalog_type, six, simulation_month)
        repository = SuccessorRepository()
        await repository.save("proxy-tariffs", {"release": {"businessMonth": "2026-08", "businessEndMonth": "2026-09",
            "categoryCode": "PROXY_TARIFF", "objectId": uid(850), "releaseId": uid(851),
            "version": 1, "scopeType": "GLOBAL", "ownerOemId": None,
            "status": "PUBLISHED", "schemaVersion": "3.0.0",
            "validFrom": "2026-07-31T16:00:00Z", "validTo": "2026-08-31T16:00:00Z",
            "publishedAt": "2026-09-27T00:00:00Z", "sourceRefs": []},
            "data": {"priceAreaObjectId": six, "billingPeriod": "2026-08",
                     "userCategory": "工商业用电", "userType": "常规代理购电",
                     "billingMode": "单一制", "voltageLevel": "1-10千伏",
                     "taxIncluded": True, "rates": [{"tierCode": "FLAT", "energyPrice": "0.5"}],
                     "sourceWorkbookSha256": "a" * 64, "sourceSheetRow": 1}})
        result = await CatalogService(repository).select_price_area_effective(
            "proxy-tariffs", five, "2026-08", user_category="工商业用电",
            user_type="常规代理购电", billing_mode="单一制", voltage_level="1-10千伏")
        assert result["status"] == "RESOLVED"
        assert result["priceAreaObjectId"] == five
        assert result["record"]["data"]["priceAreaObjectId"] == six
    asyncio.run(scenario())


def test_v3_proxy_area_wide_row_matches_project_city_and_cityless_query() -> None:
    async def scenario() -> None:
        repository = InMemoryCatalogRepository()
        service = CatalogService(repository)
        area_id = uid(700)
        await repository.save("proxy-tariffs", {"release": {"businessMonth": "2023-01", "businessEndMonth": "2023-02",
            "categoryCode": "PROXY_TARIFF", "objectId": uid(800), "releaseId": uid(801),
            "version": 1, "scopeType": "GLOBAL", "ownerOemId": None,
            "status": "PUBLISHED", "schemaVersion": "3.0.0",
            "validFrom": "2022-12-31T16:00:00Z", "validTo": "2023-01-31T16:00:00Z",
            "publishedAt": "2026-09-25T00:00:00Z",
        }, "data": {
            "priceAreaObjectId": area_id, "billingPeriod": "2023-01", "city": None,
            "userCategory": "工商业用电", "userType": "常规代理购电用户",
            "voltageLevel": "不满1千伏", "billingMode": "单一制", "capacityBand": None,
            "priceComponent": "TOTAL_RETAIL_TOU", "taxIncluded": True,
            "rates": [{"tierCode": "FLAT", "energyPrice": "0"}],
        }})
        filters = {"user_category": "工商业用电", "user_type": "常规代理购电用户",
                   "voltage_level": "不满1千伏", "billing_mode": "单一制",
                   "price_component": "TOTAL_RETAIL_TOU", "tax_included": True}
        for city in (None, "石家庄市"):
            selected = await service.select_price_area_effective(
                "proxy-tariffs", area_id, "2023-01", city=city, **filters)
            assert selected["status"] == "RESOLVED"
            assert selected["record"]["release"]["releaseId"] == uid(801)

    asyncio.run(scenario())


def test_current_geo_projection_does_not_promote_expired_historical_revision() -> None:
    from yhcpower_platform.catalog_runtime.repository import _project_ui_price_areas

    area_id = uid(700)
    region_id = uid(701)
    binding_id = uid(702)
    def geo(category: str, object_id: str, release_id: str, version: int,
            valid_from: str, valid_to: str | None, data: dict[str, object]) -> dict[str, object]:
        return {"release": {"categoryCode": category, "objectId": object_id,
                            "releaseId": release_id, "version": version,
                            "status": "PUBLISHED", "scopeType": "GLOBAL", "ownerOemId": None,
                            "validFrom": valid_from, "validTo": valid_to,
                            "schemaVersion": "2.0.0" if category == "REGION_PRICE_AREA_BINDING" else "1.0.0"},
                "data": data}
    records = [
        geo("ADMIN_REGION", region_id, uid(711), 1, "2022-12-31T16:00:00Z", None,
            {"regionCode": "CN_C_6108", "displayName": "榆林市", "level": "CITY", "active": True}),
        geo("PRICE_AREA", area_id, uid(712), 1, "2023-05-31T16:00:00Z", None,
            {"priceAreaCode": "PA_PROVINCE_61_YULIN", "displayName": "当前榆林"}),
        geo("PRICE_AREA", area_id, uid(713), 2, "2022-12-31T16:00:00Z", "2023-05-31T16:00:00Z",
            {"priceAreaCode": "PA_PROVINCE_61_YULIN", "displayName": "过期历史名称"}),
        geo("REGION_PRICE_AREA_BINDING", binding_id, uid(714), 1, "2023-05-31T16:00:00Z", None,
            {"regionObjectId": region_id, "priceAreaObjectId": area_id, "isDefault": False}),
        geo("REGION_PRICE_AREA_BINDING", binding_id, uid(715), 2, "2022-12-31T16:00:00Z", "2023-05-31T16:00:00Z",
            {"regionObjectId": region_id, "priceAreaObjectId": area_id, "isDefault": False}),
    ]
    projected = _project_ui_price_areas(records)
    assert next(item for item in projected if item["objectId"] == area_id)["displayName"] == "当前榆林"

    async def scenario() -> None:
        repository = InMemoryCatalogRepository()
        for record in records:
            await repository.save("geo-grid", record)
        assert (await repository.get_latest_published_geo_object(area_id))["release"]["releaseId"] == uid(712)
    asyncio.run(scenario())


def test_geo_current_projection_and_reference_never_revive_expired_successor() -> None:
    from yhcpower_platform.catalog_runtime.repository import _project_ui_price_areas

    area_id = uid(720)
    older = {"release": {"categoryCode": "PRICE_AREA", "objectId": area_id,
             "releaseId": uid(721), "version": 2, "status": "PUBLISHED",
             "scopeType": "GLOBAL", "ownerOemId": None,
             "validFrom": "2023-01-01T00:00:00Z", "validTo": None},
             "data": {"displayName": "旧区域", "sourceProvinceCode": "CN_P_13"}}
    successor = deepcopy(older)
    successor["release"].update({"releaseId": uid(722), "version": 1,
                                 "validFrom": "2025-01-01T00:00:00Z",
                                 "validTo": "2026-01-01T00:00:00Z"})
    successor["data"]["displayName"] = "后继区域"
    assert _project_ui_price_areas([older, successor]) == []

    async def scenario() -> None:
        repository = InMemoryCatalogRepository()
        for record in (older, successor):
            await repository.save("geo-grid", record)
        assert await repository.get_latest_published_geo_object(area_id) is None
    asyncio.run(scenario())


def test_ui_price_area_options_use_latest_province_binding_not_old_default() -> None:
    from yhcpower_platform.catalog_runtime.repository import _project_ui_price_areas

    def record(category: str, object_number: int, release_number: int,
               start: str, data: dict[str, object]) -> dict[str, object]:
        return {"release": {"categoryCode": category, "objectId": uid(object_number),
                "releaseId": uid(release_number), "version": 1,
                "status": "PUBLISHED", "scopeType": "GLOBAL", "ownerOemId": None,
                "schemaVersion": "2.0.0" if category == "REGION_PRICE_AREA_BINDING" else "1.0.0",
                "validFrom": start, "validTo": None}, "data": data}
    start = "2023-01-01T00:00:00Z"
    rows = [
        record("ADMIN_REGION", 730, 731, start, {"regionCode": "CN_P_13", "displayName": "河北", "level": "PROVINCE", "active": True}),
        record("ADMIN_REGION", 732, 733, start, {"regionCode": "CN_C_1301", "displayName": "石家庄", "level": "CITY", "active": True}),
        record("PRICE_AREA", 734, 735, start, {"displayName": "旧区", "sourceProvinceCode": "CN_P_13"}),
        record("PRICE_AREA", 736, 737, start, {"displayName": "新区", "sourceProvinceCode": "CN_P_13"}),
        record("REGION_PRICE_AREA_BINDING", 738, 739, start,
               {"regionObjectId": uid(730), "priceAreaObjectId": uid(734), "coverageType": "PROVINCE_DEFAULT", "isDefault": True}),
        record("REGION_PRICE_AREA_BINDING", 740, 741, "2025-01-01T00:00:00Z",
               {"regionObjectId": uid(730), "priceAreaObjectId": uid(736), "coverageType": "PROVINCE_DEFAULT", "isDefault": True}),
    ]
    options = _project_ui_price_areas(rows)
    assert [item["objectId"] for item in options if item["isDefault"]] == [uid(736)]
    assert [item["cityNames"] for item in options if item["objectId"] == uid(736)] == [["石家庄"]]
    conflicting_successor = deepcopy(rows[-1])
    conflicting_successor["release"].update({"releaseId": uid(742), "version": 2})
    ambiguous_options = _project_ui_price_areas([*rows, conflicting_successor])
    assert [item for item in ambiguous_options if item["isDefault"]] == []
    assert all("石家庄" not in item["cityNames"] for item in ambiguous_options)
    moved_successor = deepcopy(rows[-1])
    moved_successor["release"].update({"releaseId": uid(743), "version": 2,
                                       "validFrom": "2026-01-01T00:00:00Z"})
    moved_successor["data"]["regionObjectId"] = uid(732)
    moved_successor["data"]["coverageType"] = "COMBINATION"
    moved_successor["data"]["isDefault"] = False
    moved_options = _project_ui_price_areas([*rows, moved_successor])
    assert [item for item in moved_options if item["isDefault"]] == []


def test_duplicate_same_start_price_area_is_not_current_ui_or_publish_reference() -> None:
    from yhcpower_platform.catalog_runtime.repository import _project_ui_price_areas

    first = {"release": {"categoryCode": "PRICE_AREA", "objectId": uid(750),
             "releaseId": uid(751), "version": 1, "status": "PUBLISHED",
             "scopeType": "GLOBAL", "ownerOemId": None,
             "validFrom": "2023-01-01T00:00:00Z", "validTo": None},
             "data": {"displayName": "重复区域", "sourceProvinceCode": "CN_P_13"}}
    second = deepcopy(first)
    second["release"].update({"releaseId": uid(752), "version": 2})
    assert _project_ui_price_areas([first, second]) == []

    async def scenario() -> None:
        repository = InMemoryCatalogRepository()
        for row in (first, second):
            await repository.save("geo-grid", row)
        assert await repository.get_latest_published_geo_object(uid(750)) is None
    asyncio.run(scenario())


def test_v3_explicit_empty_tariff_record_remains_visible_as_missing() -> None:
    async def scenario() -> None:
        repository = InMemoryCatalogRepository()
        service = CatalogService(repository)
        area_id = uid(700)
        await repository.save("proxy-tariffs", {"release": {"businessMonth": "2026-09", "categoryCode": "PROXY_TARIFF", "objectId": uid(900), "releaseId": uid(901), "version": 1, "scopeType": "GLOBAL", "ownerOemId": None, "status": "PUBLISHED", "schemaVersion": "3.0.0", "validFrom": "2026-09-01T00:00:00Z", "validTo": None, "publishedAt": "2026-09-01T00:00:00Z"}, "data": {"priceAreaObjectId": area_id, "billingPeriod": None, "city": None, "gridZone": None, "userCategory": None, "userType": None, "voltageLevel": None, "billingMode": None, "capacityBand": None, "rates": []}})
        result = await service.select_price_area_effective("proxy-tariffs", area_id, "2026-01")
        assert result["status"] == "MISSING"
        assert result["record"] is None  # A monthless placeholder is not a current-month record.
    asyncio.run(scenario())


def test_v3_postgres_draft_update_and_partial_publication_in_isolated_database() -> None:
    password = os.getenv("YHC_M25_SCRATCH_PG_PASSWORD")
    if not password:
        pytest.skip("isolated PostgreSQL verification requires an explicit scratch password")

    async def scenario() -> None:
        import asyncpg

        dsn = f"postgresql://yhcpower_app:{quote(password, safe='')}@127.0.0.1:18200/m25_price_area_verify_20260924"
        connection = await asyncpg.connect(dsn)
        try:
            assert await connection.fetchval("SELECT current_database()") == "m25_price_area_verify_20260924"
            assert await connection.fetchval("SELECT max(version) FROM schema_migration") == "000011_actual_price_area"
        finally:
            await connection.close()
        service = CatalogService(PostgresCatalogRepository(dsn))
        area_draft = await service.create_draft("geo-grid", request("PRICE_AREA", {
            "priceAreaCode": "PA_SCRATCH_11", "displayName": "Scratch province default",
        }), uid(900))
        area = await service.publish("geo-grid", area_draft["release"]["releaseId"], uid(900))
        data = {
            "priceAreaObjectId": area["release"]["objectId"], "priceAreaReleaseId": area["release"]["releaseId"],
            "displayName": "Scratch TOU", "applicableCities": [],
            "applicableUserCategories": [], "applicableUserTypes": [], "periods": [],
        }
        tou = await service.create_draft("tou-plans", request("TOU_PLAN", data), uid(900), schema_version="3.0.0")
        tou_request = request("TOU_PLAN", {**data, "displayName": "Scratch TOU revised"}).model_copy(update={"object_id": UUID(tou["release"]["objectId"])})
        await service.update_draft("tou-plans", tou["release"]["releaseId"], tou_request, uid(900))
        tou = await service.publish("tou-plans", tou["release"]["releaseId"], uid(900))
        assert tou["data"]["periods"] == []
        tariff_data = {
            "priceAreaObjectId": area["release"]["objectId"], "priceAreaReleaseId": area["release"]["releaseId"],
            "city": None, "gridZone": None, "userCategory": None, "userType": None,
            "voltageLevel": None, "billingMode": None, "capacityBand": None,
            "billingPeriod": "2026-09", "touPlanReleaseId": None,
            "currency": "CNY", "energyUnit": "CNY/kWh", "taxIncluded": True,
            "rates": [{"tierCode": "FLAT", "energyPrice": 0}],
            "capacityPriceCnyPerKvaMonth": None, "demandPriceCnyPerKwMonth": None,
            "components": [], "priceComponent": None, "dataStatus": None,
            "sourceLevel": None, "sourceName": None, "sourceUrl": None,
            "publishDate": None, "collectDate": None,
        }
        tariff = await service.create_draft("proxy-tariffs", request("PROXY_TARIFF", tariff_data), uid(900), schema_version="3.0.0")
        tariff = await service.publish("proxy-tariffs", tariff["release"]["releaseId"], uid(900))
        exact = await service.get_consumer("proxy-tariffs", tariff["release"]["releaseId"])
        assert exact["record"]["data"]["rates"] == [{"tierCode": "FLAT", "energyPrice": 0.0}]
        assert exact["record"]["data"]["capacityPriceCnyPerKvaMonth"] is None
        assert exact["record"]["data"]["priceAreaObjectId"] == area["release"]["objectId"]

    asyncio.run(scenario())


def test_province_price_area_baseline_requires_one_human_batch_confirmation_and_is_idempotent() -> None:
    async def scenario() -> None:
        service = CatalogService(InMemoryCatalogRepository())
        country = await build_published_region(service)
        for code in ("11", "12"):
            draft = await service.create_draft("geo-grid", request("ADMIN_REGION", {
                "regionCode": f"CN_P_{code}", "displayName": f"Province {code}",
                "level": "PROVINCE", "parentRegionReleaseId": country["release"]["releaseId"], "active": True,
            }), uid(900))
            await service.publish("geo-grid", draft["release"]["releaseId"], uid(900))
        preview = await service.preview_province_price_area_baseline()
        assert preview["provinceCount"] == 2
        assert preview["pendingCount"] == 2
        assert [row["priceAreaCode"] for row in preview["items"]] == ["PA_PROVINCE_11", "PA_PROVINCE_12"]
        assert (await service.list_admin("geo-grid"))["items"] and len((await service.list_admin("geo-grid"))["items"]) == 3
        result = await service.publish_province_price_area_baseline(preview["fingerprint"], uid(900))
        assert result["publishedProvinceCount"] == 2
        assert result["releaseCount"] == 4
        baseline_records = [item for item in (await service.list_admin("geo-grid"))["items"] if item["release"]["categoryCode"] in ("PRICE_AREA", "REGION_PRICE_AREA_BINDING")]
        assert {item["release"]["validFrom"] for item in baseline_records} == {"2022-12-31T16:00:00Z"}
        after = await service.preview_province_price_area_baseline()
        assert after["pendingCount"] == 0
        assert after["publishedCount"] == 2
        assert (await service.publish_province_price_area_baseline(after["fingerprint"], uid(900)))["releaseCount"] == 0

    asyncio.run(scenario())


def test_province_baseline_flags_existing_code_with_different_identity() -> None:
    async def scenario() -> None:
        service = CatalogService(InMemoryCatalogRepository())
        country = await build_published_region(service)
        province = await service.create_draft("geo-grid", request("ADMIN_REGION", {"regionCode": "CN_P_11", "displayName": "北京", "level": "PROVINCE", "parentRegionReleaseId": country["release"]["releaseId"], "active": True}), uid(900))
        await service.publish("geo-grid", province["release"]["releaseId"], uid(900))
        existing = await service.create_draft("geo-grid", request("PRICE_AREA", {"priceAreaCode": "PA_PROVINCE_11", "displayName": "已有北京价格区"}), uid(900))
        await service.publish("geo-grid", existing["release"]["releaseId"], uid(900))
        preview = await service.preview_province_price_area_baseline()
        assert preview["conflictCount"] == 1
        assert preview["items"][0]["status"] == "CONFLICT"

    asyncio.run(scenario())


def test_province_baseline_does_not_revive_inactive_latest_region() -> None:
    async def scenario() -> None:
        repository = InMemoryCatalogRepository()
        service = CatalogService(repository)
        country = await build_published_region(service)
        draft = await service.create_draft("geo-grid", request("ADMIN_REGION", {"regionCode": "CN_P_11", "displayName": "北京", "level": "PROVINCE", "parentRegionReleaseId": country["release"]["releaseId"], "active": True}), uid(900))
        province = await service.publish("geo-grid", draft["release"]["releaseId"], uid(900))
        inactive = deepcopy(province)
        inactive["release"]["releaseId"] = uid(991)
        inactive["release"]["version"] = 2
        inactive["data"]["active"] = False
        await repository.save("geo-grid", inactive)
        assert (await service.preview_province_price_area_baseline())["provinceCount"] == 0

    asyncio.run(scenario())


def test_province_baseline_does_not_revive_latest_inactive_status() -> None:
    async def scenario() -> None:
        repository = InMemoryCatalogRepository()
        service = CatalogService(repository)
        country = await build_published_region(service)
        draft = await service.create_draft("geo-grid", request("ADMIN_REGION", {"regionCode": "CN_P_11", "displayName": "北京", "level": "PROVINCE", "parentRegionReleaseId": country["release"]["releaseId"], "active": True}), uid(900))
        province = await service.publish("geo-grid", draft["release"]["releaseId"], uid(900))
        inactive = deepcopy(province)
        inactive["release"]["releaseId"] = uid(992)
        inactive["release"]["version"] = 2
        inactive["release"]["status"] = "INACTIVE"
        await repository.save("geo-grid", inactive)
        assert (await service.preview_province_price_area_baseline())["provinceCount"] == 0

    asyncio.run(scenario())


def test_price_area_repository_does_not_load_grid_only_coverage() -> None:
    async def scenario() -> None:
        repository = InMemoryCatalogRepository()
        for object_number, region_id, grid_id in ((30, uid(11), None), (31, None, uid(40))):
            await repository.save("geo-grid", {"release": {"categoryCode": "REGION_PRICE_AREA_BINDING", "objectId": uid(object_number), "releaseId": uid(object_number + 100), "version": 1, "schemaVersion": "2.0.0", "status": "PUBLISHED"}, "data": {"regionObjectId": region_id, "gridAreaObjectId": grid_id, "priceAreaObjectId": uid(20), "coverageType": "COMBINATION", "isDefault": False}})
        records = await repository.get_price_area_resolution_records([uid(11)], uid(40))
        assert [item["release"]["objectId"] for item in records["bindings"]] == [uid(30)]

    asyncio.run(scenario())


def test_price_area_repository_includes_descendant_combinations_for_province_request() -> None:
    async def scenario() -> None:
        repository = InMemoryCatalogRepository()
        for number, level, parent in ((10, "PROVINCE", None), (11, "CITY", uid(110)), (12, "COUNTY", uid(111))):
            await repository.save("geo-grid", {"release": {"categoryCode": "ADMIN_REGION", "objectId": uid(number),
                "releaseId": uid(number + 100), "version": 1, "status": "PUBLISHED"},
                "data": {"regionCode": f"REGION_{number}", "displayName": str(number), "level": level,
                         "parentRegionReleaseId": parent, "active": True}})
        for number, region, area, coverage in ((30, uid(10), uid(20), "PROVINCE_DEFAULT"),
                                               (31, uid(12), uid(21), "COMBINATION")):
            await repository.save("geo-grid", {"release": {"categoryCode": "REGION_PRICE_AREA_BINDING",
                "objectId": uid(number), "releaseId": uid(number + 100), "version": 1,
                "schemaVersion": "2.0.0", "status": "PUBLISHED"},
                "data": {"regionObjectId": region, "gridAreaObjectId": None, "priceAreaObjectId": area,
                         "coverageType": coverage, "isDefault": coverage == "PROVINCE_DEFAULT"}})
        records = await repository.get_price_area_resolution_records([uid(10)], None)
        assert {item["release"]["objectId"] for item in records["bindings"]} == {uid(30), uid(31)}
        assert {item["release"]["objectId"] for item in records["adminRegions"]} >= {uid(10), uid(11), uid(12)}

    asyncio.run(scenario())


def test_price_area_repository_loads_later_moved_or_inactivated_binding_versions() -> None:
    async def scenario() -> None:
        repository = InMemoryCatalogRepository()
        for release_number, version, region, status in ((130, 1, uid(11), "PUBLISHED"), (230, 2, uid(13), "INACTIVE")):
            await repository.save("geo-grid", {"release": {"categoryCode": "REGION_PRICE_AREA_BINDING", "objectId": uid(30), "releaseId": uid(release_number), "version": version, "schemaVersion": "2.0.0", "status": status, "scopeType": "GLOBAL", "ownerOemId": None}, "data": {"regionObjectId": region, "gridAreaObjectId": None, "priceAreaObjectId": uid(20), "coverageType": "COMBINATION", "isDefault": False}})
        rows = await repository.get_price_area_resolution_records([uid(11)], None)
        assert {item["release"]["releaseId"] for item in rows["bindings"]} == {uid(130), uid(230)}

    asyncio.run(scenario())
    postgres_source = inspect.getsource(PostgresCatalogRepository.get_price_area_resolution_records)
    assert "cr.status IN ('PUBLISHED','INACTIVE')" in postgres_source
    assert "cr2.object_id=cr.object_id" in postgres_source


def test_publish_blocks_tou_overlaps() -> None:
    async def scenario() -> None:
        service = CatalogService(InMemoryCatalogRepository())
        region = await build_published_region(service)
        tou = await service.create_draft("tou-plans", request("TOU_PLAN", {
            "regionReleaseId": region["release"]["releaseId"], "gridAreaReleaseId": None, "displayName": "Synthetic overlap", "userCategoryCode": "INDUSTRIAL_GENERAL", "voltageLevelCode": "VOLTAGE_SYNTHETIC",
            "periods": [
                {"month": 1, "dayTypeCode": "ALL_DAYS", "startMinute": 0, "endMinute": 800, "tierCode": "VALLEY", "order": 1},
                {"month": 1, "dayTypeCode": "ALL_DAYS", "startMinute": 700, "endMinute": 1440, "tierCode": "PEAK", "order": 2},
            ],
        }), uid(900))
        with pytest.raises(CatalogRuntimeError) as overlap:
            await service.publish("tou-plans", tou["release"]["releaseId"], uid(901))
        assert any(issue.code == "TOU_PERIOD_OVERLAP" for issue in overlap.value.issues)
    asyncio.run(scenario())


def test_consumer_list_returns_candidates_and_exact_inactive_release_with_warning() -> None:
    async def scenario() -> None:
        service = CatalogService(InMemoryCatalogRepository())
        region = await build_published_region(service)
        tou = await service.create_draft("tou-plans", request("TOU_PLAN", {
            "regionReleaseId": region["release"]["releaseId"], "gridAreaReleaseId": None, "displayName": "Synthetic TOU", "userCategoryCode": "INDUSTRIAL_GENERAL", "voltageLevelCode": "VOLTAGE_SYNTHETIC",
            "periods": [{"month": 1, "dayTypeCode": "ALL_DAYS", "startMinute": 0, "endMinute": 1440, "tierCode": "FLAT", "order": 1}],
        }), uid(900))
        published = await service.publish("tou-plans", tou["release"]["releaseId"], uid(901))
        candidates = await service.list_consumer("tou-plans", region_release_id=region["release"]["releaseId"])
        assert [item["release"]["releaseId"] for item in candidates["items"]] == [published["release"]["releaseId"]]
        await service.inactivate("tou-plans", published["release"]["releaseId"], uid(902))
        exact = await service.get_consumer("tou-plans", published["release"]["releaseId"])
        assert exact["record"]["release"]["status"] == "INACTIVE"
        assert any(issue["code"] == "CATALOG_RELEASE_INACTIVE" for issue in exact["issues"])
    asyncio.run(scenario())


def test_tou_effective_selection_uses_policy_month_and_latest_same_month_review() -> None:
    async def scenario() -> None:
        repository = InMemoryCatalogRepository()
        service = CatalogService(repository)
        region_id = uid(501)

        async def add(release_number: int, effective: str, published: str, tier: str) -> str:
            release_id = uid(release_number)
            await repository.publish_review_batch(
                {"publicationId": uid(release_number + 1000), "targetCatalogType": "tou-plans"},
                [{"release": {"contractVersion": "1.0.0", "categoryCode": "TOU_PLAN", "objectId": uid(601), "releaseId": release_id, "version": release_number, "scopeType": "GLOBAL", "ownerOemId": None, "status": "PUBLISHED", "validFrom": effective, "validTo": None, "sourceRefs": [], "createdAt": published, "createdBy": uid(900), "publishedAt": published, "publishedBy": uid(900), "schemaVersion": "2.0.0"}, "data": {"regionReleaseId": region_id, "gridAreaReleaseId": None, "displayName": "Synthetic TOU", "applicableCities": ["ALL"], "applicableUserCategories": ["工商业用电"], "applicableUserTypes": ["两部制"], "periods": [{"month": 1, "dayTypeCode": "ALL_DAYS", "startMinute": 0, "endMinute": 1440, "tierCode": tier, "order": 1}]}}],
            )
            return release_id

        old_id = await add(701, "2026-01-01T00:00:00Z", "2026-01-01T01:00:00Z", "FLAT")
        july_id = await add(702, "2026-06-30T16:00:00Z", "2026-06-20T01:00:00Z", "PEAK")
        assert (await service.select_tou_for_month(region_release_id=region_id, simulation_month="2026-06"))["releaseId"] == old_id
        assert (await service.select_tou_for_month(region_release_id=region_id, simulation_month="2026-07"))["releaseId"] == july_id
        revised_id = await add(703, "2026-06-30T16:00:00Z", "2026-07-04T01:00:00Z", "VALLEY")
        assert (await service.select_tou_for_month(region_release_id=region_id, simulation_month="2026-07"))["releaseId"] == revised_id
        assert (await service.get_consumer("tou-plans", july_id))["record"]["data"]["periods"][0]["tierCode"] == "PEAK"
    asyncio.run(scenario())


def test_tou_effective_selection_does_not_guess_grid_scope_or_ignore_valid_to() -> None:
    async def scenario() -> None:
        repository = InMemoryCatalogRepository()
        service = CatalogService(repository)
        region_id = uid(504)
        grid_id = uid(505)
        base = {"contractVersion": "1.0.0", "categoryCode": "TOU_PLAN", "objectId": uid(506), "releaseId": uid(507), "version": 1, "scopeType": "GLOBAL", "ownerOemId": None, "status": "PUBLISHED", "validFrom": "2026-01-01T00:00:00Z", "validTo": "2026-06-30T16:00:00Z", "sourceRefs": [], "createdAt": "2026-01-01T00:00:00Z", "createdBy": uid(900), "publishedAt": "2026-01-01T00:00:00Z", "publishedBy": uid(900), "schemaVersion": "2.0.0"}
        data = {"regionReleaseId": region_id, "gridAreaReleaseId": None, "displayName": "Synthetic TOU", "applicableCities": ["ALL"], "applicableUserCategories": ["工商业用电"], "applicableUserTypes": ["两部制"], "periods": []}
        await repository.publish_review_batch({"publicationId": uid(508), "targetCatalogType": "tou-plans"}, [{"release": base, "data": data}])
        assert (await service.select_tou_for_month(region_release_id=region_id, simulation_month="2026-06"))["releaseId"] == uid(507)
        with pytest.raises(CatalogRuntimeError) as expired:
            await service.select_tou_for_month(region_release_id=region_id, simulation_month="2026-07")
        assert expired.value.code == "NO_EFFECTIVE_RELEASE"
        with pytest.raises(CatalogRuntimeError) as other_grid:
            await service.select_tou_for_month(region_release_id=region_id, grid_area_release_id=grid_id, simulation_month="2026-06")
        assert other_grid.value.code == "NO_EFFECTIVE_RELEASE"

        alternative = {"release": {**base, "objectId": uid(509), "releaseId": uid(510), "validTo": None}, "data": {**data, "applicableCities": ["石家庄市"]}}
        await repository.publish_review_batch({"publicationId": uid(511), "targetCatalogType": "tou-plans"}, [alternative])
        with pytest.raises(CatalogRuntimeError) as ambiguous:
            await service.select_tou_for_month(region_release_id=region_id, simulation_month="2026-06")
        assert ambiguous.value.code == "AMBIGUOUS_EFFECTIVE_RELEASE"
    asyncio.run(scenario())


def test_tou_effective_selection_requires_the_months_exact_geo_release_reference() -> None:
    async def scenario() -> None:
        repository = InMemoryCatalogRepository()
        service = CatalogService(repository)
        historical_region_id, current_region_id = uid(520), uid(521)
        release_id = uid(522)
        record = {"release": {"contractVersion": "1.0.0", "categoryCode": "TOU_PLAN", "objectId": uid(523), "releaseId": release_id, "version": 1, "scopeType": "GLOBAL", "ownerOemId": None, "status": "PUBLISHED", "validFrom": "2026-01-01T00:00:00Z", "validTo": None, "sourceRefs": [], "createdAt": "2026-01-01T00:00:00Z", "createdBy": uid(900), "publishedAt": "2026-01-01T00:00:00Z", "publishedBy": uid(900), "schemaVersion": "2.0.0"}, "data": {"regionReleaseId": historical_region_id, "gridAreaReleaseId": None, "displayName": "Old region TOU", "applicableCities": [], "applicableUserCategories": [], "applicableUserTypes": [], "periods": []}}
        await repository.publish_review_batch({"publicationId": uid(524), "targetCatalogType": "tou-plans"}, [record])

        assert (await service.select_tou_for_month(region_release_id=historical_region_id, simulation_month="2026-06"))["releaseId"] == release_id
        with pytest.raises(CatalogRuntimeError) as current_ref:
            await service.select_tou_for_month(region_release_id=current_region_id, simulation_month="2026-06")
        assert current_ref.value.code == "NO_EFFECTIVE_RELEASE"
        assert (await service.get_consumer("tou-plans", release_id))["record"]["release"]["releaseId"] == release_id
    asyncio.run(scenario())


def test_tariff_publish_requires_published_tou_and_periods_for_billing_month() -> None:
    async def scenario() -> None:
        service = CatalogService(InMemoryCatalogRepository())
        region = await build_published_region(service)
        tou = await service.create_draft("tou-plans", request("TOU_PLAN", {
            "regionReleaseId": region["release"]["releaseId"], "gridAreaReleaseId": None, "displayName": "Synthetic TOU", "userCategoryCode": "INDUSTRIAL_GENERAL", "voltageLevelCode": "VOLTAGE_SYNTHETIC",
            "periods": [{"month": 1, "dayTypeCode": "ALL_DAYS", "startMinute": 0, "endMinute": 1440, "tierCode": "FLAT", "order": 1}],
        }), uid(900))
        tariff_request = request("PROXY_TARIFF", {"regionReleaseId": region["release"]["releaseId"], "gridAreaReleaseId": None, "userCategoryCode": "INDUSTRIAL_GENERAL", "voltageLevelCode": "VOLTAGE_SYNTHETIC", "billingPeriod": "2026-02", "touPlanReleaseId": tou["release"]["releaseId"], "currency": "CNY", "energyUnit": "CNY/kWh", "taxIncluded": True, "rates": [{"tierCode": "FLAT", "energyPrice": 0.2}]})
        tariff = await service.create_draft("proxy-tariffs", tariff_request, uid(900))
        with pytest.raises(CatalogRuntimeError) as draft_reference:
            await service.publish("proxy-tariffs", tariff["release"]["releaseId"], uid(901))
        assert any(issue.code == "TOU_RELEASE_NOT_PUBLISHED" for issue in draft_reference.value.issues)

        await service.publish("tou-plans", tou["release"]["releaseId"], uid(901))
        with pytest.raises(CatalogRuntimeError) as missing_month:
            await service.publish("proxy-tariffs", tariff["release"]["releaseId"], uid(901))
        assert any(issue.code == "TOU_BILLING_MONTH_UNCOVERED" for issue in missing_month.value.issues)
    asyncio.run(scenario())


def test_scope_is_object_identity_and_concurrent_copies_receive_distinct_versions() -> None:
    async def scenario() -> None:
        service = CatalogService(InMemoryCatalogRepository())
        region = await build_published_region(service)
        source = request("ADMIN_REGION", region["data"])
        changed_scope = CatalogDraftRequest.model_validate({**source.model_dump(by_alias=True, mode="json"), "scopeType": "OEM", "ownerOemId": uid(777)})
        draft = await service.copy_to_draft("geo-grid", region["release"]["releaseId"], uid(901))
        with pytest.raises(CatalogRuntimeError) as conflict:
            await service.update_draft("geo-grid", draft["release"]["releaseId"], changed_scope, uid(901))
        assert conflict.value.code == "VERSION_CONFLICT"

        copies = await asyncio.gather(*(service.copy_to_draft("geo-grid", region["release"]["releaseId"], uid(902 + index)) for index in range(8)))
        versions = [item["release"]["version"] for item in copies]
        assert len(set(versions)) == 8
        assert sorted(versions) == list(range(3, 11))
    asyncio.run(scenario())


def test_tou_publish_rejects_wrong_geo_category_and_cross_scope_reference() -> None:
    async def scenario() -> None:
        service = CatalogService(InMemoryCatalogRepository())
        grid = await service.create_draft("geo-grid", request("GRID_AREA", {"gridAreaCode": "GRID_SYNTHETIC", "displayName": "Synthetic grid"}), uid(900))
        grid = await service.publish("geo-grid", grid["release"]["releaseId"], uid(900))
        wrong_category = await service.create_draft("tou-plans", request("TOU_PLAN", {
            "regionReleaseId": grid["release"]["releaseId"], "gridAreaReleaseId": None, "displayName": "Wrong region", "userCategoryCode": "INDUSTRIAL_GENERAL", "voltageLevelCode": "VOLTAGE_SYNTHETIC",
            "periods": [{"month": 1, "dayTypeCode": "ALL_DAYS", "startMinute": 0, "endMinute": 1440, "tierCode": "FLAT", "order": 1}],
        }), uid(900))
        with pytest.raises(CatalogRuntimeError) as category_error:
            await service.publish("tou-plans", wrong_category["release"]["releaseId"], uid(900))
        assert any(issue.code == "CATALOG_REFERENCE_CATEGORY_MISMATCH" for issue in category_error.value.issues)

        oem_region_request = CatalogDraftRequest.model_validate({
            **request("ADMIN_REGION", {"regionCode": "OEM_REGION_SYNTHETIC", "displayName": "OEM region", "level": "COUNTRY", "parentRegionReleaseId": None, "active": True}).model_dump(by_alias=True, mode="json"),
            "scopeType": "OEM", "ownerOemId": uid(777),
        })
        oem_region = await service.create_draft("geo-grid", oem_region_request, uid(900))
        oem_region = await service.publish("geo-grid", oem_region["release"]["releaseId"], uid(900))
        cross_scope = await service.create_draft("tou-plans", request("TOU_PLAN", {
            "regionReleaseId": oem_region["release"]["releaseId"], "gridAreaReleaseId": None, "displayName": "Cross scope", "userCategoryCode": "INDUSTRIAL_GENERAL", "voltageLevelCode": "VOLTAGE_SYNTHETIC",
            "periods": [{"month": 1, "dayTypeCode": "ALL_DAYS", "startMinute": 0, "endMinute": 1440, "tierCode": "FLAT", "order": 1}],
        }), uid(900))
        with pytest.raises(CatalogRuntimeError) as scope_error:
            await service.publish("tou-plans", cross_scope["release"]["releaseId"], uid(900))
        assert any(issue.code == "CATALOG_SCOPE_MISMATCH" for issue in scope_error.value.issues)
    asyncio.run(scenario())


def test_published_tariff_year_lists_distinct_specs_and_preserves_zero_and_null() -> None:
    async def scenario() -> None:
        repository = InMemoryCatalogRepository()
        service = CatalogService(repository)
        area_id = uid(700)

        async def add(number: int, month: str, user_type: str, capacity_band: str | None, flat: str | None) -> None:
            await repository.save("proxy-tariffs", {
                "release": {"businessMonth": month, "categoryCode": "PROXY_TARIFF", "objectId": uid(number), "releaseId": uid(number + 100),
                            "version": 1, "scopeType": "GLOBAL", "ownerOemId": None, "status": "PUBLISHED",
                            "schemaVersion": "3.0.0", "validFrom": "2022-12-31T16:00:00Z", "validTo": None,
                            "publishedAt": "2026-09-26T00:00:00Z", "sourceRefs": []},
                "data": {"priceAreaObjectId": area_id, "billingPeriod": month, "city": None,
                         "userCategory": "工商业代理购电", "userType": user_type,
                         "voltageLevel": "10千伏", "billingMode": "ENERGY_ONLY", "capacityBand": capacity_band,
                         "taxIncluded": True, "pricesCnyPerKwh": {"flat": flat}, "componentsCnyPerKwh": {"proxyPurchase": flat}},
            })

        await add(810, "2026-01", "常规代理购电用户", None, "0")
        await add(820, "2026-01", "1.5倍代理购电用户", None, "0.5")
        await add(830, "2026-02", "常规代理购电用户", "100千伏安以上", None)
        result = await service.list_published_tariff_year(area_id, 2026)
        assert [(item["data"]["billingPeriod"], item["data"]["userType"], item["data"]["capacityBand"])
                for item in result["items"]] == [
            ("2026-01", "1.5倍代理购电用户", None),
            ("2026-01", "常规代理购电用户", None),
            ("2026-02", "常规代理购电用户", "100千伏安以上"),
        ]
        assert result["items"][1]["data"]["pricesCnyPerKwh"]["flat"] == "0"
        assert result["items"][2]["data"]["pricesCnyPerKwh"]["flat"] is None

    asyncio.run(scenario())


def test_v22_decimal_readback_preserves_db_text_null_and_zero():
    from decimal import Decimal
    from yhcpower_platform.catalog_runtime.v22_projection import _number
    assert _number(Decimal('0.123456789123456789')) == '0.123456789123456789'
    assert _number(Decimal('0')) == '0'
    assert _number(None) is None


def test_current_proxy_repository_roundtrip_keeps_decimal_text_and_numeric_binding():
    from collections import defaultdict
    from decimal import Decimal
    class Connection:
        async def fetchrow(self,*_):
            row=defaultdict(lambda:None)
            row.update(price_area_object_id=uid(1),price_area_release_id=uid(2),pending_component_codes=[],
                capacity_price_cny_per_kva_month=Decimal('0'),billing_period='2031-07')
            return row
        async def fetch(self,query,*_):
            return [{'tier_code':'FLAT','energy_price':Decimal('0.123456789123456789')}] if 'rate_v3' in query else []
        async def execute(self,query,*args):
            if 'rate_v3' in query:
                assert args[-1]==Decimal('0.123456789123456789')
                assert isinstance(args[-1],Decimal)
            if 'INSERT INTO proxy_tariff_v3 ' in query:
                assert args[15]==Decimal('0') and args[16] is None
    async def run():
        repository=PostgresCatalogRepository('test://unused')
        connection=Connection()
        data=await repository._hydrate_payload(connection,'PROXY_TARIFF',uid(3),'3.0.0')
        assert data['rates'][0]['energyPrice']=='0.123456789123456789'
        assert data['capacityPriceCnyPerKvaMonth']=='0'
        assert data['demandPriceCnyPerKwMonth'] is None
        await repository._insert_payload(connection,{'release':{'releaseId':uid(3),'categoryCode':'PROXY_TARIFF','schemaVersion':'3.0.0'},'data':data})
    asyncio.run(run())
