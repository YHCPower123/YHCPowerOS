"""SYNTHETIC secrets only; exercise the real credential adapter, never TEST trust."""
import asyncio
import json
from datetime import datetime, timedelta, timezone
from pathlib import Path
from uuid import UUID

import httpx
import pytest

from yhcpower_platform.acceptance.issuer import issue_bundle, revoke_credential
from yhcpower_platform.acceptance.policy import PROFILES
from yhcpower_platform.main import create_app
from yhcpower_platform.settings import Settings
from yhcpower_platform.catalog_runtime.repository import InMemoryCatalogRepository

NOW = datetime(2032, 6, 4, 12, 34, 56, tzinfo=timezone.utc)


@pytest.fixture
def bundle(tmp_path):
    root = tmp_path / 'SYNTHETIC-issued'
    issue_bundle(root, subject_name='SYNTHETIC acceptance operator', synthetic=True, now=NOW)
    return root


def values(root, env):
    registry = root / env / 'credential-registry.json'
    delivery = json.loads((root / 'issued-credentials.json').read_text())
    return registry, [x for x in delivery['credentials'] if x['environment'] == env]


def app_for(root, env='local', clock=None):
    registry, _ = values(root, env)
    settings = Settings(environment='dev' if env == 'local' else 'staging',
        version_manifest_path=Path('/tmp/SYNTHETIC-unused.json'),
        acceptance_profile=env, acceptance_registry_file=registry)
    return create_app(settings=settings, catalog_repository=InMemoryCatalogRepository(),
                      acceptance_clock=clock or (lambda: NOW))


def client_for(app, env='local', peer=None, origin=None):
    profile = PROFILES[env]
    return httpx.AsyncClient(transport=httpx.ASGITransport(app=app,
        client=(peer or profile.proxy_peer, 54321)), base_url=origin or profile.origin)


async def login(client, root, env='local'):
    _, records = values(root, env)
    record = next(r for r in records if r['purpose'] == 'ADMIN')
    response = await client.post('/api/v1/acceptance/session',
        headers={'Origin': PROFILES[env].origin, 'X-YHCPower-Client-Id': record['clientId']},
        json={'credentialId': record['credentialId'], 'secret': record['secret']})
    assert response.status_code == 200, response.text
    # httpx intentionally does NOT emulate Chromium's HTTP-loopback cookie exception.
    # Send the returned opaque cookie explicitly; actual Windows browser is separate.
    token = response.cookies.get('__Host-yhcpower-session')
    headers = {'Cookie': f'__Host-yhcpower-session={token}',
        'X-YHCPower-Client-Id': record['clientId'], 'Origin': PROFILES[env].origin,
        'X-CSRF-Token': response.json()['csrfToken'],
        'X-YHCPower-Actor-Id': response.json()['userId']}
    return response, headers


def bearer(root, env='local'):
    _, records = values(root, env)
    record = next(r for r in records if r['purpose'] == 'DESKTOP')
    return {'Authorization': f"Bearer {record['credentialId']}.{record['secret']}",
            'X-YHCPower-Client-Id': record['clientId']}


def test_issuer_separates_four_records_and_uses_issue_time(bundle):
    delivery = json.loads((bundle / 'issued-credentials.json').read_text())
    records = delivery['credentials']
    assert len(records) == len({r['secret'] for r in records}) == 4
    assert len({r['credentialId'] for r in records}) == 4
    UUID(delivery['subject']['userId'])
    assert delivery['expiresAt'] == '2032-06-11T12:34:56Z'
    for env in ('local', 'staging'):
        path, _ = values(bundle, env)
        registry = json.loads(path.read_text())
        assert len(registry['credentials']) == 2
        assert registry['environment'] == env
        for record in records:
            assert record['secret'] not in path.read_text()
        assert path.stat().st_mode & 0o077 == 0
    with pytest.raises(FileExistsError):
        issue_bundle(bundle, subject_name='SYNTHETIC', synthetic=True, now=NOW)


@pytest.mark.parametrize('env', ['local', 'staging'])
def test_cookie_lifecycle_and_explicit_country_access(bundle, env):
    async def run():
        async with client_for(app_for(bundle, env), env) as client:
            response, headers = await login(client, bundle, env)
            cookie = response.headers['set-cookie']
            assert all(part in cookie for part in ('__Host-yhcpower-session=', 'Secure', 'HttpOnly', 'SameSite=strict', 'Path=/'))
            assert 'Domain=' not in cookie
            for country in ('CN', 'VN'):
                result = await client.get('/api/v1/admin/catalog/retail-tou-tariffs', headers=headers,
                                          params={'countryCode': country})
                assert result.status_code == 200
            restored = await client.get('/api/v1/acceptance/session', headers=headers)
            assert restored.json()['userId'] == response.json()['userId']
            assert restored.json()['csrfToken'] == response.json()['csrfToken']
            logout = await client.delete('/api/v1/acceptance/session', headers=headers)
            assert logout.status_code == 204
            assert (await client.get('/api/v1/acceptance/session', headers=headers)).status_code == 401
    asyncio.run(run())


@pytest.mark.parametrize('change', ['secret', 'client', 'environment', 'audience', 'expiry', 'revoked', 'future'])
def test_rejects_invalid_credential_binding(bundle, change):
    registry, records = values(bundle, 'local')
    record = next(r for r in records if r['purpose'] == 'ADMIN')
    data = json.loads(registry.read_text())
    target = next(r for r in data['credentials'] if r['purpose'] == 'ADMIN')
    if change == 'environment': data['environment'] = 'staging'
    if change == 'audience': target['audience'] = 'http://localhost:18302'
    if change == 'expiry': data['expiresAt'] = '2032-06-04T12:34:56Z'
    if change == 'revoked': target['enabled'] = False
    if change == 'future': data['issuedAt'] = '2032-06-05T00:00:00Z'
    registry.write_text(json.dumps(data))
    async def run():
        async with client_for(app_for(bundle)) as client:
            result = await client.post('/api/v1/acceptance/session', headers={
                'Origin': PROFILES['local'].origin,
                'X-YHCPower-Client-Id': 'desktop-local-acceptance' if change == 'client' else record['clientId']},
                json={'credentialId': record['credentialId'], 'secret': 'SYNTHETIC-wrong' if change == 'secret' else record['secret']})
            assert result.status_code in (401, 403, 503)
            assert record['secret'] not in result.text
    asyncio.run(run())


@pytest.mark.parametrize('bad_headers', [
    {'Origin': 'http://127.0.0.1:18206'}, {'Origin': 'null'}, {'X-CSRF-Token': 'wrong'},
    {'X-YHCPower-Actor-Id': '00000000-0000-4000-8000-000000000001'},
    {'X-YHCPower-Client-Id': 'desktop-local-acceptance'}, {'Authorization': 'Bearer SYNTHETIC'},
])
def test_rejects_csrf_actor_client_and_mixed_transports(bundle, bad_headers):
    async def run():
        async with client_for(app_for(bundle)) as client:
            _, headers = await login(client, bundle)
            result = await client.post('/api/v2/admin/catalog/tou-plans/month-range/preview',
                headers={**headers, **bad_headers}, json={})
            assert result.status_code in (401, 403)
    asyncio.run(run())


@pytest.mark.parametrize('peer,origin,extra', [
    ('192.0.2.5', None, {}), ('127.0.0.1', None, {}),
    (None, 'http://localhost:18205', {}), (None, 'http://127.0.0.1:18206', {}),
    (None, None, {'X-Forwarded-For': '127.0.0.1'}),
    (None, None, {'Forwarded': 'for=127.0.0.1;proto=http'}),
])
def test_host_is_not_network_identity(bundle, peer, origin, extra):
    async def run():
        async with client_for(app_for(bundle), peer=peer, origin=origin) as client:
            response = await client.get('/api/v1/acceptance/entry', headers=extra)
            assert response.status_code == 403
    asyncio.run(run())


def test_desktop_has_scope_ceiling_and_no_admin_cookie(bundle):
    async def run():
        async with client_for(app_for(bundle)) as client:
            headers = bearer(bundle)
            for country in ('CN', 'VN'):
                result = await client.get('/api/v2/catalog/geo-grid/options', params={'countryCode': country}, headers=headers)
                assert result.status_code == 200
            for path, params in [
                ('/api/v2/catalog/geo-grid/options', {'countryCode': 'US'}),
                ('/api/v1/catalog-data/status', {'countryCode': 'CN', 'scopeType': 'OEM'}),
                ('/api/v1/catalog-data/status', {'countryCode': 'CN', 'featureCodes': 'PV'}),
                ('/api/v1/admin/catalog/geo-grid', {}),
            ]:
                assert (await client.get(path, params=params, headers=headers)).status_code == 403
            # Authorized manifest request reaches availability check, not an auth bypass.
            result = await client.get('/api/v1/catalog-data/manifest', params={'countryCode': 'VN'}, headers=headers)
            assert result.status_code == 503 and result.json()['detail'] == 'ARTIFACT_STORE_UNAVAILABLE'
    asyncio.run(run())


def test_admin_cannot_use_default_country_distribution_delete_or_import(bundle):
    async def run():
        async with client_for(app_for(bundle)) as client:
            _, headers = await login(client, bundle)
            for method, path in [
                ('GET', '/api/v1/catalog-data/manifest?countryCode=CN'),
                ('GET', '/api/v1/catalog-data/status?countryCode=VN'),
                ('DELETE', '/api/v2/admin/catalog/tou-plans/month-range'),
                ('POST', '/api/v2/admin/catalog/tou-plans/month-range/stop'),
                ('GET', '/api/v2/admin/catalog/geo-grid/province-price-area-baseline/preview'),
            ]:
                response = await client.request(method, path, headers=headers)
                assert response.status_code == 403, (path, response.text)
            for action in ('stop', 'restore'):
                # Reversible proxy tariff changes reach the catalog's own MAINTAIN check.
                response = await client.post(f'/api/v2/admin/catalog/proxy-tariffs/month-range/{action}', headers=headers, json={})
                assert response.status_code == 422, (action, response.text)
            closed = await client.get('/api/v1/admin/catalog-import/ui-snapshot?catalogType=geo-grid', headers=headers)
            assert closed.status_code == 503 and closed.json()['detail'] == 'CATALOG_LEGACY_SCOPE_NOT_READY'
            assert (await client.post('/api/v1/admin/catalog-import/batches', headers=headers, json={})).status_code == 503
    asyncio.run(run())


def test_expiry_idle_revocation_and_restart_invalidate_sessions(bundle):
    async def run():
        now = [NOW]
        app = app_for(bundle, clock=lambda: now[0])
        async with client_for(app) as client:
            _, headers = await login(client, bundle)
            now[0] += timedelta(minutes=30)
            assert (await client.get('/api/v1/acceptance/session', headers=headers)).status_code == 401
            now[0] = NOW
            _, headers = await login(client, bundle)
            async with client_for(app_for(bundle)) as restarted:
                assert (await restarted.get('/api/v1/acceptance/session', headers=headers)).status_code == 401
            registry, records = values(bundle, 'local')
            revoke_credential(registry, next(r['credentialId'] for r in records if r['purpose'] == 'ADMIN'))
            assert (await client.get('/api/v1/acceptance/session', headers=headers)).status_code == 401
            now[0] = NOW + timedelta(days=7)
            assert (await client.get('/api/v2/catalog/geo-grid/options', params={'countryCode': 'CN'}, headers=bearer(bundle))).status_code == 401
    asyncio.run(run())


def test_profile_is_explicit_and_production_refused(bundle):
    with pytest.raises(ValueError):
        Settings(environment='production', version_manifest_path=Path('/tmp/unused'),
                 acceptance_profile='local', acceptance_registry_file=values(bundle, 'local')[0])
    with pytest.raises(ValueError):
        Settings(environment='staging', version_manifest_path=Path('/tmp/unused'),
                 acceptance_profile='local', acceptance_registry_file=values(bundle, 'local')[0])


def test_secrets_never_echo_in_validation_errors_or_audit(bundle, caplog):
    async def run():
        _, records = values(bundle, 'local')
        secret = records[0]['secret']
        async with client_for(app_for(bundle)) as client:
            result = await client.post('/api/v1/acceptance/session',
                headers={'Origin': PROFILES['local'].origin},
                json={'secret': secret, 'trustKind': 'TRUSTED_ADAPTER', 'userId': secret})
            assert result.status_code in (400, 401, 403)
            assert secret not in result.text
            await login(client, bundle)
        assert secret not in caplog.text
    asyncio.run(run())


def test_profile_rejects_explicit_oem_even_on_global_only_selector(bundle):
    async def run():
        async with client_for(app_for(bundle)) as client:
            response = await client.get('/api/v2/catalog/geo-grid/options', headers=bearer(bundle),
                params={'countryCode': 'CN', 'scopeType': 'OEM', 'ownerOemId': '00000000-0000-4000-8000-000000000001'})
            assert response.status_code == 403
    asyncio.run(run())


def test_unknown_paths_do_not_log_secret_shaped_path_or_query(bundle, caplog):
    import logging
    caplog.set_level(logging.INFO, logger='yhcpower.acceptance.audit')
    async def run():
        _, records = values(bundle, 'local')
        secret = records[0]['secret']
        async with client_for(app_for(bundle)) as client:
            await client.get('/api/unknown/' + secret + '?secret=' + secret)
        leaked = secret in '\n'.join(r.message for r in caplog.records if r.name == 'yhcpower.acceptance.audit')
        caplog.clear()
        if leaked: pytest.fail('A secret-shaped unmatched path was recorded in the audit', pytrace=False)
    asyncio.run(run())


def test_cross_environment_desktop_secret_and_revocation(bundle):
    async def run():
        async with client_for(app_for(bundle, 'staging'), 'staging') as client:
            headers = bearer(bundle, 'local')
            headers['X-YHCPower-Client-Id'] = 'desktop-staging-acceptance'
            headers['Authorization'] = headers['Authorization'].replace('local-desktop', 'staging-desktop')
            assert (await client.get('/api/v2/catalog/geo-grid/options', headers=headers, params={'countryCode': 'CN'})).status_code == 401
            registry, records = values(bundle, 'staging')
            revoke_credential(registry, next(r['credentialId'] for r in records if r['purpose'] == 'DESKTOP'))
            assert (await client.get('/api/v2/catalog/geo-grid/options', headers=bearer(bundle, 'staging'), params={'countryCode': 'CN'})).status_code == 401
    asyncio.run(run())


def test_authenticated_admin_publish_desktop_read_and_package_preserve_exact_values(bundle, tmp_path):
    from test_residential_tariff import data, request as draft_request, uid, consumer
    from yhcpower_platform.catalog_distribution.artifacts import ArtifactStore
    from yhcpower_platform.catalog_distribution.snapshot import restrict_snapshot
    async def run():
        repository = InMemoryCatalogRepository()
        repository._price_area_countries.update({uid(120): 'CN', uid(220): 'VN'})
        store = ArtifactStore(tmp_path / 'SYNTHETIC-artifacts')
        settings = Settings(environment='dev', version_manifest_path=tmp_path / 'unused.json',
            acceptance_profile='local', acceptance_registry_file=values(bundle, 'local')[0])
        app = create_app(settings=settings, catalog_repository=repository,
            catalog_data_store=store, catalog_data_revision=lambda: 7, acceptance_clock=lambda: NOW)
        published = []
        async with client_for(app) as client:
            session, headers = await login(client, bundle)
            for country in ('CN', 'VN'):
                payload = draft_request(data(country)).model_dump(mode='json', by_alias=True)
                created = await client.post('/api/v2/admin/catalog/retail-tou-tariffs?schemaVersion=2.0.0', headers=headers, json=payload)
                assert created.status_code == 201
                rid = created.json()['release']['releaseId']
                assert created.json()['release']['createdBy'] == session.json()['userId']
                payload['data']['seasons'][0]['tiers'][0]['allDayPrice']['value'] = '0.12345678901234567890'
                updated = await client.put(f'/api/v1/admin/catalog/retail-tou-tariffs/{rid}', headers=headers, json=payload)
                assert updated.status_code == 200
                reloaded = await client.get(f'/api/v1/admin/catalog/retail-tou-tariffs/{rid}', headers=headers)
                assert reloaded.json()['data'] == payload['data']
                result = await client.post(f'/api/v1/admin/catalog/retail-tou-tariffs/{rid}/publish', headers=headers)
                assert result.status_code == 200
                assert result.json()['release']['publishedBy'] == session.json()['userId']
                published.append(consumer(result.json()))
            full = {'revision': 7, 'priceAreaCountries': repository._price_area_countries,
                'catalogs': {'geo-grid': {'records': [], 'absences': []},
                    'tou-plans': {'records': [], 'sourceMappings': [], 'monthlyStops': [], 'v4Boundaries': []},
                    'proxy-tariffs': {'records': []}, 'retail-tou-tariffs': {'records': published}}}
            for country, record in zip(('CN', 'VN'), published):
                scoped = restrict_snapshot(full, country_code=country, feature_codes=['RETAIL_TOU_TARIFF'])
                store.scoped(scoped['contentScope']).publish(scoped, current_revision=lambda: 7)
                params = dict(countryCode=country, priceAreaObjectId=record['data']['priceAreaObjectId'],
                              businessMonth='2025-05', schemeCode='SYNTHETIC_STANDARD', voltageKv='0.22')
                selected = await client.get('/api/v2/catalog/retail-tou-tariffs/residential/effective', params=params, headers=bearer(bundle))
                assert selected.status_code == 200 and selected.json()['record'] == record
                scope = {'countryCode': country, 'featureCodes': 'RETAIL_TOU_TARIFF'}
                manifest = await client.get('/api/v1/catalog-data/manifest', params=scope, headers=bearer(bundle))
                assert manifest.status_code == 200
                content = manifest.json()
                chunk = next(c for c in content['chunks'] if c['catalogType'] == 'retail-tou-tariffs')
                downloaded = await client.get(f"/api/v1/catalog-data/packages/{content['packageId']}/chunks/{chunk['chunkId']}",
                    params=scope, headers=bearer(bundle))
                assert downloaded.status_code == 200 and downloaded.json()['records'] == [record]
                missing = await client.get('/api/v2/catalog/retail-tou-tariffs/residential/effective',
                    params={**params, 'businessMonth': '2025-04'}, headers=bearer(bundle))
                assert missing.json()['status'] == 'MISSING' and missing.json()['record'] is None
    asyncio.run(run())


def test_project_export_commerce_uses_product_session_not_directory_authority(bundle):
    async def run():
        receipt = "1bcbf9d4-68cf-41d4-a5d6-614bad484def"
        async with client_for(app_for(bundle)) as client:
            auth = bearer(bundle)
            overview = await client.get('/api/v2/account/payment', headers=auth)
            reserved = await client.post(f'/api/v2/account/payment/project-input-export/{receipt}/reserve', headers=auth)
            assert overview.status_code == reserved.status_code == 503
            assert overview.json() == reserved.json() == {'detail': 'ACCOUNT_STORAGE_UNAVAILABLE'}
            wrong_origin = await client.post(f'/api/v2/account/payment/project-input-export/{receipt}/settle',
                                             headers={'Origin': 'https://example.invalid'})
            assert wrong_origin.status_code == 403
            assert wrong_origin.json() == {'detail': 'ACCOUNT_ORIGIN_REJECTED'}

    asyncio.run(run())
