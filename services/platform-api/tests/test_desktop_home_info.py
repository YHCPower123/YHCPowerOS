"""Home content is edited by the platform and visible on the public workbench."""
import asyncio
from pathlib import Path

import httpx

from test_platform_contact_settings import ACTOR, context
from yhcpower_platform.main import create_app
from yhcpower_platform.settings import Settings
from yhcpower_platform.system_settings.models import SystemSettingsError


READ = '/api/v2/system/desktop-home-info?countryCode=CN'
ADMIN = '/api/v2/admin/system/desktop-home-info'
CONTENT = {'theme': '**源和储**，让 **AI 更懂新能源**',
           'cards': [{'title': f'卡片 {index}', 'description': '首页说明'} for index in range(1, 4)]}


class HomeStore:
    value = {'revision': 1, **CONTENT}

    async def get(self):
        return self.value

    async def save(self, value, expected, actor):
        assert str(actor) == ACTOR
        if expected != self.value['revision']:
            raise SystemSettingsError('DESKTOP_HOME_INFO_REVISION_CONFLICT', 409)
        self.value = {'revision': expected + 1, **value}
        return self.value


def test_platform_home_settings_read_write_and_revision_guard():
    async def run():
        def provider(request):
            assert request.url.path != '/api/v2/system/desktop-home-info'
            return context(admin=request.headers.get('x-test-admin') == '1')

        app = create_app(settings=Settings(environment='dev', version_manifest_path=Path('unused.json')),
                         home_info_repository=HomeStore(), catalog_access_provider=provider,
                         catalog_access_test_mode=True)
        admin = {'x-test-admin': '1'}
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url='http://test') as client:
            first = await client.get(READ)
            assert first.json() == {'revision': 1, **CONTENT}
            assert first.headers['Cache-Control'] == 'no-store'
            assert (await client.get(READ.replace('CN', 'VN'))).json() == first.json()
            assert (await client.get(READ + '&countryCode=CN')).status_code == 422
            assert (await client.get(ADMIN)).status_code == 403
            assert (await client.get(ADMIN, headers=admin)).json() == first.json()
            cards = [{'title': f'新卡片 {index}', 'description': f'新说明 {index}'} for index in range(1, 4)]
            body = {**CONTENT, 'theme': ' 新主题 ', 'cards': cards, 'expectedRevision': 1}
            assert (await client.put(ADMIN, json=body)).status_code == 403
            for invalid in ({'cards': CONTENT['cards'][:2]}, {'theme': ' '}, {'theme': '含\x00字符'}):
                assert (await client.put(ADMIN, json={**body, **invalid}, headers=admin)).status_code == 422
            saved = await client.put(ADMIN, json=body, headers=admin)
            assert saved.json() == {'revision': 2, 'theme': '新主题', 'cards': cards}
            assert (await client.get(READ)).json() == saved.json()
            assert (await client.put(ADMIN, json=body, headers=admin)).status_code == 409

    asyncio.run(run())
