from copy import deepcopy
import inspect

import pytest

from yhcpower_platform.catalog_runtime.monthly_catalog import (
    business_key, plan_publication, select_month,
)
from yhcpower_platform.catalog_runtime.models import CatalogRuntimeError


def record(start="2026-06", end=None, *, identity="a", status="PUBLISHED", stopped=None):
    return {"release": {
        "categoryCode": "TOU_PLAN", "objectId": identity, "releaseId": identity,
        "schemaVersion": "3.0.0", "status": status, "scopeType": "GLOBAL", "ownerOemId": None,
        "businessMonth": start, "businessEndMonth": end, "stoppedFromMonth": stopped,
        # Deliberately irrelevant technical times and display locale.
        "validFrom": "1900-01-01T00:00:00Z", "validTo": None,
        "publishedAt": "2099-01-01T00:00:00Z", "sourceRefs": [],
    }, "data": {"priceAreaObjectId": "area", "periods": [
        {"month": month, "tierCode": "FLAT", "dayTypeCode": "ALL_DAYS"}
        for month in range(1, 13)
    ]}}


def test_explicit_month_group_create_save_and_publish_actual_rows_only():
    import asyncio
    from yhcpower_platform.catalog_runtime.models import CatalogMonthRangeRequest, CatalogDraftRequest
    from yhcpower_platform.catalog_runtime.repository import InMemoryCatalogRepository
    from yhcpower_platform.catalog_runtime.service import CatalogService

    async def scenario():
        repo = InMemoryCatalogRepository()
        service = CatalogService(repo)
        actor = "00000000-0000-4000-8000-000000000001"
        areas = [f"00000000-0000-4000-8000-{n:012d}" for n in (11,12)]
        repo._price_area_countries.update({area: "XX" for area in areas})
        selection = CatalogMonthRangeRequest.model_validate(dict(countryCode="XX", month="2026-07",
            scopeType="GLOBAL", ownerOemId=None, priceAreaObjectIds=areas, dimensions={}))
        rows = [{"schemaVersion":"3.0.0", "draft":CatalogDraftRequest.model_validate(dict(
            categoryCode="TOU_PLAN", objectId=None, scopeType="GLOBAL", ownerOemId=None,
            validFrom="2026-07-01T00:00:00Z", validTo=None, businessMonth="2026-07", businessEndMonth="2026-08",
            sourceRefs=[dict(sourceId=actor, sourceTypeCode="TEST_SOURCE", locator="synthetic://explicit-create")],
            data=dict(priceAreaObjectId=area, priceAreaReleaseId=area, displayName="new-"+str(i),
                applicableCities=[], applicableUserCategories=[], applicableUserTypes=[],
                periods=[dict(month=7, dayTypeCode="ALL_DAYS", startMinute=0, endMinute=1440, tierCode="FLAT", order=1)])))
            } for i,area in enumerate(areas,1)]
        revision = repo._formal_revision
        group = await service.create_month_range_draft("tou-plans", selection, rows, actor)
        assert group["operation"] == "CREATE" and len(group["members"]) == 2
        assert all(member["sourceReleaseId"] is None for member in group["members"])
        assert repo._formal_revision == revision
        assert all(item["release"]["status"] == "DRAFT" for item in await repo.list("tou-plans"))
        replay = await service.create_month_range_draft("tou-plans", selection, rows, actor)
        assert replay == group
        member_patches = {m["record"]["release"]["releaseId"]: {"displayName":"saved-"+str(i)}
                          for i,m in enumerate(group["members"],1)}
        edited = await service.save_month_range_draft("tou-plans", selection, {}, group["fingerprint"], actor,
            group_id=group["groupId"], member_patches=member_patches)
        assert {m["record"]["release"]["releaseId"] for m in edited["members"]} == set(member_patches)
        preview = await service.preview_month_range_draft_publication("tou-plans", group["groupId"])
        assert preview["targetCount"] == preview["changeCount"] == 2
        published = await service.publish_month_range_draft("tou-plans", group["groupId"], preview["fingerprint"], actor)
        assert len(published["records"]) == 2 and repo._formal_revision > revision
        assert await repo.get_maintenance_draft_group(group["groupId"]) is None
        for value in published["records"]:
            assert select_month([value], "2026-06")["status"] == "MISSING"
            assert select_month([value], "2026-07")["status"] == "RESOLVED"
            assert select_month([value], "2026-08")["status"] == "MISSING"
        # Explicit create never overwrites an occupied key or generates unprovided rows.
        with pytest.raises(CatalogRuntimeError) as occupied:
            await service.create_month_range_draft("tou-plans", selection, rows, actor)
        assert occupied.value.code == "CURRENT_FORMAL_VALUE_CONFLICT"
        bad = deepcopy(rows)
        bad[0]["draft"] = bad[0]["draft"].model_copy(update={"business_month":"2026-06"})
        with pytest.raises(CatalogRuntimeError) as month:
            await service.create_month_range_draft("tou-plans", selection, bad, actor)
        assert month.value.code == "SCHEMA_INVALID"
    asyncio.run(scenario())


def test_created_shared_tou_group_reviews_through_captured_country_target():
    import asyncio
    from yhcpower_platform.catalog_runtime.models import CatalogDraftRequest, CatalogMonthRangeRequest
    from yhcpower_platform.catalog_runtime.repository import InMemoryCatalogRepository
    from yhcpower_platform.catalog_runtime.service import CatalogService
    async def scenario():
        actor, target, source = [f"00000000-0000-4000-8000-{n:012d}" for n in (1,11,12)]
        repo = InMemoryCatalogRepository()
        repo._price_area_countries[target] = "XX"
        repo._tou_sources = {target: source}
        query = CatalogMonthRangeRequest.model_validate(dict(countryCode="XX", month="2026-07",
            scopeType="GLOBAL", ownerOemId=None, priceAreaObjectIds=[target], dimensions={}))
        row = dict(schemaVersion="3.0.0", draft=CatalogDraftRequest.model_validate(dict(categoryCode="TOU_PLAN",
            objectId=None, scopeType="GLOBAL", ownerOemId=None, validFrom="2026-07-01T00:00:00Z", validTo=None,
            businessMonth="2026-07", businessEndMonth="2026-08",
            sourceRefs=[dict(sourceId=actor, sourceTypeCode="TEST_SOURCE", locator="synthetic://shared-created")],
            data=dict(priceAreaObjectId=source, priceAreaReleaseId=source, displayName="shared",
                applicableCities=[], applicableUserCategories=[], applicableUserTypes=[],
                periods=[dict(month=7, dayTypeCode="ALL_DAYS", startMinute=0, endMinute=1440, tierCode="FLAT", order=1)]))))
        service = CatalogService(repo)
        group = await service.create_month_range_draft("tou-plans", query, [row], actor)
        review = await service.preview_month_range_draft_publication("tou-plans", group["groupId"])
        assert review["targetCount"] == 1
        assert set(review["impactedPriceAreaObjectIds"]) == {target,source}
        await service.publish_month_range_draft("tou-plans", group["groupId"], review["fingerprint"], actor)
        values = await repo.list("tou-plans")
        assert len(values) == 1 and values[0]["data"]["priceAreaObjectId"] == source
    asyncio.run(scenario())


@pytest.mark.parametrize("method,args,kwargs", [
    ("month_range_keys", ("tou-plans", "XX"), {}),
    ("month_range_values", ("tou-plans", [], 0), {}),
    ("get_maintenance_draft_group", ("group",), {}),
    ("maintenance_group_for_draft", ("draft",), {}),
    ("save_maintenance_draft_group", ({}, [], None, [], 0), {}),
    ("abandon_maintenance_draft_group", ({},), {}),
    ("publication_snapshot", ("tou-plans", "draft"), {}),
    ("apply_publication", ("tou-plans", {}, {}, 0), {}),
    ("apply_month_maintenance", ("tou-plans", {}, [], 0, "actor"), {"expected_group":None}),
])
def test_unavailable_storage_keeps_group_operations_service_not_ready(method, args, kwargs):
    import asyncio
    from yhcpower_platform.catalog_runtime.repository import UnavailableCatalogRepository
    async def scenario():
        with pytest.raises(CatalogRuntimeError) as error:
            await getattr(UnavailableCatalogRepository(), method)(*args, **kwargs)
        assert error.value.status_code == 503
        assert error.value.code == "NO_EFFECTIVE_RELEASE"
        assert error.value.issues[0].code == "SERVICE_NOT_READY"
    asyncio.run(scenario())


def test_months_ignore_technical_timestamps_and_country_timezone():
    records = [record("2025-01", "2026-07", identity="old"), record("2026-07", identity="new")]
    assert select_month(records, "2026-06")["record"]["release"]["releaseId"] == "old"
    assert select_month(records, "2026-07")["record"]["release"]["releaseId"] == "new"


def test_stop_decision_uses_explicit_segment_preserving_history():
    from yhcpower_platform.catalog_runtime.monthly_catalog import plan_stop
    value = record("2026-01", "2026-09")
    stopped = plan_stop(value, "2026-07")
    assert stopped["release"]["stoppedFromMonth"] == "2026-07"
    assert select_month([stopped], "2026-06")["status"] == "RESOLVED"
    assert select_month([stopped], "2026-07")["status"] == "STOPPED"
    assert select_month([stopped], "2026-09")["status"] == "MISSING"
    assert value["release"]["stoppedFromMonth"] is None
    for month in ("2025-12", "2026-09", "0000-01"):
        with pytest.raises(CatalogRuntimeError):
            plan_stop(value, month)
    with pytest.raises(CatalogRuntimeError):
        plan_stop(stopped, "2026-08")


def test_current_tou_publication_snapshot_excludes_legacy_history_format():
    import asyncio
    from yhcpower_platform.catalog_runtime.repository import InMemoryCatalogRepository
    async def scenario():
        repository = InMemoryCatalogRepository()
        legacy = record(identity="legacy")
        legacy["release"]["schemaVersion"] = "2.0.0"
        legacy["data"] = {"regionCode": "CN"}
        draft = record(identity="selected", status="DRAFT")
        legacy = await repository.save("tou-plans", legacy)
        draft = await repository.save("tou-plans", draft)
        state = await repository.publication_snapshot("tou-plans", "selected")
        assert state["records"] == [draft]
        plan = plan_publication(draft, state["records"])
        assert plan["replaceReleaseIds"] == []
        assert (await repository.get("legacy"))[1] == legacy
    asyncio.run(scenario())


def test_missing_explicit_month_is_not_decoded_from_timestamp():
    invalid = record()
    del invalid["release"]["businessMonth"]
    with pytest.raises(CatalogRuntimeError, match="normalized"):
        select_month([invalid], "2026-06")


def test_deleting_next_segment_does_not_extend_predecessor():
    old = record("2025-01", "2026-07", identity="old")
    assert select_month([old], "2026-06")["status"] == "RESOLVED"
    assert select_month([old], "2026-07")["status"] == "MISSING"


def test_stop_preserves_previous_months_and_republication_restores():
    old = record("2025-01", "2026-09", identity="old", status="INACTIVE", stopped="2026-07")
    new = record("2026-09", identity="new")
    assert select_month([old, new], "2026-06")["status"] == "RESOLVED"
    assert select_month([old, new], "2026-07")["status"] == "STOPPED"
    assert select_month([old, new], "2026-09")["record"]["release"]["releaseId"] == "new"


def test_correction_physically_replaces_same_segment_and_keeps_end():
    old = record("2025-01", "2026-07", identity="old")
    draft = record("2025-01", identity="draft", status="DRAFT")
    plan = plan_publication(draft, [old])
    assert plan["replaceReleaseIds"] == ["old"]
    assert plan["record"]["release"]["businessEndMonth"] == "2026-07"
    assert plan["boundaryUpdates"] == []
    assert old["release"]["businessEndMonth"] == "2026-07"


def test_next_segment_explicitly_closes_previous_and_keeps_successor():
    records = [record("2025-01", "2026-09", identity="old"), record("2026-09", identity="next")]
    draft = record("2026-07", identity="draft", status="DRAFT")
    plan = plan_publication(draft, records)
    assert plan["record"]["release"]["businessEndMonth"] == "2026-09"
    assert plan["boundaryUpdates"] == [{"releaseId": "old", "businessEndMonth": "2026-07"}]


def test_revision_key_move_removes_only_selected_original():
    base = record("2026-06", "2026-07", identity="old")
    base["release"]["categoryCode"] = "PROXY_TARIFF"
    base["data"].update(billingPeriod="2026-06", voltageLevel="10千伏")
    proposed = deepcopy(base)
    proposed["release"].update(releaseId="draft", status="DRAFT", businessMonth="2026-07", businessEndMonth="2026-08")
    proposed["data"].update(billingPeriod="2026-07", voltageLevel="35千伏")
    plan = plan_publication(proposed, [base], correction_release_id="old")
    assert plan["replaceReleaseIds"] == ["old"]
    assert plan["record"]["release"]["businessMonth"] == "2026-07"
    occupied = deepcopy(proposed)
    occupied["release"].update(releaseId="occupied", objectId="occupied", status="PUBLISHED")
    with pytest.raises(CatalogRuntimeError) as error:
        plan_publication(proposed, [base, occupied], correction_release_id="old")
    assert error.value.code == "CURRENT_FORMAL_VALUE_CONFLICT"


def test_insert_does_not_extend_a_preexisting_gap():
    old = record("2025-01", "2026-05", identity="old")
    plan = plan_publication(record("2026-07", identity="draft", status="DRAFT"), [old])
    assert plan["boundaryUpdates"] == []
    assert select_month([old], "2026-06")["status"] == "MISSING"


def test_price_key_preserves_null_zero_and_true_business_dimensions():
    price = record()
    price["release"].update(categoryCode="PROXY_TARIFF")
    price["data"].update(billingPeriod="2026-06", userCategory="工商业用电",
        userType="常规代理购电", billingMode="单一制", voltageLevel="10千伏", taxIncluded=True,
        agencyPurchasePriceCnyPerKwh=0, components=[{"componentCode": "LINE_LOSS_FEE", "energyPrice": None}])
    snapshot = deepcopy(price)
    assert select_month([price], "2026-06")["record"] == snapshot
    assert select_month([price], "2026-07")["status"] == "MISSING"
    other = deepcopy(price)
    other["data"]["userType"] = "1.5倍代理购电"
    assert business_key(price) != business_key(other)


def test_independent_overlapping_formal_values_are_not_chosen_by_publication_time():
    with pytest.raises(CatalogRuntimeError) as error:
        select_month([record(identity="a"), record(identity="b")], "2026-06")
    assert error.value.code == "AMBIGUOUS_EFFECTIVE_RELEASE"


def test_month_validation_and_no_record_mutation():
    original = record()
    snapshot = deepcopy(original)
    with pytest.raises(CatalogRuntimeError):
        select_month([original], "2026-13")
    assert original == snapshot


def test_repository_does_not_call_business_revision_service_to_read_values():
    from yhcpower_platform.catalog_runtime.repository import PostgresCatalogRepository
    assert "V22TariffRevisionService" not in inspect.getsource(PostgresCatalogRepository.get)


def test_tou_key_is_not_split_by_schema_or_enterprise_dimensions():
    common = record()
    former_exception = deepcopy(common)
    former_exception["release"]["schemaVersion"] = "4.0.0"
    former_exception["data"].update(userCategory="大工业用电", userType="1.5倍代理购电",
        billingMode="两部制", voltageLevel="110千伏", capacityBand="large")
    assert business_key(common) == business_key(former_exception)


def test_service_tou_selector_uses_normalized_boundaries_and_ignores_enterprise_filters():
    from yhcpower_platform.catalog_runtime.service import CatalogService
    service = CatalogService(None)
    old = record("2025-01", "2026-07", identity="old")
    selected = service._select_price_area_effective_from_records(
        [old], "tou-plans", "target", "2026-06", source_price_area_object_id="area",
        country_code="XX", time_zone="not-a-selector-input", user_category="工商业用电",
        voltage_level="10千伏", billing_mode="两部制")
    assert selected["record"] == old
    assert selected["matchType"] == "AREA_DEFAULT"
    missing = service._select_price_area_effective_from_records(
        [old], "tou-plans", "target", "2026-07", source_price_area_object_id="area")
    assert missing["status"] == "MISSING"


def test_service_does_not_use_legacy_absence_or_published_time_as_a_second_selector():
    from yhcpower_platform.catalog_runtime.service import CatalogService
    service = CatalogService(None)
    formal = record()
    selected = service._select_price_area_effective_from_records(
        [formal], "tou-plans", "area", "2026-06", absences=[{
            "reason": "STOPPED", "scopeType": "GLOBAL", "ownerOemId": None,
            "validFrom": "1900-01-01T00:00:00Z", "validTo": None}])
    assert selected["status"] == "RESOLVED"


def test_repository_hydrates_explicit_month_end_and_stop_without_timestamp_decoding():
    import asyncio
    from datetime import datetime, timezone
    from yhcpower_platform.catalog_runtime.repository import PostgresCatalogRepository
    repo = PostgresCatalogRepository("")
    moment = datetime(1900, 1, 1, tzinfo=timezone.utc)
    row = {"category_code": "TOU_PLAN", "release_id": "a", "object_id": "a",
           "version": 1, "scope_type": "GLOBAL", "owner_oem_id": None, "status": "PUBLISHED",
           "valid_from": moment, "valid_to": None, "created_at": moment, "created_by": "actor",
           "published_at": moment, "published_by": "actor", "schema_version": "3.0.0",
           "business_month": "2025-01", "business_end_month": "2026-09", "stopped_from_month": "2026-07"}
    class Connection:
        async def fetch(self, *args):
            return []
        async def fetchrow(self, *args):
            raise AssertionError("Joined normalized fields need no per-row lookup")
    async def payload(*args):
        return {"priceAreaObjectId": "area"}
    repo._hydrate_payload = payload
    hydrated = asyncio.run(repo._hydrate(Connection(), row))
    assert hydrated["release"]["businessMonth"] == "2025-01"
    assert hydrated["release"]["businessEndMonth"] == "2026-09"
    assert hydrated["release"]["stoppedFromMonth"] == "2026-07"


def test_tariff_year_uses_explicit_month_and_preserves_separate_voltage_keys():
    import asyncio
    from yhcpower_platform.catalog_runtime.service import CatalogService
    values = []
    for identity, voltage in (("a", "10千伏"), ("b", "35千伏")):
        item = record("2026-06", "2026-07", identity=identity)
        item["release"].update(categoryCode="PROXY_TARIFF", validFrom="2099-01-01T00:00:00Z")
        item["data"].update(billingPeriod="2026-06", voltageLevel=voltage,
                            agencyPurchasePriceCnyPerKwh=0, userType="常规代理购电")
        values.append(item)
    class Repository:
        async def list_published_price_area_year_records(self, *args):
            return values
    selected = asyncio.run(CatalogService(Repository()).list_published_tariff_year("area", 2026))
    assert selected["items"] == values


def test_retail_selection_has_no_country_or_timezone_branch():
    import asyncio
    from yhcpower_platform.catalog_runtime.service import CatalogService
    retail = record("2026-06", "2026-07")
    retail["release"]["categoryCode"] = "RETAIL_TOU_TARIFF"
    retail["data"].update(countryCode="XX", billingPeriod="2026-06", usePurpose="PRODUCTION",
                          voltageBand="VOLTAGE_A")
    class Repository:
        async def get_price_area_locale(self, *args):
            return {"countryCode": "XX"}
        async def list(self, *args):
            return [retail]
    result = asyncio.run(CatalogService(Repository()).select_retail_tou_effective(
        country_code="XX", price_area_object_id="area", billing_period="2026-06",
        use_purpose="PRODUCTION", voltage_band="VOLTAGE_A"))
    assert result["status"] == "RESOLVED"
    assert result["record"] == retail


@pytest.mark.parametrize("field,value", [("billing_period", "0000-01"),
                                        ("use_purpose", "*"), ("voltage_band", "*")])
def test_missing_retail_area_does_not_bypass_request_validation(field, value):
    import asyncio
    from yhcpower_platform.catalog_runtime.service import CatalogService
    class Repository:
        async def get_price_area_locale(self, *args):
            return None
    query = dict(country_code="XX", price_area_object_id="missing", billing_period="2026-06",
                 use_purpose="PRODUCTION", voltage_band="VOLTAGE_A")
    query[field] = value
    with pytest.raises(CatalogRuntimeError):
        asyncio.run(CatalogService(Repository()).select_retail_tou_effective(**query))


def test_retail_overlap_preserves_existing_ambiguous_match_response():
    import asyncio
    from yhcpower_platform.catalog_runtime.service import CatalogService
    values = [record(identity="a"), record(identity="b")]
    for item in values:
        item["release"]["categoryCode"] = "RETAIL_TOU_TARIFF"
        item["data"].update(countryCode="XX", billingPeriod="2026-06",
                            usePurpose="PRODUCTION", voltageBand="VOLTAGE_A")
    class Repository:
        async def get_price_area_locale(self, *args):
            return {"countryCode": "XX"}
        async def list(self, *args):
            return values
    result = asyncio.run(CatalogService(Repository()).select_retail_tou_effective(
        country_code="XX", price_area_object_id="area", billing_period="2026-06",
        use_purpose="PRODUCTION", voltage_band="VOLTAGE_A"))
    assert result["status"] == "AMBIGUOUS_MATCH"
    assert result["record"] is None


def test_retail_boundary_accepts_explicit_third_country_units_without_time_zone():
    from yhcpower_platform.retail_tou_tariff import RetailTouTariffData
    payload = dict(countryCode="XX", priceAreaObjectId="00000000-0000-4000-8000-000000000001",
        priceAreaReleaseId="00000000-0000-4000-8000-000000000002", billingPeriod="2026-06",
        usePurpose="INDUSTRIAL", voltageBand="SOURCE_BAND", voltageBandLabel="来源档位",
        currency="USD", energyUnit="USD/kWh", taxIncluded=False,
        rates=[dict(tierCode="FLAT", energyPrice="0.1234567890123456789")])
    result = RetailTouTariffData.model_validate(payload).model_dump(mode="json", by_alias=True)
    assert result == payload
    with pytest.raises(ValueError):
        RetailTouTariffData.model_validate({**payload, "energyUnit": "VND/kWh"})


def test_inactive_without_explicit_stop_is_not_silently_missing():
    with pytest.raises(CatalogRuntimeError) as error:
        select_month([record(status="INACTIVE")], "2026-06")
    assert error.value.code == "FORMAL_MONTH_UNNORMALIZED"


def test_retail_draft_save_normalizes_billing_month_not_technical_timestamp():
    import asyncio
    from yhcpower_platform.catalog_runtime.models import CatalogDraftRequest
    from yhcpower_platform.catalog_runtime.repository import InMemoryCatalogRepository
    from yhcpower_platform.catalog_runtime.service import CatalogService
    identity = "00000000-0000-4000-8000-000000000001"
    query = dict(categoryCode="RETAIL_TOU_TARIFF", objectId=None, scopeType="GLOBAL", ownerOemId=None,
        validFrom="1900-01-01T00:00:00Z", validTo=None,
        sourceRefs=[dict(sourceId=identity, sourceTypeCode="TEST_SOURCE", locator="synthetic://third-country")],
        data=dict(countryCode="XX", priceAreaObjectId=identity, priceAreaReleaseId=identity,
            billingPeriod="2026-06", usePurpose="INDUSTRIAL", voltageBand="SOURCE_BAND",
            voltageBandLabel="来源档位", currency="USD", energyUnit="USD/kWh", taxIncluded=False,
            rates=[dict(tierCode="FLAT", energyPrice="0")]))
    async def scenario():
        repository = InMemoryCatalogRepository()
        service = CatalogService(repository)
        draft = await service.create_draft("retail-tou-tariffs", CatalogDraftRequest.model_validate(query), identity)
        assert draft["release"]["businessMonth"] == "2026-06"
        assert draft["release"]["businessEndMonth"] == "2026-07"
        saved = await service.update_draft("retail-tou-tariffs", draft["release"]["releaseId"],
            CatalogDraftRequest.model_validate({**query, "data": {**query["data"], "billingPeriod": "2026-07"}}), identity)
        assert saved["release"]["businessMonth"] == "2026-07"
        assert saved["release"]["businessEndMonth"] == "2026-08"
        assert saved["release"]["releaseId"] == draft["release"]["releaseId"]
        assert saved["release"]["version"] == draft["release"]["version"]
        repository._price_area_countries[identity] = "XX"
        published = await service.publish("retail-tou-tariffs", saved["release"]["releaseId"], identity)
        stopped = await service.inactivate("retail-tou-tariffs", published["release"]["releaseId"], identity)
        assert stopped["release"]["stoppedFromMonth"] == "2026-07"
        selection = await service.select_retail_tou_effective(country_code="XX", price_area_object_id=identity,
            billing_period="2026-07", use_purpose="INDUSTRIAL", voltage_band="SOURCE_BAND")
        assert selection["status"] == "STOPPED"
        assert selection["record"] is None
    asyncio.run(scenario())


def test_current_proxy_correction_physically_replaces_stopped_value():
    import asyncio
    from yhcpower_platform.catalog_runtime.models import CatalogDraftRequest
    from yhcpower_platform.catalog_runtime.repository import InMemoryCatalogRepository
    from yhcpower_platform.catalog_runtime.service import CatalogService
    identity = "00000000-0000-4000-8000-000000000001"
    data = dict(priceAreaObjectId=identity, priceAreaReleaseId=identity,
        city=None, gridZone=None, userCategory="工商业用电", userType="常规代理购电",
        billingMode="单一制", voltageLevel="10千伏", capacityBand=None, billingPeriod="2026-06",
        touPlanReleaseId=None, currency="CNY", energyUnit="CNY/kWh", taxIncluded=True,
        rates=[dict(tierCode="FLAT", energyPrice="0")], components=[],
        capacityPriceCnyPerKvaMonth=None, demandPriceCnyPerKwMonth=None,
        priceComponent="TOTAL_RETAIL_TOU", dataStatus="PARTIAL", sourceLevel=None,
        sourceName=None, sourceUrl=None, publishDate=None, collectDate=None)
    query = dict(categoryCode="PROXY_TARIFF", objectId=None, scopeType="GLOBAL", ownerOemId=None,
        validFrom="1900-01-01T00:00:00Z", validTo=None,
        sourceRefs=[dict(sourceId=identity, sourceTypeCode="TEST_SOURCE", locator="synthetic://proxy")], data=data)
    async def scenario():
        repository = InMemoryCatalogRepository()
        service = CatalogService(repository)
        first = await service.create_draft("proxy-tariffs", CatalogDraftRequest.model_validate(query), identity, schema_version="3.0.0")
        first_id = first["release"]["releaseId"]
        await service.publish("proxy-tariffs", first_id, identity)
        await service.inactivate("proxy-tariffs", first_id, identity)
        second = await service.create_draft("proxy-tariffs", CatalogDraftRequest.model_validate(query), identity, schema_version="3.0.0")
        published = await service.publish("proxy-tariffs", second["release"]["releaseId"], identity)
        assert await repository.get(first_id) is None
        assert published["release"]["businessEndMonth"] == "2026-07"
        assert published["release"]["stoppedFromMonth"] == "2026-06"
        assert published["data"]["rates"][0]["energyPrice"] == "0"
    asyncio.run(scenario())


def test_same_month_key_move_preserves_stop_but_new_month_does_not():
    original = record("2026-06", "2026-07", identity="base", stopped="2026-06")
    original["release"].update(categoryCode="PROXY_TARIFF", objectId="object")
    original["data"] = dict(priceAreaObjectId="area", billingPeriod="2026-06", voltageLevel="10千伏")
    draft = deepcopy(original)
    draft["release"].update(releaseId="draft", status="DRAFT", stoppedFromMonth=None)
    draft["data"]["voltageLevel"] = "35千伏"
    corrected = plan_publication(draft, [original], correction_release_id="base")["record"]
    assert corrected["release"]["stoppedFromMonth"] == "2026-06"
    assert corrected["release"]["businessEndMonth"] == "2026-07"
    draft["release"].update(businessMonth="2026-07", businessEndMonth="2026-08")
    draft["data"]["billingPeriod"] = "2026-07"
    moved = plan_publication(draft, [original], correction_release_id="base")["record"]
    assert moved["release"]["stoppedFromMonth"] is None


def test_month_scope_tou_edit_preserves_june_and_august_values():
    from yhcpower_platform.catalog_runtime.monthly_catalog import plan_month_maintenance
    original = record("2026-01", "2026-12", identity="source")
    patch = {"periods": [{"month": 7, "tierCode": "PEAK", "dayTypeCode": "ALL_DAYS"}]}
    plan = plan_month_maintenance([original], "2026-07", "UPDATE", patch)
    assert plan["replaceReleaseIds"] == ["source"]
    assert [(item["kind"], item["recordTemplate"]["release"]["businessMonth"],
             item["recordTemplate"]["release"]["businessEndMonth"]) for item in plan["segments"]] == [
        ("PRESERVED", "2026-01", "2026-07"), ("UPDATED", "2026-07", "2026-08"),
        ("PRESERVED", "2026-08", "2026-12")]
    values = [item["recordTemplate"] for item in plan["segments"]]
    for month, wanted in (("2026-06", "FLAT"), ("2026-07", "PEAK"), ("2026-08", "FLAT")):
        selected = select_month(values, month)
        assert selected["status"] == "RESOLVED"
        assert next(p["tierCode"] for p in selected["record"]["data"]["periods"]
                    if p["month"] == int(month[5:])) == wanted
    assert original["release"]["businessEndMonth"] == "2026-12"
    assert original["data"]["periods"][6]["tierCode"] == "FLAT"


@pytest.mark.parametrize("stop,wanted", [(None, "RESOLVED"), ("2026-07", "STOPPED"), ("2026-08", "STOPPED")])
def test_month_scope_delete_keeps_right_value_or_stop(stop, wanted):
    from yhcpower_platform.catalog_runtime.monthly_catalog import plan_month_maintenance
    original = record("2026-01", "2026-12", identity="source", stopped=stop)
    plan = plan_month_maintenance([original], "2026-07", "DELETE")
    assert plan["replaceReleaseIds"] == ["source"]
    values = [item["recordTemplate"] for item in plan["segments"]]
    assert len(values) == 2
    assert select_month(values, "2026-06")["status"] == "RESOLVED"
    assert select_month(values, "2026-07")["status"] == "MISSING"
    assert select_month(values, "2026-08")["status"] == wanted


def test_month_scope_delete_does_not_supply_missing_right_period():
    from yhcpower_platform.catalog_runtime.monthly_catalog import plan_month_maintenance
    original = record("2026-01", "2026-12", identity="source")
    original["data"]["periods"] = [p for p in original["data"]["periods"] if p["month"] != 8]
    plan = plan_month_maintenance([original, deepcopy(original)], "2026-07", "DELETE")
    assert plan["replaceReleaseIds"] == ["source"]
    values = [item["recordTemplate"] for item in plan["segments"]]
    assert select_month(values, "2026-07")["status"] == "MISSING"
    assert select_month(values, "2026-08")["status"] == "MISSING"
    assert select_month(values, "2026-09")["status"] == "RESOLVED"


def test_month_scope_no_patch_does_not_split_and_other_period_patch_is_rejected():
    from yhcpower_platform.catalog_runtime.monthly_catalog import plan_month_maintenance
    original = record("2026-01", "2026-12", identity="source")
    assert plan_month_maintenance([original], "2026-07", "UPDATE", {}) == {
        "month": "2026-07", "replaceReleaseIds": [], "segments": []}
    with pytest.raises(CatalogRuntimeError) as error:
        plan_month_maintenance([original], "2026-07", "UPDATE", {
            "periods": [{"month": 8, "tierCode": "PEAK", "dayTypeCode": "ALL_DAYS"}]})
    assert error.value.code == "CATALOG_MONTH_SCOPE_MISMATCH"


def test_month_scope_identical_period_edit_does_not_create_segments():
    from yhcpower_platform.catalog_runtime.monthly_catalog import plan_month_maintenance
    original = record("2026-01", "2027-01", identity="source")
    plan = plan_month_maintenance([original], "2026-07", "UPDATE", {
        "periods": [deepcopy(original["data"]["periods"][6])]})
    assert plan["replaceReleaseIds"] == []
    assert plan["segments"] == []


def test_month_scope_price_group_only_changes_submitted_fields_and_keeps_null_zero():
    from yhcpower_platform.catalog_runtime.monthly_catalog import plan_month_maintenance
    targets = []
    for identity, voltage, price in (("a", "10千伏", "0.75"), ("b", "35千伏", "0.65")):
        value = record("2026-07", "2026-08", identity=identity)
        value["release"]["categoryCode"] = "PROXY_TARIFF"
        value["data"] = dict(priceAreaObjectId="area", billingPeriod="2026-07", voltageLevel=voltage,
            rates=[dict(tierCode="FLAT", energyPrice=price)], demandPriceCnyPerKwMonth="30",
            capacityPriceCnyPerKvaMonth=None)
        targets.append(value)
    other = deepcopy(targets[0])
    other["release"].update(releaseId="other-month", businessMonth="2026-06", businessEndMonth="2026-07")
    other["data"]["billingPeriod"] = "2026-06"
    plan = plan_month_maintenance([*targets, other], "2026-07", "UPDATE", {
        "demandPriceCnyPerKwMonth": None, "capacityPriceCnyPerKvaMonth": "0"})
    assert plan["replaceReleaseIds"] == ["a", "b"]
    assert len(plan["segments"]) == 2
    for item, original in zip(plan["segments"], targets):
        data = item["recordTemplate"]["data"]
        assert data["rates"] == original["data"]["rates"]
        assert data["voltageLevel"] == original["data"]["voltageLevel"]
        assert data["demandPriceCnyPerKwMonth"] is None
        assert data["capacityPriceCnyPerKvaMonth"] == "0"
    assert other["data"]["demandPriceCnyPerKwMonth"] == "30"


def test_month_scope_price_billing_period_edit_moves_only_selected_target_without_copying_old_stop():
    from yhcpower_platform.catalog_runtime.monthly_catalog import plan_month_maintenance
    original = record("2026-07", "2026-08", identity="source", status="INACTIVE", stopped="2026-07")
    original["release"]["categoryCode"] = "PROXY_TARIFF"
    original["data"] = dict(priceAreaObjectId="area", billingPeriod="2026-07", voltageLevel="10千伏")
    plan = plan_month_maintenance([original], "2026-07", "UPDATE", {"billingPeriod": "2026-09"})
    moved = plan["segments"][0]["recordTemplate"]
    assert moved["release"]["businessMonth"] == moved["data"]["billingPeriod"] == "2026-09"
    assert moved["release"]["businessEndMonth"] == "2026-10"
    assert moved["release"]["stoppedFromMonth"] is None
    assert select_month([moved], "2026-07")["status"] == "MISSING"
    assert select_month([moved], "2026-09")["status"] == "RESOLVED"


def test_month_scope_key_merge_rejects_two_different_formal_prices():
    from yhcpower_platform.catalog_runtime.monthly_catalog import plan_month_maintenance
    values = []
    for identity, voltage in (("a", "10千伏"), ("b", "35千伏")):
        value = record("2026-07", "2026-08", identity=identity)
        value["release"]["categoryCode"] = "PROXY_TARIFF"
        value["data"] = dict(priceAreaObjectId="area", billingPeriod="2026-07", voltageLevel=voltage)
        values.append(value)
    with pytest.raises(CatalogRuntimeError) as error:
        plan_month_maintenance(values, "2026-07", "UPDATE", {"voltageLevel": "110千伏"})
    assert error.value.code == "CURRENT_FORMAL_VALUE_CONFLICT"


def test_month_scope_update_does_not_restore_stopped_tou_month():
    from yhcpower_platform.catalog_runtime.monthly_catalog import plan_month_maintenance
    original = record("2026-01", None, identity="source", status="INACTIVE", stopped="2026-07")
    plan = plan_month_maintenance([original], "2026-07", "UPDATE", {
        "periods": [{"month": 7, "tierCode": "PEAK", "dayTypeCode": "ALL_DAYS"}]})
    values = [item["recordTemplate"] for item in plan["segments"]]
    assert select_month(values, "2026-06")["status"] == "RESOLVED"
    assert select_month(values, "2026-07")["status"] == "STOPPED"
    assert select_month(values, "2026-08")["status"] == "STOPPED"


def test_month_scope_shared_snapshot_disagreement_is_not_silently_chosen():
    from yhcpower_platform.catalog_runtime.monthly_catalog import plan_month_maintenance
    original = record("2026-01", "2027-01", identity="source")
    changed = deepcopy(original)
    changed["data"]["periods"][6]["tierCode"] = "PEAK"
    with pytest.raises(CatalogRuntimeError) as error:
        plan_month_maintenance([original, changed], "2026-07", "DELETE")
    assert error.value.code == "VERSION_CONFLICT"


def test_month_scope_price_item_patch_keeps_other_rates_components_and_clears_only_explicit_null():
    from yhcpower_platform.catalog_runtime.monthly_catalog import plan_month_maintenance
    values = []
    for identity, peak in (("a", "1.1"), ("b", "1.2")):
        value = record("2026-07", "2026-08", identity=identity)
        value["release"]["categoryCode"] = "PROXY_TARIFF"
        value["data"] = dict(priceAreaObjectId="area", billingPeriod="2026-07", voltageLevel=identity,
            rates=[dict(tierCode="FLAT", energyPrice="0.7"), dict(tierCode="PEAK", energyPrice=peak),
                   dict(tierCode="VALLEY", energyPrice="0.3")],
            components=[dict(componentCode="LINE_LOSS_FEE", energyPrice="0.02"),
                        dict(componentCode="SYSTEM_OPERATION_FEE", energyPrice="0.01")])
        values.append(value)
    plan = plan_month_maintenance(values, "2026-07", "UPDATE", {
        "rates": [dict(tierCode="FLAT", energyPrice="0"), dict(tierCode="VALLEY", energyPrice=None)],
        "components": [dict(componentCode="LINE_LOSS_FEE", energyPrice=None)]})
    for item, original in zip(plan["segments"], values):
        data = item["recordTemplate"]["data"]
        assert data["rates"] == [dict(tierCode="FLAT", energyPrice="0"), original["data"]["rates"][1]]
        assert data["components"] == [original["data"]["components"][1]]


def test_month_scope_edited_v22_source_marks_actual_correction_without_changing_source_identity():
    from yhcpower_platform.catalog_runtime.monthly_catalog import plan_month_maintenance
    original = record("2026-07", "2026-08", identity="source")
    original["release"]["categoryCode"] = "PROXY_TARIFF"
    original["data"] = dict(priceAreaObjectId="area", billingPeriod="2026-07", voltageLevel="10千伏",
        sourceWorkbookSha256="a" * 64, sourceSheetRow=123, dataStatus="V22_APPROVED", draftRevision=1,
        baseReleaseId=None, agencyPurchasePriceCnyPerKwh="0.4")
    plan = plan_month_maintenance([original], "2026-07", "UPDATE", {"agencyPurchasePriceCnyPerKwh": "0"})
    data = plan["segments"][0]["recordTemplate"]["data"]
    assert data["dataStatus"] == "V22_ADMIN_CORRECTION"
    assert data["draftRevision"] == 2
    assert data["sourceSheetRow"] == 123
    assert data["sourceWorkbookSha256"] == "a" * 64
    assert data["agencyPurchasePriceCnyPerKwh"] == "0"


def test_month_scope_repository_group_replaces_exact_sources_and_rejects_stale_snapshot():
    import asyncio
    from yhcpower_platform.catalog_runtime.monthly_catalog import plan_month_maintenance
    from yhcpower_platform.catalog_runtime.repository import InMemoryCatalogRepository
    async def scenario():
        repository = InMemoryCatalogRepository()
        sources = []
        for name in ("a", "b"):
            value = record("2026-01", "2027-01", identity=name)
            value["data"]["priceAreaObjectId"] = name
            value["release"].update(createdAt="2026-01-01T00:00:00Z", createdBy="00000000-0000-4000-8000-000000000001",
                                    publishedBy="00000000-0000-4000-8000-000000000001")
            sources.append(await repository.save("tou-plans", value))
        snapshot = await repository.publication_snapshot("tou-plans", "a")
        plan = plan_month_maintenance(sources, "2026-07", "DELETE")
        applied = await repository.apply_month_maintenance("tou-plans", plan, sources, snapshot["revision"],
                                                          "00000000-0000-4000-8000-000000000001")
        assert len(applied["records"]) == 4
        assert await repository.get("a") is None
        assert await repository.get("b") is None
        for area in ("a", "b"):
            values = [item for item in applied["records"] if item["data"]["priceAreaObjectId"] == area]
            assert select_month(values, "2026-06")["status"] == "RESOLVED"
            assert select_month(values, "2026-07")["status"] == "MISSING"
            assert select_month(values, "2026-08")["status"] == "RESOLVED"
        with pytest.raises(CatalogRuntimeError) as error:
            await repository.apply_month_maintenance("tou-plans", plan, sources, snapshot["revision"],
                                                      "00000000-0000-4000-8000-000000000001")
        assert error.value.code == "VERSION_CONFLICT"
    asyncio.run(scenario())


def test_current_tou_v4_validation_checks_present_area_identity():
    import asyncio
    from yhcpower_platform.catalog_runtime.models import CatalogDraftRequest
    from yhcpower_platform.catalog_runtime.repository import InMemoryCatalogRepository
    from yhcpower_platform.catalog_runtime.service import CatalogService
    area = "00000000-0000-4000-8000-000000000001"
    wrong = "00000000-0000-4000-8000-000000000002"
    query = dict(categoryCode="TOU_PLAN", objectId=None, scopeType="GLOBAL", ownerOemId=None,
        validFrom="1900-01-01T00:00:00Z", validTo=None, businessMonth="2026-07",
        sourceRefs=[dict(sourceId=wrong, sourceTypeCode="TEST_SOURCE", locator="synthetic://tou")],
        data=dict(priceAreaObjectId=area, priceAreaReleaseId=wrong, displayName="source",
            userCategory="source-category", userType="source-type", billingMode="source-mode",
            voltageLevel="source-voltage", periods=[]))
    async def scenario():
        repository = InMemoryCatalogRepository()
        service = CatalogService(repository)
        draft = await service.create_draft("tou-plans", CatalogDraftRequest.model_validate(query), area, schema_version="4.0.0")
        # A missing shared area is only a warning, but a present wrong identity
        # must be caught by validation before the repository transaction.
        missing = await service.validate_record(draft)
        assert any(issue.code == "PRICE_AREA_RELEASE_NOT_FOUND" and issue.severity == "WARNING" for issue in missing)
        area_record = record(identity=wrong)
        area_record["release"].update(categoryCode="PRICE_AREA", schemaVersion="1.0.0")
        area_record["data"] = {"priceAreaCode": "WRONG", "displayName": "wrong"}
        await repository.save("geo-grid", area_record)
        issues = await service.validate_record(draft)
        assert any(issue.code == "PRICE_AREA_IDENTITY_MISMATCH" and issue.severity == "BLOCK" for issue in issues)
    asyncio.run(scenario())


def test_month_range_locates_shared_sources_once_and_lists_full_country_impact():
    from yhcpower_platform.catalog_runtime.monthly_catalog import locate_month_targets
    source = record("2026-01", "2027-01", identity="source")
    source["data"]["priceAreaObjectId"] = "base"
    metadata = dict(areaCountries={"base": "XX", "a": "XX", "b": "XX", "foreign": "YY"},
                    touSources={"a": "base", "b": "base"}, records=[source])
    found = locate_month_targets(metadata, "tou-plans", country_code="XX", month="2026-07",
        scope_type="GLOBAL", owner_oem_id=None, price_area_ids=["a", "b"], dimensions={})
    assert found["targetReleaseIds"] == ["source"]
    assert found["requestedPriceAreaIds"] == ["a", "b"]
    assert found["impactedPriceAreaIds"] == ["a", "b", "base"]
    assert source["data"]["periods"][6]["tierCode"] == "FLAT"
    with pytest.raises(CatalogRuntimeError) as error:
        locate_month_targets(metadata, "tou-plans", country_code="XX", month="2026-07",
            scope_type="GLOBAL", owner_oem_id=None, price_area_ids=["foreign"], dimensions={})
    assert error.value.code == "COUNTRY_SCOPE_CONFLICT"
    with pytest.raises(CatalogRuntimeError) as error:
        locate_month_targets(metadata, "tou-plans", country_code="XX", month="2026-07",
            scope_type="GLOBAL", owner_oem_id=None, price_area_ids=["a"], dimensions={"voltageLevel": ["10千伏"]})
    assert error.value.code == "CATALOG_DIMENSION_NOT_APPLICABLE"


def test_month_range_price_filters_match_null_not_wildcard_and_never_cross_month_or_country():
    from yhcpower_platform.catalog_runtime.monthly_catalog import locate_month_targets
    records = []
    for identity, area, month, mode in (("yes", "a", "2026-07", None),
            ("other-mode", "a", "2026-07", "两部制"), ("other-month", "a", "2026-06", None),
            ("foreign", "b", "2026-07", None)):
        value = record(month, None, identity=identity)
        value["release"]["categoryCode"] = "PROXY_TARIFF"
        value["data"] = dict(priceAreaObjectId=area, billingPeriod=month, billingMode=mode)
        records.append(value)
    found = locate_month_targets(dict(areaCountries={"a": "XX", "b": "YY"}, touSources={}, records=records),
        "proxy-tariffs", country_code="XX", month="2026-07", scope_type="GLOBAL", owner_oem_id=None,
        price_area_ids=[], dimensions={"billingMode": [None]})
    assert found["targetReleaseIds"] == ["yes"]
    assert found["impactedPriceAreaIds"] == ["a"]


def test_month_range_service_delete_binds_preview_and_keeps_adjacent_months():
    import asyncio
    from yhcpower_platform.catalog_runtime.models import CatalogMonthRangeRequest
    from yhcpower_platform.catalog_runtime.repository import InMemoryCatalogRepository
    from yhcpower_platform.catalog_runtime.service import CatalogService
    async def scenario():
        area = "00000000-0000-4000-8000-000000000011"
        actor = "00000000-0000-4000-8000-000000000001"
        repo = InMemoryCatalogRepository()
        repo._price_area_countries[area] = "XX"
        source = record("2026-01", "2027-01", identity=actor)
        source["data"]["priceAreaObjectId"] = area
        source["release"].update(createdAt="2026-01-01T00:00:00Z", createdBy=actor, publishedBy=actor)
        source = await repo.save("tou-plans", source)
        service = CatalogService(repo)
        request = CatalogMonthRangeRequest.model_validate(dict(countryCode="XX", month="2026-07",
            scopeType="GLOBAL", ownerOemId=None, priceAreaObjectIds=[area], dimensions={}))
        preview = await service.preview_month_range("tou-plans", request, "DELETE")
        assert preview["targetCount"] == 1
        assert preview["impactedPriceAreaObjectIds"] == [area]
        assert (await repo.get(actor))[1] == source
        with pytest.raises(CatalogRuntimeError) as error:
            await service.delete_month_range("tou-plans", request, "wrong", actor)
        assert error.value.code == "VERSION_CONFLICT"
        applied = await service.delete_month_range("tou-plans", request, preview["fingerprint"], actor)
        assert await repo.get(actor) is None
        assert len(applied["records"]) == 2
        assert select_month(applied["records"], "2026-06")["status"] == "RESOLVED"
        assert select_month(applied["records"], "2026-07")["status"] == "MISSING"
        assert select_month(applied["records"], "2026-08")["status"] == "RESOLVED"
    asyncio.run(scenario())


def test_month_range_stop_preserves_history_and_stays_inside_each_selected_policy():
    from yhcpower_platform.catalog_runtime.monthly_catalog import plan_month_stop
    values = [record("2026-01", "2026-09", identity="a"),
              record("2026-01", "2027-01", identity="b", stopped="2026-06")]
    values[1]["data"]["priceAreaObjectId"] = "other"
    plan = plan_month_stop(values, "2026-07")
    assert plan["replaceReleaseIds"] == ["a"]
    assert len(plan["segments"]) == 1
    stopped = plan["segments"][0]["recordTemplate"]
    assert stopped["data"] == values[0]["data"]
    assert select_month([stopped], "2026-06")["status"] == "RESOLVED"
    assert select_month([stopped], "2026-07")["status"] == "STOPPED"
    assert select_month([stopped], "2026-08")["status"] == "STOPPED"
    assert select_month([stopped], "2026-09")["status"] == "MISSING"
    assert values[0]["release"]["stoppedFromMonth"] is None
    assert values[1]["release"]["stoppedFromMonth"] == "2026-06"


def test_month_range_preview_checks_occupied_unselected_dimensions():
    import asyncio
    from yhcpower_platform.catalog_runtime.models import CatalogMonthRangeRequest
    from yhcpower_platform.catalog_runtime.repository import InMemoryCatalogRepository
    from yhcpower_platform.catalog_runtime.service import CatalogService
    async def scenario():
        area = "00000000-0000-4000-8000-000000000011"
        repo = InMemoryCatalogRepository()
        repo._price_area_countries[area] = "XX"
        for identity, voltage in (("source", "10千伏"), ("destination", "35千伏")):
            value = record("2026-07", "2026-08", identity=identity)
            value["release"]["categoryCode"] = "PROXY_TARIFF"
            value["data"] = dict(priceAreaObjectId=area, billingPeriod="2026-07", voltageLevel=voltage)
            await repo.save("proxy-tariffs", value)
        request = CatalogMonthRangeRequest.model_validate(dict(countryCode="XX", month="2026-07",
            scopeType="GLOBAL", ownerOemId=None, priceAreaObjectIds=[area], dimensions={"voltageLevel": ["10千伏"]}))
        with pytest.raises(CatalogRuntimeError) as error:
            await CatalogService(repo).preview_month_range("proxy-tariffs", request, "UPDATE", {"voltageLevel": "35千伏"})
        assert error.value.code == "CURRENT_FORMAL_VALUE_CONFLICT"
    asyncio.run(scenario())


def test_month_range_shared_missing_source_identity_does_not_hide_owned_tou_values():
    import asyncio
    from yhcpower_platform.catalog_runtime.models import CatalogMonthRangeRequest
    from yhcpower_platform.catalog_runtime.repository import InMemoryCatalogRepository
    from yhcpower_platform.catalog_runtime.service import CatalogService
    async def scenario():
        target = "00000000-0000-4000-8000-000000000011"
        source = "00000000-0000-4000-8000-000000000012"
        repo = InMemoryCatalogRepository()
        repo._price_area_countries[target] = "XX"
        repo._tou_sources = {target: source}
        value = record("2026-01", "2027-01", identity="source")
        value["data"]["priceAreaObjectId"] = source
        await repo.save("tou-plans", value)
        request = CatalogMonthRangeRequest.model_validate(dict(countryCode="XX", month="2026-07",
            scopeType="GLOBAL", ownerOemId=None, priceAreaObjectIds=[target], dimensions={}))
        preview = await CatalogService(repo).preview_month_range("tou-plans", request, "DELETE")
        assert preview["targetCount"] == 1
        assert preview["impactedPriceAreaObjectIds"] == [target, source]
        repo._price_area_countries[source] = "YY"
        with pytest.raises(CatalogRuntimeError) as error:
            await CatalogService(repo).preview_month_range("tou-plans", request, "DELETE")
        assert error.value.code == "COUNTRY_SCOPE_CONFLICT"
    asyncio.run(scenario())


def test_month_range_draft_save_reload_keeps_identity_members_and_formal_revision():
    import asyncio
    from yhcpower_platform.catalog_runtime.models import CatalogMonthRangeRequest
    from yhcpower_platform.catalog_runtime.repository import InMemoryCatalogRepository
    from yhcpower_platform.catalog_runtime.service import CatalogService
    async def scenario():
        actor = "00000000-0000-4000-8000-000000000001"
        area = "00000000-0000-4000-8000-000000000011"
        repo = InMemoryCatalogRepository()
        repo._price_area_countries[area] = "XX"
        source = record("2026-01", "2027-01", identity=actor)
        source["release"].update(contractVersion="1.0.0", version=1,
            createdAt="2026-01-01T00:00:00Z", createdBy=actor, publishedBy=actor,
            sourceRefs=[dict(sourceId=actor, sourceTypeCode="TEST_SOURCE", locator="synthetic://range-save")])
        source["data"] = dict(priceAreaObjectId=area, priceAreaReleaseId=area, displayName="source",
            applicableCities=[], applicableUserCategories=[], applicableUserTypes=[],
            periods=[dict(month=m, dayTypeCode="ALL_DAYS", startMinute=0, endMinute=1440, tierCode="FLAT", order=m)
                for m in range(1,13)])
        source = await repo.save("tou-plans", source)
        service = CatalogService(repo)
        request = CatalogMonthRangeRequest.model_validate(dict(countryCode="XX", month="2026-07",
            scopeType="GLOBAL", ownerOemId=None, priceAreaObjectIds=[], dimensions={}))
        patch = {"periods": [dict(month=7, dayTypeCode="ALL_DAYS", startMinute=0, endMinute=1440, tierCode="PEAK", order=7)]}
        repo._price_area_countries["00000000-0000-4000-8000-000000000099"] = "YY"
        with pytest.raises(CatalogRuntimeError) as foreign:
            await service.preview_month_range("tou-plans", request, "UPDATE", {"priceAreaObjectId":"00000000-0000-4000-8000-000000000099"})
        assert foreign.value.code == "COUNTRY_SCOPE_CONFLICT"
        preview = await service.preview_month_range("tou-plans", request, "UPDATE", patch)
        revision = repo._formal_revision
        group = await service.save_month_range_draft("tou-plans", request, patch, preview["fingerprint"], actor)
        assert repo._formal_revision == revision
        assert (await repo.get(actor))[1] == source
        assert len(group["members"]) == 1
        draft_id = group["members"][0]["record"]["release"]["releaseId"]
        draft_version = group["members"][0]["record"]["release"]["version"]
        restored = await CatalogService(repo).get_month_range_draft("tou-plans", group["groupId"])
        assert restored == group
        # A later matching source must not silently join the saved group.
        other = deepcopy(source)
        other["release"].update(objectId="00000000-0000-4000-8000-000000000013",
                                releaseId="00000000-0000-4000-8000-000000000013")
        other["data"]["priceAreaObjectId"] = "00000000-0000-4000-8000-000000000012"
        repo._price_area_countries[other["data"]["priceAreaObjectId"]] = "XX"
        await repo.save("tou-plans", other)
        before_save = repo._formal_revision
        saved = await service.save_month_range_draft("tou-plans", request, {"displayName": "renamed"},
            restored["fingerprint"], actor, group_id=group["groupId"])
        assert saved["groupId"] == group["groupId"]
        assert saved["draftRevision"] == group["draftRevision"] + 1
        assert len(saved["members"]) == 1
        assert saved["members"][0]["record"]["release"]["releaseId"] == draft_id
        assert saved["members"][0]["record"]["release"]["version"] == draft_version
        data = saved["members"][0]["record"]["data"]
        assert data["displayName"] == "renamed"
        assert next(p for p in data["periods"] if p["month"] == 7)["tierCode"] == "PEAK"
        assert next(p for p in data["periods"] if p["month"] == 8)["tierCode"] == "FLAT"
        assert repo._formal_revision == before_save
        with pytest.raises(CatalogRuntimeError) as error:
            await service.save_month_range_draft("tou-plans", request, {"displayName": "stale"},
                restored["fingerprint"], actor, group_id=group["groupId"])
        assert error.value.code == "VERSION_CONFLICT"
        assert len([item for kind,item in repo._records.values() if item["release"]["status"] == "DRAFT"]) == 1
        with pytest.raises(CatalogRuntimeError) as individual:
            await service.publish("tou-plans", draft_id, actor)
        assert individual.value.code == "CATALOG_GROUP_ACTION_REQUIRED"
        publication = await service.preview_month_range_draft_publication("tou-plans", group["groupId"])
        assert publication["targetCount"] == 1
        assert publication["changeCount"] == 1
        with pytest.raises(CatalogRuntimeError) as stale:
            await service.publish_month_range_draft("tou-plans", group["groupId"], restored["fingerprint"], actor)
        assert stale.value.code == "VERSION_CONFLICT"
        result = await service.publish_month_range_draft("tou-plans", group["groupId"], publication["fingerprint"], actor)
        assert repo._formal_revision > before_save
        assert await repo.get(actor) is None
        assert await repo.get_maintenance_draft_group(group["groupId"]) is None
        published_draft = (await repo.get(draft_id))[1]
        assert published_draft["release"]["version"] == draft_version
        assert published_draft["release"]["status"] == "PUBLISHED"
        assert published_draft["data"] == data
        assert len(result["records"]) == 3
        values = [item for kind,item in repo._records.values() if item["release"]["objectId"] == source["release"]["objectId"]]
        assert select_month(values, "2026-06")["record"]["data"]["displayName"] == "source"
        assert select_month(values, "2026-07")["record"]["data"]["displayName"] == "renamed"
        assert select_month(values, "2026-08")["record"]["data"]["displayName"] == "source"
        # A consumed publication cannot make another set of formal values on retry.
        with pytest.raises(CatalogRuntimeError) as consumed:
            await service.publish_month_range_draft("tou-plans", group["groupId"], publication["fingerprint"], actor)
        assert consumed.value.code == "NOT_FOUND"
        # No-op group review consumes only its owned drafts, without new formal
        # values or revisions. Abandon also works after sources disappear.
        noop_preview = await service.preview_month_range("tou-plans", request, "UPDATE", {})
        noop = await service.save_month_range_draft("tou-plans", request, {}, noop_preview["fingerprint"], actor)
        revision = repo._formal_revision
        noop_publication = await service.preview_month_range_draft_publication("tou-plans", noop["groupId"])
        assert noop_publication["targetCount"] == 2 and noop_publication["changeCount"] == 0
        noop_result = await service.publish_month_range_draft("tou-plans", noop["groupId"], noop_publication["fingerprint"], actor)
        assert noop_result["records"] == [] and repo._formal_revision == revision
        for member in noop["members"]:
            assert await repo.get(member["record"]["release"]["releaseId"]) is None
        abandon_preview = await service.preview_month_range("tou-plans", request, "UPDATE", {})
        abandoned = await service.save_month_range_draft("tou-plans", request, {}, abandon_preview["fingerprint"], actor)
        original = (await repo.get(abandoned["members"][0]["sourceReleaseId"]))[1]
        from yhcpower_platform.catalog_runtime.monthly_catalog import plan_month_maintenance
        await repo.apply_month_maintenance("tou-plans", plan_month_maintenance([original], request.month, "DELETE"),
                                           [original], repo._formal_revision, actor)
        revision = repo._formal_revision
        with pytest.raises(CatalogRuntimeError) as wrong:
            await service.abandon_month_range_draft("tou-plans", abandoned["groupId"], "stale")
        assert wrong.value.code == "VERSION_CONFLICT"
        await service.abandon_month_range_draft("tou-plans", abandoned["groupId"], abandoned["fingerprint"])
        assert await repo.get_maintenance_draft_group(abandoned["groupId"]) is None
        assert repo._formal_revision == revision
        for member in abandoned["members"]:
            assert await repo.get(member["record"]["release"]["releaseId"]) is None
    asyncio.run(scenario())


def test_month_range_draft_publication_plan_preserves_null_zero_and_member_values():
    from yhcpower_platform.catalog_runtime.monthly_catalog import plan_month_draft_publication
    first = record("2026-07", "2026-08", identity="first")
    first["release"]["categoryCode"] = "PROXY_TARIFF"
    first["data"] = dict(priceAreaObjectId="area", billingPeriod="2026-07", voltageLevel="10千伏",
                         userCategory="industrial", userType="regular", billingMode="single", taxIncluded=True)
    second = deepcopy(first)
    second["release"].update(releaseId="second", objectId="second")
    second["data"]["voltageLevel"] = "35千伏"
    for source, price in ((first, 1), (second, 2)):
        source["data"].update(rates=[dict(tierCode="FLAT", energyPrice=price), dict(tierCode="PEAK", energyPrice=price+1)])
    members = []
    for source in (first, second):
        draft = deepcopy(source)
        draft["release"].update(releaseId="draft-"+source["release"]["releaseId"], status="DRAFT")
        draft["data"]["rates"] = [dict(tierCode="FLAT", energyPrice=0)]
        members.append(dict(sourceReleaseId=source["release"]["releaseId"], record=draft))
    plan = plan_month_draft_publication([first, second], "2026-07", members, occupied_records=[first, second])
    assert set(plan["replaceReleaseIds"]) == {"first", "second"}
    assert {s["recordTemplate"]["release"]["releaseId"] for s in plan["segments"]} == {"draft-first", "draft-second"}
    assert all(s["recordTemplate"]["data"]["rates"] == [dict(tierCode="FLAT", energyPrice=0)] for s in plan["segments"])
    members[1]["record"]["data"]["voltageLevel"] = first["data"]["voltageLevel"]
    with pytest.raises(CatalogRuntimeError) as conflict:
        plan_month_draft_publication([first, second], "2026-07", members, occupied_records=[first, second])
    assert conflict.value.code == "CURRENT_FORMAL_VALUE_CONFLICT"


def test_month_range_preview_includes_new_shared_destinations_without_expanding_members():
    import asyncio
    from yhcpower_platform.catalog_runtime.models import CatalogMonthRangeRequest
    from yhcpower_platform.catalog_runtime.repository import InMemoryCatalogRepository
    from yhcpower_platform.catalog_runtime.service import CatalogService
    async def scenario():
        repo = InMemoryCatalogRepository()
        old, destination, shared = (f"00000000-0000-4000-8000-{number:012d}" for number in (51,52,53))
        repo._price_area_countries.update({area:"XX" for area in (old,destination,shared)})
        repo._tou_sources = {shared:destination}
        source = record("2026-01", "2027-01")
        source["data"]["priceAreaObjectId"] = old
        await repo.save("tou-plans", source)
        request = CatalogMonthRangeRequest.model_validate(dict(countryCode="XX", month="2026-07",
            scopeType="GLOBAL", ownerOemId=None, priceAreaObjectIds=[old], dimensions={}))
        preview = await CatalogService(repo).preview_month_range("tou-plans", request, "UPDATE", {"priceAreaObjectId":destination})
        assert preview["targetCount"] == 1 and preview["changeCount"] == 1
        assert preview["impactedPriceAreaObjectIds"] == sorted([old,destination,shared])
        repo._price_area_countries[shared] = "YY"
        with pytest.raises(CatalogRuntimeError) as foreign:
            await CatalogService(repo).preview_month_range("tou-plans", request, "UPDATE", {"priceAreaObjectId":destination})
        assert foreign.value.code == "COUNTRY_SCOPE_CONFLICT"
    asyncio.run(scenario())
