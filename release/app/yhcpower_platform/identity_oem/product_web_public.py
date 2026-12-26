"""The public pages of the website: product introduction and desktop download."""
import base64
import hashlib
from html import escape
from pathlib import Path
import re
import secrets
from time import time

from fastapi import APIRouter, HTTPException, Request, Response
from fastapi.responses import HTMLResponse

from ..system_settings.downloads import HOSTS, SERVER_HOST, https_link
from ..system_settings.models import SystemSettingsError
from ..version_text import shown
from .account_service import AccountError
from .product_web_login import HEADERS, PREFIX

CHANNELS = {'baidu': '百度网盘', 'quark': '夸克网盘', 'wework': '企业微信', 'feishu': '飞书'}
SIGNED_DOWNLOAD = PREFIX + '/download'


def signed_download(server_url, key_file):
    """A short-lived address for the download domain, which checks it with the same key."""
    url = https_link(server_url, SERVER_HOST) if server_url else None
    if url is None or key_file is None:
        return None
    try:
        key = key_file.read_bytes().strip()
    except OSError:
        return None
    if not re.fullmatch(rb'[A-Za-z0-9]{6,40}', key):
        return None
    fields = f'{int(time())}-{secrets.token_hex(12)}-0'
    digest = hashlib.md5(f'{url.path}-{fields}-'.encode() + key, usedforsecurity=False).hexdigest()
    return url._replace(query=f'sign={fields}-{digest}').geturl()


def download_content(settings, on_server):
    cards = []
    for channel in settings['channels']:
        if not channel['enabled'] or https_link(channel['url'], HOSTS[channel['id']]) is None:
            continue
        code = f'提取码 {escape(channel["code"])}' if channel['code'] else '打开后选择桌面端安装包'
        cards.append(f'<a class="channel" href="{escape(channel["url"], quote=True)}" target="_blank" rel="noopener noreferrer">'
                     f'<strong>{CHANNELS[channel["id"]]}</strong><span>{code}</span></a>')
    if on_server:
        cards.append('<a class="channel" href="/download/verify"><strong>服务器下载</strong><span>微信扫码登录后下载</span></a>')
    channels = f'<div class="channels">{"".join(cards)}</div>' if cards else '<p class="notice">暂时没有可用的下载方式，请稍后再来。</p>'
    release = []
    if settings['version']:
        release.append(('版本', shown(settings['version'])))
    if settings['sizeBytes']:
        release.append(('大小', f'{settings["sizeBytes"] / 1024 / 1024:.0f} MB'))
    if settings['sha256']:
        release.append(('文件校验码（SHA-256）', settings['sha256']))
    rows = ''.join(f'<div><dt>{name}</dt><dd>{escape(value)}</dd></div>' for name, value in release)
    return f'<section aria-labelledby="ways"><h2 id="ways">选择下载方式</h2>{channels}' + (
        f'<dl class="release">{rows}</dl>' if rows else '') + '</section>'


def create_public_pages_router(web, repository, credentials_dir=None, packages=None):
    router = APIRouter()
    folder = Path(__file__).parent
    key_file = credentials_dir / 'backup-download-cdn.key' if credentials_dir else None
    about = (folder / 'product_web_about.html').read_bytes()
    # The introduction is one finished file with its own small script.
    scripts = ' '.join("'sha256-" + base64.b64encode(hashlib.sha256(script).digest()).decode() + "'"
                       for script in re.findall(rb'<script>(.*?)</script>', about, re.S))

    def own_package():
        """The installer made in 多端生成管理, which this server hands out itself."""
        return packages.offered() if packages is not None else None

    async def settings():
        try:
            return await repository.get()
        except SystemSettingsError:
            raise HTTPException(503, 'DOWNLOAD_SETTINGS_STORAGE_UNAVAILABLE', headers=HEADERS) from None

    def page(name, content=''):
        nonce = secrets.token_urlsafe(18)
        source = (folder / name).read_text(encoding='utf-8').replace('__NONCE__', nonce).replace('__CONTENT__', content)
        return HTMLResponse(source, headers={
            **HEADERS,
            'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; "
            f"connect-src 'self'; frame-src 'self'; img-src 'self' data:; script-src 'nonce-{nonce}'; style-src 'nonce-{nonce}'",
        })

    @router.get('/about', include_in_schema=False)
    async def about_page(request: Request):
        web.check(request)
        return Response(about, media_type='text/html', headers={
            **HEADERS,
            'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; "
            f"img-src 'self' data:; style-src 'unsafe-inline'; script-src {scripts}",
        })

    @router.get('/download', include_in_schema=False)
    async def download_page(request: Request):
        web.check(request)
        try:
            value = await repository.get()
        except SystemSettingsError:
            value = {'version': '', 'sizeBytes': 0, 'sha256': '', 'serverUrl': '', 'channels': []}
        return page('product_web_download.html', download_content(
            value, own_package() is not None or signed_download(value['serverUrl'], key_file) is not None))

    @router.get('/download/verify', include_in_schema=False)
    async def verify_page(request: Request):
        web.check(request)
        return page('product_web_download_verify.html')

    @router.get(SIGNED_DOWNLOAD, include_in_schema=False)
    async def address(request: Request, response: Response):
        user = await web.current_user(request)
        try:
            web.accounts.throttle('download:' + user['userId'])
        except AccountError as error:
            raise HTTPException(error.status, error.code, headers=HEADERS) from None
        package = own_package()
        url = packages.link(package) if package else signed_download((await settings())['serverUrl'], key_file)
        if url is None:
            raise HTTPException(404, 'DOWNLOAD_UNAVAILABLE', headers=HEADERS)
        response.headers.update(HEADERS)
        return {'url': url}

    return router
