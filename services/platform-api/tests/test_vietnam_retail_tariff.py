from __future__ import annotations

import asyncio
from decimal import Decimal
import json
from pathlib import Path
from unittest.mock import AsyncMock

import httpx
import pytest

from yhcpower_platform.catalog_runtime.models import CatalogDraftRequest, CatalogRuntimeError
from yhcpower_platform.catalog_runtime.repository import InMemoryCatalogRepository, PostgresCatalogRepository
from yhcpower_platform.catalog_runtime.service import CatalogService
from yhcpower_platform.main import create_app
from yhcpower_platform.settings import Settings


def uid(number: int) -> str:
    return f"00000000-0000-4000-8000-{number:012d}"


def request(*, country: str = "VN", currency: str = "VND", period: str = "2025-07",
            prices: tuple[int, int, int] = (3640, 1987, 1300),
            voltage_band: str = "LT_6_KV", voltage_band_label: str = "不足 6 kV",
            tiers: tuple[str, ...] = ("PEAK", "FLAT", "VALLEY")) -> CatalogDraftRequest:
    return CatalogDraftRequest.model_validate({
        "categoryCode": "RETAIL_TOU_TARIFF", "objectId": None,
        "scopeType": "GLOBAL", "ownerOemId": None,
        "validFrom": "2025-06-30T17:00:00Z", "validTo": "2025-07-31T17:00:00Z",
        "sourceRefs": [{"sourceId": uid(900), "sourceTypeCode": "OFFICIAL_PUBLICATION",
                        "locator": "https://moit.gov.vn/upload/2005517/fck/files/QD1279-QD-BCT_7917a.pdf"}],
        "data": {
            "countryCode": country, "priceAreaObjectId": uid(120),
            "priceAreaReleaseId": uid(121), "billingPeriod": period,
            "usePurpose": "PRODUCTION", "voltageBand": voltage_band,
            "voltageBandLabel": voltage_band_label,
            "currency": currency, "energyUnit": f"{currency}/kWh", "taxIncluded": False,
            "rates": [{"tierCode": tier, "energyPrice": str(price)}
                      for tier, price in zip(tiers, prices)],
        },
    })


def test_vietnam_retail_tariff_uses_independent_admin_lifecycle_and_precise_vnd_prices() -> None:
    async def scenario() -> None:
        service = CatalogService(InMemoryCatalogRepository())
        draft = await service.create_draft("retail-tou-tariffs", request(), uid(901))
        published = await service.publish("retail-tou-tariffs", draft["release"]["releaseId"], uid(901))
        assert published["release"]["categoryCode"] == "RETAIL_TOU_TARIFF"
        assert published["data"]["rates"] == [
            {"tierCode": "PEAK", "energyPrice": "3640"},
            {"tierCode": "FLAT", "energyPrice": "1987"},
            {"tierCode": "VALLEY", "energyPrice": "1300"},
        ]
        assert published["data"]["currency"] == "VND"
        assert published["data"]["taxIncluded"] is False

    asyncio.run(scenario())


def test_inactivated_retail_month_is_stopped_not_missing() -> None:
    async def scenario() -> None:
        repository = InMemoryCatalogRepository(country_time_zones={"VN": "Asia/Ho_Chi_Minh"})
        repository._price_area_countries[uid(120)] = "VN"
        service = CatalogService(repository)
        draft = await service.create_draft("retail-tou-tariffs", request(), uid(901))
        published = await service.publish("retail-tou-tariffs", draft["release"]["releaseId"], uid(901))
        await service.inactivate("retail-tou-tariffs", published["release"]["releaseId"], uid(901))

        selected = await service.select_retail_tou_effective(
            country_code="VN", price_area_object_id=uid(120), billing_period="2025-07",
            use_purpose="PRODUCTION", voltage_band="LT_6_KV",
        )
        assert selected["status"] == "STOPPED"
        assert selected["record"] is None

    asyncio.run(scenario())


def test_retail_exact_billing_month_does_not_require_country_time_zone() -> None:
    async def scenario() -> None:
        repository = InMemoryCatalogRepository(country_time_zones={})
        repository._price_area_countries[uid(120)] = "VN"
        service = CatalogService(repository)
        draft = await service.create_draft("retail-tou-tariffs", request(), uid(901))
        await service.publish("retail-tou-tariffs", draft["release"]["releaseId"], uid(901))
        july = await service.select_retail_tou_effective(
            country_code="VN", price_area_object_id=uid(120), billing_period="2025-07",
            use_purpose="PRODUCTION", voltage_band="LT_6_KV",
        )
        august = await service.select_retail_tou_effective(
            country_code="VN", price_area_object_id=uid(120), billing_period="2025-08",
            use_purpose="PRODUCTION", voltage_band="LT_6_KV",
        )
        assert july["status"] == "RESOLVED"
        assert july["record"]["data"]["billingPeriod"] == "2025-07"
        assert august["status"] == "MISSING"

    asyncio.run(scenario())


def test_retail_query_rejects_partial_window_even_with_matching_billing_period() -> None:
    async def scenario() -> None:
        repository = InMemoryCatalogRepository(country_time_zones={"VN": "Asia/Ho_Chi_Minh"})
        repository._price_area_countries[uid(120)] = "VN"
        service = CatalogService(repository)
        draft = await service.create_draft("retail-tou-tariffs", request(), uid(901))
        published = await service.publish(
            "retail-tou-tariffs", draft["release"]["releaseId"], uid(901))
        # Bypass publication validation to prove the query itself never serves
        # a damaged or partial-month formal record.
        repository._records[published["release"]["releaseId"]][1]["release"]["validTo"] = "2025-07-14T17:00:00Z"
        selected = await service.select_retail_tou_effective(
            country_code="VN", price_area_object_id=uid(120), billing_period="2025-07",
            use_purpose="PRODUCTION", voltage_band="LT_6_KV",
        )
        assert selected["status"] == "MISSING"

    asyncio.run(scenario())


def test_retail_voltage_names_and_tier_subset_are_area_source_driven() -> None:
    async def scenario() -> None:
        repository = InMemoryCatalogRepository(country_time_zones={"VN": "Asia/Ho_Chi_Minh"})
        repository._price_area_countries[uid(120)] = "VN"
        service = CatalogService(repository)
        draft = await service.create_draft("retail-tou-tariffs", request(
            voltage_band="LOCAL_35_SPECIAL", voltage_band_label="地区来源 35 kV 档",
            tiers=("SHARP", "FLAT"), prices=(4200, 2000, 0)), uid(901))
        await service.publish("retail-tou-tariffs", draft["release"]["releaseId"], uid(901))
        selected = await service.select_retail_tou_effective(country_code="VN", price_area_object_id=uid(120),
            billing_period="2025-07", use_purpose="PRODUCTION", voltage_band="LOCAL_35_SPECIAL")
        assert selected["status"] == "RESOLVED"
        assert selected["record"]["data"]["voltageBandLabel"] == "地区来源 35 kV 档"
        assert [rate["tierCode"] for rate in selected["record"]["data"]["rates"]] == ["SHARP", "FLAT"]

    asyncio.run(scenario())


def test_retail_same_key_cannot_publish_two_formal_objects() -> None:
    async def scenario() -> None:
        repository = InMemoryCatalogRepository(country_time_zones={"VN": "Asia/Ho_Chi_Minh"})
        repository._price_area_countries[uid(120)] = "VN"
        service = CatalogService(repository)
        first = await service.create_draft("retail-tou-tariffs", request(), uid(901))
        await service.publish("retail-tou-tariffs", first["release"]["releaseId"], uid(901))
        second = await service.create_draft("retail-tou-tariffs", request(), uid(901))
        with pytest.raises(CatalogRuntimeError) as raised:
            await service.publish("retail-tou-tariffs", second["release"]["releaseId"], uid(901))
        assert raised.value.code == "CURRENT_FORMAL_VALUE_CONFLICT"

    asyncio.run(scenario())


def test_published_retail_fixes_country_time_zone_in_memory() -> None:
    async def scenario() -> None:
        repository = InMemoryCatalogRepository(country_time_zones={"VN": "Asia/Ho_Chi_Minh"})
        repository._price_area_countries[uid(120)] = "VN"
        service = CatalogService(repository)
        draft = await service.create_draft("retail-tou-tariffs", request(), uid(901))
        await service.publish("retail-tou-tariffs", draft["release"]["releaseId"], uid(901))
        country = CatalogDraftRequest.model_validate({
            "categoryCode": "ADMIN_REGION", "objectId": None, "scopeType": "GLOBAL",
            "ownerOemId": None, "validFrom": "2025-01-01T00:00:00Z", "validTo": None,
            "sourceRefs": [{"sourceId": uid(900), "sourceTypeCode": "SYNTHETIC_SOURCE",
                            "locator": "synthetic://country-zone-change"}],
            "data": {"regionCode": "VN", "displayName": "Vietnam", "level": "COUNTRY",
                     "parentRegionReleaseId": None, "active": True, "timeZone": "Etc/UTC"},
        })
        country_draft = await service.create_draft("geo-grid", country, uid(901), schema_version="2.0.0")
        with pytest.raises(CatalogRuntimeError) as raised:
            await service.publish("geo-grid", country_draft["release"]["releaseId"], uid(901))
        assert raised.value.code == "COUNTRY_TIME_ZONE_IN_USE"
        assert (await repository.get_price_area_locale(uid(120)))["timeZone"] == "Asia/Ho_Chi_Minh"

    asyncio.run(scenario())


def test_country_v2_rejects_oem_scope_before_draft_or_publication() -> None:
    async def scenario() -> None:
        repository = InMemoryCatalogRepository(country_time_zones={"VN": "Asia/Ho_Chi_Minh"})
        service = CatalogService(repository)
        payload = {
            "categoryCode": "ADMIN_REGION", "objectId": None, "scopeType": "OEM",
            "ownerOemId": uid(902), "validFrom": "2025-01-01T00:00:00Z", "validTo": None,
            "sourceRefs": [{"sourceId": uid(900), "sourceTypeCode": "SYNTHETIC_SOURCE",
                            "locator": "synthetic://oem-country-zone"}],
            "data": {"regionCode": "VN", "displayName": "Vietnam", "level": "COUNTRY",
                     "parentRegionReleaseId": None, "active": True, "timeZone": "Etc/UTC"},
        }
        with pytest.raises(CatalogRuntimeError) as raised:
            await service.create_draft("geo-grid", CatalogDraftRequest.model_validate(payload),
                                       uid(901), schema_version="2.0.0")
        assert raised.value.code == "SCHEMA_INVALID"
        assert repository._country_time_zones["VN"] == "Asia/Ho_Chi_Minh"

    asyncio.run(scenario())


def test_retail_amount_requires_decimal_text_to_preserve_source_digits() -> None:
    precise = "1.234567890123456789"
    payload = request().model_dump(by_alias=True)
    payload["data"]["rates"][0]["energyPrice"] = precise
    validated = CatalogDraftRequest.model_validate(payload)

    async def scenario() -> None:
        service = CatalogService(InMemoryCatalogRepository())
        draft = await service.create_draft("retail-tou-tariffs", validated, uid(901))
        assert draft["data"]["rates"][0]["energyPrice"] == precise

    asyncio.run(scenario())
    payload["data"]["rates"][0]["energyPrice"] = 1.2345678901234567
    with pytest.raises(CatalogRuntimeError):
        asyncio.run(CatalogService(InMemoryCatalogRepository()).create_draft(
            "retail-tou-tariffs", CatalogDraftRequest.model_validate(payload), uid(901)))


def test_vietnam_retail_first_slice_rejects_oem_scope() -> None:
    payload = request().model_dump(by_alias=True)
    payload["scopeType"] = "OEM"
    payload["ownerOemId"] = uid(902)
    with pytest.raises(CatalogRuntimeError) as raised:
        asyncio.run(CatalogService(InMemoryCatalogRepository()).create_draft(
            "retail-tou-tariffs", CatalogDraftRequest.model_validate(payload), uid(901)))
    assert raised.value.code == "SCHEMA_INVALID"


def test_active_generic_admin_contract_advertises_retail_and_country_v2() -> None:
    contract = json.loads((Path(__file__).resolve().parents[3] /
                           "contracts/openapi/backend-catalog-api.v1.json").read_text(encoding="utf-8"))
    assert "retail-tou-tariffs" in contract["components"]["parameters"]["CatalogType"]["schema"]["enum"]
    record_refs = {item["$ref"] for item in contract["components"]["schemas"]["CatalogRecord"]["oneOf"]}
    assert "../retail-tou-tariff/v1/schema.json#/$defs/RetailTouTariffReleaseRecord" in record_refs
    assert "../geo-grid/v2/schema.json#/$defs/CountryAdminRegionReleaseRecord" in record_refs
    assert "../tou-period/v4/schema.json#/$defs/TouPlanReleaseRecord" in record_refs


def test_2025_july_official_production_prices_are_four_distinct_voltage_bands() -> None:
    prices_by_band = {
        "GE_110_KV": ("110 kV 及以上", (3266, 1811, 1146)),
        "GE_22_LT_110_KV": ("22 kV 至不足 110 kV", (3398, 1833, 1190)),
        "GE_6_LT_22_KV": ("6 kV 至不足 22 kV", (3508, 1899, 1234)),
        "LT_6_KV": ("不足 6 kV", (3640, 1987, 1300)),
    }

    async def scenario() -> None:
        repository = InMemoryCatalogRepository(country_time_zones={"VN": "Asia/Ho_Chi_Minh"})
        repository._price_area_countries[uid(120)] = "VN"
        service = CatalogService(repository)
        for voltage_band, (label, prices) in prices_by_band.items():
            draft = await service.create_draft("retail-tou-tariffs", request(prices=prices, voltage_band=voltage_band,
                voltage_band_label=label), uid(901))
            await service.publish("retail-tou-tariffs", draft["release"]["releaseId"], uid(901))
        for voltage_band, (label, prices) in prices_by_band.items():
            selected = await service.select_retail_tou_effective(country_code="VN", price_area_object_id=uid(120),
                billing_period="2025-07", use_purpose="PRODUCTION", voltage_band=voltage_band)
            assert selected["status"] == "RESOLVED"
            assert selected["record"]["data"]["voltageBandLabel"] == label
            assert tuple(rate["energyPrice"] for rate in selected["record"]["data"]["rates"]) == tuple(map(str, prices))

    asyncio.run(scenario())


def test_vietnam_tou_exception_uses_explicit_business_month() -> None:
    async def scenario() -> None:
        repository = InMemoryCatalogRepository(country_time_zones={"VN": "Asia/Ho_Chi_Minh"})
        repository._price_area_countries[uid(120)] = "VN"
        service = CatalogService(repository)
        draft_request = CatalogDraftRequest.model_validate({
            "categoryCode": "TOU_PLAN", "objectId": None, "scopeType": "GLOBAL", "ownerOemId": None,
            "validFrom": "2026-06-01T00:00:00Z", "validTo": "2026-07-01T00:00:00Z",
            "businessMonth": "2026-06",
            "sourceRefs": [{"sourceId": uid(900), "sourceTypeCode": "OFFICIAL_PUBLICATION",
                            "locator": "Vietnam country-zone test"}],
            "data": {"priceAreaObjectId": uid(120), "priceAreaReleaseId": uid(121),
                     "displayName": "Vietnam exact exception", "userCategory": "生产用电",
                     "userType": "零售", "billingMode": "单一制", "voltageLevel": "6千伏以下",
                     "periods": []},
        })
        draft = await service.create_draft("tou-plans", draft_request, uid(901), schema_version="4.0.0")
        published = await service.publish("tou-plans", draft["release"]["releaseId"], uid(901))
        assert published["release"]["status"] == "PUBLISHED"

    asyncio.run(scenario())


@pytest.mark.parametrize("overrides", [
    {"country": "CN"}, {"currency": "CNY"},
    {"prices": (3640, 1987, -1)},
])
def test_vietnam_retail_tariff_rejects_wrong_country_currency_or_negative_price(
    overrides: dict[str, object],
) -> None:
    async def scenario() -> None:
        service = CatalogService(InMemoryCatalogRepository())
        with pytest.raises(CatalogRuntimeError) as raised:
            await service.create_draft("retail-tou-tariffs", request(**overrides), uid(901))
        assert raised.value.code == "SCHEMA_INVALID"

    asyncio.run(scenario())


def test_postgres_retail_payload_round_trip_preserves_exact_amounts() -> None:
    async def scenario() -> None:
        repository = PostgresCatalogRepository("unused")
        connection = AsyncMock()
        payload = request().data
        await repository._insert_payload(connection, {"release": {
            "releaseId": uid(500), "categoryCode": "RETAIL_TOU_TARIFF",
            "schemaVersion": "1.0.0"}, "data": payload})
        assert connection.execute.await_count == 4
        assert "retail_tou_tariff" in connection.execute.await_args_list[0].args[0]
        assert all("retail_tou_rate" in item.args[0]
                   for item in connection.execute.await_args_list[1:])
        connection.fetchrow.return_value = {
            "country_code": "VN", "price_area_object_id": uid(120),
            "price_area_release_id": uid(121), "billing_period": "2025-07",
            "use_purpose": "PRODUCTION", "voltage_band": "LT_6_KV", "voltage_band_label": "不足 6 kV",
            "currency": "VND", "energy_unit": "VND/kWh", "tax_included": False,
        }
        connection.fetch.return_value = [
            {"tier_code": "PEAK", "energy_price": Decimal("3640.000000")},
            {"tier_code": "FLAT", "energy_price": Decimal("1987.000000")},
            {"tier_code": "VALLEY", "energy_price": Decimal("1300.000000")},
        ]
        hydrated = await repository._hydrate_payload(connection, "RETAIL_TOU_TARIFF", uid(500), "1.0.0")
        assert hydrated["rates"][0]["energyPrice"] == "3640.000000"
        assert hydrated["currency"] == "VND"
        assert repository._categories("retail-tou-tariffs") == ("RETAIL_TOU_TARIFF",)

    asyncio.run(scenario())


def test_retail_effective_query_is_country_scoped_and_never_extends_2025_price_to_2026() -> None:
    async def scenario() -> None:
        repository = InMemoryCatalogRepository(country_time_zones={"VN": "Asia/Ho_Chi_Minh"})
        repository._price_area_countries[uid(120)] = "VN"
        service = CatalogService(repository)
        draft = await service.create_draft("retail-tou-tariffs", request(), uid(901))
        published = await service.publish("retail-tou-tariffs", draft["release"]["releaseId"], uid(901))
        selected = await service.select_retail_tou_effective(
            country_code="VN", price_area_object_id=uid(120), billing_period="2025-07",
            use_purpose="PRODUCTION", voltage_band="LT_6_KV")
        assert selected["status"] == "RESOLVED"
        assert selected["record"]["release"]["releaseId"] == published["release"]["releaseId"]
        assert selected["record"]["data"]["rates"][0]["energyPrice"] == "3640"
        missing = await service.select_retail_tou_effective(
            country_code="VN", price_area_object_id=uid(120), billing_period="2026-07",
            use_purpose="PRODUCTION", voltage_band="LT_6_KV")
        assert missing["status"] == "MISSING" and missing["record"] is None
        with pytest.raises(CatalogRuntimeError) as raised:
            await service.select_retail_tou_effective(
                country_code="CN", price_area_object_id=uid(120), billing_period="2025-07",
                use_purpose="PRODUCTION", voltage_band="LT_6_KV")
        assert raised.value.code == "COUNTRY_SCOPE_CONFLICT"

    asyncio.run(scenario())


def test_retail_public_api_exposes_vnd_price_and_explicit_missing(tmp_path: Path) -> None:
    version = tmp_path / "version.json"
    version.write_text(json.dumps({"contractVersion": "1.0.0", "applicationVersion": "0.1.0",
        "gitCommit": "2" * 40, "buildId": "test", "artifactSha256": "3" * 64,
        "builtAt": "2026-01-01T00:00:00Z", "schemaVersion": "0035"}), encoding="utf-8")

    async def scenario() -> None:
        repository = InMemoryCatalogRepository(country_time_zones={"VN": "Asia/Ho_Chi_Minh"})
        repository._price_area_countries[uid(120)] = "VN"
        service = CatalogService(repository)
        draft = await service.create_draft("retail-tou-tariffs", request(), uid(901))
        await service.publish("retail-tou-tariffs", draft["release"]["releaseId"], uid(901))
        app = create_app(settings=Settings(environment="dev", version_manifest_path=version),
                         catalog_repository=repository)
        params = {"countryCode": "VN", "priceAreaObjectId": uid(120),
                  "billingPeriod": "2025-07", "usePurpose": "PRODUCTION",
                  "voltageBand": "LT_6_KV"}
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            found = await client.get("/api/v1/catalog/retail-tou-tariffs/effective", params=params)
            assert found.status_code == 200, found.text
            assert found.json()["status"] == "RESOLVED"
            assert found.json()["record"]["data"]["rates"][0] == {"tierCode": "PEAK", "energyPrice": "3640"}
            assert found.json()["record"]["data"]["energyUnit"] == "VND/kWh"
            exact_release = found.json()["record"]["release"]["releaseId"]
            pinned = await client.get(f"/api/v1/catalog/retail-tou-tariffs/{exact_release}")
            assert pinned.status_code == 200
            assert pinned.json()["record"]["release"]["releaseId"] == exact_release
            missing = await client.get("/api/v1/catalog/retail-tou-tariffs/effective",
                                       params={**params, "billingPeriod": "2026-07"})
            assert missing.status_code == 200 and missing.json()["status"] == "MISSING"
            crossed = await client.get("/api/v1/catalog/retail-tou-tariffs/effective",
                                       params={**params, "countryCode": "CN"})
            assert crossed.status_code == 409 and crossed.json()["code"] == "COUNTRY_SCOPE_CONFLICT"

    asyncio.run(scenario())
