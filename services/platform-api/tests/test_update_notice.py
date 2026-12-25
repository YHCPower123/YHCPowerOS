import asyncio
from pathlib import Path

import httpx

from test_platform_contact_settings import context
from yhcpower_platform.main import create_app
from yhcpower_platform.settings import Settings
from yhcpower_platform.system_settings.models import SystemSettingsError

ADMIN, READ = '/api/v2/admin/system/update-notice', '/api/v2/system/update-notice'
OPERATOR = {'x-test-user': 'admin'}


class Record:
    def __init__(self, **content):
        self.value = {**content, 'revision': 1}

    async def get(self):
        return self.value

    async def save(self, content, expected_revision, actor):
        if expected_revision != self.value['revision']:
            raise SystemSettingsError('UPDATE_NOTICE_REVISION_CONFLICT', 409)
        self.value = {**content, 'revision': expected_revision + 1}
        return self.value


def test_a_new_download_version_replaces_the_notice_and_drops_old_notes():
    async def run():
        def provider(request):
            who = request.headers.get('x-test-user')
            return context(admin=who == 'admin') if who else None

        downloads = Record(version='0.1.93', sizeBytes=1024, sha256='', serverUrl='',
                           channels=[{'id': 'baidu', 'url': 'https://pan.baidu.com/s/a', 'code': '', 'enabled': True}])
        app = create_app(settings=Settings(environment='dev', version_manifest_path=Path('unused.json')),
                         download_settings_repository=downloads,
                         update_notice_repository=Record(enabled=True, version='', notes=''),
                         catalog_access_provider=provider, catalog_access_test_mode=True)
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url='http://test') as client:
            first = await client.get(READ)
            assert first.headers['Cache-Control'] == 'no-store'
            assert first.json() == {'notice': {'version': '0.1.93', 'notes': '', 'sizeBytes': 1024}}
            for headers in ({}, {'x-test-user': 'member'}):
                assert (await client.get(ADMIN, headers=headers)).status_code == 403
            body = {'expectedRevision': 1, 'enabled': True, 'version': '0.1.93', 'notes': '启动更快'}
            assert (await client.put(ADMIN, json=body, headers={'x-test-user': 'member'})).status_code == 403
            for wrong in ({'enabled': 1}, {'notes': 'x' * 2001}, {'version': 'new'}, {'title': ''}):
                assert (await client.put(ADMIN, json={**body, **wrong}, headers=OPERATOR)).status_code == 422, wrong
            assert (await client.put(ADMIN, json={**body, 'version': '0.1.92'}, headers=OPERATOR)).status_code == 409
            assert (await client.put(ADMIN, json=body, headers=OPERATOR)).json()['revision'] == 2
            assert (await client.put(ADMIN, json=body, headers=OPERATOR)).status_code == 409
            assert (await client.get(READ)).json()['notice']['notes'] == '启动更快'

            downloads.value['version'] = '0.1.94'
            assert (await client.get(READ)).json()['notice'] == {'version': '0.1.94', 'notes': '', 'sizeBytes': 1024}
            assert (await client.get(ADMIN, headers=OPERATOR)).json() == {
                'revision': 2, 'enabled': True, 'version': '0.1.94', 'notes': ''}

            downloads.value['channels'][0]['enabled'] = False
            assert (await client.get(READ)).json() == {'notice': None}
            downloads.value['serverUrl'] = 'https://download.yhcpower.com/a.zip'
            assert (await client.get(READ)).json()['notice']
            off = {**body, 'expectedRevision': 2, 'version': '0.1.94', 'enabled': False}
            assert (await client.put(ADMIN, json=off, headers=OPERATOR)).status_code == 200
            assert (await client.get(READ)).json() == {'notice': None}

    asyncio.run(run())
