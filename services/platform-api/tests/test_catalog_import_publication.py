from __future__ import annotations

import asyncio
import json
from pathlib import Path

import httpx

from yhcpower_platform.catalog_import.repository import InMemoryCatalogImportRepository
from yhcpower_platform.catalog_import.publication import ReviewPublicationService, _covers_billing_period, _tou_effective_timestamp
from yhcpower_platform.catalog_runtime.repository import InMemoryCatalogRepository
from yhcpower_platform.main import create_app
from yhcpower_platform.settings import Settings


def test_tou_effective_month_rejects_non_string_source_metadata() -> None:
    assert _tou_effective_timestamp(202607) is None


def test_tou_billing_period_coverage_uses_china_local_month_half_open_bounds() -> None:
    release = {"validFrom": "2022-12-31T16:00:00Z", "validTo": "2023-01-31T16:00:00Z"}
    assert _covers_billing_period(release, "2023-01") is True
    assert _covers_billing_period(release, "2023-02") is False


def test_explicit_price_area_mapping_rejects_other_province() -> None:
    async def scenario() -> None:
        repository = InMemoryCatalogRepository()
        def record(category: str, object_number: int, release_number: int, data: dict, schema_version: str = "1.0.0") -> dict:
            return {"release": {"categoryCode": category, "objectId": uid(object_number), "releaseId": uid(release_number), "version": 1, "scopeType": "GLOBAL", "ownerOemId": None, "status": "PUBLISHED", "validFrom": "2026-01-01T00:00:00Z", "validTo": None, "schemaVersion": schema_version}, "data": data}
        for row in (
            record("ADMIN_REGION", 11, 111, {"regionCode": "CN_P_11", "displayName": "北京", "level": "PROVINCE", "parentRegionReleaseId": None, "active": True}),
            record("ADMIN_REGION", 13, 113, {"regionCode": "CN_P_13", "displayName": "河北", "level": "PROVINCE", "parentRegionReleaseId": None, "active": True}),
            record("PRICE_AREA", 20, 120, {"priceAreaCode": "PA_HEBEI", "displayName": "河北区域"}),
            record("REGION_PRICE_AREA_BINDING", 30, 130, {"regionObjectId": uid(13), "gridAreaObjectId": None, "priceAreaObjectId": uid(20), "coverageType": "COMBINATION", "isDefault": False}, "2.0.0"),
        ):
            await repository.save("geo-grid", row)
        service = ReviewPublicationService(InMemoryCatalogImportRepository(), repository)
        area, issues = await service._price_area_for_source("11", uid(20))
        assert area is None
        assert {item["code"] for item in issues} == {"PRICE_AREA_PROVINCE_MISMATCH"}
    asyncio.run(scenario())


def test_source_grid_description_does_not_require_explicit_price_area() -> None:
    async def scenario() -> None:
        repository = InMemoryCatalogRepository()
        for category, object_number, release_number, data, schema in (
            ("ADMIN_REGION", 11, 111, {"regionCode": "CN_P_11", "displayName": "北京", "level": "PROVINCE", "parentRegionReleaseId": None, "active": True}, "1.0.0"),
            ("PRICE_AREA", 20, 120, {"priceAreaCode": "PA_PROVINCE_11", "displayName": "北京默认"}, "1.0.0"),
            ("REGION_PRICE_AREA_BINDING", 30, 130, {"regionObjectId": uid(11), "priceAreaObjectId": uid(20), "coverageType": "PROVINCE_DEFAULT", "isDefault": True}, "2.0.0"),
        ):
            await repository.save("geo-grid", {"release": {"categoryCode": category, "objectId": uid(object_number), "releaseId": uid(release_number), "version": 1, "scopeType": "GLOBAL", "ownerOemId": None, "status": "PUBLISHED", "schemaVersion": schema}, "data": data})
        service = ReviewPublicationService(InMemoryCatalogImportRepository(), repository)
        area, issues = await service._price_area_for_source("11", None)
        assert issues == []
        assert area is not None and area["release"]["objectId"] == uid(20)

    asyncio.run(scenario())


def test_import_ignores_old_published_binding_after_target_revision() -> None:
    async def scenario() -> None:
        repository = InMemoryCatalogRepository()
        entries = (
            ("ADMIN_REGION", 11, 111, 1, {"regionCode": "CN_P_11", "displayName": "北京", "level": "PROVINCE", "parentRegionReleaseId": None, "active": True}, "1.0.0"),
            ("PRICE_AREA", 20, 120, 1, {"priceAreaCode": "PA_OLD", "displayName": "旧区域"}, "1.0.0"),
            ("PRICE_AREA", 21, 121, 1, {"priceAreaCode": "PA_NEW", "displayName": "新区域"}, "1.0.0"),
            ("REGION_PRICE_AREA_BINDING", 30, 130, 1, {"regionObjectId": uid(11), "priceAreaObjectId": uid(20), "coverageType": "COMBINATION", "isDefault": False}, "2.0.0"),
            ("REGION_PRICE_AREA_BINDING", 30, 230, 2, {"regionObjectId": uid(11), "priceAreaObjectId": uid(21), "coverageType": "COMBINATION", "isDefault": False}, "2.0.0"),
        )
        for category, object_number, release_number, version, data, schema in entries:
            await repository.save("geo-grid", {"release": {"categoryCode": category, "objectId": uid(object_number), "releaseId": uid(release_number), "version": version, "scopeType": "GLOBAL", "ownerOemId": None, "status": "PUBLISHED", "schemaVersion": schema}, "data": data})
        service = ReviewPublicationService(InMemoryCatalogImportRepository(), repository)
        old_area, old_issues = await service._price_area_for_source("11", uid(20))
        new_area, new_issues = await service._price_area_for_source("11", uid(21))
        assert old_area is None and {issue["code"] for issue in old_issues} == {"PRICE_AREA_COVERAGE_NOT_PUBLISHED"}
        assert new_issues == [] and new_area is not None

    asyncio.run(scenario())


def test_import_uses_binding_version_effective_for_policy_month_not_future_revision() -> None:
    async def scenario() -> None:
        repository = InMemoryCatalogRepository()
        entries = (
            ("ADMIN_REGION", 11, 111, 1, "2026-01-01T00:00:00Z", {"regionCode": "CN_P_11", "displayName": "北京", "level": "PROVINCE", "parentRegionReleaseId": None, "active": True}, "1.0.0"),
            ("PRICE_AREA", 20, 120, 1, "2026-01-01T00:00:00Z", {"priceAreaCode": "PA_PROVINCE_11", "displayName": "旧默认"}, "1.0.0"),
            ("PRICE_AREA", 21, 121, 1, "2026-01-01T00:00:00Z", {"priceAreaCode": "PA_NEW", "displayName": "新组合"}, "1.0.0"),
            ("REGION_PRICE_AREA_BINDING", 30, 130, 1, "2026-01-01T00:00:00Z", {"regionObjectId": uid(11), "priceAreaObjectId": uid(20), "coverageType": "PROVINCE_DEFAULT", "isDefault": True}, "2.0.0"),
            ("REGION_PRICE_AREA_BINDING", 30, 230, 2, "2027-01-01T00:00:00Z", {"regionObjectId": uid(11), "priceAreaObjectId": uid(21), "coverageType": "COMBINATION", "isDefault": False}, "2.0.0"),
        )
        for category, object_number, release_number, version, valid_from, data, schema in entries:
            await repository.save("geo-grid", {"release": {"categoryCode": category, "objectId": uid(object_number), "releaseId": uid(release_number), "version": version, "scopeType": "GLOBAL", "ownerOemId": None, "status": "PUBLISHED", "validFrom": valid_from, "validTo": None, "schemaVersion": schema}, "data": data})
        service = ReviewPublicationService(InMemoryCatalogImportRepository(), repository)
        old_area, old_issues = await service._price_area_for_source("11", None)
        future_area, future_issues = await service._price_area_for_source("11", uid(21))
        new_area, new_issues = await service._price_area_for_source("11", uid(21), "2027-02-01T00:00:00Z")
        assert old_issues == [] and old_area is not None and old_area["release"]["objectId"] == uid(20)
        assert future_area is None and {item["code"] for item in future_issues} == {"PRICE_AREA_COVERAGE_NOT_PUBLISHED"}
        assert new_issues == [] and new_area is not None and new_area["release"]["objectId"] == uid(21)

    asyncio.run(scenario())


def test_import_2023_source_uses_business_effective_area_not_admin_ingestion_date() -> None:
    async def scenario() -> None:
        repository = InMemoryCatalogRepository()
        for category, object_number, release_number, valid_from, data, schema in (
            ("ADMIN_REGION", 11, 111, "2026-09-01T00:00:00Z", {"regionCode": "CN_P_11", "displayName": "北京", "level": "PROVINCE", "parentRegionReleaseId": None, "active": True}, "1.0.0"),
            ("PRICE_AREA", 20, 120, "2022-12-31T16:00:00Z", {"priceAreaCode": "PA_PROVINCE_11", "displayName": "北京默认"}, "1.0.0"),
            ("REGION_PRICE_AREA_BINDING", 30, 130, "2022-12-31T16:00:00Z", {"regionObjectId": uid(11), "priceAreaObjectId": uid(20), "coverageType": "PROVINCE_DEFAULT", "isDefault": True}, "2.0.0"),
        ):
            await repository.save("geo-grid", {"release": {"categoryCode": category, "objectId": uid(object_number), "releaseId": uid(release_number), "version": 1, "scopeType": "GLOBAL", "ownerOemId": None, "status": "PUBLISHED", "validFrom": valid_from, "validTo": None, "schemaVersion": schema}, "data": data})
        service = ReviewPublicationService(InMemoryCatalogImportRepository(), repository)
        area, issues = await service._price_area_for_source("11", None, "2023-07-01T00:00:00Z")
        assert issues == []
        assert area is not None and area["release"]["releaseId"] == uid(120)

    asyncio.run(scenario())


def test_import_does_not_revive_inactive_latest_price_area_version() -> None:
    async def scenario() -> None:
        repository = InMemoryCatalogRepository()
        rows = (
            ("ADMIN_REGION", 11, 111, 1, "PUBLISHED", {"regionCode": "CN_P_11", "displayName": "北京", "level": "PROVINCE", "parentRegionReleaseId": None, "active": True}, "1.0.0"),
            ("PRICE_AREA", 20, 120, 1, "PUBLISHED", {"priceAreaCode": "PA_PROVINCE_11", "displayName": "旧区域"}, "1.0.0"),
            ("PRICE_AREA", 20, 220, 2, "INACTIVE", {"priceAreaCode": "PA_PROVINCE_11", "displayName": "已停用"}, "1.0.0"),
            ("REGION_PRICE_AREA_BINDING", 30, 130, 1, "PUBLISHED", {"regionObjectId": uid(11), "priceAreaObjectId": uid(20), "coverageType": "PROVINCE_DEFAULT", "isDefault": True}, "2.0.0"),
        )
        for category, object_number, release_number, version, status, data, schema in rows:
            await repository.save("geo-grid", {"release": {"categoryCode": category, "objectId": uid(object_number), "releaseId": uid(release_number), "version": version, "scopeType": "GLOBAL", "ownerOemId": None, "status": status, "validFrom": "2022-12-31T16:00:00Z", "validTo": None, "schemaVersion": schema}, "data": data})
        area, issues = await ReviewPublicationService(InMemoryCatalogImportRepository(), repository)._price_area_for_source("11", None, "2023-07-01T00:00:00Z")
        assert area is None
        assert {item["code"] for item in issues} == {"PRICE_AREA_RELEASE_NOT_PUBLISHED"}

    asyncio.run(scenario())


def uid(value: int) -> str:
    return f"00000000-0000-4000-8000-{value:012d}"


def candidate(value: int, *, catalog_type: str, category: str, key: str, province: str | None, classification: str, raw: dict, mapped: dict | None = None) -> dict:
    return {
        "candidateId": uid(value), "targetCatalogType": catalog_type, "targetCategoryCode": category,
        "sourceAssetId": "synthetic-review", "sourceLocator": "synthetic://review", "sourceVersion": "v1", "sourceSha256": f"{value % 10}" * 64,
        "sourceRecordKey": key, "provinceCode": province, "gridAreaCode": None, "classification": classification,
        "rawPayload": raw, "mappedPayload": mapped, "conflictGroup": None, "blockerCodes": [], "issues": [],
    }


def batch() -> dict:
    country_raw = {"regionCode": "CN", "displayName": "中国", "level": "COUNTRY", "parentRegionCode": None, "provinceCode": None, "releaseSeedId": uid(101), "parentReleaseSeedId": None, "active": True}
    province_raw = {"regionCode": "CN_P_44", "displayName": "广东省", "level": "PROVINCE", "parentRegionCode": "CN", "provinceCode": "44", "releaseSeedId": uid(102), "parentReleaseSeedId": uid(101), "active": True}
    city_raw = {"regionCode": "CN_C_4401", "displayName": "广州市", "level": "CITY", "parentRegionCode": "CN_P_44", "provinceCode": "44", "releaseSeedId": uid(103), "parentReleaseSeedId": uid(102), "active": True}
    county_raw = {"regionCode": "CN_D_440106000000", "displayName": "天河区", "level": "COUNTY", "parentRegionCode": "CN_C_4401", "provinceCode": "44", "releaseSeedId": uid(104), "parentReleaseSeedId": uid(103), "active": True}
    return {
        "batchId": uid(1), "sourceManifestSha256": "a" * 64, "importerVersion": "publication-test-v1", "summary": {},
        "candidates": [
            candidate(11, catalog_type="geo-grid", category="ADMIN_REGION", key="CN", province=None, classification="VERIFIED_PUBLISHABLE", raw=country_raw, mapped={"regionCode":"CN","displayName":"中国","level":"COUNTRY","parentRegionReleaseId":None,"active":True}),
            candidate(12, catalog_type="geo-grid", category="ADMIN_REGION", key="CN_P_44", province="44", classification="VERIFIED_PUBLISHABLE", raw=province_raw, mapped={"regionCode":"CN_P_44","displayName":"广东省","level":"PROVINCE","parentRegionReleaseId":uid(101),"active":True}),
            candidate(17, catalog_type="geo-grid", category="ADMIN_REGION", key="CN_C_4401", province="44", classification="VERIFIED_PUBLISHABLE", raw=city_raw, mapped={"regionCode":"CN_C_4401","displayName":"广州市","level":"CITY","parentRegionReleaseId":uid(102),"active":True}),
            candidate(18, catalog_type="geo-grid", category="ADMIN_REGION", key="CN_D_440106000000", province="44", classification="VERIFIED_PUBLISHABLE", raw=county_raw, mapped={"regionCode":"CN_D_440106000000","displayName":"天河区","level":"COUNTY","parentRegionReleaseId":uid(103),"active":True}),
            candidate(13, catalog_type="tou-plans", category="TOU_PLAN", key="TOU:44:ALL", province="44", classification="PENDING_REVIEW", raw={"provinceCode":"44","scheduleRepresentation":"MONTH_HOUR_12X24","effectiveFrom":"2026-01","applicableCities":["ALL"],"applicableUserCategories":["工商业用电"],"applicableUserTypes":["单一制","两部制"],"months":[["FLAT"]*24 for _ in range(12)]}),
            candidate(14, catalog_type="proxy-tariffs", category="PROXY_TARIFF", key="TARIFF:44:ALL", province="44", classification="PENDING_REVIEW", raw={"provinceCode":"44","rows":[]}),
            candidate(15, catalog_type="tou-plans", category="TOU_PLAN", key="TOU:45:MISSING", province="45", classification="MISSING", raw={}),
            candidate(16, catalog_type="tou-plans", category="TOU_PLAN", key="TOU:44:VERIFIED-NO-DRAFT", province="44", classification="VERIFIED_PUBLISHABLE", raw={"provinceCode":"44","scheduleRepresentation":"MONTH_HOUR_12X24","effectiveFrom":"2026-01","months":[["FLAT"]*24 for _ in range(12)]}),
        ],
    }


def app(tmp_path: Path, catalog_repository: InMemoryCatalogRepository | None = None):
    manifest = tmp_path / "version.json"
    manifest.write_text(json.dumps({"contractVersion":"1.0.0","applicationVersion":"0.1.0","gitCommit":"2"*40,"buildId":"test","artifactSha256":"3"*64,"builtAt":"2026-01-01T00:00:00Z","schemaVersion":"0007"}), encoding="utf-8")
    return create_app(settings=Settings(environment="dev", version_manifest_path=manifest), catalog_repository=catalog_repository or InMemoryCatalogRepository(country_time_zones={"CN": "Asia/Shanghai"}), catalog_import_repository=InMemoryCatalogImportRepository())


def tou_draft(*, cities: list[str] | None = None, effective_from: str | None = "2026-01", effective_to: str | None = None) -> dict:
    return {"baseCandidateRevision":1,"expectedDraftRevision":0,"reviewNote":"人工确认","draftPayload":{"catalogType":"tou-plans","scheduleRepresentation":"MONTH_HOUR_12X24","provinceCode":"44","gridAreaCode":None,"effectiveFrom":effective_from,"effectiveTo":effective_to,"applicableCities":cities or ["ALL"],"applicableUserCategories":["工商业用电"],"applicableUserTypes":["单一制","两部制"],"months":[["FLAT"]*24 for _ in range(12)]}}


async def publish_geo_from_preview(client: httpx.AsyncClient, candidate_id: str, headers: dict[str, str]) -> httpx.Response:
    preview=await client.get(f"/api/v1/admin/catalog-import/candidates/{candidate_id}/publication-preview",headers=headers)
    assert preview.status_code==200,preview.text
    body=preview.json()
    assert body["canPublish"] is True,preview.text
    response = await client.post(
        f"/api/v1/admin/catalog-import/candidates/{candidate_id}/publish",
        json={"candidateRevision":body["candidateRevision"],"draftRevision":body["draftRevision"],"validationSha256":body["validationSha256"]},
        headers=headers,
    )
    if response.status_code == 200:
        baseline = (await client.get("/api/v2/admin/catalog/geo-grid/province-price-area-baseline/preview", headers=headers)).json()
        if baseline["pendingCount"]:
            published = await client.post("/api/v2/admin/catalog/geo-grid/province-price-area-baseline/publish", json={"fingerprint": baseline["fingerprint"]}, headers=headers)
            assert published.status_code == 200, published.text
    return response


def test_country_publication_cascades_to_descendants_and_uses_descendant_draft(tmp_path: Path) -> None:
    async def scenario() -> None:
        headers={"X-YHCPower-Actor-Id":uid(9)}
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app(tmp_path)),base_url="http://test") as client:
            await client.post("/api/v1/admin/catalog-import/batches",json=batch(),headers=headers)
            city_draft={
                "baseCandidateRevision":1,
                "expectedDraftRevision":0,
                "reviewNote":"管理员确认空名称",
                "draftPayload":{"catalogType":"geo-grid","regionCode":"CN_C_4401","displayName":"","level":"CITY","parentRegionCode":"CN_P_44","active":True},
            }
            saved=await client.put(f"/api/v1/admin/catalog-import/candidates/{uid(17)}/review-draft",json=city_draft,headers=headers)
            assert saved.status_code==200,saved.text

            preview=await client.get(f"/api/v1/admin/catalog-import/candidates/{uid(11)}/publication-preview",headers=headers)
            assert preview.status_code==200,preview.text
            assert preview.json()["canPublish"] is True
            assert preview.json()["candidateCount"]==4
            assert preview.json()["draftCount"]==1
            assert preview.json()["descendantDraftCount"]==1
            assert preview.json()["releaseCount"]==4
            assert not any(issue["code"]=="PARENT_REGION_NOT_PUBLISHED" for issue in preview.json()["issues"])

            published=await client.post(
                f"/api/v1/admin/catalog-import/candidates/{uid(11)}/publish",
                json={"candidateRevision":1,"draftRevision":None,"validationSha256":preview.json()["validationSha256"]},
                headers=headers,
            )
            assert published.status_code==200,published.text
            assert published.json()["releaseCount"]==4
            assert "candidateSnapshots" not in published.json()

            records=(await client.get("/api/v1/admin/catalog/geo-grid",headers=headers)).json()["items"]
            regions={item["data"]["regionCode"]:item for item in records if item["release"]["categoryCode"]=="ADMIN_REGION"}
            assert set(regions)=={"CN","CN_P_44","CN_C_4401","CN_D_440106000000"}
            assert regions["CN_C_4401"]["data"]["displayName"]==""
            assert regions["CN_C_4401"]["data"]["parentRegionReleaseId"]==regions["CN_P_44"]["release"]["releaseId"]
            assert regions["CN_D_440106000000"]["data"]["parentRegionReleaseId"]==regions["CN_C_4401"]["release"]["releaseId"]
            child_preview=await client.get(f"/api/v1/admin/catalog-import/candidates/{uid(17)}/publication-preview",headers=headers)
            assert child_preview.status_code==200,child_preview.text
            assert child_preview.json()["publication"]["publicationScope"]=="ADMIN_REGION_SUBTREE"
            assert child_preview.json()["publication"]["scopeRootRegionCode"]=="CN"
    asyncio.run(scenario())


def test_geo_publish_rejects_when_a_descendant_draft_changed_after_preview_without_writes(tmp_path: Path) -> None:
    async def scenario() -> None:
        headers={"X-YHCPower-Actor-Id":uid(9)}
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app(tmp_path)),base_url="http://test") as client:
            await client.post("/api/v1/admin/catalog-import/batches",json=batch(),headers=headers)
            draft={"baseCandidateRevision":1,"expectedDraftRevision":0,"reviewNote":"r1","draftPayload":{"catalogType":"geo-grid","regionCode":"CN_C_4401","displayName":"广州一","level":"CITY","parentRegionCode":"CN_P_44","active":True}}
            assert (await client.put(f"/api/v1/admin/catalog-import/candidates/{uid(17)}/review-draft",json=draft,headers=headers)).status_code==200
            preview=(await client.get(f"/api/v1/admin/catalog-import/candidates/{uid(11)}/publication-preview",headers=headers)).json()
            draft["expectedDraftRevision"]=1
            draft["reviewNote"]="r2"
            draft["draftPayload"]["displayName"]="广州二"
            assert (await client.put(f"/api/v1/admin/catalog-import/candidates/{uid(17)}/review-draft",json=draft,headers=headers)).status_code==200

            response=await client.post(
                f"/api/v1/admin/catalog-import/candidates/{uid(11)}/publish",
                json={"candidateRevision":preview["candidateRevision"],"draftRevision":preview["draftRevision"],"validationSha256":preview["validationSha256"]},
                headers=headers,
            )
            assert response.status_code==409,response.text
            assert response.json()["code"]=="VERSION_CONFLICT"
            assert (await client.get("/api/v1/admin/catalog/geo-grid",headers=headers)).json()["items"]==[]
    asyncio.run(scenario())


def test_existing_geo_tree_can_be_republished_after_two_parent_edits(tmp_path: Path) -> None:
    async def scenario() -> None:
        headers={"X-YHCPower-Actor-Id":uid(9)}
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app(tmp_path)),base_url="http://test") as client:
            await client.post("/api/v1/admin/catalog-import/batches",json=batch(),headers=headers)
            initial=(await client.get(f"/api/v1/admin/catalog-import/candidates/{uid(11)}/publication-preview",headers=headers)).json()
            initial_result=await client.post(f"/api/v1/admin/catalog-import/candidates/{uid(11)}/publish",json={"candidateRevision":1,"draftRevision":None,"validationSha256":initial["validationSha256"]},headers=headers)
            assert initial_result.status_code==200,initial_result.text

            for revision,name in ((0,"广东一"),(1,"广东二")):
                saved=await client.put(f"/api/v1/admin/catalog-import/candidates/{uid(12)}/review-draft",json={"baseCandidateRevision":1,"expectedDraftRevision":revision,"reviewNote":name,"draftPayload":{"catalogType":"geo-grid","regionCode":"CN_P_44","displayName":name,"level":"PROVINCE","parentRegionCode":"CN","active":True}},headers=headers)
                assert saved.status_code==200,saved.text
                preview=(await client.get(f"/api/v1/admin/catalog-import/candidates/{uid(12)}/publication-preview",headers=headers)).json()
                published=await client.post(f"/api/v1/admin/catalog-import/candidates/{uid(12)}/publish",json={"candidateRevision":1,"draftRevision":revision+1,"validationSha256":preview["validationSha256"]},headers=headers)
                assert published.status_code==200,published.text
                assert published.json()["releaseCount"]==3

            records=(await client.get("/api/v1/admin/catalog/geo-grid",headers=headers)).json()["items"]
            province=max((item for item in records if item["data"]["regionCode"]=="CN_P_44"),key=lambda item:item["release"]["version"])
            city=max((item for item in records if item["data"]["regionCode"]=="CN_C_4401"),key=lambda item:item["release"]["version"])
            county=max((item for item in records if item["data"]["regionCode"]=="CN_D_440106000000"),key=lambda item:item["release"]["version"])
            assert province["data"]["displayName"]=="广东二"
            assert city["data"]["parentRegionReleaseId"]==province["release"]["releaseId"]
            assert county["data"]["parentRegionReleaseId"]==city["release"]["releaseId"]
    asyncio.run(scenario())


def test_geo_name_review_draft_cannot_change_active_state(tmp_path: Path) -> None:
    async def scenario() -> None:
        headers={"X-YHCPower-Actor-Id":uid(9)}
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app(tmp_path)),base_url="http://test") as client:
            await client.post("/api/v1/admin/catalog-import/batches",json=batch(),headers=headers)
            response=await client.put(f"/api/v1/admin/catalog-import/candidates/{uid(12)}/review-draft",json={"baseCandidateRevision":1,"expectedDraftRevision":0,"reviewNote":"尝试改变 active","draftPayload":{"catalogType":"geo-grid","regionCode":"CN_P_44","displayName":"广东省","level":"PROVINCE","parentRegionCode":"CN","active":False}},headers=headers)
            assert response.status_code==409,response.text
            assert response.json()["code"]=="VERSION_CONFLICT"
    asyncio.run(scenario())


def test_reconciliation_preserves_existing_country_release_and_only_adds_missing_descendants(tmp_path: Path) -> None:
    async def scenario() -> None:
        actor_id=uid(9)
        source_publication_id=uid(40)
        country_release_id=uid(101)
        import_repository=InMemoryCatalogImportRepository()
        catalog_repository=InMemoryCatalogRepository()
        (tmp_path / "version.json").write_text(json.dumps({"contractVersion":"1.0.0","applicationVersion":"0.1.0","gitCommit":"2"*40,"buildId":"test","artifactSha256":"3"*64,"builtAt":"2026-01-01T00:00:00Z","schemaVersion":"0007"}),encoding="utf-8")
        application=create_app(
            settings=Settings(environment="dev",version_manifest_path=tmp_path / "version.json"),
            catalog_repository=catalog_repository,
            catalog_import_repository=import_repository,
        )
        headers={"X-YHCPower-Actor-Id":actor_id}
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=application),base_url="http://test") as client:
            applied=await client.post("/api/v1/admin/catalog-import/batches",json=batch(),headers=headers)
            assert applied.status_code==201,applied.text
        existing_country={
            "release":{"contractVersion":"1.0.0","categoryCode":"ADMIN_REGION","objectId":uid(201),"releaseId":country_release_id,"version":1,"scopeType":"GLOBAL","ownerOemId":None,"status":"PUBLISHED","validFrom":"2026-01-01T00:00:00Z","validTo":None,"sourceRefs":[],"createdAt":"2026-01-01T00:00:00Z","createdBy":actor_id,"publishedAt":"2026-01-01T00:00:00Z","publishedBy":actor_id,"schemaVersion":"1.0.0"},
            "data":{"regionCode":"CN","displayName":"中国","level":"COUNTRY","parentRegionReleaseId":None,"active":True},
        }
        await catalog_repository.publish_review_batch({
            "publicationId":source_publication_id,"candidateId":uid(11),"candidateRevision":1,"draftRevision":None,"sourceSha256":"1"*64,"targetCatalogType":"geo-grid","publishedAt":"2026-01-01T00:00:00Z","publishedBy":actor_id,"validationSha256":"a"*64,"resolvedBlockerCodes":[],"candidateSnapshots":[{"candidateId":uid(11),"candidateRevision":1,"draftRevision":None,"sourceSha256":"1"*64,"releaseId":country_release_id,"usedDraft":False}],
        },[existing_country])
        service=ReviewPublicationService(import_repository,catalog_repository)
        dry_run=await service.reconcile_geo_hierarchy(uid(11),source_publication_id,actor_id,apply=False)
        assert dry_run["status"]=="DRY_RUN"
        assert dry_run["releaseCount"]==3
        assert dry_run["sourcePublicationId"]==source_publication_id
        result=await service.reconcile_geo_hierarchy(uid(11),source_publication_id,actor_id,apply=True)
        assert result["publicationScope"]=="HIERARCHY_SEMANTICS_RECONCILIATION"
        assert result["sourcePublicationId"]==source_publication_id
        assert result["releaseCount"]==3
        records=await catalog_repository.list("geo-grid")
        by_code={item["data"]["regionCode"]:item for item in records}
        assert by_code["CN"]["release"]["releaseId"]==country_release_id
        assert by_code["CN_P_44"]["data"]["parentRegionReleaseId"]==country_release_id
        second=await service.reconcile_geo_hierarchy(uid(11),source_publication_id,actor_id,apply=False)
        assert second["status"]=="ALREADY_RECONCILED"
        assert second["releaseCount"]==0
    asyncio.run(scenario())


def test_review_publication_preflight_blocks_only_missing_and_accepts_source_without_saved_draft(tmp_path: Path) -> None:
    async def scenario() -> None:
        headers={"X-YHCPower-Actor-Id":uid(9)}
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app(tmp_path)),base_url="http://test") as client:
            await client.post("/api/v1/admin/catalog-import/batches",json=batch(),headers=headers)
            missing=await client.get(f"/api/v1/admin/catalog-import/candidates/{uid(15)}/publication-preview",headers=headers)
            assert missing.status_code==200
            assert missing.json()["canPublish"] is False
            assert {issue["code"] for issue in missing.json()["issues"]}=={"MISSING_NOT_PUBLISHABLE"}
            published=await publish_geo_from_preview(client,uid(11),headers)
            assert published.status_code==200,published.text
            no_draft=await client.get(f"/api/v1/admin/catalog-import/candidates/{uid(13)}/publication-preview",headers=headers)
            assert no_draft.json()["canPublish"] is True,no_draft.text
            assert not any(issue["code"]=="REVIEW_DRAFT_REQUIRED" for issue in no_draft.json()["issues"])
            verified_no_draft=await client.get(f"/api/v1/admin/catalog-import/candidates/{uid(16)}/publication-preview",headers=headers)
            assert verified_no_draft.status_code==200
            assert verified_no_draft.json()["canPublish"] is True,verified_no_draft.text
    asyncio.run(scenario())


def test_unparseable_source_shape_is_a_visible_technical_block_instead_of_500(tmp_path: Path) -> None:
    async def scenario() -> None:
        headers={"X-YHCPower-Actor-Id":uid(9)}
        payload=batch()
        tou=next(item for item in payload["candidates"] if item["candidateId"]==uid(16))
        tou["rawPayload"]["applicableCities"]=1
        tariff=next(item for item in payload["candidates"] if item["candidateId"]==uid(14))
        tariff["rawPayload"]["rows"]=[{"rowKey":"bad","pricesCnyPerKwh":"not-an-object"}]
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app(tmp_path)),base_url="http://test") as client:
            await client.post("/api/v1/admin/catalog-import/batches",json=payload,headers=headers)
            for candidate_id, path in ((uid(16),"/rawPayload/applicableCities"),(uid(14),"/rawPayload/rows/0/pricesCnyPerKwh")):
                preview=await client.get(f"/api/v1/admin/catalog-import/candidates/{candidate_id}/publication-preview",headers=headers)
                assert preview.status_code==200,preview.text
                assert preview.json()["canPublish"] is False
                assert preview.json()["issues"]==[{"severity":"BLOCK","code":"SOURCE_PAYLOAD_UNPARSABLE","message":"The submitted table structure cannot be parsed for persistence.","fieldPath":path}]
    asyncio.run(scenario())


def test_unparseable_source_values_are_visible_technical_blocks_instead_of_500(tmp_path: Path) -> None:
    async def preview_issue(raw_mutation, expected_path: str) -> None:
        headers={"X-YHCPower-Actor-Id":uid(9)}
        payload=batch()
        candidate_id=raw_mutation(payload)
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app(tmp_path)),base_url="http://test") as client:
            await client.post("/api/v1/admin/catalog-import/batches",json=payload,headers=headers)
            preview=await client.get(f"/api/v1/admin/catalog-import/candidates/{candidate_id}/publication-preview",headers=headers)
            assert preview.status_code==200,preview.text
            assert preview.json()["canPublish"] is False
            assert preview.json()["issues"]==[{"severity":"BLOCK","code":"SOURCE_PAYLOAD_UNPARSABLE","message":"The submitted table structure cannot be parsed for persistence.","fieldPath":expected_path}]

    def bad_rate(payload: dict) -> str:
        tariff=next(item for item in payload["candidates"] if item["candidateId"]==uid(14))
        tariff["rawPayload"]["rows"]=[{"rowKey":"bad-rate","pricesCnyPerKwh":{"flat":"abc"}}]
        return uid(14)

    def bad_period(payload: dict) -> str:
        tariff=next(item for item in payload["candidates"] if item["candidateId"]==uid(14))
        tariff["rawPayload"]["rows"]=[{"rowKey":"bad-period","billingPeriod":"bad","pricesCnyPerKwh":{}}]
        return uid(14)

    def bad_tier(payload: dict) -> str:
        tou=next(item for item in payload["candidates"] if item["candidateId"]==uid(16))
        tou["rawPayload"]["months"][0][0]="UNKNOWN_TIER"
        return uid(16)

    asyncio.run(preview_issue(bad_rate, "/rawPayload/rows/0/pricesCnyPerKwh/flat"))
    asyncio.run(preview_issue(bad_period, "/rawPayload/rows/0/billingPeriod"))
    asyncio.run(preview_issue(bad_tier, "/rawPayload/months/0/0"))


def test_geo_then_tou_publish_is_atomic_idempotent_and_consumer_visible(tmp_path: Path) -> None:
    async def scenario() -> None:
        headers={"X-YHCPower-Actor-Id":uid(9)}
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app(tmp_path)),base_url="http://test") as client:
            await client.post("/api/v1/admin/catalog-import/batches",json=batch(),headers=headers)
            published=await publish_geo_from_preview(client,uid(11),headers)
            assert published.status_code==200,published.text
            await client.put(f"/api/v1/admin/catalog-import/candidates/{uid(13)}/review-draft",json=tou_draft(),headers=headers)
            preview=await client.get(f"/api/v1/admin/catalog-import/candidates/{uid(13)}/publication-preview",headers=headers)
            assert preview.status_code==200 and preview.json()["canPublish"] is True,preview.text
            first=await client.post(f"/api/v1/admin/catalog-import/candidates/{uid(13)}/publish",json={"candidateRevision":1,"draftRevision":1},headers=headers)
            second=await client.post(f"/api/v1/admin/catalog-import/candidates/{uid(13)}/publish",json={"candidateRevision":1,"draftRevision":1},headers=headers)
            assert first.status_code==second.status_code==200
            assert first.json()["publicationId"]==second.json()["publicationId"]
            assert first.json()["releaseIds"]==second.json()["releaseIds"]
            assert first.json()["validationSha256"]==preview.json()["validationSha256"]
            published_preview=await client.get(f"/api/v1/admin/catalog-import/candidates/{uid(13)}/publication-preview",headers=headers)
            assert published_preview.json()["publication"]=={
                "publicationId":first.json()["publicationId"],
                "releaseIds":first.json()["releaseIds"],
                "releaseCount":1,
                "status":"PUBLISHED",
                "publishedAt":first.json()["publishedAt"],
                "publishedBy":first.json()["publishedBy"],
                "resolvedBlockerCodes":[],
            }
            consumer=await client.get("/api/v1/catalog/tou-plans")
            assert consumer.status_code==410 and consumer.json()["code"]=="CONTRACT_VERSION_INCOMPATIBLE"
            exact=(await client.get(f"/api/v1/admin/catalog/tou-plans/{first.json()['releaseIds'][0]}",headers=headers)).json()
            assert exact["release"]["schemaVersion"]=="3.0.0"
            assert exact["data"]["applicableUserTypes"]==["单一制","两部制"]
            filtered=await client.get("/api/v1/catalog/tou-plans",params={"userCategory":"工商业用电"})
            assert filtered.status_code==410 and filtered.json()["code"]=="CONTRACT_VERSION_INCOMPATIBLE"
    asyncio.run(scenario())


def test_tou_publication_requires_admin_confirmed_effective_month_but_allows_empty_periods(tmp_path: Path) -> None:
    async def scenario() -> None:
        headers={"X-YHCPower-Actor-Id":uid(9)}
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app(tmp_path)),base_url="http://test") as client:
            payload=batch()
            next(item for item in payload["candidates"] if item["candidateId"]==uid(16))["rawPayload"].pop("effectiveFrom")
            await client.post("/api/v1/admin/catalog-import/batches",json=payload,headers=headers)
            assert (await publish_geo_from_preview(client,uid(11),headers)).status_code==200
            preview=await client.get(f"/api/v1/admin/catalog-import/candidates/{uid(16)}/publication-preview",headers=headers)
            assert preview.status_code==200,preview.text
            assert preview.json()["canPublish"] is False
            assert "EFFECTIVE_MONTH_REQUIRED" in {issue["code"] for issue in preview.json()["issues"]}

            empty=tou_draft(effective_from="2026-07")
            empty["draftPayload"]["months"]=[[None]*24 for _ in range(12)]
            saved=await client.put(f"/api/v1/admin/catalog-import/candidates/{uid(13)}/review-draft",json=empty,headers=headers)
            assert saved.status_code==200,saved.text
            approved=await client.get(f"/api/v1/admin/catalog-import/candidates/{uid(13)}/publication-preview",headers=headers)
            assert approved.json()["canPublish"] is True,approved.text
            published=await client.post(f"/api/v1/admin/catalog-import/candidates/{uid(13)}/publish",json={"candidateRevision":1,"draftRevision":1},headers=headers)
            assert published.status_code==200,published.text
            record=(await client.get(f"/api/v1/admin/catalog/tou-plans/{published.json()['releaseIds'][0]}",headers=headers)).json()
            assert record["release"]["validFrom"]=="2026-06-30T16:00:00Z"
            assert record["release"]["publishedAt"]!=record["release"]["validFrom"]
            assert record["data"]["periods"]==[]
    asyncio.run(scenario())


def test_tou_publication_keeps_half_hour_periods_in_existing_v2_contract(tmp_path: Path) -> None:
    async def scenario() -> None:
        headers={"X-YHCPower-Actor-Id":uid(9)}
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app(tmp_path)),base_url="http://test") as client:
            await client.post("/api/v1/admin/catalog-import/batches",json=batch(),headers=headers)
            assert (await publish_geo_from_preview(client,uid(11),headers)).status_code==200
            review=tou_draft(effective_from="2026-07")
            review["draftPayload"].pop("months")
            review["draftPayload"]["scheduleRepresentation"]="MINUTE_INTERVALS"
            review["draftPayload"]["periods"]=[
                {"month":7,"dayTypeCode":"ALL_DAYS","startMinute":600,"endMinute":630,"tierCode":"PEAK","order":1},
                {"month":7,"dayTypeCode":"ALL_DAYS","startMinute":630,"endMinute":660,"tierCode":"FLAT","order":2},
            ]
            saved=await client.put(f"/api/v1/admin/catalog-import/candidates/{uid(13)}/review-draft",json=review,headers=headers)
            assert saved.status_code==200,saved.text
            published=await client.post(f"/api/v1/admin/catalog-import/candidates/{uid(13)}/publish",json={"candidateRevision":1,"draftRevision":1},headers=headers)
            assert published.status_code==200,published.text
            record=(await client.get(f"/api/v1/admin/catalog/tou-plans/{published.json()['releaseIds'][0]}",headers=headers)).json()
            assert record["data"]["periods"]==review["draftPayload"]["periods"]
    asyncio.run(scenario())


def test_tou_publication_keeps_parseable_overlaps_as_warning_and_exact_intervals(tmp_path: Path) -> None:
    async def scenario() -> None:
        headers = {"X-YHCPower-Actor-Id": uid(9)}
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app(tmp_path)), base_url="http://test") as client:
            await client.post("/api/v1/admin/catalog-import/batches", json=batch(), headers=headers)
            assert (await publish_geo_from_preview(client, uid(11), headers)).status_code == 200
            review = tou_draft(effective_from="2026-07")
            review["draftPayload"].pop("months")
            review["draftPayload"]["scheduleRepresentation"] = "MINUTE_INTERVALS"
            intervals = [
                {"month": 7, "dayTypeCode": "ALL_DAYS", "startMinute": 480, "endMinute": 600, "tierCode": "PEAK", "order": 1},
                {"month": 7, "dayTypeCode": "ALL_DAYS", "startMinute": 540, "endMinute": 660, "tierCode": "VALLEY", "order": 2},
            ]
            review["draftPayload"]["periods"] = intervals
            saved = await client.put(f"/api/v1/admin/catalog-import/candidates/{uid(13)}/review-draft", json=review, headers=headers)
            assert saved.status_code == 200, saved.text
            preview = await client.get(f"/api/v1/admin/catalog-import/candidates/{uid(13)}/publication-preview", headers=headers)
            assert preview.status_code == 200 and preview.json()["canPublish"] is True
            assert any(issue["code"] == "TOU_PERIOD_OVERLAP" and issue["severity"] == "WARNING" for issue in preview.json()["issues"])
            published = await client.post(f"/api/v1/admin/catalog-import/candidates/{uid(13)}/publish", json={"candidateRevision": 1, "draftRevision": 1}, headers=headers)
            assert published.status_code == 200, published.text
            exact = await client.get(f"/api/v1/catalog/tou-plans/{published.json()['releaseIds'][0]}")
            assert exact.status_code == 200 and exact.json()["record"]["data"]["periods"] == intervals

    asyncio.run(scenario())


def test_tou_publication_does_not_drop_unrepresented_interval_condition(tmp_path: Path) -> None:
    async def scenario() -> None:
        headers={"X-YHCPower-Actor-Id":uid(9)}
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app(tmp_path)),base_url="http://test") as client:
            await client.post("/api/v1/admin/catalog-import/batches",json=batch(),headers=headers)
            assert (await publish_geo_from_preview(client,uid(11),headers)).status_code==200
            review=tou_draft(effective_from="2026-07")
            review["draftPayload"].pop("months")
            review["draftPayload"]["scheduleRepresentation"]="MINUTE_INTERVALS"
            review["draftPayload"]["periods"]=[{"month":7,"dayTypeCode":"ALL_DAYS","startMinute":600,"endMinute":630,"tierCode":"PEAK","order":1,"condition":"HOLIDAY"}]
            saved=await client.put(f"/api/v1/admin/catalog-import/candidates/{uid(13)}/review-draft",json=review,headers=headers)
            assert saved.status_code==200,saved.text
            preview=await client.get(f"/api/v1/admin/catalog-import/candidates/{uid(13)}/publication-preview",headers=headers)
            assert preview.status_code==200,preview.text
            assert "TOU_CONDITION_UNREPRESENTED" in {issue["code"] for issue in preview.json()["issues"]}
    asyncio.run(scenario())


def test_tariff_source_without_draft_publishes_empty_table_and_preserves_explicit_zero(tmp_path: Path) -> None:
    async def scenario() -> None:
        headers={"X-YHCPower-Actor-Id":uid(9)}
        payload=batch()
        tariff=next(item for item in payload["candidates"] if item["candidateId"]==uid(14))
        tariff["rawPayload"]["rows"]=[{
            "rowKey":"44|approved-empty","city":None,"gridZone":None,"billingPeriod":None,
            "userCategory":None,"userType":None,"voltageLevel":None,"billingMode":None,"capacityBand":None,
            "pricesCnyPerKwh":{"sharp":None,"peak":None,"flat":0,"valley":None,"deepValley":None},
            "capacityPriceCnyPerKvaMonth":None,"demandPriceCnyPerKwMonth":None,"componentsCnyPerKwh":{},
            "taxIncluded":None,"priceComponent":None,"dataStatus":None,"sourceLevel":None,"sourceName":None,
            "sourceUrl":None,"publishDate":None,"collectDate":None,
        }]
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app(tmp_path)),base_url="http://test") as client:
            await client.post("/api/v1/admin/catalog-import/batches",json=payload,headers=headers)
            response=await publish_geo_from_preview(client,uid(11),headers)
            assert response.status_code==200,response.text
            preview=await client.get(f"/api/v1/admin/catalog-import/candidates/{uid(14)}/publication-preview",headers=headers)
            assert preview.json()["canPublish"] is True,preview.text
            published=await client.post(f"/api/v1/admin/catalog-import/candidates/{uid(14)}/publish",json={"candidateRevision":1,"draftRevision":None},headers=headers)
            assert published.status_code==200,published.text
            record=(await client.get(f"/api/v1/admin/catalog/proxy-tariffs/{published.json()['releaseIds'][0]}",headers=headers)).json()
            assert record["data"]["taxIncluded"] is True
            assert record["data"]["city"] is None
            assert record["data"]["rates"]==[{"tierCode":"FLAT","energyPrice":0.0}]
    asyncio.run(scenario())


def test_non_missing_empty_tariff_table_is_an_explicit_publishable_record(tmp_path: Path) -> None:
    async def scenario() -> None:
        headers={"X-YHCPower-Actor-Id":uid(9)}
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app(tmp_path)),base_url="http://test") as client:
            await client.post("/api/v1/admin/catalog-import/batches",json=batch(),headers=headers)
            response=await publish_geo_from_preview(client,uid(11),headers)
            assert response.status_code==200,response.text
            preview=await client.get(f"/api/v1/admin/catalog-import/candidates/{uid(14)}/publication-preview",headers=headers)
            assert preview.json()["canPublish"] is True,preview.text
            assert any(issue["code"]=="EMPTY_TARIFF_TABLE_PUBLISHED" and issue["severity"]=="WARNING" for issue in preview.json()["issues"])
            published=await client.post(f"/api/v1/admin/catalog-import/candidates/{uid(14)}/publish",json={"candidateRevision":1,"draftRevision":None},headers=headers)
            assert published.status_code==200,published.text
            record=(await client.get(f"/api/v1/admin/catalog/proxy-tariffs/{published.json()['releaseIds'][0]}",headers=headers)).json()
            assert record["data"]["rates"]==[]
            assert record["data"]["city"] is None
            assert record["data"]["taxIncluded"] is True
            effective=await client.get("/api/v2/catalog/proxy-tariffs/effective",params={"priceAreaObjectId":record["data"]["priceAreaObjectId"],"billingPeriod":"2026-01"})
            assert effective.status_code==200 and effective.json()["status"]=="MISSING",effective.text
            assert effective.json()["record"]["release"]["releaseId"]==record["release"]["releaseId"]
    asyncio.run(scenario())


def test_non_missing_empty_tou_table_is_publishable_without_fabricated_dimensions(tmp_path: Path) -> None:
    async def scenario() -> None:
        headers={"X-YHCPower-Actor-Id":uid(9)}
        payload=batch()
        tou=next(item for item in payload["candidates"] if item["candidateId"]==uid(16))
        tou["rawPayload"]["months"]=[[None]*24 for _ in range(12)]
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app(tmp_path)),base_url="http://test") as client:
            await client.post("/api/v1/admin/catalog-import/batches",json=payload,headers=headers)
            response=await publish_geo_from_preview(client,uid(11),headers)
            assert response.status_code==200,response.text
            preview=await client.get(f"/api/v1/admin/catalog-import/candidates/{uid(16)}/publication-preview",headers=headers)
            assert preview.json()["canPublish"] is True,preview.text
            assert {issue["code"] for issue in preview.json()["issues"]}>={"TOU_PERIOD_NOT_PROVIDED","TOU_APPLICABILITY_UNSPECIFIED"}
            published=await client.post(f"/api/v1/admin/catalog-import/candidates/{uid(16)}/publish",json={"candidateRevision":1,"draftRevision":None},headers=headers)
            assert published.status_code==200,published.text
            record=(await client.get(f"/api/v1/admin/catalog/tou-plans/{published.json()['releaseIds'][0]}",headers=headers)).json()
            assert record["data"]["periods"]==[]
            assert record["data"]["applicableCities"]==[]
            assert record["data"]["applicableUserCategories"]==[]
            assert record["data"]["applicableUserTypes"]==[]
    asyncio.run(scenario())


def test_tariff_preflight_requires_city_and_billing_period_compatible_tou(tmp_path: Path) -> None:
    async def scenario() -> None:
        headers={"X-YHCPower-Actor-Id":uid(9)}
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app(tmp_path)),base_url="http://test") as client:
            await client.post("/api/v1/admin/catalog-import/batches",json=batch(),headers=headers)
            response=await publish_geo_from_preview(client,uid(11),headers)
            assert response.status_code==200,response.text
            await client.put(
                f"/api/v1/admin/catalog-import/candidates/{uid(13)}/review-draft",
                json=tou_draft(cities=["广州市"],effective_from="2026-01",effective_to="2026-01-31T23:59:59Z"),
                headers=headers,
            )
            published=await client.post(f"/api/v1/admin/catalog-import/candidates/{uid(13)}/publish",json={"candidateRevision":1,"draftRevision":1},headers=headers)
            assert published.status_code==200,published.text
            rows=[
                {"rowKey":"44|深圳|2026-01","city":"深圳市","gridZone":"PROVINCE_44","billingPeriod":"2026-01","userCategory":"工商业用电","userType":"两部制","voltageLevel":"1-10千伏","billingMode":"CAPACITY_OR_DEMAND","capacityBand":"ALL","pricesCnyPerKwh":{"sharp":None,"peak":None,"flat":"0.6","valley":None,"deepValley":None},"capacityPriceCnyPerKvaMonth":"32","demandPriceCnyPerKwMonth":"51","componentsCnyPerKwh":{"proxyPurchase":"0.4"},"taxIncluded":True,"priceComponent":None,"dataStatus":"parsed","sourceLevel":"official","sourceName":"source","sourceUrl":None,"publishDate":None,"collectDate":None},
                {"rowKey":"44|广州|2026-02","city":"广州市","gridZone":"PROVINCE_44","billingPeriod":"2026-02","userCategory":"工商业用电","userType":"两部制","voltageLevel":"1-10千伏","billingMode":"CAPACITY_OR_DEMAND","capacityBand":"ALL","pricesCnyPerKwh":{"sharp":None,"peak":None,"flat":"0.6","valley":None,"deepValley":None},"capacityPriceCnyPerKvaMonth":"32","demandPriceCnyPerKwMonth":"51","componentsCnyPerKwh":{"proxyPurchase":"0.4"},"taxIncluded":True,"priceComponent":None,"dataStatus":"parsed","sourceLevel":"official","sourceName":"source","sourceUrl":None,"publishDate":None,"collectDate":None},
            ]
            draft={"baseCandidateRevision":1,"expectedDraftRevision":0,"reviewNote":"人工确认","draftPayload":{"catalogType":"proxy-tariffs","provinceCode":"44","gridAreaCode":None,"effectiveFrom":"2026-01-01","effectiveTo":"2026-02-28T23:59:59Z","rows":rows}}
            await client.put(f"/api/v1/admin/catalog-import/candidates/{uid(14)}/review-draft",json=draft,headers=headers)
            preview=await client.get(f"/api/v1/admin/catalog-import/candidates/{uid(14)}/publication-preview",headers=headers)
            assert preview.status_code==200,preview.text
            assert preview.json()["canPublish"] is True
            codes={issue["code"] for issue in preview.json()["issues"]}
            assert "TOU_CITY_NOT_APPLICABLE" in codes
            assert "TOU_NOT_EFFECTIVE_FOR_BILLING_PERIOD" in codes
            assert all(issue["severity"]=="WARNING" for issue in preview.json()["issues"])
    asyncio.run(scenario())


def test_tariff_preflight_defaults_unknown_tax_but_still_requires_region(tmp_path: Path) -> None:
    async def scenario() -> None:
        headers={"X-YHCPower-Actor-Id":uid(9)}
        application=app(tmp_path)
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=application),base_url="http://test") as client:
            await client.post("/api/v1/admin/catalog-import/batches",json=batch(),headers=headers)
            draft={"baseCandidateRevision":1,"expectedDraftRevision":0,"reviewNote":None,"draftPayload":{"catalogType":"proxy-tariffs","provinceCode":"44","gridAreaCode":None,"effectiveFrom":None,"effectiveTo":None,"rows":[{"rowKey":"44|2026-01","city":"全省","gridZone":"PROVINCE_44","billingPeriod":"2026-01","userCategory":"工商业用电","userType":"两部制","voltageLevel":"1-10千伏","billingMode":"CAPACITY_OR_DEMAND","capacityBand":"ALL","pricesCnyPerKwh":{"sharp":None,"peak":None,"flat":"0.6","valley":None,"deepValley":None},"capacityPriceCnyPerKvaMonth":"32","demandPriceCnyPerKwMonth":"51","componentsCnyPerKwh":{"proxyPurchase":"0.4"},"taxIncluded":None,"priceComponent":None,"dataStatus":"parsed","sourceLevel":"official","sourceName":"source","sourceUrl":None,"publishDate":None,"collectDate":None}]}}
            await client.put(f"/api/v1/admin/catalog-import/candidates/{uid(14)}/review-draft",json=draft,headers=headers)
            preview=await client.get(f"/api/v1/admin/catalog-import/candidates/{uid(14)}/publication-preview",headers=headers)
            assert preview.json()["canPublish"] is False
            assert not any(issue["code"]=="TAX_INCLUDED_REQUIRED" for issue in preview.json()["issues"])
            assert any(issue["code"]=="REGION_RELEASE_NOT_PUBLISHED" for issue in preview.json()["issues"])
            assert (await client.get("/api/v1/catalog/proxy-tariffs")).status_code==410
    asyncio.run(scenario())


def test_partial_tariff_defaults_tax_and_accepts_source_blockers_with_audit(tmp_path: Path) -> None:
    async def scenario() -> None:
        headers={"X-YHCPower-Actor-Id":uid(9)}
        payload=batch()
        tariff=next(item for item in payload["candidates"] if item["candidateId"]==uid(14))
        tariff["blockerCodes"]=["INDEPENDENT_POLICY_REVIEW_REQUIRED","TARGET_CONTRACT_DIMENSIONS_INCOMPLETE","TAX_INCLUDED_UNKNOWN","MULTIPLE_PRICE_SETS"]
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app(tmp_path)),base_url="http://test") as client:
            await client.post("/api/v1/admin/catalog-import/batches",json=payload,headers=headers)
            response=await publish_geo_from_preview(client,uid(11),headers)
            assert response.status_code==200,response.text
            partial_row={
                "rowKey":"44|partial|2026-01","city":None,"gridZone":None,"billingPeriod":None,
                "userCategory":None,"userType":None,"voltageLevel":None,"billingMode":None,"capacityBand":None,
                "pricesCnyPerKwh":{"sharp":None,"peak":None,"flat":None,"valley":None,"deepValley":None},
                "capacityPriceCnyPerKvaMonth":None,"demandPriceCnyPerKwMonth":None,"componentsCnyPerKwh":{},
                "taxIncluded":None,"priceComponent":None,"dataStatus":None,"sourceLevel":None,"sourceName":None,
                "sourceUrl":None,"publishDate":None,"collectDate":None,
            }
            draft={"baseCandidateRevision":1,"expectedDraftRevision":0,"reviewNote":"人工接受部分字段","draftPayload":{"catalogType":"proxy-tariffs","provinceCode":"44","gridAreaCode":None,"effectiveFrom":None,"effectiveTo":None,"rows":[partial_row]}}
            saved=await client.put(f"/api/v1/admin/catalog-import/candidates/{uid(14)}/review-draft",json=draft,headers=headers)
            assert saved.status_code==200,saved.text
            assert saved.json()["draft"]["draftPayload"]["rows"][0]["taxIncluded"] is True
            preview=await client.get(f"/api/v1/admin/catalog-import/candidates/{uid(14)}/publication-preview",headers=headers)
            assert preview.status_code==200,preview.text
            assert preview.json()["canPublish"] is True,preview.text
            assert set(preview.json()["resolvedBlockerCodes"])==set(tariff["blockerCodes"])
            assert all(issue["severity"]!="BLOCK" for issue in preview.json()["issues"])
            published=await client.post(f"/api/v1/admin/catalog-import/candidates/{uid(14)}/publish",json={"candidateRevision":1,"draftRevision":1},headers=headers)
            assert published.status_code==200,published.text
            assert set(published.json()["resolvedBlockerCodes"])==set(tariff["blockerCodes"])
            assert (await client.get("/api/v1/catalog/proxy-tariffs")).status_code==410
            record=(await client.get(f"/api/v1/admin/catalog/proxy-tariffs/{published.json()['releaseIds'][0]}",headers=headers)).json()
            assert record["data"]["taxIncluded"] is True
            assert record["data"]["city"] is None
            assert record["data"]["touPlanReleaseId"] is None
            assert record["data"]["rates"]==[]
            codes={issue["code"] for issue in preview.json()["issues"]}
            assert {"TOU_RELEASE_NOT_LINKED","TARIFF_DIMENSION_UNSPECIFIED","TARIFF_RATE_NOT_PROVIDED"}.issubset(codes)
    asyncio.run(scenario())


def test_source_payload_cannot_supply_a_missing_immutable_province_binding(tmp_path: Path) -> None:
    async def scenario() -> None:
        headers={"X-YHCPower-Actor-Id":uid(9)}
        request_batch=batch()
        tou=next(item for item in request_batch["candidates"] if item["candidateId"]==uid(13))
        tou["provinceCode"]=None
        assert tou["rawPayload"]["provinceCode"]=="44"
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app(tmp_path)),base_url="http://test") as client:
            assert (await client.post("/api/v1/admin/catalog-import/batches",json=request_batch,headers=headers)).status_code==201
            preview=await client.get(f"/api/v1/admin/catalog-import/candidates/{uid(13)}/publication-preview",headers=headers)
            assert preview.status_code==200
            assert preview.json()["canPublish"] is False
            assert {issue["code"] for issue in preview.json()["issues"]}=={"CANDIDATE_PROVINCE_NOT_BOUND"}

    asyncio.run(scenario())


def test_new_tou_import_uses_published_province_price_area_not_legacy_region_identity(tmp_path: Path) -> None:
    async def scenario() -> None:
        headers = {"X-YHCPower-Actor-Id": uid(9)}
        catalog_repository = InMemoryCatalogRepository(country_time_zones={"CN": "Asia/Shanghai"})
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app(tmp_path, catalog_repository)), base_url="http://test") as client:
            assert (await client.post("/api/v1/admin/catalog-import/batches", json=batch(), headers=headers)).status_code == 201
            assert (await publish_geo_from_preview(client, uid(11), headers)).status_code == 200
            baseline = (await client.get("/api/v2/admin/catalog/geo-grid/province-price-area-baseline/preview", headers=headers)).json()
            assert baseline["publishedCount"] == 1
            catalog_repository._price_area_countries[baseline["items"][0]["priceAreaObjectId"]] = "CN"
            preview = await client.get(f"/api/v1/admin/catalog-import/candidates/{uid(13)}/publication-preview", headers=headers)
            assert preview.status_code == 200 and preview.json()["canPublish"], preview.text
            published = await client.post(f"/api/v1/admin/catalog-import/candidates/{uid(13)}/publish", json={"candidateRevision": 1, "draftRevision": None}, headers=headers)
            assert published.status_code == 200, published.text
            exact = (await client.get(f"/api/v1/admin/catalog/tou-plans/{published.json()['releaseIds'][0]}", headers=headers)).json()
            assert exact["release"]["schemaVersion"] == "3.0.0"
            assert exact["data"]["priceAreaObjectId"] == baseline["items"][0]["priceAreaObjectId"]
            assert "regionReleaseId" not in exact["data"]
            assert (await client.get("/api/v1/catalog/tou-plans")).status_code == 410
            effective = await client.get("/api/v2/catalog/tou-plans/effective", params={"priceAreaObjectId": exact["data"]["priceAreaObjectId"], "simulationMonth": "2026-01", "countryCode": "CN"})
            assert effective.status_code == 200 and effective.json()["status"] == "RESOLVED", effective.text
    asyncio.run(scenario())


def test_new_proxy_import_preserves_zero_and_null_on_province_price_area(tmp_path: Path) -> None:
    async def scenario() -> None:
        headers = {"X-YHCPower-Actor-Id": uid(9)}
        payload = batch()
        tariff = next(item for item in payload["candidates"] if item["candidateId"] == uid(14))
        tariff["rawPayload"]["rows"] = [{"rowKey": "44|2026-01", "gridZone": "PROVINCE_44", "billingPeriod": "2026-01", "pricesCnyPerKwh": {"flat": 0}}]
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app(tmp_path)), base_url="http://test") as client:
            assert (await client.post("/api/v1/admin/catalog-import/batches", json=payload, headers=headers)).status_code == 201
            assert (await publish_geo_from_preview(client, uid(11), headers)).status_code == 200
            baseline = (await client.get("/api/v2/admin/catalog/geo-grid/province-price-area-baseline/preview", headers=headers)).json()
            assert baseline["publishedCount"] == 1
            preview = await client.get(f"/api/v1/admin/catalog-import/candidates/{uid(14)}/publication-preview", headers=headers)
            assert preview.status_code == 200 and preview.json()["canPublish"], preview.text
            published = await client.post(f"/api/v1/admin/catalog-import/candidates/{uid(14)}/publish", json={"candidateRevision": 1, "draftRevision": None}, headers=headers)
            assert published.status_code == 200, published.text
            exact = (await client.get(f"/api/v1/admin/catalog/proxy-tariffs/{published.json()['releaseIds'][0]}", headers=headers)).json()
            assert exact["release"]["schemaVersion"] == "3.0.0"
            assert exact["data"]["priceAreaObjectId"] == baseline["items"][0]["priceAreaObjectId"]
            assert exact["data"]["rates"] == [{"tierCode": "FLAT", "energyPrice": 0.0}]
            assert exact["data"]["capacityPriceCnyPerKvaMonth"] is None
            assert (await client.get("/api/v1/catalog/proxy-tariffs")).status_code == 410
            effective = await client.get("/api/v2/catalog/proxy-tariffs/effective", params={"priceAreaObjectId": exact["data"]["priceAreaObjectId"], "billingPeriod": "2026-01"})
            assert effective.status_code == 200 and effective.json()["status"] == "RESOLVED", effective.text
            assert effective.json()["record"]["data"]["rates"] == [{"tierCode": "FLAT", "energyPrice": 0.0}]
    asyncio.run(scenario())
