"""Published proposal metadata is scoped, immutable and explicitly selected."""
import asyncio
from copy import deepcopy
from pathlib import Path

import httpx
import pytest

from yhcpower_platform.main import create_app
from yhcpower_platform.settings import Settings

ADMIN = '/api/v2/admin/proposal-catalog'
READ = '/api/v2/proposal-catalog'
COMPANY = '11111111-1111-4111-8111-111111111111'
ACTOR = '22222222-2222-4222-8222-222222222222'
COUNTRY = {'countryCode': 'CN'}


class DraftStore:
    """In-process test port. The PostgreSQL adapter is checked separately."""

    def __init__(self):
        self.rows = {
            ('CN', 'templates', 'brief-v1'): {
                'id': 'brief-v1', 'revision': 1, 'draft': None,
                'current': {'version': 1, 'name': '简版方案'},
                'scope': 'PLATFORM', 'ownerAccountId': None, 'companyId': None, 'status': 'PUBLISHED',
            },
        }
        self.deleted = set()

    async def list(self, country, kind, entry_id=None, *, published_only=False):
        return [
            deepcopy(row)
            for (country_key, kind_key, id_key), row in self.rows.items()
            if country_key == country and kind_key == kind and (country_key, kind_key, id_key) not in self.deleted
            and (entry_id is None or id_key == entry_id)
            and (not published_only or (row['scope'], row['status']) == ('PLATFORM', 'PUBLISHED'))
        ]

    async def save(self, country, kind, entry_id, revision, content, actor, *, scope, owner, company):
        from yhcpower_platform.proposal_catalog.models import ProposalCatalogError

        key = (country, kind, entry_id)
        row = self.rows.get(key, {
            'id': entry_id, 'revision': 0, 'draft': None, 'current': None, 'status': 'DRAFT',
        })
        if row['revision'] != revision or key in self.deleted:
            raise ProposalCatalogError('PROPOSAL_CATALOG_REVISION_CONFLICT', 409)
        self.rows[key] = {
            **row, 'revision': revision + 1, 'draft': deepcopy(content),
            'scope': scope, 'ownerAccountId': owner, 'companyId': company,
        }
        return deepcopy(self.rows[key])

    async def publish(self, country, kind, entry_id, revision, actor, *, content):
        from yhcpower_platform.proposal_catalog.models import ProposalCatalogError

        row = self.rows[country, kind, entry_id]
        if row['revision'] != revision:
            raise ProposalCatalogError('PROPOSAL_CATALOG_REVISION_CONFLICT', 409)
        row['current'] = {'version': (row['current'] or {}).get('version', 0) + 1, **content}
        row['draft'] = None
        row['status'] = 'PUBLISHED'
        row['revision'] += 1
        return deepcopy(row)

    async def stop(self, country, kind, entry_id, revision, actor):
        from yhcpower_platform.proposal_catalog.models import ProposalCatalogError

        row = self.rows[country, kind, entry_id]
        if row['revision'] != revision:
            raise ProposalCatalogError('PROPOSAL_CATALOG_REVISION_CONFLICT', 409)
        row.update(status='STOPPED', revision=revision + 1)
        return deepcopy(row)

    async def delete(self, country, kind, entry_id, revision, actor):
        row = await self.stop(country, kind, entry_id, revision, actor)
        self.deleted.add((country, kind, entry_id))
        return {**row, 'draft': None, 'current': None}



class Client:
    def __init__(self, app):
        self.app = app

    def request(self, method, path, **kwargs):
        async def run():
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=self.app), base_url='http://test') as client:
                return await client.request(method, path, **kwargs)

        return asyncio.run(run())

    def get(self, path, **kwargs):
        return self.request('GET', path, **kwargs)

    def put(self, path, **kwargs):
        return self.request('PUT', path, **kwargs)

    def post(self, path, **kwargs):
        return self.request('POST', path, **kwargs)


@pytest.fixture
def client():
    def provider(request):
        admin = request.headers.get('x-test-role') == 'admin'
        feature = request.headers.get('x-test-feature', 'PRODUCT_CATALOG')
        return {
            'trustKind': 'TEST',
            'provenanceRef': 'TEST:PROPOSAL',
            'platformAdministrator': admin,
            'subject': {'user': {'userId': ACTOR}},
            'edition': {'defaultCountry': 'CN'},
            'grants': [{
                'scope': {'scopeType': 'GLOBAL', 'ownerOemId': None},
                'countryCodes': ['CN', 'VN'],
                'featureCodes': [feature],
                'operations': ['READ', 'MAINTAIN'],
            }],
        }

    return Client(create_app(
        settings=Settings(environment='dev', version_manifest_path=Path('unused-manifest.json')),
        catalog_access_provider=provider,
        catalog_access_test_mode=True,
        proposal_catalog_repository=DraftStore(),
    ))


def save(client, kind, entry_id, revision, content):
    return client.put(
        f'{ADMIN}/{kind}/{entry_id}', params=COUNTRY, headers={'x-test-role': 'admin'},
        json={'expectedRevision': revision, 'content': content},
    )


def publish(client, kind, entry_id, revision):
    return client.post(
        f'{ADMIN}/{kind}/{entry_id}/publish', params=COUNTRY, headers={'x-test-role': 'admin'},
        json={'expectedRevision': revision},
    )


def test_company_draft_and_revisions_are_separate_from_desktop_projection(client):
    company = {
        'name': '测试企业', 'introduction': '企业简介', 'address': '', 'website': 'https://example.com',
        'phone': '', 'cases': [{'name': '案例 A', 'description': ''}],
        'contacts': [{'name': '业务员 A', 'phone': '100'}],
    }
    initial = client.get(READ, params=COUNTRY).json()
    assert {key: initial[key] for key in ('companies', 'templates')} == {
        'companies': [],
        'templates': [{'id': 'brief-v1', 'version': 1, 'name': '简版方案', 'formatCodes': ['H5', 'PNG']}],
    }
    first = save(client, 'companies', COMPANY, 0, company)
    assert first.status_code == 200, first.text
    assert first.json()['revision'] == 1
    assert client.get(READ, params=COUNTRY).json()['companies'] == []
    assert publish(client, 'companies', COMPANY, 0).status_code == 409
    assert publish(client, 'companies', COMPANY, 1).json()['current']['version'] == 1
    assert client.get(READ, params=COUNTRY).json()['companies'] == [
        {**company, 'id': COMPANY, 'version': 1},
    ]
    company['name'] = '更新名称'
    assert save(client, 'companies', COMPANY, 2, company).json()['revision'] == 3
    assert client.get(READ, params=COUNTRY).json()['companies'][0]['name'] == '测试企业'
    assert publish(client, 'companies', COMPANY, 3).json()['current']['version'] == 2
    assert client.get(READ, params=COUNTRY).json()['companies'][0]['name'] == '更新名称'
    assert client.get(READ, params={'countryCode': 'VN'}).json()['companies'] == []


def test_built_in_template_publishes_new_name_but_owns_its_formats(client):
    assert save(client, 'templates', 'brief-v1', 1, {'name': '短版', 'formatCodes': ['PDF']}).status_code == 422
    assert save(client, 'templates', 'custom-v1', 0, {'name': '自制版'}).status_code == 404
    assert save(client, 'templates', 'brief-v1', 1, {'name': '短版'}).status_code == 200
    assert publish(client, 'templates', 'brief-v1', 2).status_code == 200
    assert client.get(READ, params=COUNTRY).json()['templates'] == [
        {'id': 'brief-v1', 'version': 2, 'name': '短版', 'formatCodes': ['H5', 'PNG']},
    ]


@pytest.mark.parametrize('content', [
    {'name': '企业', 'logo': 'data:image/svg+xml;base64,PHN2Zz4='},
    {'name': '企业', 'logo': 'data:image/png;base64,YQ=='},
    {'name': '企业', 'website': 'javascript:alert(1)'},
    {'name': '企业', 'countryCode': 'VN'},
])
def test_rejects_invalid_asset_external_url_and_unexpected_fields(client, content):
    assert save(client, 'companies', COMPANY, 0, content).status_code == 422


def test_empty_name_or_incomplete_agent_can_be_saved_but_cannot_publish(client):
    assert save(client, 'companies', COMPANY, 0, {'contacts': [{'name': '业务员'}]}).status_code == 200
    response = publish(client, 'companies', COMPANY, 1)
    assert response.status_code == 422
    assert response.json()['detail']['missingFields'] == ['name', 'contacts.0.phone']
    assert client.get(READ, params=COUNTRY).json()['companies'] == []


def test_scoped_grant_and_platform_administrator_are_both_enforced(client):
    assert client.get(READ, params=COUNTRY, headers={'x-test-feature': 'GEO_GRID'}).status_code == 403
    assert client.get(READ, params={'countryCode': 'US'}).status_code == 403
    assert client.get(READ + '?countryCode=CN&countryCode=VN').status_code == 422
    assert client.get(READ, params={**COUNTRY, 'ownerOemId': COMPANY}).status_code == 403
    assert client.get(f'{ADMIN}/companies', params=COUNTRY).status_code == 403
    assert client.put(
        f'{ADMIN}/companies/{COMPANY}', params=COUNTRY, json={'expectedRevision': 0, 'content': {}},
    ).status_code == 403


def test_group_supports_both_levels_and_separates_preview_from_legacy_export(client):
    path = f'{ADMIN}/templates/{COMPANY}'
    variants = [{'level': 'BRIEF', 'format': 'PPT'}, {'level': 'DETAILED', 'format': 'H5'}]
    draft = client.put(path, params=COUNTRY, headers={'x-test-role': 'admin'}, json={
        'expectedRevision': 0, 'content': {'name': '跨档模板组', 'variants': variants},
    })
    assert draft.status_code == 200, draft.text
    assert draft.json()['status'] == 'DRAFT'
    assert publish(client, 'templates', COMPANY, 1).status_code == 200
    projected = client.get(READ, params=COUNTRY).json()
    assert next(item for item in projected['templateGroups'] if item['id'] == COMPANY) == {'id': COMPANY, 'name': '跨档模板组', 'version': 1, 'variants': variants}
    assert all(item['id'] != COMPANY for item in projected['templates'])


def test_oem_draft_never_publishes_or_leaks_to_desktop(client):
    draft = client.put(f'{ADMIN}/companies/{COMPANY}', params=COUNTRY, headers={'x-test-role': 'admin'}, json={
        'expectedRevision': 0, 'content': {'name': 'OEM 草稿'}, 'scope': 'OEM', 'ownerAccountId': ACTOR,
    })
    assert draft.status_code == 200, draft.text
    assert (draft.json()['scope'], draft.json()['ownerAccountId']) == ('OEM', ACTOR)
    assert publish(client, 'companies', COMPANY, 1).status_code == 403
    assert client.get(READ, params=COUNTRY).json()['companies'] == []


def test_stop_and_delete_hide_release_without_reusing_identity(client):
    assert save(client, 'companies', COMPANY, 0, {'name': '平台企业'}).status_code == 200
    assert publish(client, 'companies', COMPANY, 1).status_code == 200
    path = f'{ADMIN}/companies/{COMPANY}'
    headers = {'x-test-role': 'admin'}
    stop = client.post(path + '/stop', params=COUNTRY, headers=headers, json={'expectedRevision': 2})
    assert stop.status_code == 200, stop.text
    assert stop.json()['status'] == 'STOPPED'
    assert client.get(READ, params=COUNTRY).json()['companies'] == []
    assert client.request('DELETE', path, params=COUNTRY, headers=headers, json={'expectedRevision': 3}).status_code == 200
    assert save(client, 'companies', COMPANY, 0, {'name': '重用'}).status_code == 409


def test_duplicate_template_variant_is_rejected(client):
    variant = {'level': 'BRIEF', 'format': 'H5'}
    response = save(client, 'templates', COMPANY, 0, {'name': '重复版式', 'variants': [variant, variant]})
    assert response.status_code == 422
    assert response.json()['detail']['missingFields'] == ['variants']


def test_loopback_delete_exception_is_exact_and_admin_only():
    from fastapi import HTTPException
    from starlette.requests import Request
    from yhcpower_platform.acceptance.service import AcceptanceAccess

    access = object.__new__(AcceptanceAccess)
    calls = []
    access.enforce_scope = lambda request, *scope: calls.append(scope)

    def guard(path, purpose='ADMIN'):
        access.authenticate = lambda request: ({}, {'purpose': purpose}, None)
        return access.guard_path(Request({
            'type': 'http', 'method': 'DELETE', 'path': path, 'query_string': b'countryCode=CN', 'headers': [],
        }))

    guard(f'{ADMIN}/companies/{COMPANY}')
    guard(f'{ADMIN}/templates/brief-v1')
    assert calls == [('PRODUCT_CATALOG', 'MAINTAIN', 'CN', 'GLOBAL', None)] * 2
    for path in (ADMIN, f'{ADMIN}/companies/brief-v1', f'{ADMIN}/companies/{COMPANY}/unexpected'):
        with pytest.raises(HTTPException) as error:
            guard(path)
        assert error.value.status_code == 403
    with pytest.raises(HTTPException) as error:
        guard(f'{ADMIN}/companies/{COMPANY}', 'DESKTOP')
    assert error.value.status_code == 403
