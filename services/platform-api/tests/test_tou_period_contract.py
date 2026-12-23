from __future__ import annotations

import json
from pathlib import Path

import pytest
from pydantic import ValidationError

from yhcpower_platform.tou_period import TouPlanReleaseRecord, TouPlanReleaseRecordV2, validate_tou_plan


def uid(value: int) -> str:
    return f"00000000-0000-4000-8000-{value:012d}"


def fixture(periods: list[dict[str, object]]) -> dict[str, object]:
    return {
        "release": {
            "contractVersion": "1.0.0", "categoryCode": "TOU_PLAN", "objectId": uid(1), "releaseId": uid(2),
            "version": 1, "scopeType": "GLOBAL", "ownerOemId": None, "status": "PUBLISHED",
            "validFrom": "2026-01-01T00:00:00Z", "validTo": None,
            "sourceRefs": [{"sourceId": uid(3), "sourceTypeCode": "SYNTHETIC_SOURCE", "locator": "synthetic://tou"}],
            "createdAt": "2026-01-01T00:00:00Z", "createdBy": uid(4), "publishedAt": "2026-01-02T00:00:00Z", "publishedBy": uid(4), "schemaVersion": "1.0.0",
        },
        "data": {"regionReleaseId": uid(10), "gridAreaReleaseId": None, "displayName": "Synthetic", "userCategoryCode": "INDUSTRIAL_GENERAL", "voltageLevelCode": "VOLTAGE_SYNTHETIC", "periods": periods},
    }


def test_tou_rejects_cross_midnight() -> None:
    with pytest.raises(ValidationError):
        TouPlanReleaseRecord.model_validate(fixture([{"month": 1, "dayTypeCode": "ALL_DAYS", "startMinute": 1380, "endMinute": 60, "tierCode": "VALLEY", "order": 1}]))


def test_tou_reports_block_warning_and_partial_coverage() -> None:
    record = TouPlanReleaseRecord.model_validate(fixture([
        {"month": 1, "dayTypeCode": "ALL_DAYS", "startMinute": 0, "endMinute": 600, "tierCode": "VALLEY", "order": 1},
        {"month": 1, "dayTypeCode": "ALL_DAYS", "startMinute": 500, "endMinute": 900, "tierCode": "PEAK", "order": 2},
    ]))
    issues = validate_tou_plan(record)
    assert any(i.severity == "BLOCK" and i.code == "TOU_PERIOD_OVERLAP" for i in issues)
    assert any(i.severity == "WARNING" and i.code == "TOU_PERIOD_GAP" for i in issues)
    assert any(i.severity == "WARNING" and i.code == "TOU_MONTH_COVERAGE_PARTIAL" for i in issues)


def test_tou_v2_preserves_exact_applicability_dimensions() -> None:
    candidate = fixture([
        {"month": 1, "dayTypeCode": "ALL_DAYS", "startMinute": 0, "endMinute": 1440, "tierCode": "FLAT", "order": 1},
    ])
    release = candidate["release"]
    assert isinstance(release, dict)
    release["schemaVersion"] = "2.0.0"
    candidate["data"] = {
        "regionReleaseId": uid(10),
        "gridAreaReleaseId": None,
        "displayName": "广东省分时时段",
        "applicableCities": ["ALL"],
        "applicableUserCategories": ["工商业用电"],
        "applicableUserTypes": ["单一制", "两部制"],
        "periods": candidate["data"]["periods"],
    }
    record = TouPlanReleaseRecordV2.model_validate(candidate)
    assert record.data.applicable_user_types == ("单一制", "两部制")


def test_tou_v2_accepts_explicit_empty_table_as_warning_only() -> None:
    candidate = fixture([{"month": 1, "dayTypeCode": "ALL_DAYS", "startMinute": 0, "endMinute": 1440, "tierCode": "FLAT", "order": 1}])
    release = candidate["release"]
    assert isinstance(release, dict)
    release["schemaVersion"] = "2.0.0"
    candidate["data"] = {
        "regionReleaseId": uid(10), "gridAreaReleaseId": None, "displayName": "空白分时时段",
        "applicableCities": [], "applicableUserCategories": [], "applicableUserTypes": [], "periods": [],
    }
    record = TouPlanReleaseRecordV2.model_validate(candidate)
    issues = validate_tou_plan(record)
    assert not any(issue.severity == "BLOCK" for issue in issues)
    assert {issue.code for issue in issues} >= {"TOU_PERIOD_NOT_PROVIDED", "TOU_APPLICABILITY_UNSPECIFIED"}


def test_tou_v3_uses_one_actual_price_area_and_allows_empty_months() -> None:
    from yhcpower_platform.tou_period import TouPlanReleaseRecordV3

    candidate = fixture([])
    candidate["release"]["schemaVersion"] = "3.0.0"
    candidate["data"] = {
        "priceAreaObjectId": uid(20), "priceAreaReleaseId": uid(21),
        "displayName": "全国统一结构分时时段", "applicableCities": ["ALL"],
        "applicableUserCategories": [], "applicableUserTypes": [], "periods": [],
    }
    record = TouPlanReleaseRecordV3.model_validate(candidate)
    issues = validate_tou_plan(record)
    assert str(record.data.price_area_object_id) == uid(20)
    assert {issue.code for issue in issues} >= {"TOU_PERIOD_NOT_PROVIDED", "TOU_MONTH_COVERAGE_PARTIAL"}
    assert not any(issue.severity == "BLOCK" for issue in issues)


def test_tou_v3_preserves_parseable_overlap_as_warning_not_publication_block() -> None:
    from yhcpower_platform.tou_period import TouPlanReleaseRecordV3

    candidate = fixture([
        {"month": 1, "dayTypeCode": "ALL_DAYS", "startMinute": 480, "endMinute": 600, "tierCode": "PEAK", "order": 1},
        {"month": 1, "dayTypeCode": "ALL_DAYS", "startMinute": 540, "endMinute": 660, "tierCode": "VALLEY", "order": 2},
    ])
    candidate["release"]["schemaVersion"] = "3.0.0"
    candidate["data"] = {"priceAreaObjectId": uid(20), "priceAreaReleaseId": uid(21), "displayName": "保留原始重叠时段", "applicableCities": ["ALL"], "applicableUserCategories": [], "applicableUserTypes": [], "periods": candidate["data"]["periods"]}
    record = TouPlanReleaseRecordV3.model_validate(candidate)
    issues = validate_tou_plan(record)
    assert any(issue.severity == "WARNING" and issue.code == "TOU_PERIOD_OVERLAP" for issue in issues)
    assert [(period.start_minute, period.end_minute, period.tier_code) for period in record.data.periods] == [(480, 600, "PEAK"), (540, 660, "VALLEY")]


def test_tou_v3_contract_example_matches_python_model() -> None:
    from jsonschema import Draft202012Validator
    from yhcpower_platform.tou_period import TouPlanReleaseRecordV3

    directory = Path(__file__).resolve().parents[3] / "contracts" / "tou-period" / "v3"
    schema = json.loads((directory / "schema.json").read_text(encoding="utf-8"))
    example = json.loads((directory / "example.published.json").read_text(encoding="utf-8"))
    Draft202012Validator.check_schema(schema)
    assert schema["$defs"]["TouPlanReleaseRecord"]["allOf"][0]["properties"]["release"]["properties"]["schemaVersion"]["const"] == "3.0.0"
    assert TouPlanReleaseRecordV3.model_validate(example).data.periods[0].month == 9


def test_tou_v4_requires_complete_proxy_classification_key() -> None:
    from yhcpower_platform.tou_period import TouPlanReleaseRecordV4

    candidate = fixture([{"month": 1, "dayTypeCode": "ALL_DAYS", "startMinute": 0, "endMinute": 1440, "tierCode": "FLAT", "order": 1}])
    candidate["release"]["schemaVersion"] = "4.0.0"
    candidate["data"] = {
        "priceAreaObjectId": uid(20), "priceAreaReleaseId": uid(21), "displayName": "工业两部制例外",
        "userCategory": "大工业用电", "userType": "常规代理购电", "billingMode": "两部制",
        "voltageLevel": "35千伏", "periods": candidate["data"]["periods"],
    }
    record = TouPlanReleaseRecordV4.model_validate(candidate)
    assert (record.data.user_category, record.data.user_type, record.data.billing_mode, record.data.voltage_level) == (
        "大工业用电", "常规代理购电", "两部制", "35千伏"
    )
    candidate["data"]["voltageLevel"] = ""
    with pytest.raises(ValidationError):
        TouPlanReleaseRecordV4.model_validate(candidate)


@pytest.mark.parametrize("field_name", ["userCategory", "userType", "billingMode", "voltageLevel"])
def test_tou_v4_rejects_whitespace_padded_exact_key(field_name: str) -> None:
    """A visually identical but padded key would miss the exact exception at read time."""
    from jsonschema import Draft202012Validator
    from yhcpower_platform.tou_period import TouPlanReleaseRecordV4

    candidate = fixture([{"month": 1, "dayTypeCode": "ALL_DAYS", "startMinute": 0, "endMinute": 1440, "tierCode": "FLAT", "order": 1}])
    candidate["release"]["schemaVersion"] = "4.0.0"
    candidate["data"] = {
        "priceAreaObjectId": uid(20), "priceAreaReleaseId": uid(21), "displayName": "工业两部制例外",
        "userCategory": "大工业用电", "userType": "常规代理购电", "billingMode": "两部制",
        "voltageLevel": "35千伏", "periods": candidate["data"]["periods"],
    }
    candidate["data"][field_name] = f" {candidate['data'][field_name]} "
    with pytest.raises(ValidationError):
        TouPlanReleaseRecordV4.model_validate(candidate)

    schema_path = Path(__file__).resolve().parents[3] / "contracts" / "tou-period" / "v4" / "schema.json"
    schema = json.loads(schema_path.read_text(encoding="utf-8"))
    data_validator = Draft202012Validator({"$defs": schema["$defs"], "$ref": "#/$defs/TouPlanData"})
    assert list(data_validator.iter_errors(candidate["data"]))
