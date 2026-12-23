from __future__ import annotations

import asyncio
import json
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import AsyncMock

import httpx
import pytest
from jsonschema import Draft202012Validator

from yhcpower_platform.catalog_runtime.models import CatalogDraftRequest, CatalogRuntimeError
from yhcpower_platform.catalog_runtime.repository import InMemoryCatalogRepository, PostgresCatalogRepository, _raise_current_formal_conflict
from yhcpower_platform.catalog_runtime.service import CatalogService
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


def uid(number: int) -> str:
    return f"00000000-0000-4000-8000-{number:012d}"


def record(
    category: str,
    object_number: int,
    release_number: int,
    data: dict[str, object],
    *,
    version: int = 1,
    status: str = "PUBLISHED",
    valid_from: str = "2025-01-01T00:00:00Z",
    valid_to: str | None = None,
    schema_version: str = "1.0.0",
    business_month: str | None = None,
) -> dict[str, object]:
    return {
        "release": {
            "contractVersion": "1.0.0", "categoryCode": category,
            "objectId": uid(object_number), "releaseId": uid(release_number),
            "version": version, "scopeType": "GLOBAL", "ownerOemId": None,
            "status": status, "validFrom": valid_from, "validTo": valid_to,
            "sourceRefs": [{"sourceId": uid(900), "sourceTypeCode": "SYNTHETIC_SOURCE", "locator": "synthetic://country-test"}],
            "createdAt": valid_from, "createdBy": uid(901),
            "publishedAt": valid_from, "publishedBy": uid(901),
            "schemaVersion": schema_version,
            **({"businessMonth":"2025-01"} if category=="REGION_PRICE_AREA_BINDING" else {}),
            **({"businessMonth":business_month} if business_month is not None else {}),
        },
        "data": data,
    }


async def seeded_service() -> CatalogService:
    repository = InMemoryCatalogRepository()
    records = [
        record("ADMIN_REGION", 1, 101, {"regionCode": "CN", "displayName": "中国", "level": "COUNTRY", "parentRegionReleaseId": None, "active": True}),
        record("ADMIN_REGION", 2, 102, {"regionCode": "CN_P_44", "displayName": "广东省", "level": "PROVINCE", "parentRegionReleaseId": uid(101), "active": True}),
        record("ADMIN_REGION", 3, 103, {"regionCode": "VN", "displayName": "越南", "level": "COUNTRY", "parentRegionReleaseId": None, "active": True}),
        record("ADMIN_REGION", 4, 104, {"regionCode": "VN_HN", "displayName": "河内市", "level": "PROVINCE", "parentRegionReleaseId": uid(103), "active": True}),
        record("PRICE_AREA", 11, 111, {"priceAreaCode": "CN_GD", "displayName": "广东省网"}),
        record("PRICE_AREA", 12, 112, {"priceAreaCode": "VN_HANOI", "displayName": "河内供电区域"}),
        record("REGION_PRICE_AREA_BINDING", 21, 121, {"regionObjectId": uid(2), "gridAreaObjectId": None, "priceAreaObjectId": uid(11), "coverageType": "PROVINCE_DEFAULT", "isDefault": True}, schema_version="2.0.0"),
        record("REGION_PRICE_AREA_BINDING", 22, 122, {"regionObjectId": uid(4), "gridAreaObjectId": None, "priceAreaObjectId": uid(12), "coverageType": "PROVINCE_DEFAULT", "isDefault": True}, schema_version="2.0.0"),
    ]
    for item in records:
        await repository.save("geo-grid", item)
    return CatalogService(repository)


def test_country_rename_relinks_owned_tree_and_physically_replaces_only_correction():
    async def run():
        service=await seeded_service()
        draft=await service.copy_to_draft('geo-grid',uid(101),uid(901))
        payload=CatalogDraftRequest.model_validate({
            'categoryCode':'ADMIN_REGION','objectId':uid(1),'scopeType':'GLOBAL','ownerOemId':None,
            'validFrom':draft['release']['validFrom'],'validTo':None,
            'sourceRefs':draft['release']['sourceRefs'],
            'data':{**draft['data'],'displayName':'中国（维护名称）'}})
        await service.update_draft('geo-grid',draft['release']['releaseId'],payload,uid(901))
        published=await service.publish('geo-grid',draft['release']['releaseId'],uid(901))
        assert published['release']['objectId']==uid(1)
        assert published['release'].get('businessMonth') is None
        assert await service.repository.get(uid(101)) is None
        province=await service.repository.get(uid(102))
        assert province[1]['data']['parentRegionReleaseId']==published['release']['releaseId']
        options=await service.list_published_geo_options('CN','2031-07-01T00:00:00Z')
        assert len(options['regions'])>=1
        assert (await service.repository.get(uid(104)))[1]['data']['parentRegionReleaseId']==uid(103)
    asyncio.run(run())


def test_geo_explicit_month_ignores_technical_timestamp_and_retains_stop():
    async def run():
        service=await seeded_service()
        for identity in (uid(121),uid(122)):
            kind,item=service.repository._records[identity]
            item['release'].update(businessMonth='2031-07',businessEndMonth=None,
                stoppedFromMonth='2031-09',validFrom='2099-01-01T00:00:00Z')
        july=await service.list_published_geo_options('CN','1900-01-01T00:00:00Z',business_month='2031-07')
        september=await service.list_published_geo_options('CN','2099-01-01T00:00:00Z',business_month='2031-09')
        assert len(july['priceAreas'])==1
        assert september['priceAreas']==[]
    asyncio.run(run())

def test_exact_history_keeps_country_authorization_after_referenced_region_correction():
    from fastapi import FastAPI
    from yhcpower_platform.catalog_access import CatalogAccessGate
    from yhcpower_platform.catalog_runtime.routes import create_catalog_router
    async def run():
        service=await seeded_service()
        old=record('TOU_PLAN',800,801,{'regionReleaseId':uid(102),'displayName':'Pinned history','periods':[]},schema_version='2.0.0')
        await service.repository.save('tou-plans',old)
        draft=await service.copy_to_draft('geo-grid',uid(102),uid(901))
        payload=CatalogDraftRequest.model_validate({'categoryCode':'ADMIN_REGION','objectId':uid(2),'scopeType':'GLOBAL','ownerOemId':None,
            'validFrom':draft['release']['validFrom'],'validTo':None,'sourceRefs':draft['release']['sourceRefs'],
            'data':{**draft['data'],'displayName':'Corrected province'}})
        await service.update_draft('geo-grid',draft['release']['releaseId'],payload,uid(901))
        await service.publish('geo-grid',draft['release']['releaseId'],uid(901))
        assert await service.repository.get(uid(102)) is None
        assert (await service.repository.get(uid(801)))[1]==old
        context=test_access_context();context['grants']=[]
        app=FastAPI();app.include_router(create_catalog_router(service,access_gate=CatalogAccessGate(lambda _:context,allow_test=True)))
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app),base_url='http://test') as client:
            response=await client.get(f'/api/v1/catalog/tou-plans/{uid(801)}')
            assert response.status_code==200
            assert response.json()['record']==old
            context['edition']['defaultCountry']='VN'
            denied=await client.get(f'/api/v1/catalog/tou-plans/{uid(801)}',params={'countryCode':'VN'})
            assert denied.status_code==403
    asyncio.run(run())

def test_memory_geo_correction_failure_rolls_back_authorization_identity(monkeypatch):
    async def run():
        service=await seeded_service()
        draft=await service.copy_to_draft('geo-grid',uid(102),uid(901))
        before=await service.repository.get(uid(102))
        def fail(_):
            raise RuntimeError('synthetic publication failure')
        monkeypatch.setattr(service.repository,'_register_published_country_time_zone',fail)
        with pytest.raises(RuntimeError,match='synthetic publication failure'):
            await service.publish('geo-grid',draft['release']['releaseId'],uid(901))
        assert await service.repository.get(uid(102))==before
        assert uid(102) not in service.repository._historical_region_countries
    asyncio.run(run())

def test_new_price_area_captures_explicit_country_before_binding_and_publication(tmp_path):
    async def run():
        service=await seeded_service()
        app=create_app(settings=Settings(environment='dev',version_manifest_path=tmp_path/'unused.json'),catalog_repository=service.repository)
        payload={'categoryCode':'PRICE_AREA','countryCode':'CN','objectId':None,'scopeType':'GLOBAL','ownerOemId':None,
            'validFrom':'2099-08-17T12:34:00Z','validTo':None,
            'sourceRefs':[{'sourceId':uid(999),'sourceTypeCode':'SYNTHETIC_SOURCE','locator':'synthetic://new-country-area'}],
            'data':{'priceAreaCode':'SYNTHETIC_NEW_AREA','displayName':'New actual area'}}
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app),base_url='http://test') as client:
            headers={'X-YHCPower-Actor-Id':uid(901)}
            created=await client.post('/api/v1/admin/catalog/geo-grid',json=payload,headers=headers)
            assert created.status_code==201,created.text
            identity=created.json()['release']
            assert (await service.repository.get_price_area_countries())[identity['objectId']]=='CN'
            published=await client.post(f"/api/v1/admin/catalog/geo-grid/{identity['releaseId']}/publish",headers=headers)
            assert published.status_code==200,published.text
            assert published.json()['release'].get('businessMonth') is None
    asyncio.run(run())

def test_admin_geo_list_only_returns_authorized_actual_countries(tmp_path):
    async def run():
        service=await seeded_service()
        context=test_access_context();context['grants'][0]['countryCodes']=['CN']
        app=_create_app(settings=Settings(environment='dev',version_manifest_path=tmp_path/'unused.json'),
            catalog_repository=service.repository,catalog_access_provider=lambda _:context,catalog_access_test_mode=True)
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app),base_url='http://test') as client:
            response=await client.get('/api/v1/admin/catalog/geo-grid',headers={'X-YHCPower-Actor-Id':uid(901)})
            assert response.status_code==200,response.text
            assert {r['release']['releaseId'] for r in response.json()['items']}=={uid(101),uid(102),uid(111),uid(121)}
    asyncio.run(run())

@pytest.mark.parametrize('reason',['DELETED','STOPPED'])
def test_geo_gap_does_not_restore_from_audit_publication_time(reason,monkeypatch):
    async def run():
        service=await seeded_service()
        service.repository._records[uid(121)][1]['release'].update(businessMonth='2031-07',publishedAt='2099-01-01T00:00:00Z')
        async def gaps(_):
            return [{'categoryCode':'REGION_PRICE_AREA_BINDING','scopeType':'GLOBAL','ownerOemId':None,
                'regionObjectId':uid(2),'coverageType':'PROVINCE_DEFAULT','validFrom':'2031-08-01T00:00:00Z',
                'validTo':None,'deletedAt':'1900-01-01T00:00:00Z','deletedReleaseId':uid(121),'reason':reason}]
        service.repository._geo_absences = await gaps(None)
        result=await service.list_published_geo_options('CN','2031-08-01T00:00:00Z',business_month='2031-08')
        assert result['priceAreas']==[]
    asyncio.run(run())


def test_country_options_keep_cn_and_hanoi_in_one_formal_catalog() -> None:
    async def scenario() -> None:
        service = await seeded_service()
        china = await service.list_published_geo_options("CN", "2025-07-01T00:00:00Z")
        vietnam = await service.list_published_geo_options("VN", "2025-07-01T00:00:00Z")

        assert {item["countryCode"] for item in china["countries"]} == {"CN", "VN"}
        assert [item["regionCode"] for item in china["regions"]] == ["CN_P_44"]
        assert [item["priceAreaCode"] for item in china["priceAreas"]] == ["CN_GD"]
        assert [item["regionCode"] for item in vietnam["regions"]] == ["VN_HN"]
        assert [item["priceAreaCode"] for item in vietnam["priceAreas"]] == ["VN_HANOI"]
        assert vietnam["regions"][0]["parentRegionObjectId"] == uid(3)

    asyncio.run(scenario())


def test_country_options_do_not_treat_inactive_prior_binding_as_live_conflict() -> None:
    """An inactive former area at the same effective time must not hide the live area."""
    async def scenario() -> None:
        service = await seeded_service()
        await service.repository.save("geo-grid", record(
            "REGION_PRICE_AREA_BINDING", 23, 123,
            {"regionObjectId": uid(2), "gridAreaObjectId": None,
             "priceAreaObjectId": uid(12), "coverageType": "PROVINCE_DEFAULT", "isDefault": True},
            status="INACTIVE", schema_version="2.0.0",
        ))

        china = await service.list_published_geo_options("CN", "2025-07-01T00:00:00Z")
        assert [item["priceAreaCode"] for item in china["priceAreas"]] == ["CN_GD"]

    asyncio.run(scenario())


def test_postgres_geo_absence_query_binds_effective_at_as_datetime() -> None:
    async def scenario() -> None:
        repository = PostgresCatalogRepository("postgresql://unused")
        connection = AsyncMock()
        connection.fetch.return_value = []
        repository._connection = AsyncMock(return_value=connection)

        assert await repository.list_geo_current_absences("2025-07-01T00:00:00Z") == []
        bound = connection.fetch.await_args.args[1]
        assert isinstance(bound, datetime)
        assert bound == datetime(2025, 7, 1, tzinfo=timezone.utc)

    asyncio.run(scenario())


def test_post_delete_republication_can_backfill_price_area_start() -> None:
    async def scenario() -> None:
        class ReadOnlyTransaction:
            async def __aenter__(self):
                return self

            async def __aexit__(self, *_args):
                return False

        repository = PostgresCatalogRepository("postgresql://unused")
        connection = AsyncMock()
        connection.transaction = lambda **_kwargs: ReadOnlyTransaction()
        published_after_delete = datetime(2026, 10, 1, tzinfo=timezone.utc)
        deleted_at = datetime(2026, 9, 1, tzinfo=timezone.utc)
        connection.fetch.return_value = [{
            "category_code": "PRICE_AREA", "scope_type": "GLOBAL", "owner_oem_id": None,
            "price_area_code": "PA_TEST", "status": "PUBLISHED", "valid_to": None,
            "valid_from": datetime(2025, 12, 1, tzinfo=timezone.utc),
            "published_at": published_after_delete,
        }]

        def prior_gap_only(query, *_args):
            assert "gap.deleted_at" in query
            assert _args[-1] == published_after_delete
            return _args[-1] <= deleted_at

        connection.fetchval.side_effect = prior_gap_only
        repository._connection = AsyncMock(return_value=connection)
        repository._hydrate = AsyncMock(return_value={"release": {"releaseId": uid(800)}})
        result = await repository.get_latest_published_geo_object(uid(801))
        assert result is not None and result["release"]["releaseId"] == uid(800)

    asyncio.run(scenario())


def test_country_v2_publish_registers_one_formal_iana_time_zone() -> None:
    async def scenario() -> None:
        repository = InMemoryCatalogRepository()
        service = CatalogService(repository)
        request = CatalogDraftRequest.model_validate({
            "categoryCode": "ADMIN_REGION", "objectId": None,
            "scopeType": "GLOBAL", "ownerOemId": None,
            "validFrom": "2026-06-01T00:00:00Z", "validTo": None,
            "sourceRefs": [{"sourceId": uid(900), "sourceTypeCode": "SYNTHETIC_SOURCE",
                            "locator": "synthetic://country-time-zone"}],
            "data": {"regionCode": "ZZ", "displayName": "Synthetic country",
                     "level": "COUNTRY", "parentRegionReleaseId": None,
                     "active": True, "timeZone": "Etc/UTC"},
        })
        draft = await service.create_draft("geo-grid", request, uid(901), schema_version="2.0.0")
        published = await service.publish("geo-grid", draft["release"]["releaseId"], uid(901))
        assert published["data"]["timeZone"] == "Etc/UTC"
        await repository.save("geo-grid", record("ADMIN_REGION", 310, 311,
            {"regionCode": "ZZ_TEST", "displayName": "Synthetic region", "level": "PROVINCE",
             "parentRegionReleaseId": published["release"]["releaseId"], "active": True}))
        await repository.save("geo-grid", record("PRICE_AREA", 320, 321,
            {"priceAreaCode": "ZZ_TEST", "displayName": "Synthetic area"}))
        await repository.save("geo-grid", record("REGION_PRICE_AREA_BINDING", 330, 331,
            {"regionObjectId": uid(310), "gridAreaObjectId": None,
             "priceAreaObjectId": uid(320), "coverageType": "PROVINCE_DEFAULT",
             "isDefault": True}, schema_version="2.0.0"))
        selection = await service.select_price_area_effective(
            "tou-plans", uid(320), "2026-06", country_code="ZZ")
        assert (selection["status"], selection["timeZone"]) == ("MISSING", "Etc/UTC")

    asyncio.run(scenario())


def test_postgres_country_v2_persists_and_hydrates_iana_time_zone() -> None:
    async def scenario() -> None:
        repository = PostgresCatalogRepository("unused")
        connection = AsyncMock()
        data = {"regionCode": "ZZ", "displayName": "Synthetic country",
                "level": "COUNTRY", "parentRegionReleaseId": None,
                "active": True, "timeZone": "Etc/UTC"}
        await repository._insert_geo(connection, "ADMIN_REGION", uid(510), data, "2.0.0")
        query, *args = connection.execute.await_args.args
        assert "time_zone" in query
        assert args[-1] == "Etc/UTC"
        connection.fetchrow.return_value = {
            "region_code": "ZZ", "display_name": "Synthetic country",
            "region_level": "COUNTRY", "parent_region_release_id": None,
            "active": True, "time_zone": "Etc/UTC",
        }
        hydrated = await repository._hydrate_geo(connection, "ADMIN_REGION", uid(510), "2.0.0")
        assert hydrated == data
        legacy = await repository._hydrate_geo(connection, "ADMIN_REGION", uid(510), "1.0.0")
        assert "timeZone" not in legacy

    asyncio.run(scenario())


def test_country_v2_contract_is_strict_and_referenced_by_admin_api() -> None:
    root = Path(__file__).resolve().parents[3]
    schema = json.loads((root / "contracts/geo-grid/v2/schema.json").read_text(encoding="utf-8"))
    definition = schema["$defs"]["CountryAdminRegionData"]
    validator = Draft202012Validator(definition)
    valid = {"regionCode": "ZZ", "displayName": "Synthetic country",
             "level": "COUNTRY", "parentRegionReleaseId": None,
             "active": True, "timeZone": "Etc/UTC"}
    assert list(validator.iter_errors(valid)) == []
    assert list(validator.iter_errors({key: value for key, value in valid.items() if key != "timeZone"})) == []
    assert list(validator.iter_errors({key: value for key, value in valid.items() if key != "regionCode"}))
    assert list(validator.iter_errors({**valid, "level": "PROVINCE"}))
    assert list(validator.iter_errors({**valid, "extra": True}))
    api = json.loads((root / "contracts/openapi/backend-catalog-api.v2.json").read_text(encoding="utf-8"))
    assert {item["$ref"] for item in api["components"]["schemas"]["V2CatalogRecord"]["oneOf"]} >= {
        "../geo-grid/v2/schema.json#/$defs/CountryAdminRegionReleaseRecord",
    }


def test_country_v2_uses_existing_generic_admin_draft_and_publish_routes(tmp_path: Path) -> None:
    manifest = tmp_path / "version.json"
    manifest.write_text(json.dumps({
        "contractVersion": "1.0.0", "applicationVersion": "0.1.0", "gitCommit": "2" * 40,
        "buildId": "test", "artifactSha256": "3" * 64, "builtAt": "2026-01-01T00:00:00Z",
        "schemaVersion": "0004",
    }), encoding="utf-8")

    async def scenario() -> None:
        repository = InMemoryCatalogRepository()
        app = create_app(settings=Settings(environment="dev", version_manifest_path=manifest),
                         catalog_repository=repository)
        headers = {"X-YHCPower-Actor-Id": uid(901)}
        payload = {
            "categoryCode": "ADMIN_REGION", "objectId": None,
            "scopeType": "GLOBAL", "ownerOemId": None,
            "validFrom": "2026-06-01T00:00:00Z", "validTo": None,
            "sourceRefs": [{"sourceId": uid(900), "sourceTypeCode": "SYNTHETIC_SOURCE",
                            "locator": "synthetic://country-api"}],
            "data": {"regionCode": "ZZ", "displayName": "Synthetic country",
                     "level": "COUNTRY", "parentRegionReleaseId": None,
                     "active": True, "timeZone": "Etc/UTC"},
        }
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            draft = await client.post("/api/v2/admin/catalog/geo-grid",
                                      params={"schemaVersion": "2.0.0"},
                                      json=payload, headers=headers)
            assert draft.status_code == 201, draft.text
            assert draft.json()["release"]["schemaVersion"] == "2.0.0"
            release_id = draft.json()["release"]["releaseId"]
            published = await client.post(f"/api/v1/admin/catalog/geo-grid/{release_id}/publish",
                                          headers=headers)
            assert published.status_code == 200, published.text
            assert published.json()["data"]["timeZone"] == "Etc/UTC"

    asyncio.run(scenario())


def test_inactivated_latest_country_area_binding_does_not_revive_older_value() -> None:
    async def scenario() -> None:
        service = await seeded_service()
        await service.repository.save("geo-grid", record(
            "REGION_PRICE_AREA_BINDING", 22, 222,
            {"regionObjectId": uid(4), "gridAreaObjectId": None, "priceAreaObjectId": uid(12), "coverageType": "PROVINCE_DEFAULT", "isDefault": True},
            version=2, status="INACTIVE", valid_from="2025-06-01T00:00:00Z", schema_version="2.0.0",
        ))
        result = await service.list_published_geo_options("VN", "2025-07-01T00:00:00Z")
        assert result["priceAreas"] == []

    asyncio.run(scenario())


def test_cross_country_price_area_binding_is_not_exposed_as_current() -> None:
    async def scenario() -> None:
        service = await seeded_service()
        await service.repository.save("geo-grid", record(
            "REGION_PRICE_AREA_BINDING", 23, 123,
            {"regionObjectId": uid(4), "gridAreaObjectId": None, "priceAreaObjectId": uid(11), "coverageType": "COMBINATION", "isDefault": False},
            schema_version="2.0.0",
        ))
        with pytest.raises(CatalogRuntimeError) as raised:
            await service.list_published_geo_options("VN", "2025-07-01T00:00:00Z")
        assert raised.value.code == "COUNTRY_SCOPE_CONFLICT"

    asyncio.run(scenario())


def test_expired_newer_area_does_not_revive_older_area_version() -> None:
    async def scenario() -> None:
        service = await seeded_service()
        await service.repository.save("geo-grid", record(
            "PRICE_AREA", 12, 212, {"priceAreaCode": "VN_HANOI", "displayName": "河内新版"},
            version=2, valid_from="2025-06-01T00:00:00Z", valid_to="2025-08-01T00:00:00Z",
        ))
        july = await service.list_published_geo_options("VN", "2025-07-01T00:00:00Z")
        august = await service.list_published_geo_options("VN", "2025-08-01T00:00:00Z")
        assert [item["displayName"] for item in july["priceAreas"]] == ["河内新版"]
        assert august["priceAreas"] == []

    asyncio.run(scenario())


def test_current_geo_options_api_selects_country_without_new_live_endpoint_version(tmp_path: Path) -> None:
    manifest = tmp_path / "version.json"
    manifest.write_text(json.dumps({
        "contractVersion": "1.0.0", "applicationVersion": "0.1.0", "gitCommit": "2" * 40,
        "buildId": "test", "artifactSha256": "3" * 64, "builtAt": "2026-01-01T00:00:00Z",
        "schemaVersion": "0004",
    }), encoding="utf-8")

    async def scenario() -> None:
        service = await seeded_service()
        app = create_app(settings=Settings(environment="dev", version_manifest_path=manifest),
                         catalog_repository=service.repository)
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            response = await client.get("/api/v2/catalog/geo-grid/options", params={
                "countryCode": "VN", "effectiveAt": "2025-07-01T00:00:00Z",
            })
            assert response.status_code == 200, response.text
            assert response.json()["countryCode"] == "VN"
            assert [item["priceAreaCode"] for item in response.json()["priceAreas"]] == ["VN_HANOI"]
            missing = await client.get("/api/v2/catalog/geo-grid/options", params={
                "countryCode": "US", "effectiveAt": "2025-07-01T00:00:00Z",
            })
            assert missing.status_code == 200
            assert missing.json()["status"] == "MISSING"
            bad = await client.get("/api/v2/catalog/geo-grid/options", params={
                "countryCode": "C1", "effectiveAt": "2025-07-01T00:00:00Z",
            })
            assert bad.status_code == 422
            assert bad.json()["code"] == "SCHEMA_INVALID"
            resolution = {
                "contractVersion": "2.0.0", "businessMonth": "2025-07", "effectiveAt": "2025-07-01T00:00:00Z",
                "scope": {"scopeType": "GLOBAL", "ownerOemId": None},
                "countryCode": "VN", "provinceObjectId": uid(4),
                "cityObjectId": None, "countyObjectId": None,
                "gridAreaObjectId": None, "priceAreaObjectId": None,
            }
            resolved = await client.post("/api/v2/catalog/geo-grid/resolve", json=resolution)
            assert resolved.status_code == 200, resolved.text
            assert resolved.json()["priceAreaObjectId"] == uid(12)
            missing_country = await client.post("/api/v2/catalog/geo-grid/resolve", json={
                key: value for key, value in resolution.items() if key != "countryCode"
            })
            assert missing_country.status_code == 422
            assert missing_country.json()["code"] == "SCHEMA_INVALID"
            china = await client.post("/api/v2/catalog/geo-grid/resolve", json={
                **resolution, "countryCode": "CN", "provinceObjectId": uid(2),
            })
            assert china.status_code == 200 and china.json()["priceAreaObjectId"] == uid(11)
            foreign = await client.post("/api/v2/catalog/geo-grid/resolve", json={
                **resolution, "provinceObjectId": uid(2),
            })
            assert foreign.status_code == 409
            assert foreign.json()["code"] == "COUNTRY_SCOPE_CONFLICT"

    asyncio.run(scenario())


def test_v2_region_resolution_accepts_hanoi_and_rejects_cross_country_selection() -> None:
    async def scenario() -> None:
        service = await seeded_service()
        vietnam = await service.resolve_price_area(
            country_code="VN", province_object_id=uid(4), city_object_id=None,
            county_object_id=None, grid_area_object_id=None,
            effective_at="2025-07-01T00:00:00Z",
        )
        assert vietnam["status"] == "RESOLVED"
        assert vietnam["priceAreaObjectId"] == uid(12)
        with pytest.raises(CatalogRuntimeError) as raised:
            await service.resolve_price_area(
                country_code="VN", province_object_id=uid(2), city_object_id=None,
                county_object_id=None, grid_area_object_id=None,
                effective_at="2025-07-01T00:00:00Z",
            )
        assert raised.value.code == "COUNTRY_SCOPE_CONFLICT"
        with pytest.raises(CatalogRuntimeError) as absent_country:
            await service.resolve_price_area(
                province_object_id=uid(4), city_object_id=None,
                county_object_id=None, grid_area_object_id=None,
                effective_at="2025-07-01T00:00:00Z",
            )
        assert absent_country.value.code == "COUNTRY_REQUIRED"

    asyncio.run(scenario())


def test_explicit_removed_price_area_is_missing_not_foreign_country() -> None:
    async def scenario() -> None:
        service = await seeded_service()
        missing = await service.resolve_price_area(
            country_code="VN", province_object_id=uid(4), city_object_id=None,
            county_object_id=None, grid_area_object_id=None,
            requested_price_area_object_id=uid(999), effective_at="2025-07-01T00:00:00Z",
        )
        assert missing["status"] == "MISSING"
        missing_region = await service.resolve_price_area(
            country_code="VN", province_object_id=uid(999), city_object_id=None,
            county_object_id=None, grid_area_object_id=None,
            effective_at="2025-07-01T00:00:00Z",
        )
        assert missing_region["status"] == "MISSING"
        with pytest.raises(CatalogRuntimeError) as foreign:
            await service.resolve_price_area(
                country_code="VN", province_object_id=uid(4), city_object_id=None,
                county_object_id=None, grid_area_object_id=None,
                requested_price_area_object_id=uid(11), effective_at="2025-07-01T00:00:00Z",
            )
        assert foreign.value.code == "COUNTRY_SCOPE_CONFLICT"

    asyncio.run(scenario())


def test_synthetic_third_country_reuses_geo_and_tou_catalog_paths() -> None:
    """ZZ is a test identity, not a published real-country tariff or policy."""

    async def scenario() -> None:
        repository = InMemoryCatalogRepository(country_time_zones={"ZZ": "Etc/UTC"})
        for item in (
            record("ADMIN_REGION", 300, 301, {"regionCode": "ZZ", "displayName": "Synthetic country",
                "level": "COUNTRY", "parentRegionReleaseId": None, "active": True}),
            record("ADMIN_REGION", 310, 311, {"regionCode": "ZZ_TEST", "displayName": "Synthetic region",
                "level": "PROVINCE", "parentRegionReleaseId": uid(301), "active": True}),
            record("PRICE_AREA", 320, 321, {"priceAreaCode": "ZZ_TEST", "displayName": "Synthetic area"}),
            record("REGION_PRICE_AREA_BINDING", 330, 331, {"regionObjectId": uid(310),
                "gridAreaObjectId": None, "priceAreaObjectId": uid(320),
                "coverageType": "PROVINCE_DEFAULT", "isDefault": True}, schema_version="2.0.0"),
        ):
            await repository.save("geo-grid", item)
        await repository.save("tou-plans", record("TOU_PLAN", 340, 341,
            {"priceAreaObjectId": uid(320), "applicableCities": [],
             "applicableUserCategories": [], "applicableUserTypes": [],
             "periods": [{"month": 6, "dayTypeCode": "ALL_DAYS", "startMinute": 0,
                          "endMinute": 1440, "tierCode": "FLAT", "order": 1}]},
            valid_from="2026-06-01T00:00:00Z", schema_version="3.0.0", business_month="2026-06"))
        service = CatalogService(repository)
        options = await service.list_published_geo_options("ZZ", "2026-06-01T00:00:00Z")
        assert [item["priceAreaObjectId"] for item in options["priceAreas"]] == [uid(320)]
        resolved = await service.resolve_price_area(country_code="ZZ", province_object_id=uid(310),
            city_object_id=None, county_object_id=None, grid_area_object_id=None,
            effective_at="2026-06-01T00:00:00Z")
        assert resolved["priceAreaObjectId"] == uid(320)
        tou = await service.select_price_area_effective("tou-plans", uid(320), "2026-06", country_code="ZZ")
        assert (tou["status"], tou["countryCode"], tou["timeZone"]) == ("RESOLVED", "ZZ", "Etc/UTC")
        with pytest.raises(CatalogRuntimeError) as wrong_country:
            await service.select_price_area_effective("tou-plans", uid(320), "2026-06", country_code="CN")
        assert wrong_country.value.code == "COUNTRY_SCOPE_CONFLICT"

    asyncio.run(scenario())


def test_physical_delete_absence_hides_old_binding_from_country_options() -> None:
    async def scenario() -> None:
        service = await seeded_service()
        service.repository._geo_absences = [{
            "categoryCode": "REGION_PRICE_AREA_BINDING", "scopeType": "GLOBAL",
            "ownerOemId": None, "regionObjectId": uid(4),
            "coverageType": "PROVINCE_DEFAULT", "validFrom": "2025-01-01T00:00:00Z",
            "validTo": None, "deletedAt": "2025-06-01T00:00:00Z",
        }]
        result = await service.list_published_geo_options("VN", "2025-07-01T00:00:00Z")
        assert result["priceAreas"] == []

        await service.repository.save("geo-grid", record(
            "REGION_PRICE_AREA_BINDING", 24, 124,
            {"regionObjectId": uid(4), "gridAreaObjectId": None,
             "priceAreaObjectId": uid(12), "coverageType": "PROVINCE_DEFAULT", "isDefault": True},
            valid_from="2025-07-01T00:00:00Z", schema_version="2.0.0",
        ))
        restored = await service.list_published_geo_options("VN", "2025-08-01T00:00:00Z")
        assert [item["priceAreaCode"] for item in restored["priceAreas"]] == ["VN_HANOI"]

    asyncio.run(scenario())


def test_geo_stop_is_visible_in_formal_resolution_until_new_effective_publication() -> None:
    async def scenario() -> None:
        service = await seeded_service()
        repository = service.repository
        gap = {"categoryCode": "PRICE_AREA", "scopeType": "GLOBAL", "ownerOemId": None,
               "priceAreaCode": "VN_HANOI", "validFrom": "2026-02-01T00:00:00Z",
               "validTo": None, "deletedAt": "2026-02-02T00:00:00Z", "reason": "STOPPED"}

        repository._geo_absences = [gap]

        async def resolve(at: str):
            return await service.resolve_price_area(
                country_code="VN", province_object_id=uid(4), city_object_id=None,
                county_object_id=None, grid_area_object_id=None, effective_at=at)

        january = await resolve("2026-01-15T00:00:00Z")
        february = await resolve("2026-02-15T00:00:00Z")
        assert january["status"] == "RESOLVED"
        assert february["status"] == "STOPPED"
        selected = await service.resolve_price_area(
            country_code="VN", province_object_id=uid(4), city_object_id=None,
            county_object_id=None, grid_area_object_id=None,
            requested_price_area_object_id=uid(12), effective_at="2026-02-15T00:00:00Z")
        assert selected["status"] == "STOPPED"
        old = await repository.get(uid(112))
        assert old is not None
        old[1]["release"]["status"] = "INACTIVE"
        await repository.replace("geo-grid", old[1])
        backfill = record("PRICE_AREA", 12, 212,
                          {"priceAreaCode": "VN_HANOI", "displayName": "旧月修订"})
        backfill["release"]["publishedAt"] = "2026-02-03T00:00:00Z"
        await repository.save("geo-grid", backfill)
        assert (await service.list_published_geo_options("VN", "2026-02-15T00:00:00Z"))["priceAreas"] == []
        assert (await resolve("2026-02-15T00:00:00Z"))["status"] == "STOPPED"
        backfill["release"]["status"] = "INACTIVE"
        await repository.replace("geo-grid", backfill)
        new = record("PRICE_AREA", 12, 312,
                     {"priceAreaCode": "VN_HANOI", "displayName": "三月重发"},
                     valid_from="2026-03-01T00:00:00Z")
        new["release"]["publishedAt"] = "2026-03-02T00:00:00Z"
        await repository.save("geo-grid", new)
        assert (await resolve("2026-03-15T00:00:00Z"))["status"] == "RESOLVED"

    asyncio.run(scenario())


def test_deleted_country_admin_region_does_not_fall_back_to_older_release() -> None:
    async def scenario() -> None:
        service = await seeded_service()
        await service.repository.save("geo-grid", record(
            "ADMIN_REGION", 3, 133,
            {"regionCode": "VN", "displayName": "越南（新版）", "level": "COUNTRY",
             "parentRegionReleaseId": None, "active": True},
            version=2, valid_from="2025-06-01T00:00:00Z",
        ))
        # The latest release was physically deleted; the old release remains
        # for history, while the formal deletion gap prevents a current fallback.
        service.repository._records.pop(uid(133))
        service.repository._geo_absences = [{
            "categoryCode": "ADMIN_REGION", "scopeType": "GLOBAL", "ownerOemId": None,
            "regionCode": "VN", "validFrom": "2025-06-01T00:00:00Z",
            "validTo": None, "deletedAt": "2025-07-01T00:00:00Z",
        }]
        options = await service.list_published_geo_options("VN", "2025-07-01T00:00:00Z")
        assert options["status"] == "MISSING"
        assert [item["countryCode"] for item in options["countries"]] == ["CN"]
        with pytest.raises(CatalogRuntimeError) as absent:
            await service.resolve_price_area(
                country_code="VN", province_object_id=uid(4), city_object_id=None,
                county_object_id=None, grid_area_object_id=None,
                effective_at="2025-07-01T00:00:00Z",
            )
        assert absent.value.code == "COUNTRY_SCOPE_CONFLICT"

    asyncio.run(scenario())


def test_country_options_keep_historical_area_when_region_was_imported_later() -> None:
    async def scenario() -> None:
        service = await seeded_service()
        for item in await service.repository.list("geo-grid"):
            if item["release"]["categoryCode"] in ("PRICE_AREA", "REGION_PRICE_AREA_BINDING"):
                item["release"]["validFrom"] = "2023-01-01T00:00:00Z"
                await service.repository.replace("geo-grid", item)
        result = await service.list_published_geo_options("VN", "2023-07-01T00:00:00Z")
        assert [item["regionCode"] for item in result["regions"]] == ["VN_HN"]
        assert [item["priceAreaCode"] for item in result["priceAreas"]] == ["VN_HANOI"]

    asyncio.run(scenario())


def test_cross_country_binding_has_structured_block_before_publish() -> None:
    async def scenario() -> None:
        service = await seeded_service()
        proposed = record(
            "REGION_PRICE_AREA_BINDING", 25, 125,
            {"regionObjectId": uid(4), "gridAreaObjectId": None,
             "priceAreaObjectId": uid(11), "coverageType": "COMBINATION", "isDefault": False},
            status="DRAFT", schema_version="2.0.0",
        )
        proposed["release"]["publishedAt"] = None
        proposed["release"]["publishedBy"] = None
        issues = await service.validate_record(proposed)
        assert any(issue.code == "COUNTRY_SCOPE_CONFLICT" and issue.severity == "BLOCK" for issue in issues)

    asyncio.run(scenario())


def test_moved_region_cannot_make_fixed_price_area_appear_in_other_country() -> None:
    async def scenario() -> None:
        service = await seeded_service()
        await service.repository.save("geo-grid", record(
            "ADMIN_REGION", 4, 204,
            {"regionCode": "VN_HN", "displayName": "河内市", "level": "PROVINCE",
             "parentRegionReleaseId": uid(101), "active": True},
            version=2,
        ))
        with pytest.raises(CatalogRuntimeError) as raised:
            await service.list_published_geo_options("CN", "2025-07-01T00:00:00Z")
        assert raised.value.code == "COUNTRY_SCOPE_CONFLICT"

    asyncio.run(scenario())


def test_in_memory_publish_assigns_country_identity_for_new_area() -> None:
    async def scenario() -> None:
        service = await seeded_service()
        await service.repository.save("geo-grid", record(
            "PRICE_AREA", 13, 113, {"priceAreaCode": "VN_NEW", "displayName": "越南新区域"}))
        draft = record(
            "REGION_PRICE_AREA_BINDING", 26, 126,
            {"regionObjectId": uid(4), "gridAreaObjectId": None,
             "priceAreaObjectId": uid(13), "coverageType": "COMBINATION", "isDefault": False},
            status="DRAFT", schema_version="2.0.0",
        )
        await service.repository.save("geo-grid", draft)
        draft["release"]["status"] = "PUBLISHED"
        await service.repository.replace("geo-grid", draft)
        assert (await service.repository.get_price_area_countries())[uid(13)] == "VN"

    asyncio.run(scenario())


@pytest.mark.parametrize("sql_message", ["COUNTRY_SCOPE_CONFLICT", "COUNTRY_SCOPE_UNRESOLVED"])
def test_database_country_guard_returns_controlled_business_conflict(sql_message: str) -> None:
    class SimulatedPostgresError(Exception):
        message = sql_message

    with pytest.raises(CatalogRuntimeError) as raised:
        _raise_current_formal_conflict(SimulatedPostgresError())
    assert raised.value.code == sql_message
    assert raised.value.status_code == 409


@pytest.mark.parametrize("boundary", ["businessEndMonth", "stoppedFromMonth"])
def test_geo_base_explicit_end_is_selected_without_requiring_country_month(boundary):
    async def run():
        service=await seeded_service()
        area=service.repository._records[uid(111)][1]
        area['release'].update(businessMonth='2031-06', **{boundary:'2031-08'})
        july=await service.list_published_geo_options('CN','2099-01-01T00:00:00Z',business_month='2031-07')
        august=await service.list_published_geo_options('CN','1900-01-01T00:00:00Z',business_month='2031-08')
        assert [a['priceAreaCode'] for a in july['priceAreas']]==['CN_GD']
        assert august['priceAreas']==[]
        assert 'CN' in [c['countryCode'] for c in august['countries']]
    asyncio.run(run())


@pytest.mark.parametrize("action", ["publish", "update_draft"])
def test_publish_rejects_draft_country_changed_after_route_authorization(tmp_path, monkeypatch, action):
    from copy import deepcopy
    from yhcpower_platform.catalog_runtime.service import CatalogService
    async def run():
        service=await seeded_service()
        payload=CatalogDraftRequest.model_validate(dict(categoryCode='TOU_PLAN',objectId=None,scopeType='GLOBAL',ownerOemId=None,
            validFrom='2031-07-01T00:00:00Z',validTo=None,businessMonth='2031-07',sourceRefs=[dict(sourceId=uid(900),sourceTypeCode='SYNTHETIC_SOURCE',locator='synthetic://auth-race')],
            data=dict(priceAreaObjectId=uid(11),priceAreaReleaseId=uid(111),displayName='Synthetic scope race',applicableCities=[],applicableUserCategories=[],applicableUserTypes=[],periods=[dict(month=7,dayTypeCode='ALL_DAYS',startMinute=0,endMinute=1440,tierCode='FLAT',order=1)])))
        draft=await service.create_draft('tou-plans',payload,uid(901),schema_version='3.0.0')
        context=test_access_context();context['grants'][0]['countryCodes']=['CN']
        original_action=getattr(CatalogService,action)
        original_update=CatalogService.update_draft
        entered=asyncio.Event();changed=asyncio.Event()
        async def barrier(self,*args,**kwargs):
            entered.set();await changed.wait()
            return await original_action(self,*args,**kwargs)
        monkeypatch.setattr(CatalogService,action,barrier)
        app=_create_app(settings=Settings(environment='dev',version_manifest_path=tmp_path/'unused.json'),catalog_repository=service.repository,catalog_access_provider=lambda _:context,catalog_access_test_mode=True)
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app),base_url='http://test') as client:
            endpoint=f"/api/v1/admin/catalog/tou-plans/{draft['release']['releaseId']}"
            call=client.post(endpoint+'/publish',headers={'X-YHCPower-Actor-Id':uid(901)}) if action=='publish' else client.put(endpoint,json=payload.model_dump(by_alias=True,mode='json'),headers={'X-YHCPower-Actor-Id':uid(901)})
            pending=asyncio.create_task(call)
            await asyncio.wait_for(entered.wait(),2)
            # A second authorized maintainer saves the same mutable draft while
            # the CN-only request is paused after its route authorization.
            moved=payload.model_copy(update={'data':{**deepcopy(payload.data),'priceAreaObjectId':uid(12),'priceAreaReleaseId':uid(112)}})
            await original_update(service,'tou-plans',draft['release']['releaseId'],moved,uid(902))
            changed.set();response=await pending
            assert response.status_code==409,response.text
            assert response.json()['code']=='VERSION_CONFLICT'
        assert (await service.repository.get(draft['release']['releaseId']))[1]['release']['status']=='DRAFT'
    asyncio.run(run())


def test_authorization_country_cannot_override_existing_area_identity():
    async def run():
        service=await seeded_service()
        spoof={'release':{'categoryCode':'RETAIL_TOU_TARIFF'},'data':{'countryCode':'CN','priceAreaObjectId':uid(12)}}
        with pytest.raises(CatalogRuntimeError) as error:
            await service.record_country(spoof)
        assert error.value.code=='COUNTRY_SCOPE_CONFLICT'
    asyncio.run(run())


@pytest.mark.parametrize("stopped", [None, "2031-07"])
def test_base_name_correction_preserves_explicit_window_and_identity_timestamp(stopped):
    async def run():
        service=await seeded_service()
        old=service.repository._records[uid(111)][1]
        old['release'].update(validFrom='2099-08-17T12:34:00Z',businessMonth='2031-06',businessEndMonth='2031-08',stoppedFromMonth=stopped)
        draft=await service.copy_to_draft('geo-grid',uid(111),uid(901))
        payload=CatalogDraftRequest.model_validate(dict(categoryCode='PRICE_AREA',objectId=uid(11),scopeType='GLOBAL',ownerOemId=None,
            validFrom=draft['release']['validFrom'],validTo=None,sourceRefs=draft['release']['sourceRefs'],data={**draft['data'],'displayName':'Corrected explicit segment'}))
        await service.update_draft('geo-grid',draft['release']['releaseId'],payload,uid(901))
        published=await service.publish('geo-grid',draft['release']['releaseId'],uid(901))
        assert await service.repository.get(uid(111)) is None
        assert published['release']['validFrom']=='2099-08-17T12:34:00Z'
        assert published['release']['businessMonth']=='2031-06'
        assert published['release']['businessEndMonth']=='2031-08'
        assert published['release'].get('stoppedFromMonth')==stopped
        assert (await service.list_published_geo_options('CN','1900-01-01T00:00:00Z',business_month='2031-08'))['priceAreas']==[]
    asyncio.run(run())


@pytest.mark.parametrize('boundary,month',[('businessEndMonth','2031-08'),('stoppedFromMonth','2031-07'),('future','2031-06')])
def test_explicit_region_window_still_applies_after_name_correction(boundary,month,monkeypatch):
    async def run():
        service=await seeded_service()
        old=service.repository._records[uid(102)][1]
        old['release'].update(businessMonth='2031-07')
        if boundary!='future':old['release'][boundary]=month
        if boundary=='stoppedFromMonth':
            service.repository._geo_absences=[dict(categoryCode='ADMIN_REGION',scopeType='GLOBAL',ownerOemId=None,regionCode='CN_P_44',validFrom='2031-07-01T00:00:00Z',validTo=None,deletedReleaseId=uid(102),reason='STOPPED')]
        draft=await service.copy_to_draft('geo-grid',uid(102),uid(901))
        request=CatalogDraftRequest.model_validate(dict(categoryCode='ADMIN_REGION',objectId=uid(2),scopeType='GLOBAL',ownerOemId=None,validFrom=draft['release']['validFrom'],validTo=None,sourceRefs=draft['release']['sourceRefs'],data={**draft['data'],'displayName':'Corrected bounded region'}))
        await service.update_draft('geo-grid',draft['release']['releaseId'],request,uid(901))
        await service.publish('geo-grid',draft['release']['releaseId'],uid(901))
        selected=await service.list_published_geo_options('CN','2099-01-01T00:00:00Z',business_month=month)
        assert selected['regions']==[]
        assert 'CN' in [c['countryCode'] for c in selected['countries']]
        resolved=await service.resolve_price_area(country_code='CN',province_object_id=uid(2),city_object_id=None,county_object_id=None,grid_area_object_id=None,effective_at='2099-01-01T00:00:00Z',business_month=month)
        assert resolved['priceAreaObjectId'] is None
        assert resolved['status']==('STOPPED' if boundary=='stoppedFromMonth' else 'MISSING')
    asyncio.run(run())
