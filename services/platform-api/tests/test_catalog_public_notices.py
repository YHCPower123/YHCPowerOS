"""Keep all catalog packages at business-1. Attest only a scoped explicit detail read."""
import asyncio
from copy import deepcopy
import json
from pathlib import Path

import httpx
import pytest

from test_catalog_business_projection import SCHEMA, source
from yhcpower_platform.main import create_app
from yhcpower_platform.settings import Settings
from yhcpower_platform.catalog_distribution.projection import project_snapshot
from yhcpower_platform.catalog_distribution.public_notices import public_notice
from yhcpower_platform.catalog_runtime.repository import InMemoryCatalogRepository

EXPECTED = json.loads((SCHEMA.parent/'tests/shandong-implementation.json').read_text(encoding='utf-8'))
REGISTRY = json.loads((Path(__file__).parents[1]/'src/yhcpower_platform/catalog_distribution/verified_tariff_notices.json').read_text(encoding='utf-8'))
NOTICE, = [item['publicNotice'] for item in REGISTRY if item['release']['releaseId']==EXPECTED['release']['releaseId']]


def sample():
    snapshot = source()
    row = deepcopy(EXPECTED)
    row.pop('projection')
    row['release']['sourceRefs'][0].update(locator=NOTICE['url'], notes='INTERNAL_NOTE')
    snapshot['catalogs']['tou-plans']['records'] = [row]
    return snapshot, row


def app_for(repo, edition="CN"):
    # Default CN includes CN global reads even with no explicit grants.
    fixture = Path(__file__).resolve().parents[3]/'tests/fixtures/catalog-access-behavior.json'
    context = json.loads(fixture.read_text(encoding="utf8"))['cases'][0]['input']['context']
    context["edition"]["defaultCountry"] = edition
    context["grants"] = []
    return create_app(settings=Settings(environment='dev',version_manifest_path=Path('/tmp/SYNTHETIC-unused.json')),
                      catalog_repository=repo,catalog_access_provider=lambda _:context,catalog_access_test_mode=True)


class Releases(InMemoryCatalogRepository):
    def __init__(self):
        super().__init__()
        self.row = sample()[1]

    async def get(self, release_id, *, include_trace=True):
        if self.row['release']['releaseId'] == release_id:
            return 'tou-plans', deepcopy(self.row)

    async def get_price_area_countries(self, areas):
        return {self.row['data']['priceAreaObjectId']: 'CN'}


def test_notice_is_only_in_authorized_opt_in_detail_never_in_package_or_legacy_card():
    snapshot, row = sample()
    old_snapshot = deepcopy(snapshot)
    assert project_snapshot(snapshot)['catalogs']['tou-plans']['records'] == [EXPECTED]
    assert snapshot == old_snapshot
    async def exercise():
        repo=Releases()
        path='/api/v1/catalog/tou-plans/'+row['release']['releaseId']
        old={'projection':'business-1'}
        opt={**old, 'publicNotice':'verify-v1'}
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app_for(repo)),base_url='http://test') as client:
            original=await client.get(path,params=old)
            assert original.status_code==200 and original.json()['record']==EXPECTED
            assert 'https:' not in original.text and 'publicNotice' not in original.text
            checked=await client.get(path,params=opt)
            assert checked.status_code==200
            assert checked.headers['cache-control']=='private, no-store'
            assert checked.json()=={**original.json(),'publicNotice':NOTICE}
            assert 'INTERNAL_NOTE' not in checked.text and 'locator' not in checked.text
            assert (await client.get(path,params=old)).content==original.content
            assert (await client.get(path,params={'publicNotice':'verify-v1'})).status_code==422
            for locator in (None, 'https://private.invalid/held.html',NOTICE['url']+'?signed=forbidden'):
                repo.row['release']['sourceRefs'][0]['locator']=locator
                removed=await client.get(path,params=opt)
                assert removed.status_code==200 and removed.json()=={**original.json(),'publicNotice':None}
                assert (await client.get(path,params=old)).content==original.content
            repo.row=sample()[1]
            repo.row['release']['status']='INACTIVE'
            assert (await client.get(path,params=opt)).json()['publicNotice'] is None
        repo.row=sample()[1]
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app_for(repo,'VN')),base_url='http://test') as client:
            denied=await client.get(path,params={**opt,'countryCode':'VN'})
            assert denied.status_code==403 and NOTICE['url'] not in denied.text
    asyncio.run(exercise())


@pytest.mark.parametrize('change', [
    {'locator': None}, {'locator': 'private.xlsx'}, {'locator': 'https://internal.example/file'},
    {'locator': 'https://fgw.weihai.gov.cn/login'}, {'locator': 'http://fgw.weihai.gov.cn/info.html'},
    {'locator': NOTICE['url'] + '?key=NOT_PUBLIC'},
    {'locator': NOTICE['url'] + '#fragment'},
    {'sourceId': 'another'}, {'sourceTypeCode': 'PUBLIC_REPUBLICATION_GRID_SCAN'},
    {'sourceTypeCode': 'APPROVED_V22_WORKBOOK_ROW'}, {'sourceTypeCode': 'USER_SUPPLIED_IMAGE'},
])
def test_locator_is_never_forwarded_or_substituted(change):
    s, row = sample()
    row['release']['sourceRefs'][0].update(change)
    row['release']['publicNotice'] = NOTICE
    row['data']['sourceUrl'] = NOTICE['url']
    assert public_notice(row) is None
    output = project_snapshot(s)
    assert output == project_snapshot(s)
    assert 'https:' not in json.dumps(output['catalogs']['tou-plans'])


@pytest.mark.parametrize('change', [
    {'releaseId':'other'}, {'version':1}, {'scopeType':'OEM'}, {'status':'INACTIVE'},
    {'businessMonth':'2026-09'}, {'validFrom':'2026-10-02T00:00:00Z'},
    {'objectId':'other'}, {'ownerOemId':'other'},
])
def test_never_borrow_from_another_release(change):
    s, row = sample()
    row['release'].update(change)
    assert public_notice(row) is None


def test_ambiguous_source_is_not_a_document():
    _, row = sample()
    row['release']['sourceRefs'] *= 2
    assert public_notice(row) is None

def test_release_changed_during_permission_check_never_returns_content():
    class Changing(Releases):
        calls = 0

        async def get(self, release_id, *, include_trace=True):
            self.calls += 1
            if self.calls == 2:
                self.row["release"]["version"] += 1
            return await super().get(release_id, include_trace=include_trace)

    async def exercise():
        repo = Changing()
        path = '/api/v1/catalog/tou-plans/' + repo.row['release']['releaseId']
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app_for(repo)),base_url='http://test') as client:
            result = await client.get(path, params={"projection":"business-1","publicNotice":"verify-v1"})
            assert result.status_code == 409
            assert result.json() == {"detail":"CATALOG_SOURCE_CHANGED"}
    asyncio.run(exercise())
