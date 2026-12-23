from __future__ import annotations

import asyncio
from datetime import datetime, timezone
import inspect
import json
import os
from pathlib import Path
import re
from uuid import UUID

import pytest

from yhcpower_platform.catalog_import.models import ImportBatchApplyRequest, SaveReviewDraftRequest
from yhcpower_platform.catalog_import.repository import (
    InMemoryCatalogImportRepository,
    PostgresCatalogImportRepository,
    _catalog_ui_types_for_candidates,
)
from yhcpower_platform.catalog_runtime.models import CatalogRuntimeError


def uid(value: int) -> str:
    return f"00000000-0000-4000-8000-{value:012d}"


def batch() -> ImportBatchApplyRequest:
    candidates = []
    for index, classification in enumerate(("VERIFIED_PUBLISHABLE", "PENDING_REVIEW", "MISSING"), start=2):
        candidates.append(
            {
                "candidateId": uid(index),
                "targetCatalogType": "geo-grid" if index == 2 else "tou-plans",
                "targetCategoryCode": "ADMIN_REGION" if index == 2 else "TOU_PLAN",
                "sourceAssetId": "asset",
                "sourceLocator": "file:///source",
                "sourceVersion": "v1",
                "sourceSha256": "a" * 64,
                "sourceRecordKey": f"record-{index}",
                "provinceCode": None if index == 2 else "44",
                "gridAreaCode": None,
                "classification": classification,
                "rawPayload": {"index": index, **({"regionalSupplement": {"gridAreaCodes": ["hebei-jibei"]}} if classification == "PENDING_REVIEW" else {})},
                "mappedPayload": {"regionCode": "CN"} if index == 2 else None,
                "conflictGroup": None,
                "blockerCodes": [] if index == 2 else ["REVIEW_REQUIRED"],
                "issues": [{"severity": "BLOCK", "code": "REVIEW_REQUIRED", "message": "review", "fieldPath": "/rawPayload"}] if classification == "PENDING_REVIEW" else [],
            }
        )
    return ImportBatchApplyRequest.model_validate(
        {"batchId": uid(1), "sourceManifestSha256": "b" * 64, "importerVersion": "m2.5-03-v1", "summary": {"candidateCount": 3}, "candidates": candidates}
    )


def regional_batch() -> ImportBatchApplyRequest:
    def item(index: int, catalog_type: str, category: str, key: str, province: str | None, raw: dict[str, object]) -> dict[str, object]:
        return {
            "candidateId": uid(100 + index),
            "targetCatalogType": catalog_type,
            "targetCategoryCode": category,
            "sourceAssetId": "national",
            "sourceLocator": "file:///national",
            "sourceVersion": "v1",
            "sourceSha256": "d" * 64,
            "sourceRecordKey": key,
            "provinceCode": province,
            "gridAreaCode": None,
            "classification": "PENDING_REVIEW" if catalog_type != "geo-grid" else "VERIFIED_PUBLISHABLE",
            "rawPayload": raw,
            "mappedPayload": raw if catalog_type == "geo-grid" else None,
            "conflictGroup": None,
            "blockerCodes": [] if catalog_type == "geo-grid" else ["REVIEW_REQUIRED"],
            "issues": [] if catalog_type == "geo-grid" else [{"severity": "BLOCK", "code": "REVIEW_REQUIRED", "message": "review", "fieldPath": "/rawPayload"}],
        }

    candidates = [
        item(1, "geo-grid", "ADMIN_REGION", "CN", None, {"regionCode": "CN", "displayName": "中国", "level": "COUNTRY", "parentRegionCode": None, "provinceCode": None}),
        item(2, "geo-grid", "ADMIN_REGION", "44", "44", {"regionCode": "44", "displayName": "广东省", "level": "PROVINCE", "parentRegionCode": "CN", "provinceCode": "44"}),
        item(3, "geo-grid", "ADMIN_REGION", "4403", "44", {"regionCode": "4403", "displayName": "深圳市", "level": "CITY", "parentRegionCode": "44", "provinceCode": "44"}),
        item(4, "geo-grid", "ADMIN_REGION", "440305", "44", {"regionCode": "440305", "displayName": "南山区", "level": "DISTRICT", "parentRegionCode": "4403", "provinceCode": "44"}),
        item(5, "geo-grid", "ADMIN_REGION", "13", "13", {"regionCode": "13", "displayName": "河北省", "level": "PROVINCE", "parentRegionCode": "CN", "provinceCode": "13"}),
        item(6, "tou-plans", "TOU_PLAN", "TOU:44:ALL", "44", {"provinceCode": "44", "provinceName": "广东省", "applicableCities": ["ALL"], "months": [["flat"] * 24] * 12}),
        item(7, "tou-plans", "TOU_PLAN", "TOU:13:ALL", "13", {"provinceCode": "13", "provinceName": "河北省", "applicableCities": ["ALL"], "months": [["peak"] * 24] * 12}),
        item(8, "proxy-tariffs", "PROXY_TARIFF", "TARIFF:44:ALL", "44", {"provinceCode": "44", "rows": [{"city": "深圳市", "billingPeriod": "2026-01"}, {"city": "广州市", "billingPeriod": "2026-01"}]}),
    ]
    return ImportBatchApplyRequest.model_validate({"batchId": uid(100), "sourceManifestSha256": "e" * 64, "importerVersion": "scope-v1", "summary": {}, "candidates": candidates})


def test_generation_mapping_deduplicates_shared_geo_dependencies_in_fixed_order() -> None:
    assert _catalog_ui_types_for_candidates(regional_batch().candidates) == [
        "geo-grid",
        "tou-plans",
        "proxy-tariffs",
    ]
    assert _catalog_ui_types_for_candidates([
        {"target_catalog_type": "geo-grid", "target_category_code": "PRICE_AREA"},
    ]) == ["geo-grid"]


def test_generation_table_has_no_application_side_direct_dml() -> None:
    source_root = Path(__file__).parents[1] / "src" / "yhcpower_platform"
    forbidden = re.compile(r"(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+(?:public\.)?catalog_ui_generation", re.IGNORECASE)
    offenders = [str(path) for path in source_root.rglob("*.py") if forbidden.search(path.read_text(encoding="utf8"))]
    assert offenders == []


def test_postgres_page_query_never_selects_full_candidate_bodies() -> None:
    source = inspect.getsource(PostgresCatalogImportRepository.list_candidates_page)
    assert "SELECT * FROM public.catalog_import_candidate" not in source
    assert "LIMIT $" in source and "OFFSET $" in source
    assert 'isolation="repeatable_read"' in source
    assert "readonly=True" in source


def test_postgres_page_query_orders_default_sources_before_pagination() -> None:
    source = inspect.getsource(PostgresCatalogImportRepository.list_candidates_page)
    order_by = source[source.index("ORDER BY published DESC") : source.index("LIMIT ${limit_parameter}")]
    assert "published DESC" in order_by
    assert "(d.revision IS NOT NULL) DESC" in order_by
    assert "(c.classification='MISSING') ASC" in order_by


def test_postgres_candidate_pages_prioritize_published_draft_source_and_missing_for_both_business_types() -> None:
    database_url = os.environ.get("TEST_POSTGRES_DATABASE_URL")
    if database_url is None:
        pytest.skip("TEST_POSTGRES_DATABASE_URL is required for the PostgreSQL ordering integration test.")

    async def scenario() -> None:
        import asyncpg

        safety_connection = await asyncpg.connect(database_url)
        try:
            database_name = await safety_connection.fetchval("SELECT current_database()")
        finally:
            await safety_connection.close()
        if not str(database_name).startswith(("yhcpower_priority_test", "yhcpower_tmp_default_source_priority_")):
            pytest.fail(f"Refusing to write PostgreSQL ordering fixtures to non-disposable database: {database_name}")

        repository = PostgresCatalogImportRepository(database_url)
        candidates = []
        candidate_ids: dict[tuple[str, str], str] = {}
        index = 300
        for catalog_type, category in (("tou-plans", "TOU_PLAN"), ("proxy-tariffs", "PROXY_TARIFF")):
            for state, classification in (
                ("SOURCE_CANDIDATE", "PENDING_REVIEW"),
                ("MISSING", "MISSING"),
                ("DRAFT_PENDING", "PENDING_REVIEW"),
                ("PUBLISHED", "PENDING_REVIEW"),
            ):
                index += 1
                candidate_id = uid(index)
                candidate_ids[(catalog_type, state)] = candidate_id
                candidates.append({
                    "candidateId": candidate_id,
                    "targetCatalogType": catalog_type,
                    "targetCategoryCode": category,
                    "sourceAssetId": "priority-integration",
                    "sourceLocator": "file:///priority-integration",
                    "sourceVersion": "v1",
                    "sourceSha256": "c" * 64,
                    "sourceRecordKey": f"{catalog_type}:{state}",
                    "provinceCode": "44",
                    "gridAreaCode": None,
                    "classification": classification,
                    "rawPayload": {"provinceCode": "44", "displayName": state},
                    "mappedPayload": None,
                    "conflictGroup": None,
                    "blockerCodes": [],
                    "issues": [],
                })
        request = ImportBatchApplyRequest.model_validate({
            "batchId": uid(299),
            "sourceManifestSha256": "d" * 64,
            "importerVersion": "default-source-priority-v1",
            "summary": {"candidateCount": len(candidates)},
            "candidates": candidates,
        })
        await repository.apply_batch(request, uid(9))
        for catalog_type in ("tou-plans", "proxy-tariffs"):
            draft_payload = {
                "catalogType": "tou-plans",
                "scheduleRepresentation": "MONTH_HOUR_12X24",
                "provinceCode": "44",
                "gridAreaCode": None,
                "effectiveFrom": None,
                "effectiveTo": None,
                "applicableCities": ["ALL"],
                "applicableUserCategories": [],
                "applicableUserTypes": [],
                "months": [["FLAT"] * 24 for _ in range(12)],
            } if catalog_type == "tou-plans" else {
                "catalogType": "proxy-tariffs",
                "provinceCode": "44",
                "gridAreaCode": None,
                "effectiveFrom": None,
                "effectiveTo": None,
                "rows": [],
            }
            await repository.save_review_draft(
                candidate_ids[(catalog_type, "DRAFT_PENDING")],
                SaveReviewDraftRequest.model_validate({
                    "baseCandidateRevision": 1,
                    "expectedDraftRevision": 0,
                    "reviewNote": "integration draft",
                    "draftPayload": draft_payload,
                }),
                uid(9),
            )
        connection = await asyncpg.connect(database_url)
        try:
            for offset, catalog_type in enumerate(("tou-plans", "proxy-tariffs"), start=1):
                await connection.execute(
                    """INSERT INTO catalog_review_publication(
                           publication_id,candidate_id,candidate_revision,draft_revision,source_sha256,
                           target_catalog_type,status,release_count,validation_sha256,published_at,published_by
                       ) VALUES($1::uuid,$2::uuid,1,NULL,$3,$4,'PUBLISHED',0,$5,now(),$6::uuid)""",
                    uid(320 + offset),
                    candidate_ids[(catalog_type, "PUBLISHED")],
                    "c" * 64,
                    catalog_type,
                    "e" * 64,
                    uid(9),
                )
        finally:
            await connection.close()

        expected = ["PUBLISHED", "DRAFT_PENDING", "SOURCE_CANDIDATE", "SOURCE_CANDIDATE"]
        expected_classifications = ["PENDING_REVIEW", "PENDING_REVIEW", "PENDING_REVIEW", "MISSING"]
        for catalog_type in ("tou-plans", "proxy-tariffs"):
            pages = [
                await repository.list_candidates_page(target_catalog_type=catalog_type, page=page, page_size=1)
                for page in range(1, 5)
            ]
            assert [page["items"][0]["reviewState"] for page in pages] == expected
            assert [page["items"][0]["classification"] for page in pages] == expected_classifications

    asyncio.run(scenario())


def test_repository_apply_is_idempotent_and_filters_all_three_states() -> None:
    async def scenario() -> None:
        repository = InMemoryCatalogImportRepository()
        first = await repository.apply_batch(batch(), uid(9))
        second = await repository.apply_batch(batch(), uid(9))
        assert first["insertedCount"] == 3
        assert second == {"batchId": uid(1), "insertedCount": 0, "existingCount": 3, "status": "APPLIED"}
        pending = await repository.list_candidates(classification="PENDING_REVIEW")
        assert [item["classification"] for item in pending] == ["PENDING_REVIEW"]
        blocked = await repository.list_candidates(issue_severity="BLOCK")
        assert [item["classification"] for item in blocked] == ["PENDING_REVIEW"]
        regional = await repository.list_candidates(grid_area_code="hebei-jibei")
        assert [item["classification"] for item in regional] == ["PENDING_REVIEW"]
        summary = await repository.summary()
        assert summary["classificationCounts"] == {"VERIFIED_PUBLISHABLE": 1, "PENDING_REVIEW": 1, "MISSING": 1}
        assert summary["provinceCodeCounts"] == {"44": 2}
    asyncio.run(scenario())


def test_candidate_page_summary_counts_review_states_across_the_full_filtered_scope() -> None:
    async def scenario() -> None:
        repository = InMemoryCatalogImportRepository()
        await repository.apply_batch(batch(), uid(9))
        await repository.save_review_draft(uid(3), review_draft_request(), uid(9))

        page = await repository.list_candidates_page(page=1, page_size=1)

        assert page["summary"]["reviewStateCounts"] == {
            "PUBLISHED": 0,
            "DRAFT_PENDING": 1,
            "SOURCE_CANDIDATE": 2,
        }

    asyncio.run(scenario())


def test_repository_rejects_reused_batch_identity_with_changed_content() -> None:
    async def scenario() -> None:
        repository = InMemoryCatalogImportRepository()
        original = batch()
        await repository.apply_batch(original, uid(9))
        changed = original.model_copy(update={"source_manifest_sha256": "c" * 64})
        with pytest.raises(CatalogRuntimeError) as error:
            await repository.apply_batch(changed, uid(9))
        assert error.value.code == "VERSION_CONFLICT"

    asyncio.run(scenario())


def test_repository_rejects_duplicate_natural_key_inside_batch() -> None:
    async def scenario() -> None:
        repository = InMemoryCatalogImportRepository()
        original = batch()
        duplicate = original.candidates[0].model_copy(update={"candidate_id": UUID(uid(20))})
        invalid = original.model_copy(update={"candidates": (*original.candidates, duplicate)})
        with pytest.raises(CatalogRuntimeError) as error:
            await repository.apply_batch(invalid, uid(9))
        assert error.value.code == "VERSION_CONFLICT"

    asyncio.run(scenario())


def test_repository_rollback_is_soft_and_events_are_append_only() -> None:
    async def scenario() -> None:
        repository = InMemoryCatalogImportRepository()
        await repository.apply_batch(batch(), uid(9))
        rolled = await repository.rollback_batch(uid(1), uid(9), "local review reset")
        assert rolled["invalidatedCount"] == 3
        items = await repository.list_candidates(candidate_status="INVALIDATED")
        assert len(items) == 3
        assert all(item["candidateStatus"] == "INVALIDATED" for item in items)
        events = await repository.list_events(uid(1))
        assert [event["eventType"] for event in events] == ["BATCH_APPLIED", "BATCH_ROLLED_BACK"]
    asyncio.run(scenario())


def test_postgres_candidate_row_decodes_jsonb_text() -> None:
    now = datetime.now(timezone.utc)
    row = {
        "candidate_id": uid(2),
        "batch_id": uid(1),
        "target_catalog_type": "tou-plans",
        "target_category_code": "TOU_PLAN",
        "source_asset_id": "asset",
        "source_locator": "file:///source",
        "source_version": "v1",
        "source_sha256": "a" * 64,
        "source_record_key": "record-2",
        "province_code": "44",
        "grid_area_code": None,
        "classification": "PENDING_REVIEW",
        "candidate_status": "ACTIVE",
        "raw_payload": json.dumps({"provinceCode": "44"}),
        "mapped_payload": None,
        "conflict_group": None,
        "blocker_codes": json.dumps(["REVIEW_REQUIRED"]),
        "issues_json": json.dumps([{"severity": "BLOCK", "code": "REVIEW_REQUIRED", "message": "review"}]),
        "revision": 1,
        "created_at": now,
        "created_by": uid(9),
        "invalidated_at": None,
        "invalidated_by": None,
        "invalidated_reason": None,
    }

    candidate = PostgresCatalogImportRepository._candidate(row)

    assert candidate["rawPayload"] == {"provinceCode": "44"}
    assert candidate["blockerCodes"] == ["REVIEW_REQUIRED"]
    assert candidate["issues"][0]["severity"] == "BLOCK"


def test_repository_lists_region_children_and_candidate_pages_without_cross_province_fallback() -> None:
    async def scenario() -> None:
        repository = InMemoryCatalogImportRepository()
        await repository.apply_batch(regional_batch(), uid(9))

        provinces = await repository.list_regions("CN")
        assert [(item["regionCode"], item["hasChildren"]) for item in provinces] == [("13", False), ("44", True)]
        shenzhen = await repository.get_region("4403")
        assert shenzhen is not None
        assert shenzhen["displayName"] == "深圳市"

        page = await repository.list_candidates_page(target_catalog_type="tou-plans", province_code="44", page=1, page_size=1)
        assert page["total"] == 1
        assert [item["regionCode"] for item in page["items"]] == ["TOU:44:ALL"]
        assert all(item["provinceCode"] != "13" for item in page["items"])
        assert page["summary"]["candidateCount"] == 1
        assert page["listGeneration"] == "tou-plans:2"
        assert not {"rawPayload", "mappedPayload", "projectedPayload", "issues"} & page["items"][0].keys()

    asyncio.run(scenario())


def test_tou_candidate_summary_exposes_confirmed_price_area_without_full_source_payload() -> None:
    async def scenario() -> None:
        repository = InMemoryCatalogImportRepository()
        await repository.apply_batch(regional_batch(), uid(9))
        area_id = uid(700)
        request = review_draft_request().model_copy(update={"draft_payload": {**review_draft_request().draft_payload, "priceAreaObjectId": area_id}})
        await repository.save_review_draft(uid(106), request, uid(9))
        page = await repository.list_candidates_page(target_catalog_type="tou-plans", province_code="44", page=1, page_size=25)
        assert page["items"][0]["priceAreaObjectId"] == area_id
        assert "rawPayload" not in page["items"][0]
    asyncio.run(scenario())


def test_repository_preserves_explicit_empty_administrative_display_name() -> None:
    async def scenario() -> None:
        repository = InMemoryCatalogImportRepository()
        request = regional_batch()
        province = request.candidates[1].model_copy(update={"raw_payload": {**request.candidates[1].raw_payload, "displayName": ""}})
        await repository.apply_batch(request.model_copy(update={"candidates": (request.candidates[0], province, *request.candidates[2:])}), uid(9))
        regions = await repository.list_regions("CN")
        assert next(item for item in regions if item["regionCode"] == "44")["displayName"] == ""
        page = await repository.list_candidates_page(target_catalog_type="geo-grid", province_code="44", page=1, page_size=25)
        assert page["items"][0]["regionDisplayName"] == ""
        snapshot = await repository.get_ui_snapshot_projection("geo-grid")
        assert next(item for item in snapshot["provinces"] if item["regionCode"] == "44")["displayName"] == ""

    asyncio.run(scenario())


def test_postgres_ui_provinces_and_region_tree_use_formal_regions_after_candidate_purge() -> None:
    class ReadTransaction:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *_):
            return False

    class FakeConnection:
        def transaction(self, **_):
            return ReadTransaction()

        async def fetch(self, sql, *_):
            if "region.region_level='PROVINCE'" in sql:
                assert "catalog_import_candidate" not in sql
                assert "DISTINCT ON (release.object_id)" in sql
                return [{"region_code": "CN_P_13", "display_name": "河北省", "status": "PUBLISHED", "active": True}]
            if "parent.region_code=$1" in sql:
                assert "catalog_import_candidate" not in sql
                assert "DISTINCT ON (release.object_id)" in sql
                return [{"region_code": "CN_C_1301", "display_name": "石家庄市",
                         "object_id": uid(101), "parent_object_id": uid(100),
                         "region_level": "CITY", "parent_region_code": "CN_P_13",
                         "province_code": "13", "has_children": True, "status": "PUBLISHED", "active": True}]
            return []

        async def fetchval(self, *_):
            return 0

        async def close(self):
            pass

    async def scenario():
        repository = PostgresCatalogImportRepository("unused")
        async def connect():
            return FakeConnection()
        repository._connection = connect
        snapshot = await repository.get_ui_snapshot_projection("proxy-tariffs")
        assert snapshot["provinces"] == [{"regionCode": "CN_P_13", "displayName": "河北省"}]
        city = (await repository.list_regions("CN_P_13"))[0]
        assert city["regionCode"] == "CN_C_1301"
        assert city["objectId"] == uid(101)
        assert city["parentObjectId"] == uid(100)

    asyncio.run(scenario())


def test_postgres_ui_region_snapshot_rejects_duplicate_current_formal_region_codes() -> None:
    class FakeConnection:
        def transaction(self, **_):
            class Transaction:
                async def __aenter__(self):
                    return self
                async def __aexit__(self, *_):
                    return False
            return Transaction()

        async def fetch(self, sql, *_):
            if "region.region_level='PROVINCE'" in sql:
                return [
                    {"region_code": "CN_P_13", "display_name": "河北省", "status": "PUBLISHED", "active": True},
                    {"region_code": "CN_P_13", "display_name": "河北省旧对象", "status": "INACTIVE", "active": True},
                ]
            return []

        async def fetchval(self, *_):
            return 0

        async def close(self):
            pass

    async def scenario():
        repository = PostgresCatalogImportRepository("unused")
        async def connect():
            return FakeConnection()
        repository._connection = connect
        with pytest.raises(CatalogRuntimeError) as error:
            await repository.get_ui_snapshot_projection("proxy-tariffs")
        assert error.value.code == "VERSION_CONFLICT"

    asyncio.run(scenario())


def test_postgres_region_lookup_does_not_fall_back_from_inactive_current_version() -> None:
    class FakeConnection:
        async def fetch(self, sql, *_):
            assert "DISTINCT ON (release.object_id)" in sql
            assert "LIMIT 1" not in sql
            return [{"region_code": "CN_P_13", "display_name": "河北省", "region_level": "PROVINCE",
                     "parent_region_code": "CN", "province_code": "13", "has_children": True,
                     "status": "INACTIVE", "active": True}]

        async def close(self):
            pass

    async def scenario():
        repository = PostgresCatalogImportRepository("unused")
        async def connect():
            return FakeConnection()
        repository._connection = connect
        assert await repository.get_region("CN_P_13") is None

    asyncio.run(scenario())


def review_draft_request(expected_revision: int = 0, note: str = "人工核对中") -> SaveReviewDraftRequest:
    return SaveReviewDraftRequest.model_validate({
        "baseCandidateRevision": 1,
        "expectedDraftRevision": expected_revision,
        "reviewNote": note,
        "draftPayload": {
            "catalogType": "tou-plans", "scheduleRepresentation": "MONTH_HOUR_12X24", "provinceCode": "44", "gridAreaCode": None,
            "effectiveFrom": None, "effectiveTo": None, "applicableCities": ["ALL"], "applicableUserCategories": [], "applicableUserTypes": [],
            "months": [["FLAT"] * 24 for _ in range(12)],
        },
    })


def test_repository_saves_review_draft_with_optimistic_revision_and_preserves_candidate() -> None:
    async def scenario() -> None:
        repository = InMemoryCatalogImportRepository()
        await repository.apply_batch(batch(), uid(9))
        before = await repository.get_candidate(uid(3))

        created = await repository.save_review_draft(uid(3), review_draft_request(), uid(9))
        assert created["revision"] == 1
        assert created["baseCandidateRevision"] == 1
        assert (await repository.get_review_draft(uid(3)))["reviewNote"] == "人工核对中"

        updated = await repository.save_review_draft(uid(3), review_draft_request(1, "已完成第二次核对"), uid(9))
        assert updated["revision"] == 2

        with pytest.raises(CatalogRuntimeError) as conflict:
            await repository.save_review_draft(uid(3), review_draft_request(), uid(9))
        assert conflict.value.code == "VERSION_CONFLICT"

        after = await repository.get_candidate(uid(3))
        assert after == before
        events = await repository.list_review_draft_events(uid(3))
        assert events[0]["draftRevision"] == 1
        assert events[0]["beforeSha256"] is None
        assert events[0]["afterSha256"]
        assert events[0]["changedPaths"] == ["/"]
        assert events[1]["beforeSha256"] != events[1]["afterSha256"]
        assert events[1]["changedPaths"] == ["/reviewNote"]

    asyncio.run(scenario())


def test_repository_rejects_review_drafts_for_missing_scaffolds() -> None:
    async def scenario() -> None:
        repository = InMemoryCatalogImportRepository()
        await repository.apply_batch(batch(), uid(9))
        with pytest.raises(CatalogRuntimeError) as rejected:
            await repository.save_review_draft(uid(4), review_draft_request(), uid(9))
        assert rejected.value.code == "SCHEMA_INVALID"
        assert await repository.get_review_draft(uid(4)) is None

    asyncio.run(scenario())
