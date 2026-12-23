"""HTTP and role boundary for the independent platform-contact setting."""
import asyncio
import base64
from pathlib import Path

import httpx

from yhcpower_platform.main import create_app
from yhcpower_platform.settings import Settings

ACTOR = '4e8d6310-f2ba-4bd1-9c96-cfb534815156'


def context(admin=False):
    return {'trustKind': 'TEST', 'provenanceRef': 'SYNTHETIC:update-settings',
        'subject': {'user': {'userId': ACTOR}}, 'edition': {'defaultCountry': 'CN'},
        'platformAdministrator': admin,
        'grants': [{'grantRef': 'SYNTHETIC:update-settings', 'countryCodes': ['CN'],
            'featureCodes': ['GEO_GRID'], 'operations': ['READ', 'MAINTAIN'] if admin else ['READ'],
            'scope': {'scopeType': 'GLOBAL', 'ownerOemId': None}}]}


READ = '/api/v2/system/platform-contact?countryCode=CN'
ADMIN = '/api/v2/admin/system/platform-contact'
EMPTY = {'revision': 1, 'phone': '', 'groupQrCode': None, 'customerServiceQrCode': None}
PNG = ('data:image/png;base64,'
       'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=')


JPEG = ('data:image/jpeg;base64,'
        '/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDg'
        'sLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQU'
        'FBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wAARCAABAAEDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAw'
        'QFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkK'
        'FhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmq'
        'KjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEB'
        'AQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRob'
        'HBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOE'
        'hYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+P'
        'n6/9oADAMBAAIRAxEAPwD8qqKKKAP/2Q==')


class ContactStore:
    def __init__(self):
        self.value = {**EMPTY, 'wechatCustomerServiceUrl': None}

    async def get(self):
        return self.value

    async def get_wechat_support_url(self):
        return self.value['wechatCustomerServiceUrl']

    async def save(self, value, expected, actor):
        from yhcpower_platform.system_settings.models import SystemSettingsError

        assert str(actor) == ACTOR
        if self.value['revision'] != expected:
            raise SystemSettingsError('PLATFORM_CONTACT_REVISION_CONFLICT', 409)
        self.value = {**self.value, **value, 'revision': expected + 1}
        return self.value


def make_app(repository):
    def provider(request):
        grant = context(admin=request.headers.get('x-test-admin') == '1')
        grant['grants'][0]['featureCodes'] = [request.headers.get('x-test-feature', 'PRODUCT_CATALOG')]
        return grant

    return create_app(settings=Settings(environment='dev', version_manifest_path=Path('unused-manifest.json')),
                      platform_contact_repository=repository, catalog_access_provider=provider, catalog_access_test_mode=True)


def test_contact_starts_empty_and_uses_scoped_reads_and_platform_admin_revisioned_writes():
    async def run():
        app = make_app(ContactStore())
        admin = {'x-test-admin': '1'}
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url='http://test') as client:
            original = await client.get(READ)
            assert original.status_code == 200 and original.json() == EMPTY
            assert original.headers['Cache-Control'] == 'no-store'
            assert (await client.get(READ, headers={'x-test-feature': 'GEO_GRID'})).status_code == 403
            assert (await client.get(READ.replace('CN', 'VN'))).status_code == 403
            assert (await client.get(READ.partition('?')[0])).status_code == 422
            assert (await client.get(READ + '&countryCode=CN')).status_code == 422
            assert (await client.get(ADMIN)).status_code == 403
            assert (await client.get(ADMIN, headers=admin)).json() == {**EMPTY, 'wechatCustomerServiceUrl': None}
            value = {'phone': '+86 755-1234 5678', 'groupQrCode': PNG, 'customerServiceQrCode': JPEG}
            body = {'expectedRevision': 1, **value}
            assert (await client.put(ADMIN, json=body)).status_code == 403
            saved = await client.put(ADMIN, json=body, headers=admin)
            assert saved.status_code == 200 and saved.json() == {'revision': 2, **value, 'wechatCustomerServiceUrl': None}
            assert (await client.get(READ)).json() == {'revision': 2, **value}
            conflict = await client.put(ADMIN, json={**body, 'phone': 'stale'}, headers=admin)
            assert conflict.status_code == 409 and (await client.get(READ)).json() == {'revision': 2, **value}
            cleared = await client.put(ADMIN, json={'expectedRevision': 2, 'phone': '',
                                                   'groupQrCode': None, 'customerServiceQrCode': None}, headers=admin)
            assert cleared.json() == {**EMPTY, 'revision': 3, 'wechatCustomerServiceUrl': None}
    asyncio.run(run())


def test_public_wechat_support_returns_only_official_link_and_its_qr_and_preserves_legacy_contact():
    import qrcode

    async def run():
        app = make_app(ContactStore())
        admin = {'x-test-admin': '1'}
        support = '/api/v2/system/platform-contact/wechat-support'
        url = 'https://work.weixin.qq.com/kfid/KfExample_-1'
        body = {'expectedRevision': 1, 'phone': '123', 'groupQrCode': PNG, 'customerServiceQrCode': JPEG}
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url='http://test') as client:
            assert (await client.get(support)).json() == {'url': None, 'qrModules': None}
            assert (await client.get(support + '?countryCode=CN')).status_code == 422
            for invalid in (
                'http://work.weixin.qq.com/kfid/KfExample', 'https://work.weixin.qq.com.evil.test/kfid/KfExample',
                'https://work.weixin.qq.com@evil.test/kfid/KfExample', 'https://work.weixin.qq.com:443/kfid/KfExample',
                'https://work.weixin.qq.com/ca/KfExample', 'https://work.weixin.qq.com/kfid/KfExample?redirect=evil',
                'https://work.weixin.qq.com/kf/KfExample#fragment', 'https://work.weixin.qq.com/kf/KfExample\n',
            ):
                assert (await client.put(ADMIN, json={**body, 'wechatCustomerServiceUrl': invalid}, headers=admin)).status_code == 422
            assert (await client.put(ADMIN, json={**body, 'wechatCustomerServiceUrl': url})).status_code == 403
            saved = await client.put(ADMIN, json={**body, 'wechatCustomerServiceUrl': url}, headers=admin)
            assert saved.status_code == 200 and saved.json()['wechatCustomerServiceUrl'] == url
            qr = qrcode.QRCode(box_size=1, border=4)
            qr.add_data(url)
            guest = await client.get(support, headers={'x-test-feature': 'GEO_GRID'})
            assert guest.status_code == 200 and guest.headers['Cache-Control'] == 'no-store'
            assert guest.json() == {'url': url, 'qrModules': [''.join('1' if cell else '0' for cell in row) for row in qr.get_matrix()]}
            legacy = await client.put(ADMIN, json={**body, 'expectedRevision': 2}, headers=admin)
            assert legacy.status_code == 200 and legacy.json()['wechatCustomerServiceUrl'] == url
            assert (await client.get(READ)).json() == {'revision': 3, 'phone': '123', 'groupQrCode': PNG, 'customerServiceQrCode': JPEG}
            api_link = 'https://work.weixin.qq.com/kf/KfExample?enc_scene=scene&scene_param=a%3D1%26b%3D2'
            updated = await client.put(ADMIN, json={**body, 'expectedRevision': 3, 'wechatCustomerServiceUrl': api_link}, headers=admin)
            assert updated.status_code == 200 and (await client.get(support)).json()['url'] == api_link
            cleared = await client.put(ADMIN, json={**body, 'expectedRevision': 4, 'wechatCustomerServiceUrl': None}, headers=admin)
            assert cleared.status_code == 200 and (await client.get(support)).json() == {'url': None, 'qrModules': None}
    asyncio.run(run())


def test_contact_rejects_unsafe_and_oversize_assets_without_changing_any_setting():
    async def run():
        app = make_app(ContactStore())
        admin = {'x-test-admin': '1'}
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url='http://test') as client:
            body = {'expectedRevision': 1, 'phone': '000', 'groupQrCode': None, 'customerServiceQrCode': None}
            for invalid in (
                'data:image/svg+xml;base64,PHN2Zz4=', 'https://example.test/a.png',
                'data:image/png;base64,iVBORw0KGgoAAAA=', 'data:image/jpeg;base64,' + PNG.partition(',')[2],
                'data:image/png;base64,' + base64.b64encode(bytes(512 * 1024 + 1)).decode(),
            ):
                result = await client.put(ADMIN, json={**body, 'customerServiceQrCode': invalid}, headers=admin)
                assert result.status_code == 422
            assert (await client.put(ADMIN, json={**body, 'phone': '1\x002'}, headers=admin)).status_code == 422
            assert (await client.get(READ)).json() == EMPTY
    asyncio.run(run())


def test_platform_qr_codes_round_trip_and_survive_older_admin_writes():
    async def run():
        app = make_app(ContactStore())
        admin = {'x-test-admin': '1'}
        legacy = {'phone': '123', 'groupQrCode': None, 'customerServiceQrCode': None}
        codes = {'officialAccountQrCode': PNG, 'miniProgramQrCode': JPEG}
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url='http://test') as client:
            assert (await client.put(ADMIN, json={'expectedRevision': 1, **legacy, **codes})).status_code == 403
            assert (await client.put(ADMIN, json={'expectedRevision': 1, **legacy, **codes}, headers=admin)).status_code == 200
            assert (await client.get(READ)).json() == {'revision': 2, **legacy}
            public = (await client.get(READ, headers={'x-yhc-platform-contact-contract': '2'})).json()
            assert all(public[key] == value for key, value in codes.items())
            saved = await client.put(ADMIN, json={'expectedRevision': 2, **legacy}, headers=admin)
            assert all(saved.json()[key] == value for key, value in codes.items())
            cleared = await client.put(ADMIN, json={'expectedRevision': 3, **legacy, 'miniProgramQrCode': None}, headers=admin)
            assert cleared.json()['officialAccountQrCode'] == PNG and cleared.json()['miniProgramQrCode'] is None
            invalid = await client.put(ADMIN, json={'expectedRevision': 4, **legacy, 'officialAccountQrCode': 'https://example.test/image.png'}, headers=admin)
            assert invalid.status_code == 422
    asyncio.run(run())
