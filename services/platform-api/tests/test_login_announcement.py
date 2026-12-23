import asyncio
from pathlib import Path

import httpx

from test_platform_contact_settings import ACTOR, context
from yhcpower_platform.main import create_app
from yhcpower_platform.settings import Settings
from yhcpower_platform.system_settings.models import SystemSettingsError


ADMIN = '/api/v2/admin/system/login-announcement'
READ = '/api/v2/system/login-announcement'
USER = {'x-test-user': 'member'}
OPERATOR = {'x-test-user': 'admin'}
INITIAL = {'revision': 1, 'enabled': False, 'autoCloseSeconds': 0, 'title': '', 'body': ''}


class AnnouncementStore:
    def __init__(self):
        self.value = INITIAL.copy()

    async def get(self):
        return self.value

    async def save(self, value, expected_revision, actor):
        assert actor == ACTOR
        if expected_revision != self.value['revision']:
            raise SystemSettingsError('LOGIN_ANNOUNCEMENT_REVISION_CONFLICT', 409)
        self.value = {**value, 'revision': expected_revision + 1}
        return self.value


def test_login_announcement_read_publish_disable_and_revision_guard():
    async def run():
        def provider(request):
            who = request.headers.get('x-test-user')
            return context(admin=who == 'admin') if who else None

        app = create_app(settings=Settings(environment='dev', version_manifest_path=Path('unused.json')),
                         login_announcement_repository=AnnouncementStore(),
                         catalog_access_provider=provider, catalog_access_test_mode=True)
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url='http://test') as client:
            assert (await client.get(READ)).status_code == 403
            assert (await client.get(READ, headers=USER)).json() == {'announcement': None}
            assert (await client.get(ADMIN, headers=USER)).status_code == 403
            assert (await client.get(ADMIN, headers=OPERATOR)).json() == INITIAL
            content = {'enabled': True, 'autoCloseSeconds': 12, 'title': '版本更新',
                       'body': '<p>请升级至新版本。</p>'}
            body = {**content, 'expectedRevision': 1}
            assert (await client.put(ADMIN, json=body, headers=USER)).status_code == 403
            for invalid in ({'body': ' '}, {'title': ''}, {'enabled': 1}, {'autoCloseSeconds': -1},
                            {'autoCloseSeconds': 601}, {'autoCloseSeconds': '12'}):
                assert (await client.put(ADMIN, json={**body, **invalid}, headers=OPERATOR)).status_code == 422
            saved = await client.put(ADMIN, json=body, headers=OPERATOR)
            assert saved.json() == {**content, 'revision': 2}
            current = await client.get(READ, headers=USER)
            assert current.headers['Cache-Control'] == 'no-store'
            assert current.json() == {'announcement': {**content, 'revision': 2}}
            assert (await client.put(ADMIN, json=body, headers=OPERATOR)).status_code == 409
            disabled = {**body, 'enabled': False, 'expectedRevision': 2}
            assert (await client.put(ADMIN, json=disabled, headers=OPERATOR)).status_code == 200
            assert (await client.get(READ, headers=USER)).json() == {'announcement': None}
            assert (await client.get(ADMIN, headers=OPERATOR)).json()['body'] == content['body']
            assert (await client.get(READ + '?test=1', headers=USER)).status_code == 422

    asyncio.run(run())
