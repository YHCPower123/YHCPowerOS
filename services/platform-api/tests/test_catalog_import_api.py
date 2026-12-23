from __future__ import annotations

import asyncio
import json
from pathlib import Path

import httpx

from yhcpower_platform.catalog_import.repository import InMemoryCatalogImportRepository
from yhcpower_platform.catalog_runtime.repository import InMemoryCatalogRepository
from yhcpower_platform.main import create_app
from yhcpower_platform.settings import Settings


def uid(value: int) -> str:
    return f"00000000-0000-4000-8000-{value:012d}"


def payload() -> dict[str, object]:
    return {
        "batchId": uid(1),
        "sourceManifestSha256": "b" * 64,
        "importerVersion": "m2.5-03-v1",
        "summary": {"candidateCount": 1},
        "candidates": [
            {
                "candidateId": uid(2), "targetCatalogType": "proxy-tariffs", "targetCategoryCode": "PROXY_TARIFF",
                "sourceAssetId": "national-release", "sourceLocator": "file:///source", "sourceVersion": "v1", "sourceSha256": "a" * 64,
                "sourceRecordKey": "TARIFF:44:ALL", "provinceCode": "44", "gridAreaCode": "PROVINCE_44",
                "classification": "PENDING_REVIEW", "rawPayload": {"provinceCode": "44", "gridZone": "PROVINCE_44", "rows": [{"taxIncluded": None, "zero": 0, "empty": ""}], "regionalSupplement": {"gridAreaCodes": ["hebei-jibei"]}}, "mappedPayload": None,
                "conflictGroup": "province-44", "blockerCodes": ["TAX_INCLUDED_UNKNOWN"],
                "issues": [{"severity": "BLOCK", "code": "TAX_INCLUDED_UNKNOWN", "message": "tax basis is absent", "fieldPath": "/rawPayload/rows"}],
            }
        ],
    }


def regional_payload() -> dict[str, object]:
    def item(index: int, catalog_type: str, category: str, key: str, province: str | None, raw: dict[str, object]) -> dict[str, object]:
        return {
            "candidateId": uid(100 + index), "targetCatalogType": catalog_type, "targetCategoryCode": category,
            "sourceAssetId": "national", "sourceLocator": "file:///national", "sourceVersion": "v1", "sourceSha256": "d" * 64,
            "sourceRecordKey": key, "provinceCode": province, "gridAreaCode": None,
            "classification": "VERIFIED_PUBLISHABLE" if catalog_type == "geo-grid" else "PENDING_REVIEW",
            "rawPayload": raw, "mappedPayload": raw if catalog_type == "geo-grid" else None, "conflictGroup": None,
            "blockerCodes": [] if catalog_type == "geo-grid" else ["REVIEW_REQUIRED"],
            "issues": [] if catalog_type == "geo-grid" else [{"severity": "BLOCK", "code": "REVIEW_REQUIRED", "message": "review", "fieldPath": "/rawPayload"}],
        }

    return {
        "batchId": uid(100), "sourceManifestSha256": "e" * 64, "importerVersion": "scope-v1", "summary": {},
        "candidates": [
            item(1, "geo-grid", "ADMIN_REGION", "CN", None, {"regionCode": "CN", "displayName": "中国", "level": "COUNTRY", "parentRegionCode": None, "provinceCode": None}),
            item(2, "geo-grid", "ADMIN_REGION", "44", "44", {"regionCode": "44", "displayName": "广东省", "level": "PROVINCE", "parentRegionCode": "CN", "provinceCode": "44"}),
            item(3, "geo-grid", "ADMIN_REGION", "4403", "44", {"regionCode": "4403", "displayName": "深圳市", "level": "CITY", "parentRegionCode": "44", "provinceCode": "44"}),
            item(4, "geo-grid", "ADMIN_REGION", "440305", "44", {"regionCode": "440305", "displayName": "南山区", "level": "DISTRICT", "parentRegionCode": "4403", "provinceCode": "44"}),
            item(5, "geo-grid", "ADMIN_REGION", "13", "13", {"regionCode": "13", "displayName": "河北省", "level": "PROVINCE", "parentRegionCode": "CN", "provinceCode": "13"}),
            item(6, "tou-plans", "TOU_PLAN", "TOU:44:ALL", "44", {"provinceCode": "44", "provinceName": "广东省", "scheduleRepresentation": "MONTH_HOUR_12X24", "applicableCities": ["ALL"], "months": [["flat"] * 24] * 12}),
            item(7, "tou-plans", "TOU_PLAN", "TOU:13:ALL", "13", {"provinceCode": "13", "provinceName": "河北省", "scheduleRepresentation": "MINUTE_INTERVALS", "applicableCities": ["ALL"], "periods": []}),
            item(8, "proxy-tariffs", "PROXY_TARIFF", "TARIFF:44:ALL", "44", {"provinceCode": "44", "rows": [{"city": "深圳市", "gridZone": "PROVINCE_44", "billingPeriod": "2026-01"}, {"city": "广州市", "gridZone": "PEARL_44", "billingPeriod": "2026-01"}]}),
        ],
    }


def app(tmp_path: Path, catalog_repository: InMemoryCatalogRepository | None = None):
    manifest = tmp_path / "version.json"
    manifest.write_text(json.dumps({"contractVersion":"1.0.0","applicationVersion":"0.1.0","gitCommit":"2"*40,"buildId":"test","artifactSha256":"3"*64,"builtAt":"2026-01-01T00:00:00Z","schemaVersion":"0005"}), encoding="utf-8")
    return create_app(
        settings=Settings(environment="dev", version_manifest_path=manifest),
        catalog_repository=catalog_repository or InMemoryCatalogRepository(),
        catalog_import_repository=InMemoryCatalogImportRepository(),
    )


def test_admin_import_api_requires_actor_and_exposes_filters_and_detail(tmp_path: Path) -> None:
    async def scenario() -> None:
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app(tmp_path)), base_url="http://test") as client:
            assert (await client.post("/api/v1/admin/catalog-import/batches", json=payload())).status_code == 422
            applied = await client.post("/api/v1/admin/catalog-import/batches", json=payload(), headers={"X-YHCPower-Actor-Id": uid(9)})
            assert applied.status_code == 201, applied.text
            listed = await client.get("/api/v1/admin/catalog-import/candidates?targetCatalogType=proxy-tariffs&classification=PENDING_REVIEW&provinceCode=44", headers={"X-YHCPower-Actor-Id": uid(9)})
            assert len(listed.json()["items"]) == 1
            listed_body = listed.json()
            assert listed_body["summary"]["candidateCount"] == 1
            assert listed_body["listGeneration"].startswith("proxy-tariffs:")
            assert not {"rawPayload", "mappedPayload", "projectedPayload", "issues"} & listed_body["items"][0].keys()
            assert len(listed.content) < 100 * 1024
            blocked = await client.get("/api/v1/admin/catalog-import/candidates?issueSeverity=BLOCK", headers={"X-YHCPower-Actor-Id": uid(9)})
            assert len(blocked.json()["items"]) == 1
            warnings = await client.get("/api/v1/admin/catalog-import/candidates?issueSeverity=WARNING", headers={"X-YHCPower-Actor-Id": uid(9)})
            assert warnings.json()["items"] == []
            regional = await client.get("/api/v1/admin/catalog-import/candidates?gridAreaCode=hebei-jibei", headers={"X-YHCPower-Actor-Id": uid(9)})
            assert len(regional.json()["items"]) == 1
            detail = await client.get(f"/api/v1/admin/catalog-import/candidates/{uid(2)}", headers={"X-YHCPower-Actor-Id": uid(9)})
            assert detail.json()["rawPayload"]["rows"][0]["taxIncluded"] is None
            summary = await client.get("/api/v1/admin/catalog-import/summary", headers={"X-YHCPower-Actor-Id": uid(9)})
            assert summary.json()["classificationCounts"]["PENDING_REVIEW"] == 1
            assert summary.json()["provinceCodeCounts"] == {"44": 1}
    asyncio.run(scenario())


def test_admin_import_ui_snapshot_supports_etag_without_static_ui_domains(tmp_path: Path) -> None:
    async def scenario() -> None:
        headers = {"X-YHCPower-Actor-Id": uid(9)}
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app(tmp_path)), base_url="http://test") as client:
            applied = await client.post("/api/v1/admin/catalog-import/batches", json=regional_payload(), headers=headers)
            assert applied.status_code == 201, applied.text
            first = await client.get("/api/v1/admin/catalog-import/ui-snapshot?catalogType=tou-plans", headers=headers)
            assert first.status_code == 200, first.text
            assert first.headers["cache-control"] == "private, no-cache"
            assert first.headers["x-yhcpower-snapshot-cache"] == "stored"
            assert int(first.headers["x-yhcpower-snapshot-bytes"]) > 0
            assert int(first.headers["x-yhcpower-snapshot-total-bytes"]) >= int(first.headers["x-yhcpower-snapshot-bytes"])
            assert first.headers["x-yhcpower-snapshot-bypass-count"] == "0"
            assert "content-encoding" not in first.headers
            body = first.json()
            assert body["catalogType"] == "tou-plans"
            assert body["generation"] >= 2
            assert body["sourceUpdatedAt"].endswith("Z")
            assert {item["displayName"] for item in body["provinces"]} == {"广东省", "河北省"}
            assert body["summary"]["candidateCount"] == 2
            assert body["summary"]["classificationCounts"]["PENDING_REVIEW"] == 2
            assert not {"years", "months", "generatedAt"} & body.keys()
            etag = first.headers["etag"]
            not_modified = await client.get(
                "/api/v1/admin/catalog-import/ui-snapshot?catalogType=tou-plans",
                headers={**headers, "If-None-Match": etag},
            )
            assert not_modified.status_code == 304
            assert not_modified.content == b""
            assert not_modified.headers["etag"] == etag

    asyncio.run(scenario())


def test_ui_snapshot_lists_all_published_price_areas_by_administrative_binding_not_candidate_page(tmp_path: Path) -> None:
    async def scenario() -> None:
        catalog = InMemoryCatalogRepository()
        async def save(category: str, number: int, data: dict[str, object], status: str = "PUBLISHED", scope: str = "GLOBAL") -> None:
            await catalog.save("geo-grid", {"release": {"categoryCode": category, "objectId": uid(number), "releaseId": uid(number + 1000), "version": 1, "status": status, "scopeType": scope, "ownerOemId": uid(777) if scope == "OEM" else None, "schemaVersion": "2.0.0" if category == "REGION_PRICE_AREA_BINDING" else "1.0.0"}, "data": data})
        await save("ADMIN_REGION", 13, {"regionCode": "CN_P_13", "displayName": "河北省", "level": "PROVINCE"})
        await save("ADMIN_REGION", 1302, {"regionCode": "CN_C_1302", "displayName": "唐山市", "level": "CITY"})
        await save("ADMIN_REGION", 1301, {"regionCode": "CN_C_1301", "displayName": "石家庄市", "level": "CITY"})
        await save("ADMIN_REGION", 15, {"regionCode": "CN_P_15", "displayName": "内蒙古自治区", "level": "PROVINCE"})
        await save("ADMIN_REGION", 1501, {"regionCode": "CN_C_1501", "displayName": "呼和浩特市", "level": "CITY"})
        await save("PRICE_AREA", 13001, {"priceAreaCode": "PA_PROVINCE_13", "displayName": "河北南网"})
        await save("PRICE_AREA", 13002, {"priceAreaCode": "PA_JIBEI", "displayName": "冀北电网"})
        await save("PRICE_AREA", 15001, {"priceAreaCode": "PA_MENGDONG", "displayName": "蒙东电网"})
        await save("REGION_PRICE_AREA_BINDING", 13011, {"regionObjectId": uid(13), "priceAreaObjectId": uid(13001), "coverageType": "PROVINCE_DEFAULT", "isDefault": True})
        await save("REGION_PRICE_AREA_BINDING", 13012, {"regionObjectId": uid(1302), "priceAreaObjectId": uid(13002), "coverageType": "COMBINATION", "isDefault": False})
        await save("REGION_PRICE_AREA_BINDING", 15011, {"regionObjectId": uid(15), "priceAreaObjectId": uid(15001), "coverageType": "PROVINCE_DEFAULT", "isDefault": True})
        await save("PRICE_AREA", 15002, {"priceAreaCode": "OEM_ONLY", "displayName": "OEM 专属区域"}, scope="OEM")
        await save("REGION_PRICE_AREA_BINDING", 15012, {"regionObjectId": uid(15), "priceAreaObjectId": uid(15002), "coverageType": "COMBINATION", "isDefault": True}, scope="OEM")
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app(tmp_path, catalog)), base_url="http://test") as client:
            response = await client.get("/api/v1/admin/catalog-import/ui-snapshot?catalogType=tou-plans", headers={"X-YHCPower-Actor-Id": uid(9)})
            assert response.status_code == 200, response.text
            areas = response.json()["priceAreas"]
            assert {(item["provinceCode"], item["objectId"], item["displayName"]) for item in areas} == {("13", uid(13001), "河北南网"), ("13", uid(13002), "冀北电网"), ("15", uid(15001), "蒙东电网")}
            assert next(item for item in areas if item["objectId"] == uid(13002))["cityNames"] == ["唐山市"]
            assert next(item for item in areas if item["objectId"] == uid(13001))["cityNames"] == ["石家庄市"]
            assert next(item for item in areas if item["objectId"] == uid(15001))["cityNames"] == ["呼和浩特市"]
    asyncio.run(scenario())


def test_candidate_view_pages_tou_month_and_preserves_empty_tariff_values(tmp_path: Path) -> None:
    async def scenario() -> None:
        headers = {"X-YHCPower-Actor-Id": uid(9)}
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app(tmp_path)), base_url="http://test") as client:
            applied = await client.post("/api/v1/admin/catalog-import/batches", json=regional_payload(), headers=headers)
            assert applied.status_code == 201, applied.text

            tou = await client.get(
                f"/api/v1/admin/catalog-import/candidates/{uid(106)}/view?month=1&pageSize=500",
                headers=headers,
            )
            assert tou.status_code == 200, tou.text
            tou_body = tou.json()
            assert tou_body["candidateId"] == uid(106)
            assert tou_body["catalogType"] == "tou-plans"
            assert tou_body["total"] == 1
            assert tou_body["items"] == [{"month": 1, "hourTiers": ["flat"] * 24}]
            assert tou_body["detailRevision"].startswith("1:0:")
            assert len(tou.content) < 2 * 1024 * 1024

            changed = await client.get(
                f"/api/v1/admin/catalog-import/candidates/{uid(106)}/view?month=1&expectedDetailRevision=stale",
                headers=headers,
            )
            assert changed.status_code == 409
            assert changed.json()["code"] == "CATALOG_DETAIL_REFRESH_REQUIRED"

            tariff = await client.get(
                f"/api/v1/admin/catalog-import/candidates/{uid(108)}/view?grid=PEARL_44&pageSize=1",
                headers=headers,
            )
            assert tariff.status_code == 200, tariff.text
            assert tariff.json()["total"] == 1
            assert tariff.json()["items"] == [{"city": "广州市", "gridZone": "PEARL_44", "billingPeriod": "2026-01"}]

        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app(tmp_path)), base_url="http://test") as client:
            applied = await client.post("/api/v1/admin/catalog-import/batches", json=payload(), headers=headers)
            assert applied.status_code == 201, applied.text
            tariff = await client.get(
                f"/api/v1/admin/catalog-import/candidates/{uid(2)}/view?pageSize=10",
                headers=headers,
            )
            assert tariff.status_code == 200, tariff.text
            assert tariff.json()["items"] == [{"taxIncluded": None, "zero": 0, "empty": ""}]

    asyncio.run(scenario())


def test_candidate_view_rejects_page_size_above_500(tmp_path: Path) -> None:
    async def scenario() -> None:
        headers = {"X-YHCPower-Actor-Id": uid(9)}
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app(tmp_path)), base_url="http://test") as client:
            response = await client.get(
                f"/api/v1/admin/catalog-import/candidates/{uid(2)}/view?pageSize=501",
                headers=headers,
            )
            assert response.status_code == 422

    asyncio.run(scenario())


def test_admin_import_api_exposes_user_confirmed_region_group_city_members(tmp_path: Path) -> None:
    async def scenario() -> None:
        headers = {"X-YHCPower-Actor-Id": uid(9)}
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app(tmp_path)), base_url="http://test") as client:
            response = await client.get("/api/v1/admin/catalog-import/region-groups?provinceCode=44", headers=headers)
            assert response.status_code == 200, response.text
            groups = {item["displayName"]: item for item in response.json()["items"]}
            assert groups["珠三角五市"]["cityNames"] == ["广州市", "珠海市", "佛山市", "中山市", "东莞市"]
            assert groups["东西两翼地区"]["provinceRegionCode"] == "CN_P_44"
            assert "粤北山区" in groups["粤北地区"]["aliases"]
            assert groups["粤北地区"]["mappingStatus"] == "USER_CONFIRMED_REVIEW_ASSOCIATION"

            nationwide = await client.get("/api/v1/admin/catalog-import/region-groups", headers=headers)
            all_groups = {item["displayName"]: item for item in nationwide.json()["items"]}
            assert len(all_groups) == 7
            assert all_groups["冀北地区"]["cityNames"] == ["唐山市", "秦皇岛市", "张家口市", "承德市", "廊坊市"]
            assert all_groups["河北南部"]["cityNames"] == ["石家庄市", "邯郸市", "邢台市", "保定市", "沧州市", "衡水市"]
            assert set(all_groups["蒙东地区"]["cityNames"]).isdisjoint(all_groups["蒙西地区"]["cityNames"])

    asyncio.run(scenario())


def test_staging_candidates_never_leak_into_consumer_catalog_api(tmp_path: Path) -> None:
    async def scenario() -> None:
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app(tmp_path)), base_url="http://test") as client:
            await client.post("/api/v1/admin/catalog-import/batches", json=payload(), headers={"X-YHCPower-Actor-Id": uid(9)})
            consumer = await client.get("/api/v1/catalog/proxy-tariffs")
            assert consumer.status_code == 410
            assert consumer.json()["code"] == "CONTRACT_VERSION_INCOMPATIBLE"
    asyncio.run(scenario())


def test_admin_import_api_exposes_region_cascade_paging_and_explicit_scope_relation(tmp_path: Path) -> None:
    async def scenario() -> None:
        headers = {"X-YHCPower-Actor-Id": uid(9)}
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app(tmp_path)), base_url="http://test") as client:
            applied = await client.post("/api/v1/admin/catalog-import/batches", json=regional_payload(), headers=headers)
            assert applied.status_code == 201, applied.text

            provinces = await client.get("/api/v1/admin/catalog-import/regions?parentRegionCode=CN", headers=headers)
            assert provinces.status_code == 200
            assert [item["displayName"] for item in provinces.json()["items"]] == ["河北省", "广东省"]
            assert provinces.json()["items"][1]["hasChildren"] is True

            scoped = await client.get("/api/v1/admin/catalog-import/candidates?targetCatalogType=tou-plans&viewRegionCode=440305&page=1&pageSize=25", headers=headers)
            assert scoped.status_code == 200, scoped.text
            body = scoped.json()
            assert body["total"] == 1
            assert body["selectedRegion"]["regionCode"] == "440305"
            assert body["selectedRegion"]["path"] == ["中国", "广东省", "深圳市", "南山区"]
            assert body["items"][0]["regionCode"] == "TOU:44:ALL"
            assert "省级" in body["items"][0]["scopeLabel"]
            assert not {"rawPayload", "mappedPayload", "projectedPayload", "issues"} & body["items"][0].keys()

            tariff = await client.get("/api/v1/admin/catalog-import/candidates?targetCatalogType=proxy-tariffs&viewRegionCode=4403", headers=headers)
            assert tariff.status_code == 200
            assert tariff.json()["items"][0]["regionCode"] == "TARIFF:44:ALL"
            assert "projectedPayload" not in tariff.json()["items"][0]

            unresolved = await client.get("/api/v1/admin/catalog-import/candidates?targetCatalogType=proxy-tariffs&viewRegionCode=440305", headers=headers)
            assert unresolved.json()["items"][0]["provinceCode"] == "44"

            invalid = await client.get("/api/v1/admin/catalog-import/candidates?targetCatalogType=tou-plans&viewRegionCode=999999", headers=headers)
            assert invalid.status_code == 404

            summary = await client.get("/api/v1/admin/catalog-import/summary?targetCatalogType=tou-plans&viewRegionCode=4403", headers=headers)
            assert summary.status_code == 200
            assert summary.json()["candidateCount"] == 1
            assert summary.json()["provinceCodeCounts"] == {"44": 1}
    asyncio.run(scenario())


def test_admin_import_api_preserves_explicit_empty_region_name_across_snapshot_list_and_cascade(tmp_path: Path) -> None:
    async def scenario() -> None:
        headers = {"X-YHCPower-Actor-Id": uid(9)}
        batch = regional_payload()
        batch["candidates"][1]["rawPayload"]["displayName"] = ""
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app(tmp_path)), base_url="http://test") as client:
            applied = await client.post("/api/v1/admin/catalog-import/batches", json=batch, headers=headers)
            assert applied.status_code == 201, applied.text
            regions = await client.get("/api/v1/admin/catalog-import/regions?parentRegionCode=CN", headers=headers)
            assert next(item for item in regions.json()["items"] if item["regionCode"] == "44")["displayName"] == ""
            page = await client.get("/api/v1/admin/catalog-import/candidates?targetCatalogType=geo-grid&provinceCode=44", headers=headers)
            assert page.json()["items"][0]["regionDisplayName"] == ""
            snapshot = await client.get("/api/v1/admin/catalog-import/ui-snapshot?catalogType=geo-grid", headers=headers)
            assert next(item for item in snapshot.json()["provinces"] if item["regionCode"] == "44")["displayName"] == ""

    asyncio.run(scenario())


def test_admin_import_api_saves_review_draft_without_mutating_source_or_exposing_publish(tmp_path: Path) -> None:
    async def scenario() -> None:
        headers = {"X-YHCPower-Actor-Id": uid(9)}
        request = {
            "baseCandidateRevision": 1,
            "expectedDraftRevision": 0,
            "reviewNote": "价格来源人工核对中",
            "draftPayload": {
                "catalogType": "proxy-tariffs", "provinceCode": "44", "gridAreaCode": "PROVINCE_44", "effectiveFrom": None, "effectiveTo": None,
                "rows": [{
                    "rowKey": "44|2026-01", "city": "深圳市", "gridZone": "PROVINCE_44", "billingPeriod": "2026-01",
                    "userCategory": "INDUSTRIAL", "userType": "GENERAL", "voltageLevel": "10KV", "billingMode": "ENERGY_ONLY",
                    "capacityBand": None, "pricesCnyPerKwh": {"sharp": None, "peak": "1.2", "flat": "0.8", "valley": "0.3", "deepValley": None},
                    "capacityPriceCnyPerKvaMonth": None, "demandPriceCnyPerKwMonth": None, "componentsCnyPerKwh": {},
                    "taxIncluded": None, "priceComponent": None, "dataStatus": "parsed", "sourceLevel": "official", "sourceName": "source",
                    "sourceUrl": None, "publishDate": None, "collectDate": None,
                }],
            },
        }
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app(tmp_path)), base_url="http://test") as client:
            await client.post("/api/v1/admin/catalog-import/batches", json=payload(), headers=headers)
            before_page = await client.get("/api/v1/admin/catalog-import/candidates?targetCatalogType=proxy-tariffs", headers=headers)
            before_generation = before_page.json()["listGeneration"]
            empty = await client.get(f"/api/v1/admin/catalog-import/candidates/{uid(2)}/review-draft", headers=headers)
            assert empty.status_code == 200
            assert empty.json() == {"draft": None}

            wrong_province = json.loads(json.dumps(request))
            wrong_province["draftPayload"]["provinceCode"] = "13"
            rejected_scope = await client.put(f"/api/v1/admin/catalog-import/candidates/{uid(2)}/review-draft", json=wrong_province, headers=headers)
            assert rejected_scope.status_code == 409
            assert rejected_scope.json()["code"] == "VERSION_CONFLICT"

            saved = await client.put(f"/api/v1/admin/catalog-import/candidates/{uid(2)}/review-draft", json=request, headers=headers)
            assert saved.status_code == 200, saved.text
            assert saved.json()["draft"]["revision"] == 1

            stale_page = await client.get(
                f"/api/v1/admin/catalog-import/candidates?targetCatalogType=proxy-tariffs&expectedGeneration={before_generation}",
                headers=headers,
            )
            assert stale_page.status_code == 409
            assert stale_page.json()["code"] == "CATALOG_REVIEW_REFRESH_REQUIRED"

            reopened = await client.get(f"/api/v1/admin/catalog-import/candidates/{uid(2)}/review-draft", headers=headers)
            assert reopened.status_code == 200
            assert reopened.json()["draft"]["revision"] == 1
            assert reopened.json()["draft"]["draftPayload"]["gridAreaCode"] == "PROVINCE_44"

            stale = await client.put(f"/api/v1/admin/catalog-import/candidates/{uid(2)}/review-draft", json=request, headers=headers)
            assert stale.status_code == 409
            assert stale.json()["code"] == "VERSION_CONFLICT"

            detail = await client.get(f"/api/v1/admin/catalog-import/candidates/{uid(2)}", headers=headers)
            assert detail.json()["rawPayload"] == payload()["candidates"][0]["rawPayload"]
            assert detail.json()["classification"] == "PENDING_REVIEW"
            assert (await client.post(f"/api/v1/admin/catalog-import/candidates/{uid(2)}/review-draft/publish", headers=headers)).status_code == 404

    asyncio.run(scenario())


def test_admin_import_api_saves_reopens_and_rejects_stale_tou_draft_with_real_scope_shape(tmp_path: Path) -> None:
    async def scenario() -> None:
        headers = {"X-YHCPower-Actor-Id": uid(9)}
        batch = regional_payload()
        candidate = next(item for item in batch["candidates"] if item["sourceRecordKey"] == "TOU:44:ALL")
        candidate["gridAreaCode"] = "PROVINCE_44"
        candidate["rawPayload"]["gridZone"] = "PROVINCE_44"
        request = {
            "baseCandidateRevision": 1, "expectedDraftRevision": 0, "reviewNote": "分时时段人工核对中",
            "draftPayload": {
                "catalogType": "tou-plans", "scheduleRepresentation": "MONTH_HOUR_12X24", "provinceCode": "44", "gridAreaCode": "PROVINCE_44",
                "effectiveFrom": None, "effectiveTo": None, "applicableCities": ["ALL"], "applicableUserCategories": [], "applicableUserTypes": [],
                "months": [["FLAT"] * 24 for _ in range(12)],
            },
        }
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app(tmp_path)), base_url="http://test") as client:
            applied = await client.post("/api/v1/admin/catalog-import/batches", json=batch, headers=headers)
            assert applied.status_code == 201, applied.text

            saved = await client.put(f"/api/v1/admin/catalog-import/candidates/{uid(106)}/review-draft", json=request, headers=headers)
            assert saved.status_code == 200, saved.text
            assert saved.json()["draft"]["revision"] == 1

            reopened = await client.get(f"/api/v1/admin/catalog-import/candidates/{uid(106)}/review-draft", headers=headers)
            assert reopened.status_code == 200
            assert reopened.json()["draft"]["draftPayload"]["gridAreaCode"] == "PROVINCE_44"

            stale = await client.put(f"/api/v1/admin/catalog-import/candidates/{uid(106)}/review-draft", json=request, headers=headers)
            assert stale.status_code == 409
            assert stale.json()["code"] == "VERSION_CONFLICT"

    asyncio.run(scenario())


def test_admin_import_api_keeps_missing_as_an_empty_scaffold_without_a_draft(tmp_path: Path) -> None:
    async def scenario() -> None:
        headers = {"X-YHCPower-Actor-Id": uid(9)}
        request_batch = regional_payload()
        missing = next(item for item in request_batch["candidates"] if item["sourceRecordKey"] == "TOU:13:ALL")
        missing["classification"] = "MISSING"
        request = {
            "baseCandidateRevision": 1, "expectedDraftRevision": 0, "reviewNote": "不得形成伪草稿",
            "draftPayload": {
                "catalogType": "tou-plans", "scheduleRepresentation": "MINUTE_INTERVALS", "provinceCode": "13", "gridAreaCode": None,
                "effectiveFrom": None, "effectiveTo": None, "applicableCities": [], "applicableUserCategories": [], "applicableUserTypes": [], "periods": [],
            },
        }
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app(tmp_path)), base_url="http://test") as client:
            assert (await client.post("/api/v1/admin/catalog-import/batches", json=request_batch, headers=headers)).status_code == 201
            response = await client.put(f"/api/v1/admin/catalog-import/candidates/{uid(107)}/review-draft", json=request, headers=headers)
            assert response.status_code == 422
            assert response.json()["code"] == "SCHEMA_INVALID"
            reopened = await client.get(f"/api/v1/admin/catalog-import/candidates/{uid(107)}/review-draft", headers=headers)
            assert reopened.json() == {"draft": None}

    asyncio.run(scenario())


def test_admin_import_api_rejects_tou_representation_conversion(tmp_path: Path) -> None:
    async def scenario() -> None:
        headers = {"X-YHCPower-Actor-Id": uid(9)}
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app(tmp_path)), base_url="http://test") as client:
            await client.post("/api/v1/admin/catalog-import/batches", json=regional_payload(), headers=headers)
            request = {
                "baseCandidateRevision": 1, "expectedDraftRevision": 0, "reviewNote": None,
                "draftPayload": {
                    "catalogType": "tou-plans", "scheduleRepresentation": "MONTH_HOUR_12X24", "provinceCode": "13", "gridAreaCode": None,
                    "effectiveFrom": None, "effectiveTo": None, "applicableCities": ["ALL"], "applicableUserCategories": [], "applicableUserTypes": [],
                    "months": [["FLAT"] * 24 for _ in range(12)],
                },
            }
            response = await client.put(f"/api/v1/admin/catalog-import/candidates/{uid(107)}/review-draft", json=request, headers=headers)
            assert response.status_code == 409
            assert response.json()["code"] == "VERSION_CONFLICT"
    asyncio.run(scenario())
