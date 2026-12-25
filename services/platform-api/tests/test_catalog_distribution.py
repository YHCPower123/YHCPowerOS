from __future__ import annotations

import asyncio
from copy import deepcopy
import json
import os
from datetime import datetime, timezone
from decimal import Decimal
from pathlib import Path

import pytest
from jsonschema import Draft202012Validator, FormatChecker

from yhcpower_platform.catalog_distribution.artifacts import ArtifactStore, ArtifactError
from yhcpower_platform.catalog_distribution.snapshot import _hydrate_v3_tariffs, exact_tariff_data, read_formal_snapshot
from yhcpower_platform.catalog_distribution.cli import auto_build_loop, build, reconcile_once
from yhcpower_platform.catalog_runtime.repository import PostgresCatalogRepository
from yhcpower_platform.catalog_runtime.service import CatalogService
from yhcpower_platform.catalog_runtime.tou_selection import _month_bounds


def snapshot(revision: int = 7) -> dict[str, object]:
    return {
        "revision": revision,
        "catalogs": {
            "geo-grid": {"records": [{"release": {"releaseId": "geo", "scopeType": "GLOBAL"}, "data": {"displayName": "广东省"}}], "absences": []},
            "tou-plans": {"records": [{"release": {"releaseId": "tou", "scopeType": "GLOBAL"}, "data": {"periods": [{"tierCode": "FLAT", "month": 1}]}}], "sourceMappings": [], "monthlyStops": []},
            "proxy-tariffs": {"records": [{"release": {"releaseId": "tariff", "scopeType": "GLOBAL"}, "data": {"billingPeriod": "2026-01", "agencyPurchasePriceCnyPerKwh": Decimal("0.030100"), "rates": [{"tierCode": "FLAT", "energyPrice": Decimal("0")}, {"tierCode": "PEAK", "energyPrice": None}], "pendingAgencyPriceText": ""}}]},
        },
    }


def test_content_artifact_preserves_null_blank_zero_decimal_and_three_categories(tmp_path: Path) -> None:
    store = ArtifactStore(tmp_path)
    manifest = store.publish(snapshot(), current_revision=lambda: 7)
    assert manifest["formalRevision"] == 7
    assert manifest["coverage"] == {"tariffBillingPeriodMin": "2026-01", "tariffBillingPeriodMax": "2026-01"}
    assert {chunk["catalogType"] for chunk in manifest["chunks"]} == {"geo-grid", "tou-plans", "proxy-tariffs"}
    assert store.current_manifest() == manifest

    tariff_chunk = next(c for c in manifest["chunks"] if c["catalogType"] == "proxy-tariffs")
    tariff = json.loads(store.chunk(manifest["packageId"], tariff_chunk["chunkId"]))
    data = tariff["records"][0]["data"]
    assert data["agencyPurchasePriceCnyPerKwh"] == "0.030100"
    assert data["rates"] == [{"energyPrice": "0", "tierCode": "FLAT"}, {"energyPrice": None, "tierCode": "PEAK"}]
    assert data["pendingAgencyPriceText"] == ""
    assert store.status(7)["status"] == "READY"
    assert store.status(7)["coverage"] == manifest["coverage"]
    assert store.status(8)["status"] == "PENDING"
    assert store.publish(snapshot(), current_revision=lambda: 7) == manifest


def test_nonempty_oem_v3_package_preserves_owner_and_validates(tmp_path):
    source = json.loads(Path(__file__).with_name('catalog_distribution_v1_formal.fixture.json').read_text())
    owner = '00000000-0000-4000-8000-000000000002'
    source['contentScope'] = {'countryCode':'CN','scopeType':'OEM','ownerOemId':owner,'featureCodes':['PROXY_TARIFF','TOU_PERIOD']}
    source['catalogs']['geo-grid']['records'] = []
    source['catalogs']['geo-grid']['absences'] = []
    source['catalogs']['retail-tou-tariffs'] = {'records':[]}
    source['catalogs']['tou-plans']['v4Boundaries'] = []
    for kind in ('tou-plans','proxy-tariffs'):
        for record in source['catalogs'][kind]['records']:
            record['release'].update(scopeType='OEM',ownerOemId=owner)
    store = ArtifactStore(tmp_path).scoped(source['contentScope'])
    manifest = store.publish(source,current_revision=lambda:42)
    schema = json.loads((Path(__file__).resolve().parents[3]/'contracts/catalog/data-distribution/v3/schema.json').read_text())
    validator = Draft202012Validator(schema,format_checker=FormatChecker())
    validator.validate(manifest)
    for entry in manifest['chunks']:
        chunk=json.loads(store.chunk(manifest['packageId'],entry['chunkId']))
        validator.validate(chunk)
        for record in chunk['records']:
            assert record['release']['ownerOemId'] == owner
            record['release']['ownerOemId'] = None
            assert not validator.is_valid(chunk)
    manifest_path=store.root/manifest['packageId']/'manifest.json'
    manifest['ownerOemId']='00000000-0000-4000-8000-000000000003'
    manifest_path.write_text(json.dumps(manifest))
    with pytest.raises(ArtifactError,match='CONTENT_SCOPE_MISMATCH'):
        store.current_manifest()


def test_oem_boundaries_do_not_inherit_missing_or_other_owner_scope():
    from yhcpower_platform.catalog_distribution.snapshot import restrict_snapshot
    source = snapshot()
    source['catalogs']['geo-grid']['records'] = []
    source['priceAreaCountries'] = {'area':'CN'}
    owner = '00000000-0000-4000-8000-000000000002'
    scopes = [{}, {'scopeType':'GLOBAL','ownerOemId':None},
              {'scopeType':'OEM','ownerOemId':owner},
              {'scopeType':'OEM','ownerOemId':'00000000-0000-4000-8000-000000000003'}]
    for key in ('absences','monthlyStops','v4Boundaries'):
        source['catalogs']['tou-plans'][key] = [dict(sourcePriceAreaObjectId='area', **scope) for scope in scopes]
    selected=restrict_snapshot(source,country_code='CN',feature_codes=['TOU_PERIOD'],scope_type='OEM',owner_oem_id=owner)
    for key in ('absences','monthlyStops','v4Boundaries'):
        assert selected['catalogs']['tou-plans'][key] == [dict(sourcePriceAreaObjectId='area',**scopes[2])]


def test_artifact_does_not_promote_stale_or_partial_snapshot(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    store = ArtifactStore(tmp_path)
    first = store.publish(snapshot(), current_revision=lambda: 7)
    with pytest.raises(ArtifactError, match="FORMAL_REVISION_CHANGED"):
        store.publish(snapshot(8), current_revision=lambda: 9)
    assert store.current_manifest() == first
    original = store._write_immutable
    calls = 0

    def fail_second(path: Path, contents: bytes) -> None:
        nonlocal calls
        calls += 1
        if calls == 2:
            raise OSError("disk full")
        original(path, contents)

    monkeypatch.setattr(store, "_write_immutable", fail_second)
    with pytest.raises(OSError, match="disk full"):
        store.publish(snapshot(8), current_revision=lambda: 8)
    assert store.current_manifest() == first
    assert store.status(8)["status"] == "FAILED"


def test_artifact_rejects_tampered_chunk_oem_and_binary_floats(tmp_path: Path) -> None:
    store = ArtifactStore(tmp_path)
    manifest = store.publish(snapshot(), current_revision=lambda: 7)
    chunk = manifest["chunks"][0]
    stored = tmp_path / manifest["packageId"] / chunk["chunkId"]
    stored.write_bytes(b"{}")
    with pytest.raises(ArtifactError, match="CHECKSUM_MISMATCH"):
        store.chunk(manifest["packageId"], chunk["chunkId"])
    wrong_scope = snapshot(8)
    wrong_scope["catalogs"]["geo-grid"]["records"][0]["release"]["scopeType"] = "OEM"
    with pytest.raises(ArtifactError, match="NON_GLOBAL_RECORD"):
        store.publish(wrong_scope, current_revision=lambda: 8)
    wrong_money = snapshot(8)
    wrong_money["catalogs"]["proxy-tariffs"]["records"][0]["data"]["agencyPurchasePriceCnyPerKwh"] = 0.1
    with pytest.raises(ArtifactError, match="BINARY_FLOAT"):
        store.publish(wrong_money, current_revision=lambda: 8)


def test_retry_after_revision_race_reuses_immutable_manifest(tmp_path: Path) -> None:
    store = ArtifactStore(tmp_path)
    with pytest.raises(ArtifactError, match="FORMAL_REVISION_CHANGED"):
        store.publish(snapshot(), current_revision=lambda: 8)
    first_manifest = next(tmp_path.glob("*/manifest.json")).read_bytes()
    manifest = store.publish(snapshot(), current_revision=lambda: 7)
    assert next(tmp_path.glob("*/manifest.json")).read_bytes() == first_manifest
    assert store.current_manifest() == manifest


def test_manifest_and_pointer_tampering_cannot_report_ready(tmp_path: Path) -> None:
    store = ArtifactStore(tmp_path)
    manifest = store.publish(snapshot(), current_revision=lambda: 7)
    path = tmp_path / manifest["packageId"] / "manifest.json"
    altered = dict(manifest)
    altered["formalRevision"] = 8
    path.write_text(json.dumps(altered), encoding="utf-8")
    assert store.status(8)["status"] == "FAILED"
    assert store.status(8)["error"] == "ARTIFACT_STORE_INVALID"
    path.write_text(json.dumps(manifest), encoding="utf-8")
    assert store.status(7)["status"] == "READY"
    (tmp_path / "current.json").write_text('{"packageId":"../../outside"}', encoding="utf-8")
    with pytest.raises(ArtifactError, match="INVALID_PACKAGE_ID"):
        store.current_manifest()
    assert store.status(8)["status"] == "FAILED"


def test_older_builder_cannot_replace_newer_current_pointer(tmp_path: Path) -> None:
    store = ArtifactStore(tmp_path)
    newest = store.publish(snapshot(8), current_revision=lambda: 8)
    with pytest.raises(ArtifactError, match="STALE_ARTIFACT_REVISION"):
        store.publish(snapshot(7), current_revision=lambda: 7)
    assert store.current_manifest() == newest


def test_distribution_contract_validates_manifest_status_and_formal_chunk(tmp_path: Path) -> None:
    schema_path = Path(__file__).resolve().parents[3] / "contracts/catalog/data-distribution/v1/schema.json"
    schema = json.loads(schema_path.read_text(encoding="utf-8"))
    Draft202012Validator.check_schema(schema)
    source = json.loads(Path(__file__).with_name("catalog_distribution_v1_formal.fixture.json").read_text(encoding="utf-8"))
    store = ArtifactStore(tmp_path)
    manifest = store.publish(source, current_revision=lambda: 42)
    validator = Draft202012Validator(schema, format_checker=FormatChecker())
    validator.validate(manifest)
    validator.validate(store.status(42))
    for chunk in manifest["chunks"]:
        validator.validate(json.loads(store.chunk(manifest["packageId"], chunk["chunkId"])))


def test_distribution_contract_rejects_wrong_projection_and_untyped_relations(tmp_path: Path) -> None:
    schema = json.loads((Path(__file__).resolve().parents[3] / "contracts/catalog/data-distribution/v1/schema.json").read_text(encoding="utf-8"))
    validator = Draft202012Validator(schema, format_checker=FormatChecker())
    source = json.loads(Path(__file__).with_name("catalog_distribution_v1_formal.fixture.json").read_text(encoding="utf-8"))
    store = ArtifactStore(tmp_path)
    manifest = store.publish(source, current_revision=lambda: 42)
    chunks = {item["catalogType"]: json.loads(store.chunk(manifest["packageId"], item["chunkId"])) for item in manifest["chunks"]}
    invalid: list[dict[str, object]] = []
    wrong_release = deepcopy(chunks["proxy-tariffs"])
    del wrong_release["records"][0]["release"]["schemaVersion"]
    invalid.append(wrong_release)
    sourceless_release = deepcopy(chunks["proxy-tariffs"])
    sourceless_release["records"][0]["release"]["sourceRefs"] = []
    invalid.append(sourceless_release)
    wrong_data = deepcopy(chunks["proxy-tariffs"])
    wrong_data["records"][0]["data"]["rates"][0]["energyPrice"] = 0.1
    invalid.append(wrong_data)
    missing_rate = deepcopy(chunks["proxy-tariffs"])
    missing_rate["records"][0]["data"]["rates"][0]["energyPrice"] = None
    invalid.append(missing_rate)
    missing_component = deepcopy(chunks["proxy-tariffs"])
    missing_component["records"][0]["data"]["components"][0]["energyPrice"] = None
    invalid.append(missing_component)
    wrong_geo = deepcopy(chunks["geo-grid"])
    wrong_geo["records"][0]["data"] = {"periods": []}
    invalid.append(wrong_geo)
    for field in ("sourceMappings", "absences", "monthlyStops"):
        wrong_relation = deepcopy(chunks["tou-plans"])
        wrong_relation[field] = [{}]
        invalid.append(wrong_relation)
    assert all(not validator.is_valid(item) for item in invalid)


def test_distribution_contract_preserves_null_blank_zero_and_history(tmp_path: Path) -> None:
    source = json.loads(Path(__file__).with_name("catalog_distribution_v1_formal.fixture.json").read_text(encoding="utf-8"))
    store = ArtifactStore(tmp_path)
    manifest = store.publish(source, current_revision=lambda: 42)
    tariff = json.loads(store.chunk(manifest["packageId"], "proxy-tariffs.json"))
    current, historical = tariff["records"]
    assert current["data"]["rates"] == [{"energyPrice": "0", "tierCode": "FLAT"}, {"energyPrice": "0.100000", "tierCode": "PEAK"}]
    assert current["data"]["capacityPriceCnyPerKvaMonth"] is None
    assert current["data"]["pendingAgencyPriceText"] == ""
    assert historical["release"]["status"] == "INACTIVE"
    assert historical["data"]["billingPeriod"] is None
    tou = json.loads(store.chunk(manifest["packageId"], "tou-plans.json"))
    assert tou["sourceMappings"][0]["sourcePriceAreaObjectId"] == current["data"]["priceAreaObjectId"]
    assert tou["monthlyStops"][0]["targetReleaseId"] == tou["records"][0]["release"]["releaseId"]
    assert tou["records"][0]["release"]["status"] == "PUBLISHED"


def test_distribution_fixture_tou_stop_and_delete_are_reachable_formal_states() -> None:
    source = json.loads(Path(__file__).with_name("catalog_distribution_v1_formal.fixture.json").read_text(encoding="utf-8"))
    tou = source["catalogs"]["tou-plans"]
    stop = tou["monthlyStops"][0]
    release = tou["records"][0]["release"]
    data = tou["records"][0]["data"]
    assert release["releaseId"] == stop["targetReleaseId"]
    assert release["status"] == "PUBLISHED"
    assert release["validFrom"] <= stop["validFrom"]
    assert release["validTo"] is None or release["validTo"] > stop["validFrom"]
    assert data["priceAreaObjectId"] == stop["sourcePriceAreaObjectId"]
    assert all(item["businessKey"]["sourcePriceAreaObjectId"] != stop["sourcePriceAreaObjectId"] for item in tou["absences"])
    assert datetime.fromisoformat(stop["validFrom"].replace("Z", "+00:00")) == _month_bounds("2026-03")[0]
    assert datetime.fromisoformat(tou["absences"][0]["validFrom"].replace("Z", "+00:00")) == _month_bounds("2026-02")[0]


def test_distribution_fixture_formal_records_obey_publication_shape() -> None:
    source = json.loads(Path(__file__).with_name("catalog_distribution_v1_formal.fixture.json").read_text(encoding="utf-8"))
    for catalog in source["catalogs"].values():
        for record in catalog["records"]:
            if record["release"]["status"] in ("PUBLISHED", "INACTIVE"):
                assert record["release"]["sourceRefs"]
            for rate in record["data"].get("rates", []):
                assert rate["energyPrice"] is not None


def test_distribution_month_window_uses_china_calendar_across_utc_date_boundary() -> None:
    month_start, next_month_start = _month_bounds("2026-03")
    assert month_start == datetime(2026, 2, 28, 16, tzinfo=timezone.utc)
    assert next_month_start == datetime(2026, 3, 31, 16, tzinfo=timezone.utc)
    release_from = datetime(2026, 2, 28, 15, 59, tzinfo=timezone.utc)
    release_to = datetime(2026, 3, 31, 16, tzinfo=timezone.utc)
    assert release_from <= month_start and release_to >= next_month_start


def test_distribution_contract_accepts_each_historical_record_projection() -> None:
    schema = json.loads((Path(__file__).resolve().parents[3] / "contracts/catalog/data-distribution/v1/schema.json").read_text(encoding="utf-8"))
    fixture = json.loads(Path(__file__).with_name("catalog_distribution_v1_formal.fixture.json").read_text(encoding="utf-8"))
    validator = Draft202012Validator(schema, format_checker=FormatChecker())
    geo_release = fixture["catalogs"]["geo-grid"]["records"][0]["release"]
    tou_release = fixture["catalogs"]["tou-plans"]["records"][0]["release"]
    tariff_release = fixture["catalogs"]["proxy-tariffs"]["records"][0]["release"]
    geo_cases = [
        ("ADMIN_REGION", "1.0.0", {"regionCode": "TEST", "displayName": "测试省", "level": "PROVINCE", "parentRegionReleaseId": geo_release["releaseId"], "active": True}),
        ("REGION_DEFAULT_PATH", "1.0.0", {"pathType": "PROVINCE_TO_DEFAULT_CITY", "sourceRegionReleaseId": geo_release["releaseId"], "targetRegionReleaseId": geo_release["releaseId"]}),
        ("GRID_AREA", "1.0.0", {"gridAreaCode": "GRID", "displayName": "测试电网"}),
        ("REGION_GRID_BINDING", "1.0.0", {"regionReleaseId": geo_release["releaseId"], "gridAreaReleaseId": geo_release["releaseId"], "isDefault": True}),
        ("PRICE_AREA", "1.0.0", {"priceAreaCode": "AREA", "displayName": "测试电价区域"}),
        ("REGION_PRICE_AREA_BINDING", "1.0.0", {"regionReleaseId": geo_release["releaseId"], "gridAreaReleaseId": None, "priceAreaReleaseId": geo_release["releaseId"], "isDefault": True}),
        ("REGION_RESOURCE_BINDING", "1.0.0", {"regionReleaseId": geo_release["releaseId"], "resourceTypeCode": "WEATHER", "target": {"targetType": "REPRESENTATIVE_LOCATION", "locator": "test", "resourceAreaObjectId": None, "resourceAreaReleaseId": None}, "isDefault": True}),
    ]
    periods = [{"month": 1, "dayTypeCode": "ORDINARY", "startMinute": 0, "endMinute": 1440, "tierCode": "FLAT", "order": 1}]
    tou_cases = [
        ("1.0.0", {"regionReleaseId": tou_release["releaseId"], "gridAreaReleaseId": None, "displayName": "旧分时", "userCategoryCode": "INDUSTRY", "voltageLevelCode": "10KV", "periods": periods}),
        ("2.0.0", {"regionReleaseId": tou_release["releaseId"], "gridAreaReleaseId": None, "displayName": "旧分时", "applicableCities": [], "applicableUserCategories": [], "applicableUserTypes": [], "periods": periods}),
        ("3.0.0", fixture["catalogs"]["tou-plans"]["records"][0]["data"]),
    ]
    legacy_tariff = fixture["catalogs"]["proxy-tariffs"]["records"][1]["data"]
    tariff_cases = [
        ("1.0.0", {"regionReleaseId": tariff_release["releaseId"], "gridAreaReleaseId": None, "userCategoryCode": "INDUSTRY", "voltageLevelCode": "10KV", "billingPeriod": "2023-01", "touPlanReleaseId": None, "currency": "CNY", "energyUnit": "CNY/kWh", "taxIncluded": True, "rates": [{"tierCode": "FLAT", "energyPrice": "0.1"}]}),
        ("2.0.0", legacy_tariff),
        ("3.0.0", {key: value for key, value in fixture["catalogs"]["proxy-tariffs"]["records"][0]["data"].items() if key not in ("sourcePriceAreaName", "provinceCode", "agencyPurchasePriceCnyPerKwh", "pendingAgencyPriceText", "otherAreaMonthCategoryText", "sourceWorkbookSha256", "sourceSheetRow", "sourceLocator", "baseReleaseId", "draftRevision")}),
    ]
    for category, version, data in geo_cases:
        chunk = {"contractVersion": "1.0.0", "formalRevision": 42, "catalogType": "geo-grid", "records": [{"release": {**geo_release, "categoryCode": category, "schemaVersion": version}, "data": data}], "absences": []}
        validator.validate(chunk)
    for version, data in tou_cases:
        chunk = {"contractVersion": "1.0.0", "formalRevision": 42, "catalogType": "tou-plans", "records": [{"release": {**tou_release, "schemaVersion": version}, "data": data}], "sourceMappings": [], "absences": [], "monthlyStops": []}
        validator.validate(chunk)
    for version, data in tariff_cases:
        chunk = {"contractVersion": "1.0.0", "formalRevision": 42, "catalogType": "proxy-tariffs", "records": [{"release": {**tariff_release, "schemaVersion": version}, "data": data}]}
        validator.validate(chunk)


def test_v1_distribution_does_not_claim_v4_support() -> None:
    schema = json.loads((Path(__file__).resolve().parents[3] /
                         "contracts/catalog/data-distribution/v1/schema.json").read_text(encoding="utf-8"))
    fixture = json.loads(Path(__file__).with_name("catalog_distribution_v1_formal.fixture.json").read_text(encoding="utf-8"))
    tou = deepcopy(fixture["catalogs"]["tou-plans"]["records"][0])
    tou["release"]["schemaVersion"] = "4.0.0"
    tou["data"] = {"priceAreaObjectId": tou["data"]["priceAreaObjectId"],
                   "priceAreaReleaseId": tou["data"]["priceAreaReleaseId"],
                   "displayName": "目标区域例外", "userCategory": "工商业用电",
                   "userType": "常规代理购电", "billingMode": "单一制",
                   "voltageLevel": "1-10千伏", "periods": tou["data"]["periods"]}
    chunk = {"contractVersion": "1.0.0", "formalRevision": 42,
             "catalogType": "tou-plans", "records": [tou],
             "sourceMappings": [], "absences": [], "monthlyStops": []}
    assert not Draft202012Validator(schema).is_valid(chunk)


def test_v3_current_package_keeps_country_identity_without_time_zone_requirement(tmp_path: Path) -> None:
    source = json.loads(Path(__file__).with_name("catalog_distribution_v1_formal.fixture.json").read_text(encoding="utf-8"))
    country = deepcopy(source["catalogs"]["geo-grid"]["records"][0])
    country["release"].update({
        "categoryCode": "ADMIN_REGION", "schemaVersion": "2.0.0",
        "objectId": "00000000-0000-4000-8000-000000000030",
        "releaseId": "00000000-0000-4000-8000-000000000031",
    })
    country["data"] = {"regionCode": "ZZ", "displayName": "Synthetic country",
                       "level": "COUNTRY", "parentRegionReleaseId": None,
                       "active": True}
    source["catalogs"]["geo-grid"]["records"].append(country)
    source["catalogs"]["geo-grid"]["absences"] = [
        {"absenceId": "00000000-0000-4000-8000-000000000060",
         "categoryCode": "ADMIN_REGION", "businessKey": {"regionCode": "ZZ-OLD"},
         "validFrom": "2026-02-01T00:00:00Z", "validTo": None,
         "deletedAt": "2026-02-02T00:00:00Z",
         "deletedReleaseId": "00000000-0000-4000-8000-000000000061",
         "reason": "STOPPED"},
        {"absenceId": "00000000-0000-4000-8000-000000000062",
         "categoryCode": "PRICE_AREA", "businessKey": {"priceAreaCode": "VN-OLD"},
         "validFrom": "2026-02-01T00:00:00Z", "validTo": None,
         "deletedAt": "2026-02-02T00:00:00Z",
         "deletedReleaseId": "00000000-0000-4000-8000-000000000063",
         "reason": "DELETED"},
    ]
    source["catalogs"]["tou-plans"]["v4Boundaries"] = []
    discrepancy_id = "00000000-0000-4000-8000-000000000050"
    source["catalogs"]["tou-plans"]["records"][0]["release"]["sourceRefs"].append({
        "sourceId": discrepancy_id,
        "sourceTypeCode": "PUBLIC_IMPLEMENTATION_DISCREPANCY",
        "locator": "synthetic://later-public-notice",
    })
    retail = deepcopy(source["catalogs"]["proxy-tariffs"]["records"][0])
    retail["release"].update({"categoryCode": "RETAIL_TOU_TARIFF", "schemaVersion": "1.0.0",
                              "objectId": "00000000-0000-4000-8000-000000000040",
                              "releaseId": "00000000-0000-4000-8000-000000000041"})
    retail["data"] = {"countryCode": "VN", "priceAreaObjectId": "00000000-0000-4000-8000-000000000042",
                      "priceAreaReleaseId": "00000000-0000-4000-8000-000000000043",
                      "billingPeriod": "2025-07", "usePurpose": "PRODUCTION", "voltageBand": "LT_6_KV",
                      "voltageBandLabel": "不足 6 kV",
                      "currency": "VND", "energyUnit": "VND/kWh", "taxIncluded": False,
                      "rates": [{"tierCode": "PEAK", "energyPrice": "3640"},
                                {"tierCode": "FLAT", "energyPrice": "1987"},
                                {"tierCode": "VALLEY", "energyPrice": "1300"}]}
    source["catalogs"]["retail-tou-tariffs"] = {"records": [retail]}
    store = ArtifactStore(tmp_path)
    manifest = store.publish(source, current_revision=lambda: 42)
    assert manifest["contractVersion"] == "3.0.0"
    schema = json.loads((Path(__file__).resolve().parents[3] /
                         "contracts/catalog/data-distribution/v3/schema.json").read_text(encoding="utf-8"))
    validator = Draft202012Validator(schema, format_checker=FormatChecker())
    validator.validate(manifest)
    chunks = {entry["catalogType"]: json.loads(store.chunk(manifest["packageId"], entry["chunkId"]))
              for entry in manifest["chunks"]}
    for chunk in chunks.values():
        validator.validate(chunk)
    assert "countryTimeZones" not in chunks["geo-grid"]
    assert len(chunks) == 4
    assert chunks["tou-plans"]["records"][0]["sourceIssues"] == [{
        "severity": "WARNING", "code": "EFFECTIVE_DATE_USER_CONFIRMED_PUBLIC_NOTICE_DIFF",
        "sourceId": discrepancy_id,
    }]
    older_v3_chunk = deepcopy(chunks["tou-plans"])
    del older_v3_chunk["records"][0]["sourceIssues"]
    assert validator.is_valid(older_v3_chunk)
    assert chunks["retail-tou-tariffs"]["records"][0]["data"]["rates"][0]["energyPrice"] == "3640"
    assert "timeZone" not in chunks["geo-grid"]["records"][-1]["data"]


def test_v3_does_not_depend_on_legacy_country_time_zone_projection(tmp_path: Path) -> None:
    source = snapshot()
    source["catalogs"]["geo-grid"]["records"] = [{
        "release": {"categoryCode": "ADMIN_REGION", "schemaVersion": "2.0.0",
                    "status": "PUBLISHED", "scopeType": "GLOBAL", "ownerOemId": None},
        "data": {"regionCode": "XY", "timeZone": "Etc/UTC"},
    }]
    source["catalogs"]["geo-grid"]["countryTimeZones"] = [
        {"countryCode": "XY", "timeZone": "Asia/Shanghai"}]
    source["catalogs"]["tou-plans"]["v4Boundaries"] = []
    source["catalogs"]["retail-tou-tariffs"] = {"records": []}
    manifest = ArtifactStore(tmp_path).publish(source, current_revision=lambda: 7)
    assert manifest["contractVersion"] == "3.0.0"


def test_current_package_and_api_share_explicit_third_country_price_boundaries(tmp_path: Path) -> None:
    fixture = json.loads(Path(__file__).with_name("catalog_distribution_v1_formal.fixture.json").read_text(encoding="utf-8"))
    retail = deepcopy(fixture["catalogs"]["proxy-tariffs"]["records"][0])
    retail["release"].update(categoryCode="RETAIL_TOU_TARIFF", schemaVersion="1.0.0",
        businessMonth="2026-06", businessEndMonth="2026-07", stoppedFromMonth=None,
        validFrom="1900-01-01T00:00:00Z", validTo=None)
    retail["data"] = dict(countryCode="XX", priceAreaObjectId="00000000-0000-4000-8000-000000000042",
        priceAreaReleaseId="00000000-0000-4000-8000-000000000043", billingPeriod="2026-06",
        usePurpose="INDUSTRIAL", voltageBand="SOURCE_BAND", voltageBandLabel="来源档位",
        currency="USD", energyUnit="USD/kWh", taxIncluded=False,
        rates=[dict(tierCode="FLAT", energyPrice="0.1234567890123456789"),
               dict(tierCode="VALLEY", energyPrice="0")])
    source = {"revision": 73, "catalogs": {
        "geo-grid": {"records": [], "absences": []},
        "tou-plans": {"records": [], "sourceMappings": [], "absences": [], "monthlyStops": [], "v4Boundaries": []},
        "proxy-tariffs": {"records": []}, "retail-tou-tariffs": {"records": [retail]}}}
    store = ArtifactStore(tmp_path)
    manifest = store.publish(source, current_revision=lambda: 73)
    chunk = json.loads(store.chunk(manifest["packageId"], "retail-tou-tariffs.json"))
    schema = json.loads((Path(__file__).resolve().parents[3] /
        "contracts/catalog/data-distribution/v3/schema.json").read_text(encoding="utf-8"))
    Draft202012Validator(schema, format_checker=FormatChecker()).validate(chunk)
    class Repository:
        async def get_price_area_locale(self, *args):
            return {"countryCode": "XX"}
        async def list_scoped(self, *args, **scope):
            assert scope['price_area_object_id']==retail['data']['priceAreaObjectId']
            assert scope['schema_version']=='1.0.0'
            assert (scope['from_month'],scope['to_month_exclusive']) in (('2026-06','2026-07'),('2026-07','2026-08'))
            return [retail] if scope['from_month']==retail['data']['billingPeriod'] else []
    query = dict(country_code="XX", price_area_object_id=retail["data"]["priceAreaObjectId"],
        billing_period="2026-06", use_purpose="INDUSTRIAL", voltage_band="SOURCE_BAND")
    selected = asyncio.run(CatalogService(Repository()).select_retail_tou_effective(**query))
    assert selected["record"] == chunk["records"][0]
    assert selected["record"]["release"]["stoppedFromMonth"] is None
    assert asyncio.run(CatalogService(Repository()).select_retail_tou_effective(
        **{**query, "billing_period": "2026-07"}))["status"] == "MISSING"


def test_v3_accepts_historical_country_zone_before_latest_formal_revision(tmp_path: Path) -> None:
    source = snapshot()
    old = {"release": {"categoryCode": "ADMIN_REGION", "schemaVersion": "2.0.0",
                       "status": "PUBLISHED", "scopeType": "GLOBAL", "ownerOemId": None,
                       "objectId": "country-vn", "version": 1},
           "data": {"regionCode": "VN", "timeZone": "Etc/UTC"}}
    current = deepcopy(old)
    current["release"]["version"] = 2
    current["data"]["timeZone"] = "Asia/Ho_Chi_Minh"
    source["catalogs"]["geo-grid"]["records"] = [old, current]
    # Historical region values may retain a timeZone attribute, but the current
    # package no longer derives a separate country time-zone projection.
    source["catalogs"]["tou-plans"]["v4Boundaries"] = []
    source["catalogs"]["retail-tou-tariffs"] = {"records": []}
    manifest = ArtifactStore(tmp_path).publish(source, current_revision=lambda: 7)
    assert manifest["contractVersion"] == "3.0.0"


def test_v2_current_advances_to_v3_only_after_new_formal_revision(tmp_path: Path) -> None:
    store = ArtifactStore(tmp_path)
    before = snapshot(41)
    before["catalogs"]["tou-plans"]["v4Boundaries"] = []
    v2 = store.publish(before, current_revision=lambda: 41)
    assert v2["contractVersion"] == "2.0.0"
    assert store.status(41)["status"] == "READY"

    after = deepcopy(before)
    after["revision"] = 42  # The business-month backfill advances the formal DB revision once.
    after["catalogs"]["tou-plans"]["records"][0]["release"]["businessMonth"] = "2026-01"
    after["catalogs"]["retail-tou-tariffs"] = {"records": []}
    assert store.status(42)["status"] == "PENDING"
    v3 = store.publish(after, current_revision=lambda: 42)
    assert v3["contractVersion"] == "3.0.0"
    assert v3["packageId"] != v2["packageId"]
    assert store.current_manifest() == v3
    assert store.status(42)["status"] == "READY"
    tou_chunk = next(item for item in v3["chunks"] if item["catalogType"] == "tou-plans")
    current_tou = json.loads(store.chunk(v3["packageId"], tou_chunk["chunkId"]))
    assert current_tou["records"][0]["release"]["businessMonth"] == "2026-01"
    assert (tmp_path / v2["packageId"] / "manifest.json").is_file()


def test_v2_artifact_carries_target_exception_and_negative_boundaries(tmp_path: Path) -> None:
    source = json.loads(Path(__file__).with_name("catalog_distribution_v1_formal.fixture.json").read_text(encoding="utf-8"))
    tou = source["catalogs"]["tou-plans"]
    baseline = tou["records"][0]
    target = tou["sourceMappings"][0]["targetPriceAreaObjectId"]
    neighbor = "00000000-0000-4000-8000-000000000037"
    tou["sourceMappings"].append({"targetPriceAreaObjectId": neighbor,
                                  "sourcePriceAreaObjectId": baseline["data"]["priceAreaObjectId"]})
    tou["absences"] = []
    tou["monthlyStops"] = []
    baseline["data"]["periods"] = [{"month": month, "dayTypeCode": "ORDINARY",
                                      "startMinute": 0, "endMinute": 1440,
                                      "tierCode": "FLAT", "order": month}
                                     for month in range(1, 13)]
    first = deepcopy(baseline)
    first["release"].update({"schemaVersion": "4.0.0", "objectId": "00000000-0000-4000-8000-000000000030",
                             "releaseId": "00000000-0000-4000-8000-000000000031",
                             "validFrom": "2026-06-30T16:00:00Z", "touPublishOrder": 8})
    first["data"] = {"priceAreaObjectId": target, "priceAreaReleaseId": baseline["data"]["priceAreaReleaseId"],
                     "displayName": "A 区精确例外", "userCategory": "工商业用电",
                     "userType": "常规代理购电", "billingMode": "单一制",
                     "voltageLevel": "1-10千伏", "periods": [{"month": 7, "dayTypeCode": "ORDINARY",
                     "startMinute": 0, "endMinute": 1440, "tierCode": "PEAK", "order": 1}]}
    restored = deepcopy(first)
    restored["release"].update({"objectId": "00000000-0000-4000-8000-000000000032",
                                 "releaseId": "00000000-0000-4000-8000-000000000033",
                                 "validFrom": "2026-09-30T16:00:00Z", "touPublishOrder": 10})
    restored["data"]["periods"] = [{"month": 10, "dayTypeCode": "ORDINARY",
                                     "startMinute": 0, "endMinute": 1440, "tierCode": "SHARP", "order": 1}]
    tou["records"].extend((first, restored))
    tou["v4Boundaries"] = [{"boundaryId": "00000000-0000-4000-8000-000000000034",
                            "targetReleaseId": first["release"]["releaseId"],
                            "targetPriceAreaObjectId": target, "scopeType": "GLOBAL", "ownerOemId": None,
                            "userCategory": "工商业用电",
                            "userType": "常规代理购电", "billingMode": "单一制",
                            "voltageLevel": "1-10千伏", "validFrom": "2026-07-31T16:00:00Z",
                            "validTo": "2026-09-30T16:00:00Z", "reason": "STOPPED",
                            "matchType": "EXACT_COMBINATION", "stopOrder": 9},
                           {"boundaryId": "00000000-0000-4000-8000-000000000035",
                            "targetReleaseId": "00000000-0000-4000-8000-000000000036",
                            "targetPriceAreaObjectId": target, "scopeType": "GLOBAL", "ownerOemId": None,
                            "userCategory": "工商业用电",
                            "userType": "常规代理购电", "billingMode": "单一制",
                            "voltageLevel": "1-10千伏", "validFrom": "2026-06-30T16:00:00Z",
                            "validTo": "2026-07-31T16:00:00Z", "reason": "DELETED",
                            "matchType": "EXACT_COMBINATION", "stopOrder": 11}]
    store = ArtifactStore(tmp_path)
    manifest = store.publish(source, current_revision=lambda: 42)
    assert manifest["contractVersion"] == "2.0.0"
    assert store.current_manifest() == manifest
    schema = json.loads((Path(__file__).resolve().parents[3] /
                         "contracts/catalog/data-distribution/v2/schema.json").read_text(encoding="utf-8"))
    validator = Draft202012Validator(schema, format_checker=FormatChecker())
    validator.validate(manifest)
    chunks = {entry["catalogType"]: json.loads(store.chunk(manifest["packageId"], entry["chunkId"]))
              for entry in manifest["chunks"]}
    for chunk in chunks.values():
        validator.validate(chunk)
        assert chunk["contractVersion"] == "2.0.0"
    for malformed_order in ("missing", None, 0, -1, "8"):
        invalid = deepcopy(chunks["tou-plans"])
        if malformed_order == "missing":
            invalid["records"][1]["release"].pop("touPublishOrder")
        else:
            invalid["records"][1]["release"]["touPublishOrder"] = malformed_order
        assert not validator.is_valid(invalid)
        invalid_source = deepcopy(source)
        invalid_source["catalogs"]["tou-plans"]["records"][1]["release"] = invalid["records"][1]["release"]
        with pytest.raises(ArtifactError, match="INVALID_TOU_PUBLISH_ORDER"):
            ArtifactStore(tmp_path / f"invalid-order-{malformed_order}").publish(invalid_source, current_revision=lambda: 42)
    packaged = chunks["tou-plans"]
    assert len(packaged["records"]) == 3
    assert packaged["sourceMappings"] == tou["sourceMappings"]
    assert packaged["v4Boundaries"] == tou["v4Boundaries"]
    assert packaged["records"][1]["data"]["priceAreaObjectId"] == target
    assert packaged["records"][2]["release"]["touPublishOrder"] == 10
    service = CatalogService(None)
    from yhcpower_platform.catalog_runtime.models import CatalogRuntimeError
    with pytest.raises(CatalogRuntimeError, match="business month has not been normalized"):
        service._select_price_area_effective_from_records(
            packaged["records"], "tou-plans", target, "2026-07",
            source_price_area_object_id=baseline["data"]["priceAreaObjectId"],
            absences=packaged["v4Boundaries"])



class _Transaction:
    def __init__(self, connection: "_SnapshotConnection") -> None:
        self.connection = connection

    async def __aenter__(self) -> None:
        self.connection.in_transaction = True

    async def __aexit__(self, *_: object) -> None:
        self.connection.in_transaction = False


class _SnapshotConnection:
    def __init__(self) -> None:
        self.in_transaction = False
        self.transaction_options: dict[str, object] = {}

    def transaction(self, **options: object) -> _Transaction:
        self.transaction_options = options
        return _Transaction(self)

    async def fetchval(self, query: str) -> int | bool:
        assert self.in_transaction
        if "catalog_formal_data_revision" in query:
            return 12
        if "000035_retail_tou_tariff" in query:
            return True
        raise AssertionError(query)

    async def fetch(self, query: str, *_: object) -> list[dict[str, object]]:
        assert self.in_transaction
        if "FROM catalog_release cr" in query:
            assert "cr.status IN ('PUBLISHED','INACTIVE')" in query
            # Desktops refuse the whole package over one replaced residential price.
            assert ("NOT (cr.status='INACTIVE' AND co.category_code='RETAIL_TOU_TARIFF' "
                    "AND cr.schema_version='2.0.0')") in query
            assert "co.category_code=ANY($1::text[])" in query
            return [
                {"release_id": "geo", "category_code": "PRICE_AREA", "schema_version": "2.0.0"},
                {"release_id": "tariff", "category_code": "PROXY_TARIFF", "schema_version": "3.0.0"},
            ]
        if "FROM public.tou_effective_area_source" in query:
            return [{"target_price_area_object_id": "area-2", "source_price_area_object_id": "area-1"}]
        if "FROM public.catalog_current_absence" in query:
            return []
        if "FROM public.catalog_tou_monthly_stop" in query:
            return []
        if "FROM public.tou_v4_boundary" in query:
            return []
        raise AssertionError(query)


def test_snapshot_is_one_read_only_transaction_and_has_no_draft(monkeypatch: pytest.MonkeyPatch) -> None:
    connection = _SnapshotConnection()

    async def hydrate(_connection: object, row: dict[str, object]) -> dict[str, object]:
        assert connection.in_transaction
        return {"release": {"releaseId": row["release_id"], "scopeType": "GLOBAL", "ownerOemId": None}, "data": {}}

    monkeypatch.setattr("yhcpower_platform.catalog_distribution.snapshot._hydrate_record", hydrate)
    async def hydrate_many(_connection: object, rows: list[dict[str, object]]) -> list[dict[str, object]]:
        return [await hydrate(_connection, row) for row in rows]

    monkeypatch.setattr("yhcpower_platform.catalog_distribution.snapshot._hydrate_v3_tariffs", hydrate_many)
    result = asyncio.run(read_formal_snapshot(connection))
    assert connection.transaction_options == {"isolation": "repeatable_read", "readonly": True}
    assert result["revision"] == 12
    assert [item["release"]["releaseId"] for item in result["catalogs"]["proxy-tariffs"]["records"]] == ["tariff"]
    assert result["catalogs"]["tou-plans"]["sourceMappings"] == [{"targetPriceAreaObjectId": "area-2", "sourcePriceAreaObjectId": "area-1"}]
    assert "countryTimeZones" not in result["catalogs"]["geo-grid"]


def test_snapshot_preserves_geo_stop_reason_for_desktop_readback(monkeypatch: pytest.MonkeyPatch) -> None:
    class Connection(_SnapshotConnection):
        async def fetch(self, query: str, *args: object) -> list[dict[str, object]]:
            if "FROM public.catalog_current_absence" in query:
                return [{"absence_id": "00000000-0000-4000-8000-000000000091",
                         "category_code": "PRICE_AREA", "business_key": {"priceAreaCode": "VN_HANOI"},
                         "valid_from": datetime(2026, 2, 1, tzinfo=timezone.utc), "valid_to": None,
                         "deleted_at": datetime(2026, 2, 2, tzinfo=timezone.utc),
                         "deleted_release_id": "00000000-0000-4000-8000-000000000092",
                         "reason": "STOPPED"}]
            return await super().fetch(query, *args)

    async def hydrate(_connection: object, row: dict[str, object]) -> dict[str, object]:
        return {"release": {"releaseId": row["release_id"], "scopeType": "GLOBAL",
                            "ownerOemId": None}, "data": {}}

    monkeypatch.setattr("yhcpower_platform.catalog_distribution.snapshot._hydrate_record", hydrate)
    monkeypatch.setattr("yhcpower_platform.catalog_distribution.snapshot._hydrate_v3_tariffs",
                        lambda _connection, _rows: asyncio.sleep(0, result=[]))
    exported = asyncio.run(read_formal_snapshot(Connection()))
    assert exported["catalogs"]["geo-grid"]["absences"] == [{
        "absenceId": "00000000-0000-4000-8000-000000000091",
        "categoryCode": "PRICE_AREA", "businessKey": {"priceAreaCode": "VN_HANOI"},
        "validFrom": "2026-02-01T00:00:00Z", "validTo": None,
        "deletedAt": "2026-02-02T00:00:00Z",
        "deletedReleaseId": "00000000-0000-4000-8000-000000000092",
        "reason": "STOPPED",
    }]


def test_snapshot_exports_target_scoped_v4_boundaries_in_same_revision(monkeypatch: pytest.MonkeyPatch) -> None:
    class Connection(_SnapshotConnection):
        async def fetch(self, query: str, *args: object) -> list[dict[str, object]]:
            if "FROM public.tou_v4_boundary" in query:
                assert self.in_transaction
                return [{"boundary_id": "00000000-0000-4000-8000-000000000034",
                         "target_release_id": "00000000-0000-4000-8000-000000000031",
                         "target_price_area_object_id": "00000000-0000-4000-8000-000000000013",
                         "scope_type": "GLOBAL", "owner_oem_id": None,
                         "user_category": "工商业用电", "user_type": "常规代理购电",
                         "billing_mode": "单一制", "voltage_level": "1-10千伏",
                         "valid_from": datetime(2026, 7, 31, 16, tzinfo=timezone.utc),
                         "valid_to": None, "boundary_reason": "STOPPED", "event_order": 9}]
            return await super().fetch(query, *args)

    async def hydrate(_: object, row: dict[str, object]) -> dict[str, object]:
        return {"release": {"releaseId": row["release_id"], "scopeType": "GLOBAL",
                            "ownerOemId": None}, "data": {}}

    monkeypatch.setattr("yhcpower_platform.catalog_distribution.snapshot._hydrate_record", hydrate)
    monkeypatch.setattr("yhcpower_platform.catalog_distribution.snapshot._hydrate_v3_tariffs",
                        lambda _connection, _rows: asyncio.sleep(0, result=[]))
    source = asyncio.run(read_formal_snapshot(Connection()))
    assert source["revision"] == 12
    assert source["catalogs"]["tou-plans"]["v4Boundaries"] == [{
        "boundaryId": "00000000-0000-4000-8000-000000000034",
        "targetReleaseId": "00000000-0000-4000-8000-000000000031",
        "targetPriceAreaObjectId": "00000000-0000-4000-8000-000000000013",
        "scopeType": "GLOBAL", "ownerOemId": None,
        "userCategory": "工商业用电", "userType": "常规代理购电",
        "billingMode": "单一制", "voltageLevel": "1-10千伏",
        "validFrom": "2026-07-31T16:00:00Z", "validTo": None,
        "reason": "STOPPED", "matchType": "EXACT_COMBINATION", "stopOrder": 9}]


def test_legacy_historical_tariff_and_null_billing_period_remain_in_distribution(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch,
) -> None:
    class LegacyConnection(_SnapshotConnection):
        async def fetch(self, query: str, *args: object) -> list[dict[str, object]]:
            if "FROM catalog_release cr" in query:
                return [{"release_id": "old-v5", "category_code": "PROXY_TARIFF",
                         "schema_version": "2.0.0"}]
            return await super().fetch(query, *args)

    async def hydrate(_: object, row: dict[str, object]) -> dict[str, object]:
        return {"release": {"releaseId": row["release_id"], "objectId": "old-object",
                "categoryCode": "PROXY_TARIFF", "scopeType": "GLOBAL", "ownerOemId": None,
                "status": "INACTIVE", "validFrom": "2023-01-01T00:00:00Z",
                "version": 1, "sourceRefs": []},
                "data": {"billingPeriod": None, "rates": [{"tierCode": "FLAT", "energyPrice": None}]}}

    monkeypatch.setattr("yhcpower_platform.catalog_distribution.snapshot._hydrate_record", hydrate)
    source = asyncio.run(read_formal_snapshot(LegacyConnection()))
    assert source["catalogs"]["proxy-tariffs"]["records"][0]["data"]["billingPeriod"] is None
    manifest = ArtifactStore(tmp_path).publish(source, current_revision=lambda: 12)
    assert manifest["coverage"] == {"tariffBillingPeriodMin": None, "tariffBillingPeriodMax": None}


def test_exact_tariff_overlay_uses_decimal_not_hydrated_float() -> None:
    class Conn:
        async def fetchrow(self, query: str, *_: object) -> dict[str, object] | None:
            if "proxy_tariff_v22_detail" in query:
                return {"agency_price_cny_kwh": Decimal("0.030100"), "pending_agency_price_text": "", "source_locator": "file:row", "workbook_sha256": "a"*64, "sheet_row": 42, "draft_revision": 2, "base_release_id": None}
            return {"capacity_price_cny_per_kva_month": Decimal("0"), "demand_price_cny_per_kw_month": None}

        async def fetch(self, query: str, *_: object) -> list[dict[str, object]]:
            return ([{"tier_code": "FLAT", "energy_price": Decimal("0.690000")}] if "_rate_" in query
                    else [{"component_code": "LINE_LOSS", "energy_price": Decimal("0.010000")}])

    hydrated = {"rates": [{"tierCode": "FLAT", "energyPrice": 0.69}], "components": [{"componentCode": "LINE_LOSS", "energyPrice": 0.01}], "city": "", "gridZone": "X", "capacityBand": "100kVA以下", "priceComponent": "OLD", "dataStatus": "OLD"}
    data = asyncio.run(exact_tariff_data(Conn(), "tariff", "3.0.0", hydrated))
    assert data["rates"][0]["energyPrice"] == Decimal("0.690000")
    assert data["components"][0]["energyPrice"] == Decimal("0.010000")
    assert data["agencyPurchasePriceCnyPerKwh"] == Decimal("0.030100")
    assert data["capacityPriceCnyPerKvaMonth"] == Decimal("0")
    assert data["demandPriceCnyPerKwMonth"] is None
    assert data["pendingAgencyPriceText"] == ""
    assert data["sourceWorkbookSha256"] == "a"*64
    assert data["sourceSheetRow"] == 42
    assert data["city"] is None and data["gridZone"] is None and data["capacityBand"] is None
    assert data["priceComponent"] == "TOTAL_RETAIL_TOU"
    assert data["dataStatus"] == "V22_ADMIN_CORRECTION"


def test_v22_bulk_hydration_uses_bounded_queries_for_many_rows(tmp_path: Path) -> None:
    from datetime import datetime, timezone

    class Conn:
        def __init__(self) -> None:
            self.calls: list[str] = []

        async def fetch(self, query: str, ids: object) -> list[dict[str, object]]:
            self.calls.append(query)
            assert len(ids) == 2
            if "FROM proxy_tariff_v3" in query:
                return [{"release_id": key, "price_area_object_id": "area", "price_area_release_id": "area-release",
                    "city": "X", "grid_zone": "GRID", "user_category": "工商业用电", "user_type": "常规代理购电",
                    "voltage_level": "10千伏", "billing_mode": "单一制", "capacity_band": "OLD", "billing_period": "2026-01",
                    "tou_plan_release_id": None, "currency": "CNY", "energy_unit": "CNY/kWh", "tax_included": True,
                    "capacity_price_cny_per_kva_month": None, "demand_price_cny_per_kw_month": None,
                    "price_component": "OLD", "data_status": "OLD", "source_level": None,
                    "source_name": None, "source_url": None, "publish_date": None, "collect_date": None,
                    "pending_component_codes": []} for key in ids]
            if "FROM proxy_tariff_rate_v3" in query:
                return [{"release_id": key, "tier_code": "FLAT", "energy_price": Decimal("0.670000")} for key in ids]
            if "FROM proxy_tariff_component_v3" in query:
                return [{"release_id": key, "component_code": "LINE_LOSS", "energy_price": Decimal("0.010000")} for key in ids]
            if "FROM proxy_tariff_v22_detail" in query:
                return [{"release_id": key, "source_price_area_name": "北京市", "province_code": "CN_P_11",
                    "agency_price_cny_kwh": Decimal("0.300000"), "pending_agency_price_text": None,
                    "other_area_month_category_text": None, "workbook_sha256": "a"*64, "sheet_row": index,
                    "source_locator": "synthetic://source", "base_release_id": None, "draft_revision": 1}
                    for index, key in enumerate(ids, 2)]
            if "FROM catalog_release_source" in query:
                return [{"release_id": key, "source_id": key, "source_type_code": "APPROVED_V22_WORKBOOK_ROW",
                    "locator": "synthetic://source", "source_version": "V22", "sha256": "a"*64} for key in ids]
            raise AssertionError(query)

    now = datetime(2026, 1, 1, tzinfo=timezone.utc)
    rows = [{"release_id": key, "object_id": f"obj-{key}", "version": 1, "status": "PUBLISHED",
        "category_code": "PROXY_TARIFF", "scope_type": "GLOBAL", "owner_oem_id": None,
        "valid_from": now, "valid_to": None, "created_at": now, "created_by": "actor",
        "published_at": now, "published_by": "actor", "schema_version": "3.0.0",
        "business_month": "2026-01", "business_end_month": "2026-02",
        "stopped_from_month": None} for key in ("id-1", "id-2")]
    connection = Conn()
    records = asyncio.run(_hydrate_v3_tariffs(connection, rows))
    assert len(connection.calls) == 5
    assert len(records) == 2
    assert records[0]["data"]["sourceWorkbookSha256"] == "a"*64
    assert records[0]["data"]["sourceSheetRow"] == 2
    assert records[0]["data"]["rates"][0]["energyPrice"] == Decimal("0.670000")
    assert records[0]["data"]["city"] is None
    assert records[0]["release"]["businessMonth"] == "2026-01"
    assert records[0]["release"]["businessEndMonth"] == "2026-02"
    assert records[0]["release"]["stoppedFromMonth"] is None

    class MissingDetail(Conn):
        async def fetch(self, query: str, ids: object) -> list[dict[str, object]]:
            return [] if "FROM proxy_tariff_v22_detail" in query else await super().fetch(query, ids)

    partial = asyncio.run(_hydrate_v3_tariffs(MissingDetail(), rows))
    assert len(partial) == 2
    assert partial[0]["data"]["priceComponent"] == "OLD"
    assert partial[0]["data"].get("sourceWorkbookSha256") is None
    schema = json.loads((Path(__file__).resolve().parents[3] / "contracts/catalog/data-distribution/v3/schema.json").read_text(encoding="utf-8"))
    source = {"revision": 13, "catalogs": {
        "geo-grid": {"records": [], "absences": []},
        "tou-plans": {"records": [], "sourceMappings": [], "absences": [], "monthlyStops": [], "v4Boundaries": []},
        "proxy-tariffs": {"records": [records[0], partial[1]]},
        "retail-tou-tariffs": {"records": []},
    }}
    store = ArtifactStore(tmp_path)
    manifest = store.publish(source, current_revision=lambda: 13)
    Draft202012Validator(schema).validate(json.loads(store.chunk(manifest["packageId"], "proxy-tariffs.json")))


@pytest.mark.parametrize('scoped', [False, True])
def test_snapshot_failure_is_reported_against_observed_formal_revision(tmp_path: Path, monkeypatch: pytest.MonkeyPatch, scoped) -> None:
    class Connection:
        async def close(self) -> None:
            pass

    async def connect(_: str) -> Connection:
        return Connection()

    async def revision(_: str) -> int:
        return 7

    async def fail(_: Connection, **kwargs) -> object:
        raise OSError("snapshot read failed")

    monkeypatch.setattr("yhcpower_platform.catalog_distribution.cli.asyncpg.connect", connect)
    monkeypatch.setattr("yhcpower_platform.catalog_distribution.cli._revision", revision)
    monkeypatch.setattr("yhcpower_platform.catalog_distribution.cli.read_formal_snapshot", fail)
    with pytest.raises(OSError, match="snapshot read failed"):
        asyncio.run(build("test://url", tmp_path, **({'country_code':'CN','feature_codes':['TOU_PERIOD']} if scoped else {})))
    store=ArtifactStore(tmp_path)
    if scoped:
        scope={'countryCode':'CN','scopeType':'GLOBAL','ownerOemId':None,'featureCodes':['TOU_PERIOD']}
        store=store.scoped(scope)
        assert json.loads((store.root/'scope.json').read_text())==scope
        async def retry(_,directory,**kwargs):
            source=snapshot();source['contentScope']=scope
            if kwargs:
                return store.publish(source,current_revision=lambda:7)
            return ArtifactStore(directory).publish(snapshot(),current_revision=lambda:7)
        monkeypatch.setattr('yhcpower_platform.catalog_distribution.cli.build',retry)
        assert asyncio.run(reconcile_once('test://url',tmp_path)) is True
        assert store.status(7)['status']=='READY'
    else:
        assert store.status(7)["status"] == "FAILED"


def test_reconcile_builds_only_when_formal_catalog_is_not_current(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    calls: list[int] = []

    async def revision(_: str) -> int:
        return 7

    async def fake_build(_: str, directory: Path) -> dict[str, object]:
        assert directory == tmp_path
        calls.append(7)
        return ArtifactStore(directory).publish(snapshot(), current_revision=lambda: 7)

    monkeypatch.setattr("yhcpower_platform.catalog_distribution.cli._revision", revision)
    monkeypatch.setattr("yhcpower_platform.catalog_distribution.cli.build", fake_build)
    assert asyncio.run(reconcile_once("test://url", tmp_path)) is True
    assert asyncio.run(reconcile_once("test://url", tmp_path)) is False
    assert calls == [7]


def test_reconcile_does_not_overwrite_corrupt_current_content(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    store = ArtifactStore(tmp_path)
    manifest = store.publish(snapshot(), current_revision=lambda: 7)
    chunk = tmp_path / manifest["packageId"] / "geo-grid.json"
    chunk.write_bytes(b"corrupt")

    async def revision(_: str) -> int:
        return 7

    async def unexpected_build(_: str, __: Path) -> dict[str, object]:
        raise AssertionError("tampered artifact must require operator repair")

    monkeypatch.setattr("yhcpower_platform.catalog_distribution.cli._revision", revision)
    monkeypatch.setattr("yhcpower_platform.catalog_distribution.cli.build", unexpected_build)
    assert asyncio.run(reconcile_once("test://url", tmp_path)) is False
    assert chunk.read_bytes() == b"corrupt"
    assert store.status(7)["error"] == "ARTIFACT_STORE_INVALID"


def test_reconcile_refreshes_each_registered_country_scope(tmp_path, monkeypatch):
    scopes=[{'countryCode':country,'scopeType':'GLOBAL','ownerOemId':None,'featureCodes':['TOU_PERIOD']} for country in ('CN','VN')]
    root=ArtifactStore(tmp_path)
    for scope in scopes:
        source=snapshot()
        source['contentScope']=scope
        root.scoped(scope).publish(source,current_revision=lambda:7)
    async def revision(_): return 8
    calls=[]
    async def fake_build(_,directory,**kwargs):
        if not kwargs:
            return root.publish(snapshot(8),current_revision=lambda:8)
        calls.append(kwargs['country_code'])
        scope=next(s for s in scopes if s['countryCode']==kwargs['country_code'])
        source=snapshot(8);source['contentScope']=scope
        return root.scoped(scope).publish(source,current_revision=lambda:8)
    monkeypatch.setattr('yhcpower_platform.catalog_distribution.cli._revision',revision)
    monkeypatch.setattr('yhcpower_platform.catalog_distribution.cli.build',fake_build)
    assert all(root.scoped(s).status(8)['status']=='PENDING' for s in scopes)
    assert asyncio.run(reconcile_once('test://url',tmp_path)) is True
    assert sorted(calls)==['CN','VN']
    assert all(root.scoped(s).status(8)['status']=='READY' for s in scopes)
    assert asyncio.run(reconcile_once('test://url',tmp_path)) is False


def test_auto_builder_retries_after_transient_failure(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    stop = asyncio.Event()
    attempts = 0

    async def reconcile(_: str, __: Path) -> bool:
        nonlocal attempts
        attempts += 1
        if attempts == 1:
            raise OSError("temporary DB outage")
        stop.set()
        return True

    monkeypatch.setattr("yhcpower_platform.catalog_distribution.cli.reconcile_once", reconcile)
    asyncio.run(auto_build_loop("test://url", tmp_path, stop, interval_seconds=0.001))
    assert attempts == 2


def test_full_migration_postgres_snapshot_matches_v2_formal_selection(tmp_path: Path) -> None:
    url = os.getenv("YHCPOWER_CATALOG_DISTRIBUTION_TEST_DATABASE_URL")
    if not url:
        pytest.skip("isolated full-migration PostgreSQL fixture is not configured")

    async def scenario() -> None:
        import asyncpg
        connection = await asyncpg.connect(url)
        try:
            source = await read_formal_snapshot(connection)
        finally:
            await connection.close()
        assert source["revision"] >= 3
        assert len(source["catalogs"]["proxy-tariffs"]["records"]) == 1
        record = source["catalogs"]["proxy-tariffs"]["records"][0]
        assert record["data"]["agencyPurchasePriceCnyPerKwh"] == Decimal("0.300100")
        assert record["data"]["rates"][0]["energyPrice"] == Decimal("0.670000")
        assert record["data"]["sourceWorkbookSha256"] == "b"*64
        assert record["data"]["city"] is None and record["data"]["capacityBand"] is None
        area_id = "00000000-0000-4000-8000-000000000001"
        result = await CatalogService(PostgresCatalogRepository(url)).select_price_area_effective(
            "proxy-tariffs", area_id, "2026-01", user_category="工商业用电",
            user_type="常规代理购电", billing_mode="单一制", voltage_level="10千伏",
            price_component="TOTAL_RETAIL_TOU", tax_included=True)
        assert result["status"] == "RESOLVED"
        assert result["record"]["release"]["releaseId"] == record["release"]["releaseId"]
        assert result["record"]["data"]["sourceWorkbookSha256"] == record["data"]["sourceWorkbookSha256"]
        assert result["record"]["data"]["priceComponent"] == record["data"]["priceComponent"]
        manifest = await build(url, tmp_path)
        store = ArtifactStore(tmp_path)
        schema = json.loads((Path(__file__).resolve().parents[3] / "contracts/catalog/data-distribution/v1/schema.json").read_text(encoding="utf-8"))
        validator = Draft202012Validator(schema, format_checker=FormatChecker())
        validator.validate(manifest)
        for entry in manifest["chunks"]:
            validator.validate(json.loads(store.chunk(manifest["packageId"], entry["chunkId"])))
        tariff = json.loads(store.chunk(manifest["packageId"], "proxy-tariffs.json"))
        assert tariff["records"][0]["data"]["agencyPurchasePriceCnyPerKwh"] == "0.300100"

    asyncio.run(scenario())

def test_scoped_artifact_excludes_other_country_and_isolates_pointer(tmp_path):
    from yhcpower_platform.catalog_distribution.snapshot import restrict_snapshot
    full = snapshot()
    full['catalogs']['geo-grid']['records'] = []
    full['catalogs']['tou-plans']['records'] = []
    full['catalogs']['proxy-tariffs']['records'] = [
        {'release': {'releaseId': 'cn', 'scopeType': 'GLOBAL', 'ownerOemId': None},
         'data': {'priceAreaObjectId': 'area-cn', 'billingPeriod': '2031-07'}},
        {'release': {'releaseId': 'vn', 'scopeType': 'GLOBAL', 'ownerOemId': None},
         'data': {'priceAreaObjectId': 'area-vn', 'billingPeriod': '2031-07'}}]
    full['priceAreaCountries'] = {'area-cn': 'CN', 'area-vn': 'VN'}
    scoped = restrict_snapshot(full, country_code='CN', feature_codes=['PROXY_TARIFF'])
    assert [r['release']['releaseId'] for r in scoped['catalogs']['proxy-tariffs']['records']] == ['cn']
    store = ArtifactStore(tmp_path).scoped(scoped['contentScope'])
    manifest = store.publish(scoped, current_revision=lambda: 7)
    assert manifest['contentScope']['countryCode'] == 'CN'
    assert ArtifactStore(tmp_path).current_manifest() is None
    assert store.current_manifest() == manifest


def test_new_server_builds_the_packages_every_desktop_asks_for(tmp_path: Path, monkeypatch) -> None:
    stop = asyncio.Event()
    built = []

    async def revision(_url):
        return 7

    async def record(_url, _path, **scope):
        built.append((scope.get("projection", "legacy"), scope.get("country_code"), tuple(scope.get("feature_codes", ()))))
        if len(built) == 3:
            stop.set()

    monkeypatch.setattr("yhcpower_platform.catalog_distribution.cli._revision", revision)
    monkeypatch.setattr("yhcpower_platform.catalog_distribution.cli.build", record)
    asyncio.run(auto_build_loop("test://url", tmp_path, stop, interval_seconds=0.001))
    features = ("GEO_GRID", "PROXY_TARIFF", "RETAIL_TOU_TARIFF", "TOU_PERIOD")
    assert sorted(built[:3], key=str) == [
        ("business-1", "CN", features), ("business-1", "VN", features), ("legacy", None, ())]
