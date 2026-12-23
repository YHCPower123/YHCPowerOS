from __future__ import annotations

import json
from pathlib import Path

import pytest
from pydantic import ValidationError

from yhcpower_platform.proxy_tariff import ProxyTariffReleaseRecord, ProxyTariffReleaseRecordV2, validate_proxy_tariff
from yhcpower_platform.tou_period import TouPlanReleaseRecord
from test_tou_period_contract import fixture as tou_fixture, uid


def tariff_fixture(rates: list[dict[str, object]]) -> dict[str, object]:
    record = tou_fixture([])
    release = record["release"]
    assert isinstance(release, dict)
    release.update({"categoryCode": "PROXY_TARIFF", "objectId": uid(11), "releaseId": uid(12)})
    return {
        "release": release,
        "data": {"regionReleaseId": uid(10), "gridAreaReleaseId": None, "userCategoryCode": "INDUSTRIAL_GENERAL", "voltageLevelCode": "VOLTAGE_SYNTHETIC", "billingPeriod": "2026-01", "touPlanReleaseId": uid(2), "currency": "CNY", "energyUnit": "CNY/kWh", "taxIncluded": True, "rates": rates},
    }


def test_tariff_rejects_duplicate_rates() -> None:
    with pytest.raises(ValidationError):
        ProxyTariffReleaseRecord.model_validate(tariff_fixture([{"tierCode": "PEAK", "energyPrice": 0.2}, {"tierCode": "PEAK", "energyPrice": 0.3}]))


def test_tariff_blocks_missing_tou_tier() -> None:
    tou = TouPlanReleaseRecord.model_validate(tou_fixture([
        {"month": 1, "dayTypeCode": "ALL_DAYS", "startMinute": 0, "endMinute": 720, "tierCode": "VALLEY", "order": 1},
        {"month": 1, "dayTypeCode": "ALL_DAYS", "startMinute": 720, "endMinute": 1440, "tierCode": "PEAK", "order": 2},
    ]))
    tariff = ProxyTariffReleaseRecord.model_validate(tariff_fixture([{"tierCode": "PEAK", "energyPrice": 0.2}]))
    assert any(i.severity == "BLOCK" and i.code == "TARIFF_RATE_MISSING" for i in validate_proxy_tariff(tariff, tou))


def test_tariff_blocks_when_billing_month_has_no_tou_periods() -> None:
    tou = TouPlanReleaseRecord.model_validate(tou_fixture([
        {"month": 1, "dayTypeCode": "ALL_DAYS", "startMinute": 0, "endMinute": 1440, "tierCode": "FLAT", "order": 1},
    ]))
    candidate = tariff_fixture([{"tierCode": "FLAT", "energyPrice": 0.2}])
    data = candidate["data"]
    assert isinstance(data, dict)
    data["billingPeriod"] = "2026-02"
    tariff = ProxyTariffReleaseRecord.model_validate(candidate)
    assert any(i.severity == "BLOCK" and i.code == "TOU_BILLING_MONTH_UNCOVERED" for i in validate_proxy_tariff(tariff, tou))


def test_tariff_v2_preserves_all_review_dimensions_and_prices() -> None:
    candidate = tariff_fixture([{"tierCode": "FLAT", "energyPrice": "0.686292"}])
    release = candidate["release"]
    assert isinstance(release, dict)
    release["schemaVersion"] = "2.0.0"
    candidate["data"] = {
        "regionReleaseId": uid(10), "gridAreaReleaseId": None,
        "city": "全省", "gridZone": "PROVINCE_44", "userCategory": "工商业用电", "userType": "两部制",
        "voltageLevel": "1-10千伏", "billingMode": "CAPACITY_OR_DEMAND", "capacityBand": "ALL",
        "billingPeriod": "2026-01", "touPlanReleaseId": uid(2), "currency": "CNY", "energyUnit": "CNY/kWh", "taxIncluded": True,
        "rates": [{"tierCode": "FLAT", "energyPrice": "0.686292"}],
        "capacityPriceCnyPerKvaMonth": "32", "demandPriceCnyPerKwMonth": "51",
        "components": [{"componentCode": "proxyPurchase", "energyPrice": "0.419625"}],
        "priceComponent": "官方代理购电价表", "dataStatus": "parsed", "sourceLevel": "official_grid_company",
        "sourceName": "95598", "sourceUrl": "https://example.invalid/source.pdf", "publishDate": None, "collectDate": "2026-07-05",
    }
    record = ProxyTariffReleaseRecordV2.model_validate(candidate)
    assert record.data.user_type == "两部制"
    assert record.data.capacity_price_cny_per_kva_month == 32
    assert record.data.components[0].component_code == "proxyPurchase"


def test_tariff_v2_accepts_partial_business_dimensions_and_reports_warnings() -> None:
    candidate = tariff_fixture([])
    release = candidate["release"]
    assert isinstance(release, dict)
    release["schemaVersion"] = "2.0.0"
    candidate["data"] = {
        "regionReleaseId": uid(10), "gridAreaReleaseId": None,
        "city": None, "gridZone": None, "userCategory": None, "userType": None,
        "voltageLevel": None, "billingMode": None, "capacityBand": None,
        "billingPeriod": None, "touPlanReleaseId": None, "currency": "CNY", "energyUnit": "CNY/kWh", "taxIncluded": True,
        "rates": [], "capacityPriceCnyPerKvaMonth": None, "demandPriceCnyPerKwMonth": None,
        "components": [], "priceComponent": None, "dataStatus": None, "sourceLevel": None,
        "sourceName": None, "sourceUrl": None, "publishDate": None, "collectDate": None,
    }
    record = ProxyTariffReleaseRecordV2.model_validate(candidate)
    issues = validate_proxy_tariff(record, None)
    assert issues
    assert all(issue.severity == "WARNING" for issue in issues)


def test_tariff_v3_preserves_zero_and_null_without_tou_link() -> None:
    from yhcpower_platform.proxy_tariff import ProxyTariffReleaseRecordV3

    candidate = tariff_fixture([])
    candidate["release"]["schemaVersion"] = "3.0.0"
    candidate["data"] = {
        "priceAreaObjectId": uid(20), "priceAreaReleaseId": uid(21),
        "city": None, "gridZone": "PROVINCE_11", "userCategory": None, "userType": None,
        "voltageLevel": None, "billingMode": None, "capacityBand": None,
        "billingPeriod": "2026-07", "touPlanReleaseId": None,
        "currency": "CNY", "energyUnit": "CNY/kWh", "taxIncluded": True,
        "rates": [{"tierCode": "FLAT", "energyPrice": "0"}],
        "capacityPriceCnyPerKvaMonth": None, "demandPriceCnyPerKwMonth": "0",
        "components": [], "priceComponent": None, "dataStatus": None,
        "sourceLevel": None, "sourceName": None, "sourceUrl": None,
        "publishDate": None, "collectDate": None,
    }
    record = ProxyTariffReleaseRecordV3.model_validate(candidate)
    assert record.data.rates[0].energy_price == 0
    assert record.data.capacity_price_cny_per_kva_month is None
    assert record.data.demand_price_cny_per_kw_month == 0
    assert all(issue.severity != "BLOCK" for issue in validate_proxy_tariff(record, None))


def test_tariff_v3_marks_unresolved_components_separately_from_missing_and_zero() -> None:
    from yhcpower_platform.proxy_tariff import ProxyTariffReleaseRecordV3

    candidate = tariff_fixture([])
    candidate["release"]["schemaVersion"] = "3.0.0"
    candidate["data"] = {
        "priceAreaObjectId": uid(20), "priceAreaReleaseId": uid(21),
        "city": None, "gridZone": None, "userCategory": None, "userType": None,
        "voltageLevel": None, "billingMode": None, "capacityBand": None,
        "billingPeriod": "2026-07", "touPlanReleaseId": None,
        "currency": "CNY", "energyUnit": "CNY/kWh", "taxIncluded": True,
        "rates": [{"tierCode": "FLAT", "energyPrice": "0"}],
        "capacityPriceCnyPerKvaMonth": None, "demandPriceCnyPerKwMonth": None,
        "components": [{"componentCode": "CLEAR_ZERO", "energyPrice": "0"}],
        "pendingComponentCodes": ["COMPETING_SOURCE_VALUE"],
        "priceComponent": None, "dataStatus": None, "sourceLevel": None,
        "sourceName": None, "sourceUrl": None, "publishDate": None, "collectDate": None,
    }
    record = ProxyTariffReleaseRecordV3.model_validate(candidate)
    assert record.data.pending_component_codes == ("COMPETING_SOURCE_VALUE",)
    assert record.data.components[0].energy_price == 0
    assert record.data.capacity_price_cny_per_kva_month is None
    with pytest.raises(ValidationError):
        ProxyTariffReleaseRecordV3.model_validate({
            **candidate,
            "data": {**candidate["data"], "pendingComponentCodes": ["CLEAR_ZERO"]},
        })


def test_tariff_v3_retains_source_signed_rate_without_relaxing_v1_rate() -> None:
    from decimal import Decimal
    from yhcpower_platform.proxy_tariff import ProxyTariffRate, ProxyTariffRateV3

    assert ProxyTariffRateV3.model_validate({"tierCode": "FLAT", "energyPrice": "-0.011100"}).energy_price == Decimal("-0.011100")
    with pytest.raises(ValidationError):
        ProxyTariffRate.model_validate({"tierCode": "FLAT", "energyPrice": "-0.011100"})


def test_tariff_v3_contract_example_preserves_zero_and_null() -> None:
    from jsonschema import Draft202012Validator
    from yhcpower_platform.proxy_tariff import ProxyTariffReleaseRecordV3

    directory = Path(__file__).resolve().parents[3] / "contracts" / "proxy-tariff" / "v3"
    schema = json.loads((directory / "schema.json").read_text(encoding="utf-8"))
    example = json.loads((directory / "example.published.json").read_text(encoding="utf-8"))
    Draft202012Validator.check_schema(schema)
    tariff = ProxyTariffReleaseRecordV3.model_validate(example)
    assert tariff.data.rates[0].energy_price == 0
    assert tariff.data.capacity_price_cny_per_kva_month is None


@pytest.mark.parametrize(
    "field",
    (
        "capacityBand",
        "priceComponent",
        "dataStatus",
        "sourceLevel",
        "sourceName",
        "sourceUrl",
        "publishDate",
        "collectDate",
    ),
)
def test_tariff_v2_rejects_blank_optional_text(field: str) -> None:
    candidate = tariff_fixture([])
    release = candidate["release"]
    assert isinstance(release, dict)
    release["schemaVersion"] = "2.0.0"
    candidate["data"] = {
        "regionReleaseId": uid(10), "gridAreaReleaseId": None,
        "city": None, "gridZone": None, "userCategory": None, "userType": None,
        "voltageLevel": None, "billingMode": None, "capacityBand": None,
        "billingPeriod": None, "touPlanReleaseId": None, "currency": "CNY", "energyUnit": "CNY/kWh", "taxIncluded": True,
        "rates": [], "capacityPriceCnyPerKvaMonth": None, "demandPriceCnyPerKwMonth": None,
        "components": [], "priceComponent": None, "dataStatus": None, "sourceLevel": None,
        "sourceName": None, "sourceUrl": None, "publishDate": None, "collectDate": None,
    }
    data = candidate["data"]
    assert isinstance(data, dict)
    data[field] = "   "

    with pytest.raises(ValidationError):
        ProxyTariffReleaseRecordV2.model_validate(candidate)
