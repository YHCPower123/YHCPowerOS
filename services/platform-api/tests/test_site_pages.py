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
from yhcpower_platform.identity_oem import product_voice, service_account_welcome
from yhcpower_platform.identity_oem.account_service import AccountError
from yhcpower_platform.identity_oem.product_voice import create_voice_router, signed_headers
from yhcpower_platform.identity_oem.product_web_login import PREFIX, SESSION, WebLogin
from yhcpower_platform.identity_oem.product_web_public import create_public_pages_router
from yhcpower_platform.main import create_app
from yhcpower_platform.settings import Settings
from yhcpower_platform.system_settings import content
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
    assert '夸克网盘' not in page and '服务器下载' not in page and '__' not in page
    assert web.get('/download', headers={'host': 'other.test'}).status_code == 403
    assert web.get(PREFIX + '/download', headers=SIGNED_IN).status_code == 404


def test_the_page_stays_up_without_settings():
    class Broken:
        async def get(self):
            raise SystemSettingsError('X', 503)

    page = site(lambda login: create_public_pages_router(login, Broken()))
    assert '暂时没有可用的下载方式' in page.get('/download').text


def test_server_download_is_signed_and_needs_a_sign_in(tmp_path):
    (tmp_path / 'backup-download-cdn.key').write_text('cdnkey123\n')
    web = site(lambda login: create_public_pages_router(login, Store(serverUrl=INSTALLER), tmp_path))
    assert 'href="/download/verify"' in web.get('/download').text
    assert "frame-src 'self'" in web.get('/download/verify').headers['content-security-policy']
    assert web.get(PREFIX + '/download').status_code == 401
    url = urlsplit(web.get(PREFIX + '/download', headers=SIGNED_IN).json()['url'])
    stamp, nonce, user, digest = url.query.removeprefix('sign=').split('-')
    assert url._replace(query='').geturl() == INSTALLER and abs(int(stamp) - time.time()) < 5
    assert digest == md5(f'{url.path}-{stamp}-{nonce}-{user}-cdnkey123'.encode()).hexdigest()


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
                          {'channels': other}, {'channels': [{**CONTENT['channels'][0], 'url': ''}, *CONTENT['channels'][1:]]}):
                assert (await client.put(path, json={**body, **wrong}, headers=admin)).status_code == 422, wrong
            saved = await client.put(path, json=body, headers=admin)
            assert saved.json() == {**CONTENT, 'serverUrl': INSTALLER, 'revision': 2}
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
