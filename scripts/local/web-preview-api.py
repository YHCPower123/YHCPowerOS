"""本机预览用的后台接口：python web-preview-api.py <first-release 目录> <端口> <网页端口> <总后台端口>

只给本机预览使用，不在 platform-api 包里，正式构建和部署都不会带上它。它做三件事：

1. 打开程序自带的“本机模拟小程序扫码”登录（只有开发环境才有），不需要真实微信。
2. 本机开发库里还空着的基础数据，从随软件发布的那一份装入一次；已有数据就不动。见 dev_catalog.py。
   知识库的改写样稿（knowledge-samples）会替换对应的旧文章，本机改过的文章不替换。
3. 本机总后台打开就能用，不需要扫码。只认本机后台页面的地址，改动只写进本机开发库。

计算不在这里进行，仍然在浏览器里完成。
"""
import asyncio
import os
import re
import subprocess
import sys
from pathlib import Path
from uuid import UUID

import uvicorn
from fastapi import HTTPException
from fastapi.responses import FileResponse

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'services/platform-api/src'))
# 参考小时数按桌面端同一套辐射算法计算。
sys.path.insert(1, str(Path(__file__).resolve().parents[2] / 'apps/desktop/load-engine'))
from dev_catalog import ACTOR, SAMPLES, load_catalog, local_database  # noqa: E402
from local_climate import LocalClimate  # noqa: E402
from yhcpower_platform.acceptance.policy import COUNTRIES  # noqa: E402
from yhcpower_platform.admin_staff.policy import Person  # noqa: E402
from yhcpower_platform.admin_staff.repository import PostgresStaffRepository  # noqa: E402
from yhcpower_platform.catalog_access import (FEATURES, LOAD_FEATURE_CODE, PRODUCT_FEATURE_CODE,  # noqa: E402
                                              WEATHER_FEATURE_CODE)
from yhcpower_platform.main import create_app  # noqa: E402
from yhcpower_platform.settings import Settings  # noqa: E402


class LocalAdmin:
    """The person at this computer, on the admin page that the start script opened."""

    def __init__(self, port, staff):
        self.host, self.origin = f'127.0.0.1:{port}', f'http://127.0.0.1:{port}'
        self.staff = staff

    async def admin_person(self, request):
        """The owner, or the staff member whose view the owner is trying out on the staff page."""
        self(request)
        chosen = request.cookies.get('yhc-preview-staff')
        return (await self.staff.person(UUID(chosen)) if chosen else None) or Person(str(ACTOR), '本机负责人', owner=True)

    def __call__(self, request):
        # Another website can send a request here, but the browser always names it as the origin.
        origins = request.headers.getlist('origin')
        if (request.headers.getlist('host') != [self.host]
                or origins not in ([], [self.origin])
                or (request.method not in ('GET', 'HEAD') and not origins)):
            raise HTTPException(403, 'ADMIN_ORIGIN_REJECTED')
        features = [*sorted(set(FEATURES.values())), WEATHER_FEATURE_CODE, LOAD_FEATURE_CODE, PRODUCT_FEATURE_CODE]
        return {'trustKind': 'TRUSTED_ADAPTER', 'provenanceRef': 'local-preview-admin', 'platformAdministrator': True,
                'subject': {'user': {'contractVersion': '1.0.0', 'userId': str(ACTOR)}},
                'edition': {'defaultCountry': 'CN'},
                'grants': [{'grantRef': 'local-preview-admin', 'countryCodes': list(COUNTRIES), 'featureCodes': features,
                            'operations': ['READ', 'MAINTAIN'], 'scope': {'scopeType': 'GLOBAL', 'ownerOemId': None}}]}


def preview(app, origin, admin_app, admin_host):
    host = origin.removeprefix('https://')

    async def serve(scope, receive, send):
        if scope['type'] != 'http':
            return await app(scope, receive, send)
        picture = re.fullmatch(r'/knowledge-v2/assets/((?:thumbs|covers)/[a-z0-9-]+-landscape\.jpg)', scope['path'])
        if picture and (SAMPLES / picture[1]).is_file():
            # The released pictures are read-only; the samples bring their own.
            return await FileResponse(SAMPLES / picture[1])(scope, receive, send)
        if dict(scope['headers']).get(b'host') == admin_host.encode():
            # A signed-in admin page names the person in every request; this one has no sign-in.
            actor = b'x-yhcpower-actor-id'
            headers = [(name, value) for name, value in scope['headers'] if name != actor] + [(actor, str(ACTOR).encode())]
            return await admin_app({**scope, 'headers': headers}, receive, send)
        # The page is opened over http on this computer; the sign-in only knows its https name.
        names = {b'host': host.encode(), b'origin': origin.encode()}
        scope = {**scope, 'headers': [(name, names.get(name, value)) for name, value in scope['headers']]}
        await app(scope, receive, send)
    return serve


def main():
    folder, port, web_port, admin_port = Path(sys.argv[1]), *map(int, sys.argv[2:5])
    origin = f'https://localhost:{web_port}'
    owner = os.environ.pop('YHC_PREVIEW_OWNER_DATABASE_URL', '')
    os.environ['YHCPOWER_PRODUCT_WEB_ORIGIN'] = origin
    # Local storage for what the pages save as files; the message page needs the temporary projects.
    data = Path(os.environ['YHCPOWER_VERSION_MANIFEST']).absolute().parent / 'preview-data'
    data.mkdir(exist_ok=True)
    data.chmod(0o700)
    (data / 'cloud-projects').mkdir(mode=0o700, exist_ok=True)
    os.environ.update(YHCPOWER_CLOUD_PROJECT_DIR=str(data / 'cloud-projects'), YHCPOWER_BUILD_FILES_DIR=str(data / 'build-files'), YHCPOWER_TEMPORARY_PROJECTS='1', YHCPOWER_TEMPORARY_SANDBOX='1',
                      YHCPOWER_TEMPORARY_PURGE='1')
    media = folder.parents[1] / 'knowledge-v2'
    if media.is_dir():
        os.environ['YHCPOWER_KNOWLEDGE_MEDIA_ROOT'] = str(media)
    # AI rules are kept in a file; without one the admin page for them cannot open.
    os.environ.setdefault('YHCPOWER_AI_SETTINGS_FILE', str(data / 'ai-settings.json'))
    settings = Settings.from_environment()
    if settings.environment != 'dev' or settings.database_url is None or not local_database(settings.database_url.get_secret_value()):
        raise SystemExit('只能用于本机开发环境')
    if owner:
        asyncio.run(load_catalog(owner, folder))
        subprocess.Popen([sys.executable, '-B', str(Path(__file__).with_name('local_climate.py')), str(folder)],
                         env={**os.environ, 'YHC_PREVIEW_OWNER_DATABASE_URL': owner})
    climate = LocalClimate(folder)
    admin = LocalAdmin(admin_port, PostgresStaffRepository(settings.database_url.get_secret_value()))
    admin_app = create_app(settings=settings.model_copy(update={'product_web_origin': None}), catalog_access_provider=admin,
                           weather_artifact_store=climate)
    uvicorn.run(preview(create_app(settings=settings, weather_artifact_store=climate), origin, admin_app, admin.host), host='127.0.0.1', port=port)


if __name__ == '__main__':
    main()
