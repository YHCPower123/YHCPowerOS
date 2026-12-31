"""Pages and callbacks of the website besides the workspace: introduction, download, voice input, follower welcome."""
import asyncio
import base64
from hashlib import md5, sha1
import io
import json
from pathlib import Path
import time
from urllib.parse import urlsplit
import wave

from fastapi import FastAPI
from fastapi.testclient import TestClient
import httpx
import pytest

from test_platform_contact_settings import ACTOR, context
from yhcpower_platform import download_limits
from yhcpower_platform.download_limits import GB, DownloadLimits, Limits
from yhcpower_platform.identity_oem import product_voice, service_account_welcome
from yhcpower_platform.identity_oem.account_service import AccountError
from yhcpower_platform.identity_oem.product_voice import create_voice_router, signed_headers
from yhcpower_platform.identity_oem.product_web_login import PREFIX, SESSION, WebLogin
from yhcpower_platform.identity_oem.product_web_public import create_public_pages_router, download_content
from yhcpower_platform.main import create_app
from yhcpower_platform.notifications.work_notices import download_notices
from yhcpower_platform.settings import Settings
from yhcpower_platform.system_settings import content, downloads
from yhcpower_platform.system_settings.models import SystemSettingsError

ORIGIN = 'https://web.example.test'
SIGNED_IN = {'cookie': f'{SESSION}={"t" * 43}', 'origin': ORIGIN}
CONTENT = {'version': '0.1.87', 'sizeBytes': 315781984, 'sha256': 'a' * 64, 'serverUrl': '', 'channels': [
    {'id': 'baidu', 'url': 'https://pan.baidu.com/s/abc?pwd=ra2u', 'code': 'ra2u', 'enabled': True},
    {'id': 'quark', 'url': 'https://pan.quark.cn/s/def', 'code': '', 'enabled': False},
    {'id': 'wework', 'url': '', 'code': '', 'enabled': False},
    {'id': 'feishu', 'url': '', 'code': '', 'enabled': False}]}
INSTALLER = 'https://download-staging.example.com/0.1.89/YHCPowerOS.zip'


class Official:
    mini_product = False


class Accounts:
    def __init__(self):
        self.asked = []

    def throttle(self, key):
        self.asked.append(key)

    async def authenticate_token(self, token):
        if token != 't' * 43:
            raise AccountError('ACCOUNT_SESSION_REQUIRED', 401)
        return {'userId': 'u'}


class Store:
    def __init__(self, **changes):
        self.value = {**CONTENT, **changes, 'revision': 1}

    async def get(self):
        return self.value

    async def save(self, content, expected_revision, actor):
        assert actor == ACTOR
        if expected_revision != self.value['revision']:
            raise SystemSettingsError('DOWNLOAD_SETTINGS_REVISION_CONFLICT', 409)
        self.value = {**content, 'revision': expected_revision + 1}
        return self.value


def site(*routers, client_dir=None):
    web = WebLogin(Official(), Accounts(), ORIGIN, client_dir=client_dir)
    app = FastAPI()
    app.include_router(web.router())
    for router in routers:
        app.include_router(router(web))
    return TestClient(app, base_url=ORIGIN)


def test_an_old_workspace_address_opens_the_new_page_except_in_the_mini_program(tmp_path):
    (tmp_path / 'index.html').write_text('client')
    web = site(client_dir=tmp_path)
    moved = web.get('/workspace?entry=tariff', follow_redirects=False)
    assert (moved.status_code, moved.headers['location'], moved.headers['cache-control']) == (302, '/', 'no-store')
    assert web.get('/workspace?entry=mini', follow_redirects=False).status_code == 200
    phone = {'user-agent': 'Mozilla/5.0 MicroMessenger/8.0 miniProgram/wx0'}
    for path in ('/', '/workspace'):
        page = web.get(path, headers=phone, follow_redirects=False)
        assert page.status_code == 200 and page.text != 'client'
    assert site().get('/workspace', follow_redirects=False).status_code == 200


def test_introduction_and_download_page(tmp_path):
    web = site(lambda login: create_public_pages_router(login, Store(), tmp_path))
    about = web.get('/about')
    assert '/workspace/brand.png' in about.text and "img-src 'self' data:" in about.headers['content-security-policy']
    assert about.status_code == 200 and "script-src 'sha256-" in about.headers['content-security-policy']
    assert 'href="/workspace"' not in about.text
    page = web.get('/download').text
    assert 'https://pan.baidu.com/s/abc?pwd=ra2u' in page and '提取码 ra2u' in page and '301 MB' in page
    assert '夸克网盘' not in page and '备用下载' not in page and '__' not in page
    assert web.get('/download', headers={'host': 'other.test'}).status_code == 403
    assert web.get(PREFIX + '/download', headers=SIGNED_IN).status_code == 404


def test_the_check_of_a_pack_needs_no_sign_in_and_only_the_own_page_may_ask(monkeypatch):
    from yhcpower_platform.financing import routes

    class Visitors(Accounts):
        def throttle(self, key, limit=20):
            raise AccountError('ACCOUNT_LOGIN_THROTTLED', 429)
    web = site(lambda login: create_public_pages_router(login, Store()), lambda login: routes.create_financing_router('', Visitors(), login))
    page = web.get('/workspace/check')
    assert page.status_code == 200 and '核对融资资料' in page.text and "script-src 'nonce-" in page.headers['content-security-policy'] and '__NONCE__' not in page.text
    body = {'code': 'ABCDE-FGHJK-MNPQR-23456', 'sha256': 'a' * 64}
    assert web.post(routes.CHECK, json=body).status_code == web.post(routes.CHECK, json=body, headers={'origin': 'https://evil.test'}).status_code == 403
    late = web.post(routes.CHECK, json=body, headers={'origin': ORIGIN})
    assert (late.status_code, late.json()['detail']) == (429, 'FINANCING_CHECK_LIMIT')


def test_the_page_stays_up_without_settings():
    class Broken:
        async def get(self):
            raise SystemSettingsError('X', 503)

    page = site(lambda login: create_public_pages_router(login, Broken()))
    assert '暂时没有可用的下载方式' in page.get('/download').text


def test_server_download_is_signed_and_needs_a_sign_in(tmp_path):
    (tmp_path / 'backup-download-cdn.key').write_text('cdnkey123\n')
    limits = DownloadLimits(tmp_path)
    web = site(lambda login: create_public_pages_router(login, Store(serverUrl=INSTALLER), tmp_path, None, limits))
    page = web.get('/download').text
    assert page.index('百度网盘') < page.index('href="/download/verify"')
    assert "frame-src 'self'" in web.get('/download/verify').headers['content-security-policy']
    assert web.get(PREFIX + '/download').status_code == 401
    assert web.get(PREFIX + '/download', headers=SIGNED_IN).json() == {'open': True, 'account': 3} and limits.view()['times'] == 0
    assert web.post(PREFIX + '/download', headers={**SIGNED_IN, 'origin': 'https://evil.test'}).status_code == 403
    url = urlsplit(web.post(PREFIX + '/download', headers=SIGNED_IN).json()['url'])
    stamp, nonce, user, digest = url.query.removeprefix('sign=').split('-')
    assert url._replace(query='').geturl() == INSTALLER and abs(int(stamp) - time.time()) < 5
    assert digest == md5(f'{url.path}-{stamp}-{nonce}-{user}-cdnkey123'.encode()).hexdigest()


def test_the_spare_download_is_limited(tmp_path, monkeypatch):
    size, limits = CONTENT['sizeBytes'], DownloadLimits(tmp_path)
    limits.save(Limits(account=2, address=3, gigabytes=1))
    assert [limits.take('a', '1.1.1.1', size) for _ in range(3)] == [None, None, 'DOWNLOAD_LIMIT_ACCOUNT']
    assert limits.take('b', '1.1.1.1', size) is None and limits.full()['times'] == 3
    assert limits.take('c', '1.1.1.1', size) == 'DOWNLOAD_LIMIT_DAY' and not limits.open(size)
    limits.save(Limits(account=2, address=3, gigabytes=2))
    assert limits.take('c', '1.1.1.1', size) == 'DOWNLOAD_LIMIT_ADDRESS' and limits.take('c', '2.2.2.2', size) is None
    assert limits.view()['bytes'] == 4 * size and limits.full() is None
    monkeypatch.setattr(download_limits, 'today', lambda: '2099-01-01')
    assert limits.view()['times'] == 0 and limits.take('a', '1.1.1.1', size) is None
    assert not limits.update('1.1.1.1', 9 * GB) and limits.update('1.1.1.1', 2 * GB) == 'DOWNLOAD_LIMIT_ADDRESS' and not limits.update('2.2.2.2', 2 * GB)

    (tmp_path / 'backup-download-cdn.key').write_text('cdnkey123')
    limits.save(Limits(gigabytes=1, account=2))
    web = site(lambda login: create_public_pages_router(login, Store(serverUrl=INSTALLER), tmp_path, None, limits))
    ask = lambda: web.post(PREFIX + '/download', headers=SIGNED_IN)
    assert [ask().status_code, ask().status_code] == [200, 200] and ask().json()['detail'] == 'DOWNLOAD_LIMIT_DAY'
    page = web.get('/download').text
    assert '名额已经用完' in page and '/download/verify' not in page and '百度网盘' in page
    assert web.get(PREFIX + '/download', headers=SIGNED_IN).json()['open'] is False
    limits.save(Limits(enabled=False))
    assert '备用下载' not in web.get('/download').text and ask().status_code == 404


def test_the_net_disks_say_which_version_they_hold():
    channels = [{**CONTENT['channels'][0], 'version': '0.1.99'}, {**CONTENT['channels'][1], 'enabled': True, 'version': '0.2.23'}, *CONTENT['channels'][2:]]
    value = {**CONTENT, 'version': '0.2.23', 'channels': channels}
    page = download_content(value, None)
    assert '版本 0.1.99，装好后可以在软件里升级' in page and '版本 0.2.23<' in page
    assert '0.1.87，新版本正在上传' in download_content({**value, 'channels': [{**channels[0], 'version': '0.1.87'}]}, None)
    noted = download_content({**value, 'note': '内有<新能源>学习资料', 'channels': [*channels[:2], {**channels[2], 'enabled': True, 'url': 'https://drive.weixin.qq.com/s'}, channels[3]]}, None)
    assert noted.count('<br>内有&lt;新能源&gt;学习资料') == 2 and noted.count('class="channel"') == 3
    small = download_content(value, None, {'sizeBytes': 90 * 1024, 'address': '/api/v2/desktop-setup'})
    assert '发布者' not in small and '发布者是“晴天&lt;公司&gt;”' in download_content(value, None, {'sizeBytes': 1, 'address': '/', 'signedBy': '晴天<公司>'})
    assert small.index('只有 90 KB，推荐使用') < small.index('百度网盘') < small.index('可以从网盘下载完整安装包') and small.count('class="channel"') == 3
    assert [row['id'] for row in downloads.behind(value)] == ['baidu'] and downloads.behind(CONTENT) == []
    class Quiet:
        full = staticmethod(lambda: {'bytes': 20 * GB, 'gigabytes': 20})
        updates_full = staticmethod(lambda: {'bytes': 50 * GB, 'gigabytes': 50})
        installs_full = staticmethod(lambda: {'bytes': 60 * GB, 'gigabytes': 60})
    (disk, text), (full, limit), (updates, renewed), (installs, small) = download_notices(value, Quiet, '2026-12-27')
    assert disk == 'disk:0.2.23' and '百度网盘（0.1.99）' in text and '夸克' not in text
    assert len({full, updates, installs}) == 3 and '50' in renewed and '60' in small and '网盘' in small
    assert full == 'download-limit:2026-12-27' and '20.0 GB' in limit


def test_download_settings_are_edited_by_administrators_only():
    async def run():
        def provider(request):
            who = request.headers.get('x-test-user')
            return context(admin=who == 'admin') if who else None

        app = create_app(settings=Settings(environment='dev', version_manifest_path=Path('unused.json')),
                         download_settings_repository=Store(), catalog_access_provider=provider, catalog_access_test_mode=True)
        path, admin = '/api/v2/admin/system/download-channels', {'x-test-user': 'admin'}
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url='http://test') as client:
            assert (await client.get(path, headers={'x-test-user': 'member'})).status_code == 403
            assert (await client.get(path, headers=admin)).json() == {**CONTENT, 'revision': 1}
            body = {**CONTENT, 'serverUrl': INSTALLER, 'expectedRevision': 1}
            assert (await client.put(path, json=body, headers={'x-test-user': 'member'})).status_code == 403
            other = [{**CONTENT['channels'][0], 'url': 'https://pan.baidu.com.evil.test/s/a'}, *CONTENT['channels'][1:]]
            for wrong in ({'version': 'new'}, {'sizeBytes': -1}, {'sha256': 'zz'}, {'serverUrl': 'https://evil.test/a.zip'},
                          {'serverUrl': 'http://download.yhcpower.com/a.zip'}, {'channels': CONTENT['channels'][:3]},
                          {'channels': other}, {'note': 'x' * 41}, {'channels': [{**CONTENT['channels'][0], 'url': ''}, *CONTENT['channels'][1:]]}):
                assert (await client.put(path, json={**body, **wrong}, headers=admin)).status_code == 422, wrong
            saved = await client.put(path, json=body, headers=admin)
            assert saved.json() == {**CONTENT, 'note': '', 'serverUrl': INSTALLER, 'revision': 2, 'channels': [{**channel, 'version': ''} for channel in CONTENT['channels']]}
            assert (await client.put(path, json=body, headers=admin)).status_code == 409
    asyncio.run(run())


def recording(seconds=1, rate=16000):
    target = io.BytesIO()
    with wave.open(target, 'wb') as stream:
        stream.setnchannels(1)
        stream.setsampwidth(2)
        stream.setframerate(rate)
        stream.writeframes(b'\0\0' * int(rate * seconds))
    return target.getvalue()


class Voice:
    def __init__(self, ready=True):
        self.ready, self.heard = ready, []

    def available(self):
        return self.ready

    def transcribe(self, audio, kind):
        self.heard.append(kind)
        if len(audio) == 2000:
            raise product_voice.VoiceError('test')
        return '查一下广东电价'


def test_voice_input_on_the_website():
    voice = Voice()
    web = site(lambda login: create_voice_router(login, voice))
    path = PREFIX + '/voice'
    assert web.get(path).json() == {'available': True}
    assert web.post(path, content=recording(), headers={'origin': ORIGIN}).status_code == 401
    assert web.post(path, content=recording(), headers={**SIGNED_IN, 'origin': 'https://evil.test'}).status_code == 403
    assert web.post(path, content=recording(), headers=SIGNED_IN).json() == {'text': '查一下广东电价'}
    for wrong in (b'', b'hello' * 300, recording(31), recording(0.1), recording(rate=8000)):
        assert web.post(path, content=wrong, headers=SIGNED_IN).status_code == 422
    assert web.post(path, content=b'\0' * 1_000_001, headers=SIGNED_IN).status_code == 413
    assert voice.heard == ['wav']
    silent = site(lambda login: create_voice_router(login, Voice(ready=False)))
    assert silent.get(path).json() == {'available': False}
    assert silent.post(path, content=recording(), headers=SIGNED_IN).status_code == 503


def test_tencent_signature_is_stable():
    # Checked once against the vendor's own SDK (tencentcloud-sdk-python) with the same input.
    header = signed_headers(b'{}', 'id', 'key', 1700000000)['Authorization']
    assert header.startswith('TC3-HMAC-SHA256 Credential=id/2023-11-14/asr/tc3_request, SignedHeaders=content-type;host, Signature=')
    assert header.rsplit('=', 1)[1] == EXPECTED_SIGNATURE


EXPECTED_SIGNATURE = '6bb0c2c55412d6812b0afcd39a55be88041d2b672e47a14345d66d6bdaa1c935'


def test_follower_is_welcomed_once_and_answered_once_a_day(tmp_path, monkeypatch):
    key = base64.b64encode(b'k' * 32).decode().rstrip('=')
    known = set()

    replies = {'welcome': '欢迎', 'answerEnabled': True, 'answer': '已收到'}

    class Database:
        async def fetchrow(self, statement):
            return {'revision': 1, 'content': json.dumps(replies)}

        async def fetchval(self, statement, subject):
            fresh = subject not in known
            known.add(subject)
            return fresh or None

        async def close(self):
            pass

    async def connect(*args, **options):
        return Database()

    monkeypatch.setattr(service_account_welcome, 'pooled_connect', connect)
    monkeypatch.setattr(content, 'pooled_connect', connect)
    app = FastAPI()
    app.include_router(service_account_welcome.create_service_account_welcome_router(tmp_path, 'unused', ORIGIN))
    web, path = TestClient(app), service_account_welcome.CALLBACK
    assert web.get(path).status_code == 404
    assert web.post(path, content=b'<xml/>').text == 'success'

    (tmp_path / 'official-account-events.json').write_text(json.dumps({'appId': 'wx0', 'token': 'token', 'encodingAesKey': key}))
    codec = service_account_welcome.WechatEventCodec('wx0', 'token', b'k' * 32)
    now = str(int(time.time()))
    query = {'timestamp': now, 'nonce': 'n1', 'echostr': 'hello', 'signature': sha1(''.join(sorted(['token', now, 'n1'])).encode()).hexdigest()}
    assert web.get(path, params=query).text == web.get(path[:-1], params=query).text == 'hello'
    assert web.post(path[:-1], content=b'<xml/>', params=query).status_code == 403
    assert web.get(path, params={**query, 'signature': '0' * 40}).status_code == 403

    def send(event, kind='event'):
        message = f'<xml><ToUserName>gh_1</ToUserName><FromUserName>open1</FromUserName><MsgType>{kind}</MsgType><Event>{event}</Event></xml>'
        outer = codec.wrap(message.encode(), now, 'n2')
        signature = service_account_welcome.safe_xml(outer).findtext('MsgSignature')
        return web.post(path, content=outer, params={'timestamp': now, 'nonce': 'n2', 'msg_signature': signature})

    def read(response):
        reply = service_account_welcome.safe_xml(response.content)
        return codec.unwrap(response.content, reply.findtext('TimeStamp'), reply.findtext('Nonce'), reply.findtext('MsgSignature'))

    answer = read(send('subscribe'))
    assert ORIGIN + '/about' in answer.decode() and 'open1' in answer.decode()
    assert send('subscribe').text == 'success' and send('unsubscribe').text == 'success'
    replies['answerEnabled'] = False
    assert send('', 'text').text == 'success'
    replies['answerEnabled'] = True
    answer = read(send('', 'text')).decode()
    assert '已收到' in answer and ORIGIN + '/download' in answer
    assert send('', 'text').text == 'success' and send('', 'image').text == 'success'
    assert web.post(path, content=b'<xml/>', params=query).status_code == 403
