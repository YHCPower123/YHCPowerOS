from __future__ import annotations

import asyncio
import json
from pathlib import Path

import httpx
from jsonschema import Draft202012Validator

from yhcpower_platform.catalog_runtime.repository import InMemoryCatalogRepository
from yhcpower_platform.main import create_app as _create_app
from yhcpower_platform.settings import Settings



def test_access_context():
    # Server-injected synthetic maintainer, never an HTTP trust/audit header.
    return {"trustKind":"TEST","provenanceRef":"TEST:isolated-business-api",
      "subject":{"user":{"contractVersion":"1.0.0","userId":"00000000-0000-4000-8000-000000000001"},"organization":None},
      "edition":{"editionId":"TEST_CN","defaultCountry":"CN","bundledCountries":["CN"],"artifactId":"TEST"},
      "grants":[{"grantRef":"TEST:business-tests","countryCodes":["CN","VN","US","ZZ","XX"],"featureCodes":["GEO_GRID","TOU_PERIOD","PROXY_TARIFF","RETAIL_TOU_TARIFF"],"operations":["READ","MAINTAIN","MANIFEST","CHUNK"],"scope":{"scopeType":"GLOBAL","ownerOemId":None}}]}
test_access_context.__test__ = False

def create_app(**kwargs):
    return _create_app(catalog_access_provider=lambda _:test_access_context(),catalog_access_test_mode=True,**kwargs)


def uid(value: int) -> str:
    return f"00000000-0000-4000-8000-{value:012d}"


def test_month_group_routes_edit_two_members_and_preserve_adjacent_months(tmp_path: Path) -> None:
    import base64
    from copy import deepcopy
    from fastapi import FastAPI
    from fastapi.exceptions import RequestValidationError
    from yhcpower_platform.catalog_runtime.models import CatalogRuntimeError
    from yhcpower_platform.catalog_runtime.routes import (
        create_catalog_router, catalog_runtime_error_handler, catalog_request_validation_error_handler,
    )
    from yhcpower_platform.catalog_runtime.service import CatalogService
    from yhcpower_platform.catalog_runtime.monthly_catalog import select_month
    from yhcpower_platform.catalog_runtime.local_delete_auth import LocalCatalogDeleteGate

    secret = tmp_path / "admin-secret"
    secret.write_text("test-only-month-group-secret", encoding="utf-8")
    document = json.loads((Path(__file__).resolve().parents[3] / "contracts/openapi/backend-catalog-api.v2.json").read_text(encoding="utf-8"))
    group_validator = Draft202012Validator({**document["components"]["schemas"]["CatalogMonthRangeDraftGroup"],
                                           "components": document["components"]})

    async def scenario() -> None:
        repository = InMemoryCatalogRepository()
        app = FastAPI()
        from yhcpower_platform.catalog_access import CatalogAccessGate
        app.include_router(create_catalog_router(CatalogService(repository), LocalCatalogDeleteGate("dev", secret),access_gate=CatalogAccessGate(lambda _:test_access_context(),allow_test=True)))
        app.add_exception_handler(CatalogRuntimeError, catalog_runtime_error_handler)
        app.add_exception_handler(RequestValidationError, catalog_request_validation_error_handler)
        for number in (801, 802):
            repository._price_area_countries[uid(number)] = "XX"
            await repository.save("tou-plans", {
                "release": {"contractVersion": "1.0.0", "categoryCode": "TOU_PLAN",
                    "objectId": uid(number+10), "releaseId": uid(number+10), "version": 1,
                    "schemaVersion": "3.0.0", "status": "PUBLISHED", "scopeType": "GLOBAL",
                    "ownerOemId": None, "businessMonth": "2026-01", "businessEndMonth": "2027-01",
                    "stoppedFromMonth": None, "validFrom": "2026-01-01T00:00:00Z", "validTo": None,
                    "createdAt": "2026-01-01T00:00:00Z", "createdBy": uid(900),
                    "publishedAt": "2026-01-01T00:00:00Z", "publishedBy": uid(900),
                    "sourceRefs": [{"sourceId": uid(number+20), "sourceTypeCode": "TEST_SOURCE", "locator": "synthetic://group-route"}]},
                "data": {"priceAreaObjectId": uid(number), "priceAreaReleaseId": uid(number),
                    "displayName": "original", "applicableCities": [], "applicableUserCategories": [],
                    "applicableUserTypes": [], "periods": [
                        {"month": m, "dayTypeCode": "ALL_DAYS", "startMinute": 0, "endMinute": 1440,
                         "tierCode": "FLAT", "order": m} for m in range(1, 13)]},
            })
        base = "/api/v2/admin/catalog/tou-plans/month-range"
        headers = {"X-YHCPower-Actor-Id": uid(900)}
        selection = {"countryCode": "XX", "month": "2026-07", "scopeType": "GLOBAL",
                     "ownerOemId": None, "priceAreaObjectIds": [uid(801), uid(802)], "dimensions": {}}
        revision = repository._formal_revision
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test", headers=headers) as client:
            preview = await client.post(base+"/preview", json={"range": selection, "operation": "UPDATE", "patch": {}})
            assert preview.status_code == 200, preview.text
            assert preview.json()["targetCount"] == 2
            saved = await client.post(base+"/drafts", json={"range": selection, "patch": {},
                                                         "expectedFingerprint": preview.json()["fingerprint"]})
            assert saved.status_code == 200, saved.text
            group = saved.json()
            group_validator.validate(group)
            group_path = base+"/drafts/"+group["groupId"]
            assert (await client.get(group_path)).json() == group
            patches = {member["record"]["release"]["releaseId"]: {"displayName": "area-"+str(index)}
                       for index, member in enumerate(group["members"], 1)}
            edited = await client.post(base+"/drafts", json={"range": selection, "groupId": group["groupId"],
                "memberPatches": patches, "expectedFingerprint": group["fingerprint"]})
            assert edited.status_code == 200, edited.text
            assert repository._formal_revision == revision
            assert {m["record"]["data"]["displayName"] for m in edited.json()["members"]} == {"area-1", "area-2"}
            review = await client.post(group_path+"/publication/preview")
            assert review.status_code == 200 and review.json()["changeCount"] == 2, review.text
            published = await client.post(group_path+"/publish", json={"expectedFingerprint": review.json()["fingerprint"]})
            assert published.status_code == 200, published.text
            values = await repository.list("tou-plans")
            for area in (uid(801), uid(802)):
                selected = [r for r in values if r["data"]["priceAreaObjectId"] == area]
                assert select_month(selected, "2026-06")["record"]["data"]["displayName"] == "original"
                assert select_month(selected, "2026-07")["record"]["data"]["displayName"].startswith("area-")
                assert select_month(selected, "2026-08")["record"]["data"]["displayName"] == "original"
            assert (await client.get(group_path)).status_code == 404
            invalid = deepcopy(selection)
            del invalid["countryCode"]
            assert (await client.post(base+"/preview", json={"range": invalid, "operation": "UPDATE"})).status_code == 422
            # A persisted group can be abandoned without the permanent-delete unlock.
            current = await client.post(base+"/preview", json={"range": selection, "operation": "UPDATE"})
            abandoned = await client.post(base+"/drafts", json={"range": selection,
                "expectedFingerprint": current.json()["fingerprint"]})
            assert abandoned.status_code == 200, abandoned.text
            value = abandoned.json()
            dropped = await client.request("DELETE", base+"/drafts/"+value["groupId"],
                                           json={"expectedFingerprint": value["fingerprint"]})
            assert dropped.status_code == 204, dropped.text
            creation = {"range": selection, "rows": []}
            for number in (801, 802):
                creation["rows"].append({"schemaVersion": "3.0.0", "draft": {
                    "categoryCode": "TOU_PLAN", "objectId": None, "scopeType": "GLOBAL", "ownerOemId": None,
                    "validFrom": "2027-07-01T00:00:00Z", "validTo": None,
                    "businessMonth": "2027-07", "businessEndMonth": "2027-08",
                    "sourceRefs": [{"sourceId": uid(999), "sourceTypeCode": "TEST_SOURCE", "locator": "synthetic://new-route"}],
                    "data": {"priceAreaObjectId": uid(number), "priceAreaReleaseId": uid(number),
                        "displayName": "provided", "applicableCities": [], "applicableUserCategories": [],
                        "applicableUserTypes": [], "periods": [{"month": 7, "dayTypeCode": "ALL_DAYS", "startMinute": 0,
                            "endMinute": 1440, "tierCode": "FLAT", "order": 1}]}}})
            creation["range"] = {**selection, "month": "2027-07"}
            created = await client.post(base+"/create", json=creation)
            assert created.status_code == 201, created.text
            assert created.json()["operation"] == "CREATE"
            group_validator.validate(created.json())
            assert len(created.json()["members"]) == 2
            assert (await client.post(base+"/create", json=creation)).json() == created.json()
            # Formal stop and permanent deletion keep the existing authorization boundary.
            assert (await client.request("DELETE", base, json={"range": selection,
                "expectedFingerprint": "0"*64})).status_code == 401
            assert (await client.post(base+"/stop", json={"range": selection,
                "expectedFingerprint": "0"*64})).status_code == 401
            unlocked = {"Authorization": "Basic " + base64.b64encode(b"local-admin:test-only-month-group-secret").decode()}
            stop_preview = await client.post(base+"/preview", json={"range": selection, "operation": "STOP"})
            stopped = await client.post(base+"/stop", headers=unlocked, json={"range": selection,
                "expectedFingerprint": stop_preview.json()["fingerprint"]})
            assert stopped.status_code == 200, stopped.text
            deletion = await client.post(base+"/preview", json={"range": selection, "operation": "DELETE"})
            stale_revision = repository._formal_revision
            stale_delete = await client.request("DELETE", base, headers=unlocked,
                json={"range": selection, "expectedFingerprint": "0"*64})
            assert stale_delete.status_code == 409 and repository._formal_revision == stale_revision
            deleted = await client.request("DELETE", base, headers=unlocked, json={"range": selection,
                "expectedFingerprint": deletion.json()["fingerprint"]})
            assert deleted.status_code == 200, deleted.text
            values = await repository.list("tou-plans")
            for area in (uid(801), uid(802)):
                selected = [r for r in values if r["data"]["priceAreaObjectId"] == area]
                assert select_month(selected, "2026-06")["status"] == "RESOLVED"
                assert select_month(selected, "2026-07")["status"] == "MISSING"
                assert select_month(selected, "2026-08")["status"] == "RESOLVED"
    asyncio.run(scenario())


def test_legacy_consumer_routes_fail_closed_instead_of_serving_old_current_values(tmp_path: Path) -> None:
    manifest = tmp_path / "version.json"
    manifest.write_text(json.dumps({"contractVersion":"1.0.0","applicationVersion":"0.1.0","gitCommit":"2"*40,"buildId":"test","artifactSha256":"3"*64,"builtAt":"2026-01-01T00:00:00Z","schemaVersion":"0004"}), encoding="utf-8")
    app = create_app(settings=Settings(environment="dev", version_manifest_path=manifest),
                     catalog_repository=InMemoryCatalogRepository())
    error_schema = json.loads((Path(__file__).resolve().parents[3] /
                               "contracts/common/error/v1/schema.json").read_text(encoding="utf-8"))
    validator = Draft202012Validator(error_schema)

    async def scenario() -> None:
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            for path in (
                "/api/v1/catalog/tou-plans",
                f"/api/v1/catalog/tou-plans/effective?regionReleaseId={uid(500)}&simulationMonth=2026-06",
                "/api/v1/catalog/proxy-tariffs",
            ):
                result = await client.get(path)
                assert result.status_code == 410, (path, result.text)
                assert result.json()["code"] == "CONTRACT_VERSION_INCOMPATIBLE"
                assert result.headers["Deprecation"] == "true"
                validator.validate(result.json())
            geo = await client.post("/api/v1/catalog/geo-grid/resolve", json={
                "contractVersion": "1.0.0", "effectiveAt": "2026-07-01T00:00:00Z",
                "scope": {"scopeType": "GLOBAL", "ownerOemId": None},
                "provinceObjectId": uid(500), "cityObjectId": None, "countyObjectId": None,
                "gridAreaObjectId": None, "priceAreaObjectId": None, "resourceSelections": {},
            })
            assert geo.status_code == 410, geo.text
            assert geo.json()["code"] == "CONTRACT_VERSION_INCOMPATIBLE"
            validator.validate(geo.json())

    asyncio.run(scenario())


def test_legacy_admin_tou_write_cannot_publish_a_false_current_value(tmp_path: Path) -> None:
    manifest = tmp_path / "version.json"
    manifest.write_text(json.dumps({"contractVersion": "1.0.0", "applicationVersion": "0.1.0",
        "gitCommit": "2" * 40, "buildId": "test", "artifactSha256": "3" * 64,
        "builtAt": "2026-01-01T00:00:00Z", "schemaVersion": "0004"}), encoding="utf-8")
    repository = InMemoryCatalogRepository()
    app = create_app(settings=Settings(environment="dev", version_manifest_path=manifest),
                     catalog_repository=repository)

    async def scenario() -> None:
        await repository.save("geo-grid", {"release":{"categoryCode":"ADMIN_REGION","objectId":uid(110),"releaseId":uid(111),"version":1,"scopeType":"GLOBAL","ownerOemId":None,"status":"PUBLISHED","validFrom":"2000-01-01T00:00:00Z","validTo":None,"schemaVersion":"1.0.0"},"data":{"regionCode":"CN","level":"COUNTRY","parentRegionReleaseId":None,"active":True,"displayName":"Synthetic country"}})
        await repository.save("tou-plans", {"release": {"categoryCode": "TOU_PLAN",
            "objectId": uid(710), "releaseId": uid(711), "version": 1, "scopeType": "GLOBAL",
            "ownerOemId": None, "status": "DRAFT", "schemaVersion": "1.0.0",
            "validFrom": "2025-12-31T16:00:00Z", "validTo": None, "sourceRefs": []}, "data": {"regionReleaseId":uid(111)}})
        payload = {"categoryCode": "TOU_PLAN", "objectId": None, "scopeType": "GLOBAL", "ownerOemId": None,
                   "validFrom": "2025-12-31T16:00:00Z", "validTo": None,
                   "sourceRefs": [{"sourceId": uid(712), "sourceTypeCode": "SYNTHETIC_SOURCE",
                                   "locator": "synthetic://legacy-tou"}], "data": {"regionReleaseId":uid(111)}}
        headers = {"X-YHCPower-Actor-Id": uid(900)}
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            detail = await client.get(f"/api/v1/admin/catalog/tou-plans/{uid(711)}", headers=headers)
            assert detail.status_code == 200
            created = await client.post("/api/v1/admin/catalog/tou-plans", json=payload, headers=headers)
            assert created.status_code == 409 and created.json()["code"] == "LEGACY_TOU_WRITE_DISABLED", created.text
            published = await client.post(f"/api/v1/admin/catalog/tou-plans/{uid(711)}/publish", headers=headers)
            assert published.status_code == 409 and published.json()["code"] == "LEGACY_TOU_WRITE_DISABLED"

    asyncio.run(scenario())


def test_v4_admin_publish_uses_explicit_month_not_audit_boundary(tmp_path: Path) -> None:
    manifest = tmp_path / "version.json"
    manifest.write_text(json.dumps({"contractVersion": "1.0.0", "applicationVersion": "0.1.0",
        "gitCommit": "2" * 40, "buildId": "test", "artifactSha256": "3" * 64,
        "builtAt": "2026-01-01T00:00:00Z", "schemaVersion": "0004"}), encoding="utf-8")
    repository=InMemoryCatalogRepository()
    repository._price_area_countries[uid(700)]="CN"
    app = create_app(settings=Settings(environment="dev", version_manifest_path=manifest),
                     catalog_repository=repository)

    async def scenario() -> None:
        payload = {"categoryCode": "TOU_PLAN", "objectId": None, "scopeType": "GLOBAL",
                   "ownerOemId": None, "validFrom": "2026-07-14T16:00:00Z", "validTo": None,
                   "businessMonth": "2026-07",
                   "sourceRefs": [{"sourceId": uid(712), "sourceTypeCode": "SYNTHETIC_SOURCE",
                                   "locator": "synthetic://v4-month-boundary"}],
                   "data": {"priceAreaObjectId": uid(700), "priceAreaReleaseId": uid(701),
                            "displayName": "月中例外", "userCategory": "工商业用电",
                            "userType": "常规代理购电", "billingMode": "单一制",
                            "voltageLevel": "1-10千伏", "periods": []}}
        headers = {"X-YHCPower-Actor-Id": uid(900)}
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            draft = await client.post("/api/v2/admin/catalog/tou-plans?schemaVersion=4.0.0",
                                      json=payload, headers=headers)
            assert draft.status_code == 201, draft.text
            release_id = draft.json()["release"]["releaseId"]
            published = await client.post(f"/api/v1/admin/catalog/tou-plans/{release_id}/publish",
                                          headers=headers)
            assert published.status_code == 200, published.text
            assert published.json()["release"]["businessMonth"] == "2026-07"
            assert (await client.get(f"/api/v1/admin/catalog/tou-plans/{release_id}",
                                     headers=headers)).json()["release"]["status"] == "PUBLISHED"

    asyncio.run(scenario())


def test_tou_current_delete_is_not_exposed_without_admin_auth(tmp_path: Path) -> None:
    manifest = tmp_path / "version.json"
    manifest.write_text(json.dumps({"contractVersion":"1.0.0","applicationVersion":"0.1.0","gitCommit":"2"*40,"buildId":"test","artifactSha256":"3"*64,"builtAt":"2026-01-01T00:00:00Z","schemaVersion":"0004"}), encoding="utf-8")

    class DeleteRepository(InMemoryCatalogRepository):
        def __init__(self) -> None:
            super().__init__()
            self.calls: list[tuple[str, ...]] = []

        async def preview_tou_current_delete(self, release_id: str) -> dict[str, object]:
            self.calls.append(("preview", release_id))
            return {"targetReleaseId": release_id, "fingerprint": "a" * 32, "blocked": False}

        async def delete_tou_current_exact(self, release_id: str, fingerprint: str, actor_id: str) -> dict[str, object]:
            self.calls.append(("delete", release_id, fingerprint, actor_id))
            return {"status": "DELETED", "targetReleaseId": release_id}

    repository = DeleteRepository()
    app = create_app(settings=Settings(environment="dev", version_manifest_path=manifest), catalog_repository=repository)

    async def scenario() -> None:
        url = f"/api/v2/admin/catalog/tou-plans/{uid(910)}/delete-preview"
        delete_url = f"/api/v2/admin/catalog/tou-plans/{uid(910)}"
        actor = {"X-YHCPower-Actor-Id": uid(900)}
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            assert (await client.get(url)).status_code == 404
            assert (await client.get(url, headers=actor)).status_code == 404
            deleted = await client.request("DELETE", delete_url, headers=actor,
                                          json={"expectedFingerprint": "a" * 32})
            assert deleted.status_code == 404
        assert repository.calls == []

    asyncio.run(scenario())


def test_admin_published_tariff_year_requires_actor_and_returns_annual_rows(tmp_path: Path) -> None:
    manifest = tmp_path / "version.json"
    manifest.write_text(json.dumps({"contractVersion":"1.0.0","applicationVersion":"0.1.0","gitCommit":"2"*40,"buildId":"test","artifactSha256":"3"*64,"builtAt":"2026-01-01T00:00:00Z","schemaVersion":"0004"}), encoding="utf-8")
    repository = InMemoryCatalogRepository()
    app = create_app(settings=Settings(environment="dev", version_manifest_path=manifest), catalog_repository=repository)
    area_id = uid(700)
    repository._price_area_countries[area_id]="CN"

    async def scenario() -> None:
        await repository.save("proxy-tariffs", {
            "release": {"categoryCode":"PROXY_TARIFF","objectId":uid(701),"releaseId":uid(702),"version":1,"scopeType":"GLOBAL","ownerOemId":None,"status":"PUBLISHED","schemaVersion":"3.0.0","businessMonth":"2026-01","validFrom":"2022-12-31T16:00:00Z","validTo":None,"publishedAt":"2026-09-26T00:00:00Z","sourceRefs":[]},
            "data": {"priceAreaObjectId":area_id,"billingPeriod":"2026-01","userCategory":"工商业代理购电","userType":"常规代理购电用户","city":None,"voltageLevel":"10千伏","billingMode":"ENERGY_ONLY","capacityBand":None,"taxIncluded":True,"pricesCnyPerKwh":{"flat":"0"}},
        })
        url = "/api/v2/admin/catalog/proxy-tariffs/published-year"
        params = {"priceAreaObjectId":area_id,"year":2026}
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            assert (await client.get(url, params=params)).status_code == 422
            response = await client.get(url, params=params, headers={"X-YHCPower-Actor-Id":uid(9)})
            assert response.status_code == 200, response.text
            assert response.json()["items"][0]["data"]["pricesCnyPerKwh"]["flat"] == "0"

    asyncio.run(scenario())


def test_static_openapi_marks_legacy_routes_and_describes_price_area_v2() -> None:
    root = Path(__file__).resolve().parents[3] / "contracts" / "openapi"
    legacy = json.loads((root / "backend-catalog-api.v1.json").read_text(encoding="utf-8"))
    current = json.loads((root / "backend-catalog-api.v2.json").read_text(encoding="utf-8"))
    geo = json.loads((root / "geo-grid.v2.json").read_text(encoding="utf-8"))
    geo_schema = json.loads((root.parent / "geo-grid/v2/schema.json").read_text(encoding="utf-8"))
    for path in ("/api/v1/catalog/geo-grid/resolve", "/api/v1/catalog/tou-plans/effective", "/api/v1/catalog/proxy-tariffs"):
        assert legacy["paths"][path]["post" if path.endswith("resolve") else "get"]["deprecated"] is True
    for path in ("/api/v1/catalog/geo-grid/resolve", "/api/v1/catalog/tou-plans", "/api/v1/catalog/tou-plans/effective", "/api/v1/catalog/proxy-tariffs"):
        method = "post" if path.endswith("resolve") else "get"
        assert "410" in legacy["paths"][path][method]["responses"]
        assert "200" not in legacy["paths"][path][method]["responses"]
    assert current["paths"]["/api/v2/catalog/geo-grid/resolve"]["post"]["requestBody"]["content"]["application/json"]["schema"]["$ref"] == "../geo-grid/v2/schema.json#/$defs/ActualPriceAreaResolutionRequest"
    assert "countryCode" in geo_schema["$defs"]["ActualPriceAreaResolutionRequest"]["required"]
    assert {entry.get("$ref") for entry in current["paths"]["/api/v2/catalog/tou-plans/effective"]["get"]["responses"]["200"]["content"]["application/json"]["schema"]["oneOf"][0]["properties"]["record"]["oneOf"]} == {"../tou-period/v3/schema.json#/$defs/TouPlanReleaseRecord", "../tou-period/v4/schema.json#/$defs/TouPlanReleaseRecord", None}
    assert {entry.get("$ref") for entry in current["paths"]["/api/v2/catalog/proxy-tariffs/effective"]["get"]["responses"]["200"]["content"]["application/json"]["schema"]["oneOf"][0]["properties"]["record"]["oneOf"]} == {"../proxy-tariff/v3/schema.json#/$defs/ProxyTariffReleaseRecord", None}
    assert "/api/v2/catalog/tou-plans/effective-year" in current["paths"]
    for path in ("/api/v2/catalog/tou-plans/effective", "/api/v2/catalog/tou-plans/effective-year"):
        operation = current["paths"][path]["get"]
        assert {item.get("$ref") for item in operation["parameters"]} >= {"#/components/parameters/CountryCode"}
        response = operation["responses"]["200"]["content"]["application/json"]["schema"]["oneOf"][0]
        assert operation["parameters"][-1] == {"$ref": "#/components/parameters/ConsumerProjection"}
        assert response["additionalProperties"] is False
        assert current["components"]["parameters"]["CountryCode"]["required"] is True
        assert "countryCode" in response["required"]
        assert "timeZone" not in response["required"]
        assert {"countryCode", "timeZone"} <= response["properties"].keys()
    assert geo["components"]["schemas"]["ActualPriceAreaResolutionResult"]["$ref"] == "../geo-grid/v2/schema.json#/$defs/ActualPriceAreaResolutionResult"
    grid_context = current["components"]["parameters"]["GridZone"]
    assert grid_context["deprecated"] is True
    assert "ignored" in grid_context["description"].lower()
    assert "administrative" in current["paths"]["/api/v2/catalog/geo-grid/resolve"]["post"]["description"].lower()
    exact_refs = {item["$ref"] for item in legacy["components"]["schemas"]["CatalogRecord"]["oneOf"]}
    assert {"../geo-grid/v2/schema.json#/$defs/RegionPriceAreaBindingReleaseRecord", "../tou-period/v3/schema.json#/$defs/TouPlanReleaseRecord", "../proxy-tariff/v3/schema.json#/$defs/ProxyTariffReleaseRecord"} <= exact_refs
    for route in ("/api/v2/catalog/tou-plans/effective", "/api/v2/catalog/proxy-tariffs/effective"):
        refs = {entry["$ref"] for entry in current["paths"][route]["get"]["parameters"]}
        assert {"#/components/parameters/ScopeType", "#/components/parameters/OwnerOemId"} <= refs


def test_v2_tou_country_extension_uses_explicit_country_and_month(tmp_path: Path) -> None:
    manifest = tmp_path / "version.json"
    manifest.write_text(json.dumps({"contractVersion": "1.0.0", "applicationVersion": "0.1.0",
        "gitCommit": "2" * 40, "buildId": "test", "artifactSha256": "3" * 64,
        "builtAt": "2026-01-01T00:00:00Z", "schemaVersion": "0004"}), encoding="utf-8")
    repository = InMemoryCatalogRepository(country_time_zones={"CN": "Asia/Shanghai", "VN": "Asia/Ho_Chi_Minh"})
    cn_area, vn_area = uid(700), uid(800)
    repository._price_area_countries.update({cn_area: "CN", vn_area: "VN"})
    app = create_app(settings=Settings(environment="dev", version_manifest_path=manifest),
                     catalog_repository=repository)
    openapi = json.loads((Path(__file__).resolve().parents[3] /
                          "contracts/openapi/backend-catalog-api.v2.json").read_text(encoding="utf-8"))

    async def scenario() -> None:
        for area, number, valid_from in ((cn_area, 701, "2026-05-31T16:00:00Z"),
                                         (vn_area, 801, "2026-05-31T17:00:00Z")):
            await repository.save("tou-plans", {
                "release": {"categoryCode": "TOU_PLAN", "objectId": uid(number),
                            "releaseId": uid(number + 1), "version": 1, "scopeType": "GLOBAL",
                            "ownerOemId": None, "status": "PUBLISHED", "schemaVersion": "3.0.0",
                            "businessMonth": "2026-06", "validFrom": valid_from, "validTo": None,
                            "publishedAt": "2026-06-02T00:00:00Z", "sourceRefs": []},
                "data": {"priceAreaObjectId": area, "applicableCities": [],
                         "applicableUserCategories": [], "applicableUserTypes": [],
                         "periods": [{"month": 6, "dayTypeCode": "ALL_DAYS", "startMinute": 0,
                                      "endMinute": 1440, "tierCode": "FLAT", "order": 1}]},
            })
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            path = "/api/v2/catalog/tou-plans/effective"
            cn = await client.get(path, params={"priceAreaObjectId": cn_area, "simulationMonth": "2026-06", "countryCode": "CN"})
            assert cn.status_code == 200 and cn.json()["status"] == "RESOLVED"
            assert (cn.json()["countryCode"], cn.json()["timeZone"]) == ("CN", "Asia/Shanghai")
            missing_country = await client.get(path, params={"priceAreaObjectId": vn_area, "simulationMonth": "2026-06"})
            assert missing_country.status_code == 422 and missing_country.json()["code"] == "SCHEMA_INVALID"
            missing_china = await client.get(path, params={"priceAreaObjectId": cn_area, "simulationMonth": "2026-06"})
            assert missing_china.status_code == 422 and missing_china.json()["code"] == "SCHEMA_INVALID"
            vn = await client.get(path, params={"priceAreaObjectId": vn_area,
                                                 "simulationMonth": "2026-06", "countryCode": "VN"})
            assert vn.status_code == 200 and vn.json()["timeZone"] == "Asia/Ho_Chi_Minh"
            year = await client.get("/api/v2/catalog/tou-plans/effective-year",
                                    params={"priceAreaObjectId": vn_area, "year": 2026, "countryCode": "VN"})
            assert year.status_code == 200 and year.json()["months"][5]["releaseId"] == uid(802)
            for route, response in ((path, cn), (path, vn),
                                    ("/api/v2/catalog/tou-plans/effective-year", year)):
                schema = openapi["paths"][route]["get"]["responses"]["200"]["content"]["application/json"]["schema"]["oneOf"][0]
                assert set(response.json()) <= set(schema["properties"])

    asyncio.run(scenario())


def test_admin_actor_header_is_required_and_geo_lifecycle_is_exposed(tmp_path: Path) -> None:
    manifest = tmp_path / "version.json"
    manifest.write_text(json.dumps({"contractVersion":"1.0.0","applicationVersion":"0.1.0","gitCommit":"2"*40,"buildId":"test","artifactSha256":"3"*64,"builtAt":"2026-01-01T00:00:00Z","schemaVersion":"0004"}), encoding="utf-8")
    settings = Settings(environment="dev", version_manifest_path=manifest)
    app = create_app(settings=settings, catalog_repository=InMemoryCatalogRepository())
    payload = {"categoryCode":"ADMIN_REGION","objectId":None,"scopeType":"GLOBAL","ownerOemId":None,"validFrom":"2026-01-01T00:00:00Z","validTo":None,"sourceRefs":[{"sourceId":uid(8),"sourceTypeCode":"SYNTHETIC_SOURCE","locator":"synthetic://api-test"}],"data":{"regionCode":"CN","displayName":"Synthetic region","level":"COUNTRY","parentRegionReleaseId":None,"active":True}}

    async def scenario() -> None:
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            assert (await client.post("/api/v1/admin/catalog/geo-grid", json=payload)).status_code == 422
            created = await client.post("/api/v1/admin/catalog/geo-grid", json=payload, headers={"X-YHCPower-Actor-Id": uid(9)})
            assert created.status_code == 201, created.text
            release_id = created.json()["release"]["releaseId"]
            published = await client.post(f"/api/v1/admin/catalog/geo-grid/{release_id}/publish", headers={"X-YHCPower-Actor-Id": uid(9)})
            assert published.status_code == 200, published.text
            listed = await client.get("/api/v1/admin/catalog/geo-grid", headers={"X-YHCPower-Actor-Id": uid(9)})
            assert [item["release"]["releaseId"] for item in listed.json()["items"]] == [release_id]
    asyncio.run(scenario())


def test_admin_writes_fail_closed_without_postgres_configuration(tmp_path: Path) -> None:
    manifest = tmp_path / "version.json"
    manifest.write_text(json.dumps({"contractVersion":"1.0.0","applicationVersion":"0.1.0","gitCommit":"2"*40,"buildId":"test","artifactSha256":"3"*64,"builtAt":"2026-01-01T00:00:00Z","schemaVersion":"0004"}), encoding="utf-8")
    app = create_app(settings=Settings(environment="dev", version_manifest_path=manifest))
    payload = {"categoryCode":"ADMIN_REGION","objectId":None,"scopeType":"GLOBAL","ownerOemId":None,"validFrom":"2026-01-01T00:00:00Z","validTo":None,"sourceRefs":[{"sourceId":uid(8),"sourceTypeCode":"SYNTHETIC_SOURCE","locator":"synthetic://api-test"}],"data":{"regionCode":"CN","displayName":"Synthetic region","level":"COUNTRY","parentRegionReleaseId":None,"active":True}}

    async def scenario() -> None:
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            response = await client.post("/api/v1/admin/catalog/geo-grid", json=payload, headers={"X-YHCPower-Actor-Id": uid(9)})
            assert response.status_code == 503
            assert response.json()["contractVersion"] == "1.0.0"
            assert response.json()["details"][0]["code"] == "SERVICE_NOT_READY"
    asyncio.run(scenario())


def test_missing_catalog_release_uses_stable_error_without_null_field_path(tmp_path: Path) -> None:
    manifest = tmp_path / "version.json"
    manifest.write_text(json.dumps({"contractVersion":"1.0.0","applicationVersion":"0.1.0","gitCommit":"2"*40,"buildId":"test","artifactSha256":"3"*64,"builtAt":"2026-01-01T00:00:00Z","schemaVersion":"0004"}), encoding="utf-8")
    app = create_app(settings=Settings(environment="dev", version_manifest_path=manifest), catalog_repository=InMemoryCatalogRepository())

    async def scenario() -> None:
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            response = await client.get(f"/api/v1/admin/catalog/tou-plans/{uid(404)}", headers={"X-YHCPower-Actor-Id": uid(9)})
            assert response.status_code == 404
            assert response.json() == {"contractVersion":"1.0.0","code":"NO_EFFECTIVE_RELEASE","message":"Catalog release was not found.","details":[]}
    asyncio.run(scenario())


def test_candidate_filters_reject_invalid_uuid_and_category_code(tmp_path: Path) -> None:
    manifest = tmp_path / "version.json"
    manifest.write_text(json.dumps({"contractVersion":"1.0.0","applicationVersion":"0.1.0","gitCommit":"2"*40,"buildId":"test","artifactSha256":"3"*64,"builtAt":"2026-01-01T00:00:00Z","schemaVersion":"0004"}), encoding="utf-8")
    app = create_app(settings=Settings(environment="dev", version_manifest_path=manifest), catalog_repository=InMemoryCatalogRepository())

    async def scenario() -> None:
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            invalid_uuid = await client.get("/api/v1/catalog/tou-plans?regionReleaseId=not-a-uuid")
            invalid_code = await client.get("/api/v1/catalog/proxy-tariffs?userCategoryCode=not-valid")
            assert invalid_uuid.status_code == invalid_code.status_code == 422
            assert invalid_uuid.json()["code"] == invalid_code.json()["code"] == "SCHEMA_INVALID"
    asyncio.run(scenario())


def test_legacy_tou_selection_is_closed_but_exact_history_remains_readable(tmp_path: Path) -> None:
    manifest = tmp_path / "version.json"
    manifest.write_text(json.dumps({"contractVersion": "1.0.0", "applicationVersion": "0.1.0", "gitCommit": "2" * 40, "buildId": "test", "artifactSha256": "3" * 64, "builtAt": "2026-01-01T00:00:00Z", "schemaVersion": "0004"}), encoding="utf-8")
    repository = InMemoryCatalogRepository()
    app = create_app(settings=Settings(environment="dev", version_manifest_path=manifest), catalog_repository=repository)

    async def scenario() -> None:
        await repository.save("geo-grid", {"release":{"releaseId":uid(500),"objectId":uid(499),"categoryCode":"ADMIN_REGION","status":"PUBLISHED","version":1,"validFrom":"2000-01-01T00:00:00Z","publishedAt":"2000-01-01T00:00:00Z"},"data":{"regionCode":"CN","level":"COUNTRY","parentRegionReleaseId":None}})
        for number, valid_from, published_at in (
            (601, "2026-01-01T00:00:00Z", "2026-01-02T00:00:00Z"),
            (602, "2026-06-30T16:00:00Z", "2026-06-20T00:00:00Z"),
            (603, "2026-06-30T16:00:00Z", "2026-07-04T00:00:00Z"),
        ):
            record = {"release": {"contractVersion": "1.0.0", "categoryCode": "TOU_PLAN", "objectId": uid(600), "releaseId": uid(number), "version": number, "scopeType": "GLOBAL", "ownerOemId": None, "status": "PUBLISHED", "validFrom": valid_from, "validTo": None, "sourceRefs": [], "createdAt": published_at, "createdBy": uid(900), "publishedAt": published_at, "publishedBy": uid(900), "schemaVersion": "2.0.0"}, "data": {"regionReleaseId": uid(500), "gridAreaReleaseId": None, "displayName": "Synthetic TOU", "applicableCities": [], "applicableUserCategories": [], "applicableUserTypes": [], "periods": []}}
            await repository.publish_review_batch({"publicationId": uid(number + 1000), "targetCatalogType": "tou-plans"}, [record])
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            june = await client.get("/api/v1/catalog/tou-plans/effective", params={"regionReleaseId": uid(500), "simulationMonth": "2026-06"})
            july = await client.get("/api/v1/catalog/tou-plans/effective", params={"regionReleaseId": uid(500), "simulationMonth": "2026-07"})
            exact = await client.get(f"/api/v1/catalog/tou-plans/{uid(602)}")
            invalid = await client.get("/api/v1/catalog/tou-plans/effective", params={"regionReleaseId": uid(500), "simulationMonth": "2026-13"})
            assert june.status_code == july.status_code == 410
            assert june.json()["code"] == july.json()["code"] == "CONTRACT_VERSION_INCOMPATIBLE"
            assert exact.status_code == 200
            assert exact.json()["record"]["release"]["releaseId"] == uid(602)
            assert invalid.status_code == 422
    asyncio.run(scenario())


def test_v2_price_area_effective_route_keeps_v3_out_of_v1_candidates(tmp_path: Path) -> None:
    manifest = tmp_path / "version.json"
    manifest.write_text(json.dumps({"contractVersion":"1.0.0","applicationVersion":"0.1.0","gitCommit":"2"*40,"buildId":"test","artifactSha256":"3"*64,"builtAt":"2026-01-01T00:00:00Z","schemaVersion":"0004"}), encoding="utf-8")
    repository = InMemoryCatalogRepository(country_time_zones={"CN": "Asia/Shanghai"})
    repository._price_area_countries[uid(700)] = "CN"  # Explicit formal-area identity for this synthetic fixture.
    app = create_app(settings=Settings(environment="dev", version_manifest_path=manifest), catalog_repository=repository)

    async def scenario() -> None:
        record = {"release": {"contractVersion":"1.0.0","businessMonth":"2026-01","categoryCode":"TOU_PLAN","objectId":uid(800),"releaseId":uid(801),"version":1,"scopeType":"GLOBAL","ownerOemId":None,"status":"PUBLISHED","validFrom":"2026-01-01T00:00:00Z","validTo":None,"sourceRefs":[],"createdAt":"2026-01-01T00:00:00Z","createdBy":uid(900),"publishedAt":"2026-01-02T00:00:00Z","publishedBy":uid(900),"schemaVersion":"3.0.0"}, "data": {"priceAreaObjectId":uid(700),"priceAreaReleaseId":uid(701),"displayName":"Synthetic v3","applicableCities":[],"applicableUserCategories":[],"applicableUserTypes":[],"periods":[{"month":7,"dayTypeCode":"ALL_DAYS","startMinute":0,"endMinute":1440,"tierCode":"FLAT","order":1}]}}
        await repository.publish_review_batch({"publicationId":uid(802),"targetCatalogType":"tou-plans"}, [record])
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            modern = await client.get("/api/v2/catalog/tou-plans/effective", params={"priceAreaObjectId":uid(700),"simulationMonth":"2026-07","countryCode":"CN"})
            old = await client.get("/api/v1/catalog/tou-plans")
            assert modern.status_code == 200, modern.text
            assert modern.json()["status"] == "RESOLVED"
            assert modern.json()["record"]["release"]["releaseId"] == uid(801)
            assert old.status_code == 410
            assert old.json()["code"] == "CONTRACT_VERSION_INCOMPATIBLE"
            assert old.headers["Deprecation"] == "true"

    asyncio.run(scenario())


def test_v2_tou_effective_year_route_returns_mixed_published_months(tmp_path: Path) -> None:
    manifest = tmp_path / "version.json"
    manifest.write_text(json.dumps({"contractVersion":"1.0.0","applicationVersion":"0.1.0","gitCommit":"2"*40,"buildId":"test","artifactSha256":"3"*64,"builtAt":"2026-01-01T00:00:00Z","schemaVersion":"0004"}), encoding="utf-8")
    repository = InMemoryCatalogRepository(country_time_zones={"CN": "Asia/Shanghai"})
    repository._price_area_countries[uid(700)] = "CN"  # Explicit formal-area identity for this synthetic fixture.
    app = create_app(settings=Settings(environment="dev", version_manifest_path=manifest), catalog_repository=repository)

    async def scenario() -> None:
        for number, valid_from, version, tier in ((801, "2022-12-31T16:00:00Z", "A", "FLAT"), (802, "2025-05-31T16:00:00Z", "B", "PEAK")):
            await repository.save("tou-plans", {"release": {"categoryCode":"TOU_PLAN","objectId":uid(number + 100),"releaseId":uid(number),"version":1,"scopeType":"GLOBAL","ownerOemId":None,"status":"PUBLISHED","schemaVersion":"3.0.0","businessMonth":"2023-01" if number==801 else "2025-06","businessEndMonth":"2025-06" if number==801 else "2025-09","validFrom":valid_from,"validTo":None,"publishedAt":"2026-09-25T00:00:00Z","sourceRefs":[{"sourceTypeCode":"APPROVED_BASE_TABLE","version":version}]}, "data": {"priceAreaObjectId":uid(700),"applicableCities":[],"applicableUserCategories":[],"applicableUserTypes":[],"periods":[{"month":month,"dayTypeCode":"ALL_DAYS","startMinute":0,"endMinute":1440,"tierCode":tier,"order":month} for month in range(1, 13)]}})
        await repository.save("tou-plans", {"release": {"categoryCode":"TOU_PLAN","objectId":uid(990),"releaseId":uid(991),"version":1,"scopeType":"GLOBAL","ownerOemId":None,"status":"PUBLISHED","schemaVersion":"4.0.0","businessMonth":"2025-09","validFrom":"2025-05-31T16:00:00Z","validTo":None,"publishedAt":"2026-09-25T00:00:00Z","sourceRefs":[]}, "data": {"priceAreaObjectId":uid(700),"userCategory":"工商业用电","userType":"常规代理购电","billingMode":"单一制","voltageLevel":"1-10千伏","periods":[{"month":month,"dayTypeCode":"ALL_DAYS","startMinute":0,"endMinute":1440,"tierCode":"SHARP","order":month} for month in range(1, 13)]}})
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            response = await client.get("/api/v2/catalog/tou-plans/effective-year", params={"priceAreaObjectId": uid(700), "year": 2025, "countryCode": "CN", "userType": "单一制"})
            assert response.status_code == 200, response.text
            months = response.json()["months"]
            assert len(months) == 12
            assert [item["releaseId"] for item in months] == [uid(801)] * 5 + [uid(802)] * 3 + [uid(991)] * 4
            assert months[4]["periods"][0]["tierCode"] == "FLAT"
            assert months[5]["periods"][0]["tierCode"] == "PEAK"
            full = await client.get("/api/v2/catalog/tou-plans/effective-year", params={"priceAreaObjectId": uid(700), "year": 2025, "countryCode": "CN", "projection": "business-1", "includeRecords": "true"})
            assert full.status_code == 200, full.text
            for item in full.json()["months"]:
                month = await client.get("/api/v2/catalog/tou-plans/effective", params={"priceAreaObjectId": uid(700), "simulationMonth": item["simulationMonth"], "countryCode": "CN", "projection": "business-1"})
                assert item == month.json() and item["record"] is not None
            future = await client.get("/api/v2/catalog/tou-plans/effective-year", params={"priceAreaObjectId": uid(700), "year": 2027, "countryCode": "CN", "userType": "单一制"})
            assert future.status_code == 200, future.text
            assert [item["releaseId"] for item in future.json()["months"]] == [uid(991)] * 12
            exact = await client.get("/api/v2/catalog/tou-plans/effective-year", params={"priceAreaObjectId": uid(700), "year": 2025, "countryCode": "CN", "userCategory": "工商业用电", "userType": "常规代理购电", "billingMode": "单一制", "voltageLevel": "1-10千伏"})
            assert exact.status_code == 200, exact.text
            assert [item["releaseId"] for item in exact.json()["months"]] == [uid(801)] * 5 + [uid(802)] * 3 + [uid(991)] * 4
            assert exact.json()["months"][5]["matchType"] == "AREA_DEFAULT"
            partial = await client.get("/api/v2/catalog/tou-plans/effective", params={"priceAreaObjectId": uid(700), "simulationMonth": "2025-06", "countryCode": "CN", "userCategory": "工商业用电", "userType": "常规代理购电", "billingMode": "单一制"})
            assert partial.status_code == 200, partial.text
            assert partial.json()["record"]["release"]["releaseId"] == uid(802)
            assert partial.json()["matchType"] == "AREA_DEFAULT"
    asyncio.run(scenario())


def test_v2_effective_route_can_read_oem_area_without_global_fallback(tmp_path: Path) -> None:
    manifest = tmp_path / "version.json"
    manifest.write_text(json.dumps({"contractVersion":"1.0.0","applicationVersion":"0.1.0","gitCommit":"2"*40,"buildId":"test","artifactSha256":"3"*64,"builtAt":"2026-01-01T00:00:00Z","schemaVersion":"0004"}), encoding="utf-8")
    repository = InMemoryCatalogRepository(country_time_zones={"CN": "Asia/Shanghai"})
    repository._price_area_countries[uid(710)] = "CN"  # Explicit formal-area identity for this synthetic fixture.
    context=test_access_context()
    context["subject"]["organization"]={"contractVersion":"1.0.0","oemId":uid(812)}
    context["grants"].append({**context["grants"][0],"scope":{"scopeType":"OEM","ownerOemId":uid(812)}})
    app = _create_app(catalog_access_provider=lambda _:context,catalog_access_test_mode=True,settings=Settings(environment="dev", version_manifest_path=manifest), catalog_repository=repository)

    async def scenario() -> None:
        record = {"release": {"contractVersion":"1.0.0","businessMonth":"2026-01","categoryCode":"TOU_PLAN","objectId":uid(810),"releaseId":uid(811),"version":1,"scopeType":"OEM","ownerOemId":uid(812),"status":"PUBLISHED","validFrom":"2026-01-01T00:00:00Z","validTo":None,"sourceRefs":[],"createdAt":"2026-01-01T00:00:00Z","createdBy":uid(900),"publishedAt":"2026-01-02T00:00:00Z","publishedBy":uid(900),"schemaVersion":"3.0.0"}, "data": {"priceAreaObjectId":uid(710),"priceAreaReleaseId":uid(711),"displayName":"OEM TOU","applicableCities":[],"applicableUserCategories":[],"applicableUserTypes":[],"periods":[{"month":7,"dayTypeCode":"ALL_DAYS","startMinute":0,"endMinute":1440,"tierCode":"FLAT","order":1}]}}
        await repository.publish_review_batch({"publicationId":uid(813),"targetCatalogType":"tou-plans"}, [record])
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            params={"priceAreaObjectId":uid(710),"simulationMonth":"2026-07","countryCode":"CN","scopeType":"OEM","ownerOemId":uid(812)}
            selected=await client.get("/api/v2/catalog/tou-plans/effective",params=params)
            assert selected.status_code == 200, selected.text
            assert selected.json()["status"] == "RESOLVED"
            assert selected.json()["record"]["release"]["releaseId"] == uid(811)
            global_result=await client.get("/api/v2/catalog/tou-plans/effective",params={"priceAreaObjectId":uid(710),"simulationMonth":"2026-07","countryCode":"CN"})
            assert global_result.json()["status"] == "MISSING"

    asyncio.run(scenario())


def test_v2_geo_resolve_returns_exact_published_price_area_identity(tmp_path: Path) -> None:
    manifest = tmp_path / "version.json"
    manifest.write_text(json.dumps({"contractVersion":"1.0.0","applicationVersion":"0.1.0","gitCommit":"2"*40,"buildId":"test","artifactSha256":"3"*64,"builtAt":"2026-01-01T00:00:00Z","schemaVersion":"0004"}), encoding="utf-8")
    repository = InMemoryCatalogRepository()
    app = create_app(settings=Settings(environment="dev", version_manifest_path=manifest), catalog_repository=repository)

    def record(category: str, object_number: int, release_number: int, data: dict[str, object], schema_version: str = "1.0.0") -> dict[str, object]:
        return {"release":{"contractVersion":"1.0.0","categoryCode":category,"objectId":uid(object_number),"releaseId":uid(release_number),"version":1,"scopeType":"GLOBAL","ownerOemId":None,"status":"PUBLISHED","validFrom":"2026-01-01T00:00:00Z","validTo":None,"sourceRefs":[],"createdAt":"2026-01-01T00:00:00Z","createdBy":uid(900),"publishedAt":"2026-01-02T00:00:00Z","publishedBy":uid(900),"schemaVersion":schema_version,"businessMonth":"2026-01" if category=="REGION_PRICE_AREA_BINDING" else None},"data":data}

    async def scenario() -> None:
        records = [
            record("ADMIN_REGION", 100, 101, {"regionCode":"CN","displayName":"China","level":"COUNTRY","parentRegionReleaseId":None,"active":True}),
            record("ADMIN_REGION", 110, 111, {"regionCode":"CN_P_11","displayName":"Beijing","level":"PROVINCE","parentRegionReleaseId":uid(101),"active":True}),
            record("PRICE_AREA", 120, 121, {"priceAreaCode":"PA_PROVINCE_11","displayName":"Beijing"}),
            record("REGION_PRICE_AREA_BINDING", 130, 131, {"regionObjectId":uid(110),"gridAreaObjectId":None,"priceAreaObjectId":uid(120),"coverageType":"PROVINCE_DEFAULT","isDefault":True}, "2.0.0"),
        ]
        await repository.publish_review_batch({"publicationId":uid(199),"targetCatalogType":"geo-grid"}, records)
        repository._price_area_countries[uid(120)] = "CN"
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            payload = {"contractVersion":"2.0.0","businessMonth":"2026-07","effectiveAt":"2099-07-01T00:00:00Z","scope":{"scopeType":"GLOBAL","ownerOemId":None},"countryCode":"CN","provinceObjectId":uid(110),"cityObjectId":None,"countyObjectId":None,"priceAreaObjectId":None}
            response = await client.post("/api/v2/catalog/geo-grid/resolve", json=payload)
            assert response.status_code == 200, response.text
            assert response.json() == {"contractVersion":"2.0.0","status":"RESOLVED","provinceReleaseId":uid(111),"cityReleaseId":None,"countyReleaseId":None,"priceAreaObjectId":uid(120),"priceAreaReleaseId":uid(121),"origin":"PROVINCE_DEFAULT","bindingReleaseId":uid(131)}
            with_grid_description = await client.post("/api/v2/catalog/geo-grid/resolve", json={**payload, "gridAreaObjectId": uid(999)})
            assert with_grid_description.status_code == 200
            assert with_grid_description.json() == response.json()

    asyncio.run(scenario())


def test_v2_admin_create_accepts_price_area_binding_object_identity(tmp_path: Path) -> None:
    manifest = tmp_path / "version.json"
    manifest.write_text(json.dumps({"contractVersion":"1.0.0","applicationVersion":"0.1.0","gitCommit":"2"*40,"buildId":"test","artifactSha256":"3"*64,"builtAt":"2026-01-01T00:00:00Z","schemaVersion":"0004"}), encoding="utf-8")
    repository=InMemoryCatalogRepository()
    app = create_app(settings=Settings(environment="dev", version_manifest_path=manifest), catalog_repository=repository)
    payload = {"categoryCode":"REGION_PRICE_AREA_BINDING","objectId":None,"scopeType":"GLOBAL","ownerOemId":None,"validFrom":"2026-01-01T00:00:00Z","validTo":None,"sourceRefs":[{"sourceId":uid(8),"sourceTypeCode":"SYNTHETIC_SOURCE","locator":"synthetic://binding"}],"data":{"regionObjectId":uid(110),"gridAreaObjectId":None,"priceAreaObjectId":uid(120),"coverageType":"PROVINCE_DEFAULT","isDefault":True}}

    async def scenario() -> None:
        await repository.save("geo-grid", {"release":{"categoryCode":"ADMIN_REGION","objectId":uid(110),"releaseId":uid(111),"version":1,"scopeType":"GLOBAL","ownerOemId":None,"status":"PUBLISHED","validFrom":"2000-01-01T00:00:00Z","validTo":None,"schemaVersion":"1.0.0"},"data":{"regionCode":"CN","level":"COUNTRY","parentRegionReleaseId":None,"active":True,"displayName":"Synthetic country"}})
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            response = await client.post("/api/v2/admin/catalog/geo-grid", params={"schemaVersion":"2.0.0"}, json=payload, headers={"X-YHCPower-Actor-Id":uid(9)})
            assert response.status_code == 201, response.text
            assert response.json()["release"]["schemaVersion"] == "2.0.0"
            assert response.json()["data"]["regionObjectId"] == uid(110)

    asyncio.run(scenario())


def test_admin_province_price_area_baseline_is_unavailable_without_proven_scope(tmp_path: Path) -> None:
    manifest = tmp_path / "version.json"
    manifest.write_text(json.dumps({"contractVersion":"1.0.0","applicationVersion":"0.1.0","gitCommit":"2"*40,"buildId":"test","artifactSha256":"3"*64,"builtAt":"2026-01-01T00:00:00Z","schemaVersion":"0004"}), encoding="utf-8")
    app = create_app(settings=Settings(environment="dev", version_manifest_path=manifest), catalog_repository=InMemoryCatalogRepository())

    async def scenario() -> None:
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            headers = {"X-YHCPower-Actor-Id":uid(9)}
            preview = await client.get("/api/v2/admin/catalog/geo-grid/province-price-area-baseline/preview", headers=headers)
            assert preview.status_code == 503, preview.text
            assert preview.json()["detail"] == "CATALOG_LEGACY_SCOPE_NOT_READY"
            confirmed = await client.post("/api/v2/admin/catalog/geo-grid/province-price-area-baseline/publish", headers=headers, json={"fingerprint":"0"*64})
            assert confirmed.status_code == 503, confirmed.text
            assert confirmed.json()["detail"] == "CATALOG_LEGACY_SCOPE_NOT_READY"

    asyncio.run(scenario())


def test_signed_in_maintainer_stops_and_restores_one_proxy_tariff_but_cannot_delete() -> None:
    from fastapi import FastAPI
    from yhcpower_platform.catalog_access import CatalogAccessGate
    from yhcpower_platform.catalog_runtime.models import CatalogRuntimeError
    from yhcpower_platform.catalog_runtime.routes import create_catalog_router, catalog_runtime_error_handler
    from yhcpower_platform.catalog_runtime.service import CatalogService

    def tariff(number: int, voltage: str) -> dict:
        return {"release": {"contractVersion": "1.0.0", "categoryCode": "PROXY_TARIFF",
                    "objectId": uid(number), "releaseId": uid(number), "version": 1, "schemaVersion": "3.0.0",
                    "status": "PUBLISHED", "scopeType": "GLOBAL", "ownerOemId": None,
                    "businessMonth": "2026-07", "businessEndMonth": "2026-08", "stoppedFromMonth": None,
                    "validFrom": "2026-07-01T00:00:00Z", "validTo": None,
                    "createdAt": "2026-07-01T00:00:00Z", "createdBy": uid(900),
                    "publishedAt": "2026-07-01T00:00:00Z", "publishedBy": uid(900),
                    "sourceRefs": [{"sourceId": uid(999), "sourceTypeCode": "TEST_SOURCE", "locator": "synthetic://stop"}]},
                "data": {"priceAreaObjectId": uid(801), "priceAreaReleaseId": uid(801), "billingPeriod": "2026-07",
                    "userCategory": "A", "userType": "B", "billingMode": "C", "voltageLevel": voltage, "taxIncluded": True,
                    "touPlanReleaseId": None, "currency": "CNY", "energyUnit": "CNY/kWh",
                    "rates": [{"tierCode": "FLAT", "energyPrice": "0.65"}], "components": [], "pendingComponentCodes": [],
                    "capacityPriceCnyPerKvaMonth": None, "demandPriceCnyPerKwMonth": None}}

    async def scenario() -> None:
        repository = InMemoryCatalogRepository()
        repository._price_area_countries[uid(801)] = "XX"
        for number, voltage in ((811, "10kV"), (812, "35kV")):
            await repository.save("proxy-tariffs", tariff(number, voltage))
        context = test_access_context()
        app = FastAPI()
        # No local unlock is configured, as in a signed-in deployment.
        app.include_router(create_catalog_router(CatalogService(repository), None,
            access_gate=CatalogAccessGate(lambda _: context, allow_test=True)))
        app.add_exception_handler(CatalogRuntimeError, catalog_runtime_error_handler)
        base = "/api/v2/admin/catalog/proxy-tariffs/month-range"
        selection = {"countryCode": "XX", "month": "2026-07", "scopeType": "GLOBAL", "ownerOemId": None,
                     "priceAreaObjectIds": [uid(801)], "dimensions": {"voltageLevel": ["10kV"]}}
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test",
                                     headers={"X-YHCPower-Actor-Id": uid(1)}) as client:
            async def apply(operation: str):
                preview = await client.post(base+"/preview", json={"range": selection, "operation": operation})
                assert preview.status_code == 200, preview.text
                result = await client.post(f"{base}/{operation.lower()}", json={"range": selection,
                    "expectedFingerprint": preview.json()["fingerprint"]})
                assert result.status_code == 200, result.text
                return preview.json()["changeCount"]

            async def year():
                result = await client.get("/api/v2/admin/catalog/proxy-tariffs/published-year",
                                          params={"priceAreaObjectId": uid(801), "year": 2026})
                assert result.status_code == 200, result.text
                return tuple([row["data"]["voltageLevel"] for row in result.json()[key]] for key in ("items", "stoppedItems"))

            assert await apply("STOP") == 1
            assert await year() == (["35kV"], ["10kV"])
            assert await apply("STOP") == 0
            assert await apply("RESTORE") == 1
            assert await year() == (["10kV", "35kV"], [])
            restored = next(row for row in await repository.list("proxy-tariffs") if row["data"]["voltageLevel"] == "10kV")
            assert restored["data"] == tariff(811, "10kV")["data"]
            assert await apply("RESTORE") == 0

            confirm = {"range": selection, "expectedFingerprint": "0"*64}
            assert (await client.post(base+"/stop", json=confirm)).status_code == 409
            assert (await client.request("DELETE", base, json=confirm)).status_code == 404
            assert (await client.post(base.replace("proxy-tariffs", "tou-plans")+"/stop", json=confirm)).status_code == 404
            context["grants"][0]["operations"] = ["READ"]
            assert (await client.post(base+"/stop", json=confirm)).status_code == 403
            assert (await client.post(base+"/restore", json=confirm)).status_code == 403
    asyncio.run(scenario())
