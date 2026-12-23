from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest
from pydantic import ValidationError

from yhcpower_platform.geo_grid import (
    GeoGridPublishedView,
    GeoGridReleaseRecord,
    LocationResolutionRequest,
    resolve_geo_grid_location,
)


def uid(value: int) -> str:
    return f"00000000-0000-4000-8000-{value:012d}"


def raw_record(
    category_code: str,
    object_number: int,
    release_number: int,
    data: dict[str, Any],
    *,
    version: int = 1,
    scope_type: str = "GLOBAL",
) -> dict[str, Any]:
    return {
        "release": {
            "contractVersion": "1.0.0",
            "categoryCode": category_code,
            "objectId": uid(object_number),
            "releaseId": uid(release_number),
            "version": version,
            "scopeType": scope_type,
            "ownerOemId": None if scope_type == "GLOBAL" else uid(999),
            "status": "PUBLISHED",
            "validFrom": "2026-01-01T00:00:00Z",
            "validTo": None,
            "sourceRefs": [
                {
                    "sourceId": uid(release_number + 5000),
                    "sourceTypeCode": "SYNTHETIC_SOURCE",
                    "locator": f"synthetic://{release_number}",
                    "version": "1",
                    "sha256": "0" * 64,
                }
            ],
            "createdAt": "2026-01-01T00:00:00Z",
            "createdBy": uid(9001),
            "publishedAt": "2026-01-02T00:00:00Z",
            "publishedBy": uid(9002),
            "schemaVersion": "1.0.0",
        },
        "data": data,
    }


def record(
    category_code: str,
    object_number: int,
    release_number: int,
    data: dict[str, Any],
    *,
    version: int = 1,
    scope_type: str = "GLOBAL",
) -> GeoGridReleaseRecord:
    return GeoGridReleaseRecord.model_validate(
        raw_record(
            category_code,
            object_number,
            release_number,
            data,
            version=version,
            scope_type=scope_type,
        )
    )


def admin(
    object_number: int,
    release_number: int,
    level: str,
    parent_release_id: str | None,
    *,
    scope_type: str = "GLOBAL",
) -> GeoGridReleaseRecord:
    return record(
        "ADMIN_REGION",
        object_number,
        release_number,
        {
            "regionCode": f"REGION_{object_number}",
            "displayName": f"Synthetic region {object_number}",
            "level": level,
            "parentRegionReleaseId": parent_release_id,
            "active": True,
        },
        scope_type=scope_type,
    )


def request(**overrides: Any) -> LocationResolutionRequest:
    value: dict[str, Any] = {
        "contractVersion": "1.0.0",
        "effectiveAt": "2026-09-22T00:00:00Z",
        "scope": {"scopeType": "GLOBAL", "ownerOemId": None},
        "provinceObjectId": uid(10),
        "cityObjectId": None,
        "countyObjectId": None,
        "gridAreaObjectId": None,
        "priceAreaObjectId": None,
        "resourceSelections": {},
    }
    value.update(overrides)
    return LocationResolutionRequest.model_validate(value)


def view(**overrides: Any) -> GeoGridPublishedView:
    value: dict[str, Any] = {
        "adminRegions": [],
        "defaultPaths": [],
        "gridAreas": [],
        "regionGridBindings": [],
        "priceAreas": [],
        "regionPriceAreaBindings": [],
        "regionResourceBindings": [],
    }
    value.update(overrides)
    return GeoGridPublishedView.model_validate(value)


def issue_for(result: Any, detail_code: str) -> Any:
    return next(
        (
            issue
            for issue in result.issues
            if any(detail.code == detail_code for detail in issue.details)
        ),
        None,
    )


def test_actual_price_area_inherits_province_default_through_city_and_county() -> None:
    from yhcpower_platform.geo_grid import resolve_actual_price_area

    regions = [
        raw_record("ADMIN_REGION", 10, 110, {"regionCode": "CN_P_11", "displayName": "北京市", "level": "PROVINCE", "parentRegionReleaseId": uid(100), "active": True}),
        raw_record("ADMIN_REGION", 11, 111, {"regionCode": "CN_C_1101", "displayName": "北京市", "level": "CITY", "parentRegionReleaseId": uid(110), "active": True}),
        raw_record("ADMIN_REGION", 12, 112, {"regionCode": "CN_D_110101", "displayName": "东城区", "level": "COUNTY", "parentRegionReleaseId": uid(111), "active": True}),
    ]
    areas = [raw_record("PRICE_AREA", 20, 120, {"priceAreaCode": "PA_PROVINCE_11", "displayName": "北京市省级默认"})]
    binding = raw_record("REGION_PRICE_AREA_BINDING", 30, 130, {"regionObjectId": uid(10), "gridAreaObjectId": None, "priceAreaObjectId": uid(20), "coverageType": "PROVINCE_DEFAULT", "isDefault": True})
    binding["release"]["schemaVersion"] = "2.0.0"

    resolved = resolve_actual_price_area(
        province_object_id=uid(10), city_object_id=uid(11), county_object_id=uid(12),
        grid_area_object_id=None, effective_at="2026-07-01T00:00:00Z",
        admin_regions=regions, price_areas=areas, bindings=[binding],
    )
    assert resolved["status"] == "RESOLVED"
    assert resolved["priceAreaObjectId"] == uid(20)
    assert resolved["priceAreaReleaseId"] == uid(120)
    assert resolved["origin"] == "PROVINCE_DEFAULT"
    assert (resolved["provinceReleaseId"], resolved["cityReleaseId"], resolved["countyReleaseId"]) == (uid(110), uid(111), uid(112))


def test_inactivated_latest_binding_does_not_reactivate_older_published_binding() -> None:
    from yhcpower_platform.geo_grid import resolve_actual_price_area

    province = raw_record("ADMIN_REGION", 10, 110, {"regionCode": "CN_P_11", "displayName": "北京", "level": "PROVINCE", "parentRegionReleaseId": None, "active": True})
    area = raw_record("PRICE_AREA", 20, 120, {"priceAreaCode": "PA_PROVINCE_11", "displayName": "北京默认"})
    old = raw_record("REGION_PRICE_AREA_BINDING", 30, 130, {"regionObjectId": uid(10), "priceAreaObjectId": uid(20), "coverageType": "PROVINCE_DEFAULT", "isDefault": True})
    latest = raw_record("REGION_PRICE_AREA_BINDING", 30, 230, old["data"].copy(), version=2)
    old["release"]["schemaVersion"] = latest["release"]["schemaVersion"] = "2.0.0"
    latest["release"]["status"] = "INACTIVE"
    resolved = resolve_actual_price_area(province_object_id=uid(10), city_object_id=None, county_object_id=None, grid_area_object_id=None, effective_at="2026-07-01T00:00:00Z", admin_regions=[province], price_areas=[area], bindings=[old, latest])
    assert resolved["status"] == "NO_EFFECTIVE_RELEASE"


def test_historical_price_area_does_not_inherit_admin_technical_ingestion_date() -> None:
    from yhcpower_platform.geo_grid import resolve_actual_price_area

    province = raw_record("ADMIN_REGION", 10, 110, {"regionCode": "CN_P_11", "displayName": "北京", "level": "PROVINCE", "parentRegionReleaseId": None, "active": True})
    province["release"]["validFrom"] = "2026-09-01T00:00:00Z"
    area = raw_record("PRICE_AREA", 20, 120, {"priceAreaCode": "PA_PROVINCE_11", "displayName": "北京默认"})
    area["release"]["validFrom"] = "2022-12-31T16:00:00Z"
    binding = raw_record("REGION_PRICE_AREA_BINDING", 30, 130, {"regionObjectId": uid(10), "priceAreaObjectId": uid(20), "coverageType": "PROVINCE_DEFAULT", "isDefault": True})
    binding["release"]["schemaVersion"] = "2.0.0"
    binding["release"]["validFrom"] = "2022-12-31T16:00:00Z"
    resolved = resolve_actual_price_area(province_object_id=uid(10), city_object_id=None, county_object_id=None, grid_area_object_id=None, effective_at="2023-07-01T00:00:00Z", admin_regions=[province], price_areas=[area], bindings=[binding])
    assert resolved["status"] == "RESOLVED"
    assert resolved["priceAreaReleaseId"] == uid(120)


def test_actual_price_area_city_combination_wins_without_using_data_coverage() -> None:
    from yhcpower_platform.geo_grid import resolve_actual_price_area

    regions = [
        raw_record("ADMIN_REGION", 10, 110, {"regionCode": "CN_P_13", "displayName": "河北省", "level": "PROVINCE", "parentRegionReleaseId": uid(100), "active": True}),
        raw_record("ADMIN_REGION", 11, 111, {"regionCode": "CN_C_1301", "displayName": "石家庄市", "level": "CITY", "parentRegionReleaseId": uid(110), "active": True}),
    ]
    areas = [
        raw_record("PRICE_AREA", 20, 120, {"priceAreaCode": "PA_PROVINCE_13", "displayName": "河北省默认"}),
        raw_record("PRICE_AREA", 21, 121, {"priceAreaCode": "PA_HEBEI_SOUTH", "displayName": "河北南部"}),
    ]
    default = raw_record("REGION_PRICE_AREA_BINDING", 30, 130, {"regionObjectId": uid(10), "gridAreaObjectId": None, "priceAreaObjectId": uid(20), "coverageType": "PROVINCE_DEFAULT", "isDefault": True})
    combination = raw_record("REGION_PRICE_AREA_BINDING", 31, 131, {"regionObjectId": uid(11), "gridAreaObjectId": None, "priceAreaObjectId": uid(21), "coverageType": "COMBINATION", "isDefault": False})
    for item in (default, combination):
        item["release"]["schemaVersion"] = "2.0.0"

    resolved = resolve_actual_price_area(
        province_object_id=uid(10), city_object_id=uid(11), county_object_id=None,
        grid_area_object_id=None, effective_at="2026-07-01T00:00:00Z",
        admin_regions=regions, price_areas=areas, bindings=[default, combination],
    )
    assert resolved["status"] == "RESOLVED"
    assert resolved["priceAreaObjectId"] == uid(21)
    assert resolved["origin"] == "COMBINATION"


def test_actual_price_area_requires_specificity_only_during_effective_combination_months() -> None:
    from yhcpower_platform.geo_grid import resolve_actual_price_area

    province = raw_record("ADMIN_REGION", 10, 110, {"regionCode": "CN_P_11", "displayName": "北京", "level": "PROVINCE", "parentRegionReleaseId": None, "active": True})
    city = raw_record("ADMIN_REGION", 11, 111, {"regionCode": "CN_C_1101", "displayName": "北京", "level": "CITY", "parentRegionReleaseId": uid(110), "active": True})
    county = raw_record("ADMIN_REGION", 12, 112, {"regionCode": "CN_D_110101000000", "displayName": "东城区", "level": "COUNTY", "parentRegionReleaseId": uid(111), "active": True})
    default_area = raw_record("PRICE_AREA", 20, 120, {"priceAreaCode": "PA_PROVINCE_11", "displayName": "北京统一"})
    urban_area = raw_record("PRICE_AREA", 21, 121, {"priceAreaCode": "PA_PROVINCE_11_URBAN", "displayName": "北京城区"})
    default = raw_record("REGION_PRICE_AREA_BINDING", 30, 130, {"regionObjectId": uid(10), "priceAreaObjectId": uid(20), "coverageType": "PROVINCE_DEFAULT", "isDefault": True})
    urban = raw_record("REGION_PRICE_AREA_BINDING", 31, 131, {"regionObjectId": uid(12), "priceAreaObjectId": uid(21), "coverageType": "COMBINATION", "isDefault": False})
    for item in (default_area, urban_area, default, urban):
        item["release"]["validFrom"] = "2022-12-31T16:00:00Z"
    urban_area["release"]["validTo"] = urban["release"]["validTo"] = "2023-08-31T16:00:00Z"
    default["release"]["schemaVersion"] = urban["release"]["schemaVersion"] = "2.0.0"
    args = dict(province_object_id=uid(10), city_object_id=None, county_object_id=None,
                grid_area_object_id=None, admin_regions=[province, city, county],
                price_areas=[default_area, urban_area], bindings=[default, urban])
    august = "2023-08-01T00:00:00Z"
    september = "2023-09-01T00:00:00Z"
    assert resolve_actual_price_area(**args, effective_at=august)["status"] == "AMBIGUOUS_MATCH"
    explicit = resolve_actual_price_area(**args, effective_at=august, requested_price_area_object_id=uid(21))
    assert explicit["status"] == "RESOLVED"
    assert explicit["priceAreaObjectId"] == uid(21)
    assert explicit["bindingReleaseId"] is None  # no district was chosen
    explicit_default = resolve_actual_price_area(**args, effective_at=august, requested_price_area_object_id=uid(20))
    assert explicit_default["bindingReleaseId"] == uid(130)  # exact province binding
    draft_county = raw_record("ADMIN_REGION", 12, 212, county["data"].copy(), version=2)
    draft_county["release"]["status"] = "DRAFT"
    assert resolve_actual_price_area(**{**args, "admin_regions": [province, city, county, draft_county]}, effective_at=august)["status"] == "AMBIGUOUS_MATCH"
    district = resolve_actual_price_area(**{**args, "city_object_id": uid(11), "county_object_id": uid(12)}, effective_at=august)
    assert district["priceAreaObjectId"] == uid(21)
    assert resolve_actual_price_area(**{**args, "city_object_id": uid(11), "county_object_id": uid(12)}, effective_at=august, requested_price_area_object_id=uid(20))["status"] == "EXPLICIT_PRICE_AREA_INCOMPATIBLE"
    assert resolve_actual_price_area(**args, effective_at=september)["priceAreaObjectId"] == uid(20)
    assert resolve_actual_price_area(**args, effective_at=september, requested_price_area_object_id=uid(21))["status"] == "EXPLICIT_PRICE_AREA_INCOMPATIBLE"


def test_expired_descendant_price_area_cannot_turn_coarse_address_into_default() -> None:
    from yhcpower_platform.geo_grid import resolve_actual_price_area

    province = raw_record("ADMIN_REGION", 10, 110, {"regionCode": "CN_P_11", "displayName": "北京", "level": "PROVINCE", "parentRegionReleaseId": None, "active": True})
    county = raw_record("ADMIN_REGION", 12, 112, {"regionCode": "CN_D_110101000000", "displayName": "东城区", "level": "COUNTY", "parentRegionReleaseId": uid(110), "active": True})
    default_area = raw_record("PRICE_AREA", 20, 120, {"priceAreaCode": "PA_11", "displayName": "默认"})
    special_area = raw_record("PRICE_AREA", 21, 121, {"priceAreaCode": "PA_11_SPECIAL", "displayName": "特殊"})
    special_area["release"]["validTo"] = "2026-01-01T00:00:00Z"
    default = raw_record("REGION_PRICE_AREA_BINDING", 30, 130, {"regionObjectId": uid(10), "priceAreaObjectId": uid(20), "coverageType": "PROVINCE_DEFAULT", "isDefault": True})
    special = raw_record("REGION_PRICE_AREA_BINDING", 31, 131, {"regionObjectId": uid(12), "priceAreaObjectId": uid(21), "coverageType": "COMBINATION", "isDefault": False})
    default["release"]["schemaVersion"] = special["release"]["schemaVersion"] = "2.0.0"
    result = resolve_actual_price_area(
        province_object_id=uid(10), city_object_id=None, county_object_id=None,
        grid_area_object_id=None, effective_at="2026-07-01T00:00:00Z",
        admin_regions=[province, county], price_areas=[default_area, special_area],
        bindings=[default, special],
    )
    assert result["status"] == "AMBIGUOUS_MATCH"
    assert result["priceAreaObjectId"] is None


def test_actual_price_area_city_uses_its_own_binding_and_county_keeps_its_override() -> None:
    from yhcpower_platform.geo_grid import resolve_actual_price_area

    province = raw_record("ADMIN_REGION", 10, 110, {"regionCode": "CN_P_44", "displayName": "广东", "level": "PROVINCE", "parentRegionReleaseId": None, "active": True})
    city = raw_record("ADMIN_REGION", 11, 111, {"regionCode": "CN_C_4407", "displayName": "江门", "level": "CITY", "parentRegionReleaseId": uid(110), "active": True})
    county = raw_record("ADMIN_REGION", 12, 112, {"regionCode": "CN_D_440781000000", "displayName": "台山", "level": "COUNTY", "parentRegionReleaseId": uid(111), "active": True})
    areas = [raw_record("PRICE_AREA", n, n + 100, {"priceAreaCode": f"PA_{n}", "displayName": f"区域 {n}"}) for n in (20, 21, 22)]
    bindings = [
        raw_record("REGION_PRICE_AREA_BINDING", 30, 130, {"regionObjectId": uid(10), "priceAreaObjectId": uid(20), "coverageType": "PROVINCE_DEFAULT", "isDefault": True}),
        raw_record("REGION_PRICE_AREA_BINDING", 31, 131, {"regionObjectId": uid(11), "priceAreaObjectId": uid(21), "coverageType": "COMBINATION", "isDefault": False}),
        raw_record("REGION_PRICE_AREA_BINDING", 32, 132, {"regionObjectId": uid(12), "priceAreaObjectId": uid(20), "coverageType": "COMBINATION", "isDefault": False}),
    ]
    for record in [*areas, *bindings]:
        record["release"]["validFrom"] = "2022-12-31T16:00:00Z"
    for binding in bindings:
        binding["release"]["schemaVersion"] = "2.0.0"
    args = dict(province_object_id=uid(10), city_object_id=uid(11), county_object_id=None,
                grid_area_object_id=None, effective_at="2023-07-01T00:00:00Z",
                admin_regions=[province, city, county], price_areas=areas, bindings=bindings)
    assert resolve_actual_price_area(**args)["priceAreaObjectId"] == uid(21)
    assert resolve_actual_price_area(**args, requested_price_area_object_id=uid(21))["priceAreaObjectId"] == uid(21)
    assert resolve_actual_price_area(**args, requested_price_area_object_id=uid(20))["priceAreaObjectId"] == uid(20)
    county_result = resolve_actual_price_area(**{**args, "county_object_id": uid(12)})
    assert county_result["priceAreaObjectId"] == uid(20)
    assert county_result["bindingReleaseId"] == uid(132)
    assert county_result["origin"] == "COMBINATION"


def test_actual_price_area_same_region_and_start_cannot_hide_conflict_with_explicit_choice() -> None:
    from yhcpower_platform.geo_grid import resolve_actual_price_area

    province = raw_record("ADMIN_REGION", 10, 110, {"regionCode": "CN_P_13", "displayName": "河北省", "level": "PROVINCE", "parentRegionReleaseId": uid(100), "active": True})
    city = raw_record("ADMIN_REGION", 11, 111, {"regionCode": "CN_C_1301", "displayName": "石家庄市", "level": "CITY", "parentRegionReleaseId": uid(110), "active": True})
    areas = [raw_record("PRICE_AREA", n, n + 100, {"priceAreaCode": f"PRICE_{n}", "displayName": f"区域 {n}"}) for n in (20, 21)]
    bindings = []
    for n, area_id in ((30, 20), (31, 21)):
        item = raw_record("REGION_PRICE_AREA_BINDING", n, n + 100, {"regionObjectId": uid(11), "gridAreaObjectId": None, "priceAreaObjectId": uid(area_id), "coverageType": "COMBINATION", "isDefault": False})
        item["release"]["schemaVersion"] = "2.0.0"
        bindings.append(item)
    arguments = dict(province_object_id=uid(10), city_object_id=uid(11), county_object_id=None, grid_area_object_id=None, effective_at="2026-07-01T00:00:00Z", admin_regions=[province, city], price_areas=areas, bindings=bindings)

    assert resolve_actual_price_area(**arguments)["status"] == "AMBIGUOUS_MATCH"
    selected = resolve_actual_price_area(**arguments, requested_price_area_object_id=uid(21))
    assert selected["status"] == "AMBIGUOUS_MATCH"
    assert selected["priceAreaObjectId"] is None


def test_actual_price_area_never_chooses_one_of_duplicate_same_area_bindings() -> None:
    from yhcpower_platform.geo_grid import resolve_actual_price_area

    province = raw_record("ADMIN_REGION", 10, 110, {"regionCode": "CN_P_13", "displayName": "河北省", "level": "PROVINCE", "parentRegionReleaseId": None, "active": True})
    area = raw_record("PRICE_AREA", 20, 120, {"priceAreaCode": "PA_PROVINCE_13", "displayName": "河北默认"})
    bindings = []
    for object_id in (30, 31):
        binding = raw_record("REGION_PRICE_AREA_BINDING", object_id, object_id + 100,
            {"regionObjectId": uid(10), "gridAreaObjectId": None, "priceAreaObjectId": uid(20),
             "coverageType": "PROVINCE_DEFAULT", "isDefault": True})
        binding["release"]["schemaVersion"] = "2.0.0"
        bindings.append(binding)
    result = resolve_actual_price_area(
        province_object_id=uid(10), city_object_id=None, county_object_id=None,
        grid_area_object_id=None, effective_at="2026-07-01T00:00:00Z",
        admin_regions=[province], price_areas=[area], bindings=bindings,
        requested_price_area_object_id=uid(20),
    )
    assert result["status"] == "AMBIGUOUS_MATCH"
    assert result["bindingReleaseId"] is None


def test_actual_price_area_uses_latest_effective_binding_and_retains_earlier_month() -> None:
    from yhcpower_platform.geo_grid import resolve_actual_price_area

    province = raw_record("ADMIN_REGION", 10, 110, {"regionCode": "CN_P_13", "displayName": "河北省", "level": "PROVINCE", "parentRegionReleaseId": None, "active": True})
    areas = [raw_record("PRICE_AREA", number, number + 100,
                        {"priceAreaCode": f"PA_{number}", "displayName": f"区域 {number}"})
             for number in (20, 21)]
    for area in areas:
        area["release"]["validFrom"] = "2023-01-01T00:00:00Z"
    bindings = []
    for number, area_number, start in ((30, 20, "2023-01-01T00:00:00Z"), (31, 21, "2025-06-01T00:00:00Z")):
        binding = raw_record("REGION_PRICE_AREA_BINDING", number, number + 100,
                             {"regionObjectId": uid(10), "priceAreaObjectId": uid(area_number),
                              "coverageType": "PROVINCE_DEFAULT", "isDefault": True})
        binding["release"]["schemaVersion"] = "2.0.0"
        binding["release"]["validFrom"] = start
        bindings.append(binding)
    args = dict(province_object_id=uid(10), city_object_id=None, county_object_id=None,
                grid_area_object_id=None, admin_regions=[province], price_areas=areas, bindings=bindings)
    assert resolve_actual_price_area(**args, effective_at="2024-06-01T00:00:00Z")["priceAreaObjectId"] == uid(20)
    assert resolve_actual_price_area(**args, effective_at="2025-07-01T00:00:00Z")["priceAreaObjectId"] == uid(21)
    assert resolve_actual_price_area(**args, effective_at="2025-07-01T00:00:00Z",
                                     requested_price_area_object_id=uid(20))["status"] == "EXPLICIT_PRICE_AREA_INCOMPATIBLE"
    bindings[1]["release"]["validTo"] = "2026-01-01T00:00:00Z"
    assert resolve_actual_price_area(**args, effective_at="2026-07-01T00:00:00Z")["status"] == "NO_EFFECTIVE_RELEASE"


def test_actual_price_area_moved_successor_never_revives_predecessor() -> None:
    from yhcpower_platform.geo_grid import resolve_actual_price_area

    regions = [raw_record("ADMIN_REGION", number, number + 100,
                          {"regionCode": f"CN_P_{number}", "displayName": f"省 {number}",
                           "level": "PROVINCE", "parentRegionReleaseId": None, "active": True})
               for number in (10, 11)]
    areas = [raw_record("PRICE_AREA", number, number + 100,
                        {"priceAreaCode": f"PA_{number}", "displayName": f"区域 {number}"})
             for number in (20, 21)]
    for area in areas:
        area["release"]["validFrom"] = "2023-01-01T00:00:00Z"
    old = raw_record("REGION_PRICE_AREA_BINDING", 30, 130,
                     {"regionObjectId": uid(10), "priceAreaObjectId": uid(20),
                      "coverageType": "PROVINCE_DEFAULT", "isDefault": True})
    successor = raw_record("REGION_PRICE_AREA_BINDING", 31, 131,
                           {"regionObjectId": uid(10), "priceAreaObjectId": uid(21),
                            "coverageType": "PROVINCE_DEFAULT", "isDefault": True})
    moved = raw_record("REGION_PRICE_AREA_BINDING", 31, 231,
                       {"regionObjectId": uid(11), "priceAreaObjectId": uid(21),
                        "coverageType": "PROVINCE_DEFAULT", "isDefault": True}, version=2)
    for binding, start in ((old, "2023-01-01T00:00:00Z"),
                           (successor, "2025-01-01T00:00:00Z"),
                           (moved, "2026-01-01T00:00:00Z")):
        binding["release"]["schemaVersion"] = "2.0.0"
        binding["release"]["validFrom"] = start
    args = dict(city_object_id=None, county_object_id=None, grid_area_object_id=None,
                admin_regions=regions, price_areas=areas, bindings=[old, successor, moved],
                effective_at="2027-01-01T00:00:00Z")
    assert resolve_actual_price_area(**args, province_object_id=uid(10))["status"] == "NO_EFFECTIVE_RELEASE"
    assert resolve_actual_price_area(**args, province_object_id=uid(11))["priceAreaObjectId"] == uid(21)


def test_price_area_release_uses_business_start_not_version_and_never_revives_after_expiry() -> None:
    from yhcpower_platform.geo_grid import resolve_actual_price_area

    province = raw_record("ADMIN_REGION", 10, 110,
                          {"regionCode": "CN_P_13", "displayName": "河北省", "level": "PROVINCE",
                           "parentRegionReleaseId": None, "active": True})
    old_area = raw_record("PRICE_AREA", 20, 120,
                          {"priceAreaCode": "PA_13", "displayName": "旧价格区"}, version=3)
    new_area = raw_record("PRICE_AREA", 20, 220,
                          {"priceAreaCode": "PA_13", "displayName": "新价格区"}, version=2)
    old_area["release"]["validFrom"] = "2023-01-01T00:00:00Z"
    new_area["release"]["validFrom"] = "2025-01-01T00:00:00Z"
    binding = raw_record("REGION_PRICE_AREA_BINDING", 30, 130,
                         {"regionObjectId": uid(10), "priceAreaObjectId": uid(20),
                          "coverageType": "PROVINCE_DEFAULT", "isDefault": True})
    binding["release"]["schemaVersion"] = "2.0.0"
    binding["release"]["validFrom"] = "2023-01-01T00:00:00Z"
    args = dict(province_object_id=uid(10), city_object_id=None, county_object_id=None,
                grid_area_object_id=None, admin_regions=[province], price_areas=[old_area, new_area], bindings=[binding])
    assert resolve_actual_price_area(**args, effective_at="2024-07-01T00:00:00Z")["priceAreaReleaseId"] == uid(120)
    assert resolve_actual_price_area(**args, effective_at="2025-07-01T00:00:00Z")["priceAreaReleaseId"] == uid(220)
    new_area["release"]["validTo"] = "2026-01-01T00:00:00Z"
    assert resolve_actual_price_area(**args, effective_at="2026-07-01T00:00:00Z")["status"] == "NO_EFFECTIVE_RELEASE"


def test_deleted_admin_region_does_not_resolve_from_older_release() -> None:
    from yhcpower_platform.geo_grid import resolve_actual_price_area

    province = raw_record("ADMIN_REGION", 10, 110,
                          {"regionCode": "CN_P_13", "displayName": "河北省", "level": "PROVINCE",
                           "parentRegionReleaseId": None, "active": True})
    province["release"]["validFrom"] = "2025-01-01T00:00:00Z"
    area = raw_record("PRICE_AREA", 20, 120,
                      {"priceAreaCode": "PA_13", "displayName": "河北价格区"})
    binding = raw_record("REGION_PRICE_AREA_BINDING", 30, 130,
                         {"regionObjectId": uid(10), "priceAreaObjectId": uid(20),
                          "coverageType": "PROVINCE_DEFAULT", "isDefault": True})
    binding["release"]["schemaVersion"] = "2.0.0"
    args = dict(province_object_id=uid(10), city_object_id=None, county_object_id=None,
                grid_area_object_id=None, effective_at="2026-07-01T00:00:00Z",
                admin_regions=[province], price_areas=[area], bindings=[binding])
    assert resolve_actual_price_area(**args)["status"] == "RESOLVED"
    gap = {"categoryCode": "ADMIN_REGION", "scopeType": "GLOBAL", "ownerOemId": None,
           "regionCode": "CN_P_13", "validFrom": "2026-01-01T00:00:00Z", "validTo": None,
           "deletedAt": "2026-07-01T00:00:00Z"}
    assert resolve_actual_price_area(**args, absences=[gap])["status"] == "NO_EFFECTIVE_RELEASE"
    # A same-start historical release must not reappear either. A genuinely
    # republished record after deletion can be selected again.
    province["release"]["validFrom"] = "2026-01-01T00:00:00Z"
    assert resolve_actual_price_area(**args, absences=[gap])["status"] == "NO_EFFECTIVE_RELEASE"
    province["release"]["publishedAt"] = "2026-08-01T00:00:00Z"
    assert resolve_actual_price_area(**args, absences=[gap])["status"] == "RESOLVED"


@pytest.mark.parametrize("category", ["ADMIN_REGION", "PRICE_AREA", "REGION_PRICE_AREA_BINDING"])
def test_geo_monthly_stop_preserves_history_and_requires_new_effective_publication(category: str) -> None:
    from copy import deepcopy
    from yhcpower_platform.geo_grid import resolve_actual_price_area

    province = raw_record("ADMIN_REGION", 10, 110,
                          {"regionCode": "CN_P_13", "displayName": "河北省", "level": "PROVINCE",
                           "parentRegionReleaseId": None, "active": True})
    area = raw_record("PRICE_AREA", 20, 120,
                      {"priceAreaCode": "PA_13", "displayName": "河北价格区"})
    binding = raw_record("REGION_PRICE_AREA_BINDING", 30, 130,
                         {"regionObjectId": uid(10), "priceAreaObjectId": uid(20),
                          "coverageType": "PROVINCE_DEFAULT", "isDefault": True})
    binding["release"]["schemaVersion"] = "2.0.0"
    records = {"ADMIN_REGION": province, "PRICE_AREA": area,
               "REGION_PRICE_AREA_BINDING": binding}
    key = ({"ADMIN_REGION": {"regionCode": "CN_P_13"},
            "PRICE_AREA": {"priceAreaCode": "PA_13"},
            "REGION_PRICE_AREA_BINDING": {"regionObjectId": uid(10),
                                          "coverageType": "PROVINCE_DEFAULT"}})[category]
    gap = {"categoryCode": category, "scopeType": "GLOBAL", "ownerOemId": None,
           "validFrom": "2026-02-01T00:00:00Z", "validTo": None,
           "deletedAt": "2026-02-02T00:00:00Z", "reason": "STOPPED", **key}
    args = dict(province_object_id=uid(10), city_object_id=None, county_object_id=None,
                grid_area_object_id=None, admin_regions=[province], price_areas=[area],
                bindings=[binding], absences=[gap])
    assert resolve_actual_price_area(**args, effective_at="2026-01-15T00:00:00Z")["status"] == "RESOLVED"
    assert resolve_actual_price_area(**args, effective_at="2026-02-15T00:00:00Z")["status"] == "STOPPED"
    old_month_revision = deepcopy(records[category])
    old_month_revision["release"].update(releaseId=uid(141), version=2,
                                          publishedAt="2026-02-03T00:00:00Z")
    records[category]["release"]["status"] = "INACTIVE"
    args[{"ADMIN_REGION": "admin_regions", "PRICE_AREA": "price_areas",
          "REGION_PRICE_AREA_BINDING": "bindings"}[category]].append(old_month_revision)
    assert resolve_actual_price_area(**args, effective_at="2026-02-15T00:00:00Z")["status"] == "STOPPED"
    new_month_revision = deepcopy(old_month_revision)
    new_month_revision["release"].update(releaseId=uid(142), version=3,
                                          validFrom="2026-03-01T00:00:00Z",
                                          publishedAt="2026-03-02T00:00:00Z")
    old_month_revision["release"]["status"] = "INACTIVE"
    args[{"ADMIN_REGION": "admin_regions", "PRICE_AREA": "price_areas",
          "REGION_PRICE_AREA_BINDING": "bindings"}[category]].append(new_month_revision)
    assert resolve_actual_price_area(**args, effective_at="2026-03-15T00:00:00Z")["status"] == "RESOLVED"


def test_actual_price_area_binding_revision_is_current_only_after_old_release_inactivated() -> None:
    from yhcpower_platform.geo_grid import resolve_actual_price_area

    province = raw_record("ADMIN_REGION", 10, 110, {"regionCode": "CN_P_13", "displayName": "河北省", "level": "PROVINCE", "parentRegionReleaseId": None, "active": True})
    area = raw_record("PRICE_AREA", 20, 120, {"priceAreaCode": "PA_PROVINCE_13", "displayName": "河北默认"})
    payload = {"regionObjectId": uid(10), "gridAreaObjectId": None, "priceAreaObjectId": uid(20), "coverageType": "PROVINCE_DEFAULT", "isDefault": True}
    old = raw_record("REGION_PRICE_AREA_BINDING", 30, 130, payload)
    new = raw_record("REGION_PRICE_AREA_BINDING", 30, 230, payload, version=2)
    for binding in (old, new):
        binding["release"]["schemaVersion"] = "2.0.0"
    args = dict(province_object_id=uid(10), city_object_id=None, county_object_id=None,
                grid_area_object_id=None, effective_at="2026-07-01T00:00:00Z",
                admin_regions=[province], price_areas=[area])
    assert resolve_actual_price_area(**args, bindings=[old, new])["status"] == "AMBIGUOUS_MATCH"
    old["release"]["status"] = "INACTIVE"
    resolved = resolve_actual_price_area(**args, bindings=[old, new])
    assert resolved["status"] == "RESOLVED"
    assert resolved["bindingReleaseId"] == uid(230)
    new["release"]["status"] = "INACTIVE"
    assert resolve_actual_price_area(**args, bindings=[old, new])["status"] == "NO_EFFECTIVE_RELEASE"


def test_actual_price_area_stays_bound_across_admin_and_price_releases() -> None:
    from yhcpower_platform.geo_grid import resolve_actual_price_area

    old_province = raw_record("ADMIN_REGION", 10, 110, {"regionCode": "CN_P_11", "displayName": "北京市", "level": "PROVINCE", "parentRegionReleaseId": uid(100), "active": True})
    new_province = raw_record("ADMIN_REGION", 10, 210, {"regionCode": "CN_P_11", "displayName": "北京市新版", "level": "PROVINCE", "parentRegionReleaseId": uid(100), "active": True}, version=2)
    city = raw_record("ADMIN_REGION", 11, 111, {"regionCode": "CN_C_1101", "displayName": "北京市", "level": "CITY", "parentRegionReleaseId": uid(110), "active": True})
    old_area = raw_record("PRICE_AREA", 20, 120, {"priceAreaCode": "PRICE_11", "displayName": "北京市价格区"})
    new_area = raw_record("PRICE_AREA", 20, 220, {"priceAreaCode": "PRICE_11", "displayName": "北京市价格区新版"}, version=2)
    old_province["release"]["status"] = "INACTIVE"
    old_area["release"]["status"] = "INACTIVE"
    binding = raw_record("REGION_PRICE_AREA_BINDING", 30, 130, {"regionObjectId": uid(10), "gridAreaObjectId": None, "priceAreaObjectId": uid(20), "coverageType": "PROVINCE_DEFAULT", "isDefault": True})
    binding["release"]["schemaVersion"] = "2.0.0"

    resolved = resolve_actual_price_area(province_object_id=uid(10), city_object_id=uid(11), county_object_id=None, grid_area_object_id=None, effective_at="2026-07-01T00:00:00Z", admin_regions=[old_province, new_province, city], price_areas=[old_area, new_area], bindings=[binding])
    assert resolved["status"] == "RESOLVED"
    assert resolved["priceAreaObjectId"] == uid(20)
    assert resolved["priceAreaReleaseId"] == uid(220)


def test_actual_price_area_does_not_revive_inactive_administrative_version() -> None:
    from yhcpower_platform.geo_grid import resolve_actual_price_area

    active = raw_record("ADMIN_REGION", 10, 110, {"regionCode": "CN_P_11", "displayName": "北京", "level": "PROVINCE", "parentRegionReleaseId": uid(100), "active": True})
    inactive = raw_record("ADMIN_REGION", 10, 210, {"regionCode": "CN_P_11", "displayName": "北京", "level": "PROVINCE", "parentRegionReleaseId": uid(100), "active": False}, version=2)
    inactive["release"]["status"] = "INACTIVE"
    area = raw_record("PRICE_AREA", 20, 120, {"priceAreaCode": "PA_PROVINCE_11", "displayName": "北京默认"})
    binding = raw_record("REGION_PRICE_AREA_BINDING", 30, 130, {"regionObjectId": uid(10), "priceAreaObjectId": uid(20), "coverageType": "PROVINCE_DEFAULT", "isDefault": True})
    binding["release"]["schemaVersion"] = "2.0.0"
    result = resolve_actual_price_area(province_object_id=uid(10), city_object_id=None, county_object_id=None, grid_area_object_id=None, effective_at="2026-07-01T00:00:00Z", admin_regions=[active, inactive], price_areas=[area], bindings=[binding])
    assert result["status"] == "NO_EFFECTIVE_RELEASE"


def test_actual_price_area_rejects_non_unique_highest_version_of_one_identity() -> None:
    from yhcpower_platform.geo_grid import resolve_actual_price_area

    province = raw_record("ADMIN_REGION", 10, 110, {"regionCode": "CN_P_11", "displayName": "北京市", "level": "PROVINCE", "parentRegionReleaseId": uid(100), "active": True})
    revised = raw_record("ADMIN_REGION", 10, 210, {"regionCode": "CN_P_11", "displayName": "北京市新版", "level": "PROVINCE", "parentRegionReleaseId": uid(100), "active": True})
    area = raw_record("PRICE_AREA", 20, 120, {"priceAreaCode": "PRICE_11", "displayName": "北京市价格区"})
    binding = raw_record("REGION_PRICE_AREA_BINDING", 30, 130, {"regionObjectId": uid(10), "gridAreaObjectId": None, "priceAreaObjectId": uid(20), "coverageType": "PROVINCE_DEFAULT", "isDefault": True})
    binding["release"]["schemaVersion"] = "2.0.0"
    args = dict(province_object_id=uid(10), city_object_id=None, county_object_id=None, grid_area_object_id=None, effective_at="2026-07-01T00:00:00Z", bindings=[binding])
    assert resolve_actual_price_area(**args, admin_regions=[province, revised], price_areas=[area])["status"] == "AMBIGUOUS_MATCH"
    newer_area = raw_record("PRICE_AREA", 20, 220, {"priceAreaCode": "PRICE_11", "displayName": "北京市价格区新版"})
    assert resolve_actual_price_area(**args, admin_regions=[province], price_areas=[area, newer_area])["status"] == "AMBIGUOUS_MATCH"


def test_actual_price_area_ignores_unrelated_or_unpublished_grid_description() -> None:
    from yhcpower_platform.geo_grid import resolve_actual_price_area

    beijing = raw_record("ADMIN_REGION", 10, 110, {"regionCode": "CN_P_11", "displayName": "北京", "level": "PROVINCE", "parentRegionReleaseId": uid(100), "active": True})
    hebei = raw_record("ADMIN_REGION", 11, 111, {"regionCode": "CN_P_13", "displayName": "河北", "level": "PROVINCE", "parentRegionReleaseId": uid(100), "active": True})
    grid = raw_record("GRID_AREA", 40, 140, {"gridAreaCode": "HEBEI_GRID", "displayName": "河北电网"})
    grid_region = raw_record("REGION_GRID_BINDING", 50, 150, {"regionReleaseId": uid(111), "gridAreaReleaseId": uid(140), "isDefault": False})
    default_area = raw_record("PRICE_AREA", 20, 120, {"priceAreaCode": "PA_PROVINCE_11", "displayName": "北京默认"})
    combo_area = raw_record("PRICE_AREA", 21, 121, {"priceAreaCode": "PA_HEBEI", "displayName": "河北组合"})
    default_binding = raw_record("REGION_PRICE_AREA_BINDING", 30, 130, {"regionObjectId": uid(10), "gridAreaObjectId": None, "priceAreaObjectId": uid(20), "coverageType": "PROVINCE_DEFAULT", "isDefault": True})
    combo_binding = raw_record("REGION_PRICE_AREA_BINDING", 31, 131, {"regionObjectId": None, "gridAreaObjectId": uid(40), "priceAreaObjectId": uid(21), "coverageType": "COMBINATION", "isDefault": False})
    default_binding["release"]["schemaVersion"] = combo_binding["release"]["schemaVersion"] = "2.0.0"
    args = dict(province_object_id=uid(10), city_object_id=None, county_object_id=None, grid_area_object_id=uid(40), effective_at="2026-07-01T00:00:00Z", admin_regions=[beijing, hebei], price_areas=[default_area, combo_area], bindings=[default_binding, combo_binding], grid_areas=[grid], region_grid_bindings=[grid_region])
    assert resolve_actual_price_area(**args)["priceAreaObjectId"] == uid(20)
    grid_region["data"]["regionReleaseId"] = uid(110)
    assert resolve_actual_price_area(**args)["priceAreaObjectId"] == uid(20)
    grid["release"]["status"] = "DRAFT"
    assert resolve_actual_price_area(**args)["priceAreaObjectId"] == uid(20)


def test_v2_price_area_binding_has_one_stable_source_and_one_target() -> None:
    from yhcpower_platform.geo_grid import RegionPriceAreaBindingV2Data

    valid = {"regionObjectId": uid(10), "priceAreaObjectId": uid(20), "coverageType": "PROVINCE_DEFAULT", "isDefault": True}
    parsed = RegionPriceAreaBindingV2Data.model_validate(valid)
    assert parsed.model_dump(by_alias=True, mode="json", exclude_none=True) == valid
    assert parsed.grid_area_object_id is None
    for invalid in (
        {**valid, "gridAreaObjectId": uid(30)},
        {**valid, "regionObjectId": None},
        {**valid, "coverageType": "UNKNOWN"},
    ):
        with pytest.raises(ValidationError):
            RegionPriceAreaBindingV2Data.model_validate(invalid)


def test_v2_price_area_contract_examples_identify_one_area() -> None:
    from yhcpower_platform.geo_grid import RegionPriceAreaBindingV2Data

    root = Path(__file__).resolve().parents[3] / "contracts/geo-grid/v2"
    schema = json.loads((root / "schema.json").read_text(encoding="utf-8"))
    binding = json.loads((root / "example.price-area-binding.json").read_text(encoding="utf-8"))
    resolved = json.loads((root / "example.resolution.json").read_text(encoding="utf-8"))
    assert schema["$defs"]["RegionPriceAreaBindingData"]["required"] == ["regionObjectId", "priceAreaObjectId", "coverageType", "isDefault"]
    assert str(RegionPriceAreaBindingV2Data.model_validate(binding["data"]).price_area_object_id) == resolved["priceAreaObjectId"]
    assert binding["release"]["releaseId"] == resolved["bindingReleaseId"]


def test_v2_price_area_database_binding_cannot_use_grid_as_coverage() -> None:
    migration = (Path(__file__).resolve().parents[3] / "database/postgres/migrations/000011_actual_price_area.up.sql").read_text(encoding="utf-8")
    assert "price_area_binding_v2_source_ck CHECK (region_object_id IS NOT NULL AND grid_area_object_id IS NULL)" in migration
    assert "price_area_binding_v2_grid_idx" not in migration


def test_geo_grid_models_round_trip_camel_case() -> None:
    fixtures = (
        raw_record(
            "ADMIN_REGION",
            1,
            101,
            {
                "regionCode": "REGION_1",
                "displayName": "Synthetic country",
                "level": "COUNTRY",
                "parentRegionReleaseId": None,
                "active": True,
            },
        ),
        raw_record(
            "REGION_DEFAULT_PATH",
            2,
            102,
            {
                "pathType": "PROVINCE_TO_DEFAULT_CITY",
                "sourceRegionReleaseId": uid(101),
                "targetRegionReleaseId": uid(103),
            },
        ),
        raw_record(
            "GRID_AREA",
            3,
            103,
            {"gridAreaCode": "GRID_1", "displayName": "Synthetic grid"},
        ),
        raw_record(
            "REGION_GRID_BINDING",
            4,
            104,
            {
                "regionReleaseId": uid(101),
                "gridAreaReleaseId": uid(103),
                "isDefault": True,
            },
        ),
        raw_record(
            "PRICE_AREA",
            5,
            105,
            {"priceAreaCode": "PRICE_1", "displayName": "Synthetic price"},
        ),
        raw_record(
            "REGION_PRICE_AREA_BINDING",
            6,
            106,
            {
                "regionReleaseId": uid(101),
                "gridAreaReleaseId": None,
                "priceAreaReleaseId": uid(105),
                "isDefault": True,
            },
        ),
        raw_record(
            "REGION_RESOURCE_BINDING",
            7,
            107,
            {
                "regionReleaseId": uid(101),
                "resourceTypeCode": "WEATHER_RESOURCE",
                "target": {
                    "targetType": "REPRESENTATIVE_LOCATION",
                    "locator": "synthetic-locator",
                    "resourceAreaObjectId": None,
                    "resourceAreaReleaseId": None,
                },
                "isDefault": True,
            },
        ),
    )
    for fixture in fixtures:
        model = GeoGridReleaseRecord.model_validate(fixture)
        dumped = model.model_dump(by_alias=True, mode="json")
        assert dumped == fixture
        assert not any("_" in key for key in dumped)

    parsed_request = request(resourceSelections={"WEATHER_RESOURCE": None})
    dumped_request = parsed_request.model_dump(by_alias=True, mode="json")
    assert "provinceObjectId" in dumped_request
    assert "province_object_id" not in dumped_request
    assert "resourceSelections" in dumped_request


def test_explicit_selections_are_not_overridden() -> None:
    country = admin(1, 101, "COUNTRY", None)
    province = admin(10, 110, "PROVINCE", str(country.release.release_id))
    city = admin(20, 120, "CITY", str(province.release.release_id))
    other_city = admin(21, 121, "CITY", str(province.release.release_id))
    county = admin(30, 130, "COUNTY", str(city.release.release_id))
    grid = record(
        "GRID_AREA", 40, 140, {"gridAreaCode": "GRID_EXPLICIT", "displayName": "Explicit grid"}
    )
    other_grid = record(
        "GRID_AREA", 41, 141, {"gridAreaCode": "GRID_DEFAULT", "displayName": "Default grid"}
    )
    grid_binding = record(
        "REGION_GRID_BINDING",
        50,
        150,
        {
            "regionReleaseId": str(county.release.release_id),
            "gridAreaReleaseId": str(grid.release.release_id),
            "isDefault": False,
        },
    )
    other_grid_binding = record(
        "REGION_GRID_BINDING",
        51,
        151,
        {
            "regionReleaseId": str(county.release.release_id),
            "gridAreaReleaseId": str(other_grid.release.release_id),
            "isDefault": True,
        },
    )
    price = record(
        "PRICE_AREA", 60, 160, {"priceAreaCode": "PRICE_EXPLICIT", "displayName": "Explicit price"}
    )
    price_binding = record(
        "REGION_PRICE_AREA_BINDING",
        70,
        170,
        {
            "regionReleaseId": None,
            "gridAreaReleaseId": str(grid.release.release_id),
            "priceAreaReleaseId": str(price.release.release_id),
            "isDefault": False,
        },
    )
    resource = record(
        "REGION_RESOURCE_BINDING",
        80,
        180,
        {
            "regionReleaseId": str(county.release.release_id),
            "resourceTypeCode": "WEATHER_RESOURCE",
            "target": {
                "targetType": "REPRESENTATIVE_LOCATION",
                "locator": "explicit-locator",
                "resourceAreaObjectId": None,
                "resourceAreaReleaseId": None,
            },
            "isDefault": False,
        },
    )
    default_city = record(
        "REGION_DEFAULT_PATH",
        90,
        190,
        {
            "pathType": "PROVINCE_TO_DEFAULT_CITY",
            "sourceRegionReleaseId": str(province.release.release_id),
            "targetRegionReleaseId": str(other_city.release.release_id),
        },
    )
    result = resolve_geo_grid_location(
        request(
            cityObjectId=str(city.release.object_id),
            countyObjectId=str(county.release.object_id),
            gridAreaObjectId=str(grid.release.object_id),
            priceAreaObjectId=str(price.release.object_id),
            resourceSelections={"WEATHER_RESOURCE": str(resource.release.object_id)},
        ),
        view(
            adminRegions=[country, province, city, other_city, county],
            defaultPaths=[default_city],
            gridAreas=[grid, other_grid],
            regionGridBindings=[grid_binding, other_grid_binding],
            priceAreas=[price],
            regionPriceAreaBindings=[price_binding],
            regionResourceBindings=[resource],
        ),
    )
    assert str(result.administrative_path.city.object_id) == str(city.release.object_id)
    assert str(result.administrative_path.county.object_id) == str(county.release.object_id)
    assert str(result.grid_area.object_id) == str(grid.release.object_id)
    assert str(result.price_area.object_id) == str(price.release.object_id)
    assert str(result.resources[0].binding_object_id) == str(resource.release.object_id)
    assert result.administrative_path.city.origin.value == "USER"
    assert result.administrative_path.county.origin.value == "USER"
    assert result.grid_area.origin.value == "USER"
    assert result.price_area.origin.value == "USER"
    assert result.resources[0].origin.value == "USER"
    assert result.grid_area.relation_release_id == grid_binding.release.release_id
    assert result.price_area.relation_release_id == price_binding.release.release_id
    assert result.resources[0].binding_release_id == resource.release.release_id


def test_cross_province_default_path_is_rejected() -> None:
    country = admin(1, 201, "COUNTRY", None)
    province = admin(10, 210, "PROVINCE", str(country.release.release_id))
    other_province = admin(11, 211, "PROVINCE", str(country.release.release_id))
    other_city = admin(20, 220, "CITY", str(other_province.release.release_id))
    path = record(
        "REGION_DEFAULT_PATH",
        30,
        230,
        {
            "pathType": "PROVINCE_TO_DEFAULT_CITY",
            "sourceRegionReleaseId": str(province.release.release_id),
            "targetRegionReleaseId": str(other_city.release.release_id),
        },
    )
    result = resolve_geo_grid_location(
        request(),
        view(adminRegions=[country, province, other_province, other_city], defaultPaths=[path]),
    )
    assert result.administrative_path.city is None
    assert result.administrative_path.county is None
    issue = issue_for(result, "DEFAULT_PATH_CROSS_PROVINCE")
    assert issue.code.value == "SCHEMA_INVALID"
    assert issue.field_path == "/administrativePath/city"


def test_ambiguous_candidates_are_not_guessed() -> None:
    country = admin(1, 301, "COUNTRY", None)
    province = admin(10, 310, "PROVINCE", str(country.release.release_id))
    grid_a = record("GRID_AREA", 40, 340, {"gridAreaCode": "GRID_A", "displayName": "Grid A"})
    grid_b = record("GRID_AREA", 41, 341, {"gridAreaCode": "GRID_B", "displayName": "Grid B"})
    bindings = [
        record(
            "REGION_GRID_BINDING",
            50,
            350,
            {
                "regionReleaseId": str(province.release.release_id),
                "gridAreaReleaseId": str(grid_a.release.release_id),
                "isDefault": False,
            },
        ),
        record(
            "REGION_GRID_BINDING",
            51,
            351,
            {
                "regionReleaseId": str(province.release.release_id),
                "gridAreaReleaseId": str(grid_b.release.release_id),
                "isDefault": False,
            },
        ),
    ]
    result = resolve_geo_grid_location(
        request(),
        view(adminRegions=[country, province], gridAreas=[grid_b, grid_a], regionGridBindings=bindings),
    )
    assert result.grid_area is None
    issue = issue_for(result, "MULTIPLE_MATCHES_NO_DEFAULT")
    assert issue.code.value == "AMBIGUOUS_MATCH"
    assert issue.field_path == "/gridArea"


def test_incompatible_grid_does_not_fall_back() -> None:
    country = admin(1, 401, "COUNTRY", None)
    province = admin(10, 410, "PROVINCE", str(country.release.release_id))
    compatible = record("GRID_AREA", 40, 440, {"gridAreaCode": "GRID_OK", "displayName": "Compatible"})
    incompatible = record("GRID_AREA", 41, 441, {"gridAreaCode": "GRID_BAD", "displayName": "Incompatible"})
    binding = record(
        "REGION_GRID_BINDING",
        50,
        450,
        {
            "regionReleaseId": str(province.release.release_id),
            "gridAreaReleaseId": str(compatible.release.release_id),
            "isDefault": True,
        },
    )
    result = resolve_geo_grid_location(
        request(gridAreaObjectId=str(incompatible.release.object_id)),
        view(
            adminRegions=[country, province],
            gridAreas=[compatible, incompatible],
            regionGridBindings=[binding],
        ),
    )
    assert result.grid_area is None
    issue = issue_for(result, "EXPLICIT_GRID_INCOMPATIBLE")
    assert issue.code.value == "REGION_GRID_INCOMPATIBLE"
    assert issue.field_path == "/gridArea"


def test_missing_mapping_remains_none() -> None:
    country = admin(1, 501, "COUNTRY", None)
    province = admin(10, 510, "PROVINCE", str(country.release.release_id))
    result = resolve_geo_grid_location(
        request(), view(adminRegions=[country, province])
    )
    assert result.administrative_path.city is None
    assert result.administrative_path.county is None
    issue = issue_for(result, "DEFAULT_PATH_MISSING")
    assert issue.code.value == "NO_EFFECTIVE_RELEASE"
    assert issue.field_path == "/administrativePath/city"


def test_scope_does_not_fall_back() -> None:
    country = admin(1, 701, "COUNTRY", None, scope_type="OEM")
    province = admin(
        10,
        710,
        "PROVINCE",
        str(country.release.release_id),
        scope_type="OEM",
    )
    result = resolve_geo_grid_location(
        request(), view(adminRegions=[country, province])
    )
    assert result.administrative_path.province is None
    assert result.administrative_path.city is None
    assert result.administrative_path.county is None
    assert result.issues[0].code.value == "NO_EFFECTIVE_RELEASE"
    assert result.issues[0].field_path == "/administrativePath/province"


def test_explicit_selections_are_validated_when_province_is_unresolved() -> None:
    result = resolve_geo_grid_location(
        request(
            cityObjectId=uid(20),
            countyObjectId=uid(30),
            gridAreaObjectId=uid(40),
            priceAreaObjectId=uid(50),
            resourceSelections={"WEATHER_RESOURCE": uid(60)},
        ),
        view(),
    )
    assert result.administrative_path.province is None
    assert result.administrative_path.city is None
    assert result.administrative_path.county is None
    assert result.grid_area is None
    assert result.price_area is None
    assert result.resources == ()
    assert {item.field_path for item in result.issues} == {
        "/administrativePath/province",
        "/administrativePath/city",
        "/administrativePath/county",
        "/gridArea",
        "/priceArea",
        "/resources/WEATHER_RESOURCE",
    }
    assert issue_for(result, "EXPLICIT_GRID_INCOMPATIBLE").code.value == (
        "REGION_GRID_INCOMPATIBLE"
    )
    assert issue_for(result, "EXPLICIT_PRICE_AREA_INCOMPATIBLE").code.value == (
        "SCHEMA_INVALID"
    )
    assert issue_for(
        result, "EXPLICIT_RESOURCE_BINDING_INCOMPATIBLE"
    ).code.value == "SCHEMA_INVALID"
