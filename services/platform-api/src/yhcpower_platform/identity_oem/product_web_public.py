"""The public pages of the website: product introduction, desktop download and the check of 融资资料."""
import base64
import hashlib
from html import escape
from pathlib import Path
import re
import secrets
from time import time

from fastapi import APIRouter, HTTPException, Request, Response
from fastapi.responses import HTMLResponse

from ..request_guard import request_address
from ..system_settings.downloads import CHANNELS, HOSTS, NET_DISKS, SERVER_HOST, https_link, older
from ..system_settings.models import SystemSettingsError
from .account_service import AccountError
from .product_web_login import HEADERS, PREFIX

UPGRADES = '0.1.99'  # from here on the program renews itself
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


def download_content(settings, spare, starter=None):
    """The small installer comes first, then the net disks with the whole package. `spare`: the site's own copy is 'OPEN', 'FULL' for today, or None.
    `starter`: the small installer of this site, where it can be used."""
    cards = []
    for channel in settings['channels']:
        if not channel['enabled'] or https_link(channel['url'], HOSTS[channel['id']]) is None:
            continue
        code = f'提取码 {escape(channel["code"])}' if channel['code'] else '打开后选择桌面端安装包'
        if channel.get('version'):
            code += f'<br>版本 {escape(channel["version"])}'
            if older(channel['version'], settings['version']):
                code += '，新版本正在上传' if older(channel['version'], UPGRADES) else '，装好后可以在软件里升级'
        if settings.get('note') and channel['id'] in NET_DISKS:
            code += f'<br>{escape(settings["note"])}'
        cards.append(f'<a class="channel" href="{escape(channel["url"], quote=True)}" target="_blank" rel="noopener noreferrer">'
                     f'<strong>{CHANNELS[channel["id"]]}</strong><span>{code}</span></a>')
    if spare == 'OPEN':
        other = f'<p class="spare">{"网盘打不开时，可以用" if cards else ""}<a href="/download/verify">{"备用下载" if cards else "下载安装包"}</a>，微信扫码验证后下载。</p>'
    elif spare:
        other = f'<p class="spare">{"备用下载" if cards else ""}今天的下载名额已经用完，请{"使用网盘" if cards else "明天再来"}。</p>'
    else:
        other = '' if cards or starter else '<p class="notice">暂时没有可用的下载方式，请稍后再来。</p>'
    if starter:
        size = f'{max(1, round(starter["sizeBytes"] / 1024))} KB' if starter['sizeBytes'] < 2**20 else f'{starter["sizeBytes"] / 2**20:.1f} MB'
        cards.insert(0, f'<a class="channel" href="{escape(starter["address"], quote=True)}" download><strong>在线安装</strong>'
                        f'<span>小安装程序，只有 {size}，推荐使用<br>双击后自动下载主程序并安装</span></a>')
        if starter.get('signedBy'):
            other = f'<p class="spare">第一次打开时，Windows 可能会询问是否运行。请核对发布者是“{escape(starter["signedBy"])}”，再继续。</p>' + other
        if len(cards) > 1:
            other = '<p class="spare">网速慢，或者电脑不能上网时，可以从网盘下载完整安装包。</p>' + other
    channels = (f'<div class="channels">{"".join(cards)}</div>' if cards else '') + other
    release = []
    if settings['version']:
        release.append(('最新版本', settings['version']))
    if settings['sizeBytes']:
        release.append(('完整安装包', f'{settings["sizeBytes"] / 1024 / 1024:.0f} MB'))
    if settings['sha256']:
        release.append(('文件校验码（SHA-256）', settings['sha256']))
    rows = ''.join(f'<div><dt>{name}</dt><dd>{escape(value)}</dd></div>' for name, value in release)
    return f'<section aria-labelledby="ways"><h2 id="ways">选择下载方式</h2>{channels}' + (
        f'<dl class="release">{rows}</dl>' if rows else '') + '</section>'


def create_public_pages_router(web, repository, credentials_dir=None, packages=None, limits=None):
    router = APIRouter()
    folder = Path(__file__).parent
    key_file = credentials_dir / 'backup-download-cdn.key' if credentials_dir else None
    about = (folder / 'product_web_about.html').read_bytes()
    # The introduction is one finished file with its own small script.
    scripts = ' '.join("'sha256-" + base64.b64encode(hashlib.sha256(script).digest()).decode() + "'"
                       for script in re.findall(rb'<script>(.*?)</script>', about, re.S))

    def own_package():
        """The installer made in 多端生成管理, from this server or from the bucket of the site."""
        return packages.offered() if packages is not None else None

    async def settings():
        try:
            return await repository.get()
        except SystemSettingsError:
            raise HTTPException(503, 'DOWNLOAD_SETTINGS_STORAGE_UNAVAILABLE', headers=HEADERS) from None

    def spare(value):
        package = own_package()
        if limits is None or not limits.limits().enabled or not package and signed_download(value['serverUrl'], key_file) is None:
            return None
        return 'OPEN' if limits.open((package or value)['sizeBytes']) else 'FULL'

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
        started = packages.started() if packages is not None else None
        return page('product_web_download.html', download_content(value, spare(value), started and {**started, 'address': packages.STARTER}))

    @router.get('/download/verify', include_in_schema=False)
    async def verify_page(request: Request):
        web.check(request)
        return page('product_web_download_verify.html')

    @router.get('/workspace/check', include_in_schema=False)   # Below /workspace/, which the gateways of installed sites already let through.
    async def check_page(request: Request):
        """Reads the chosen file in the browser; only its fingerprint and the code are sent."""
        web.check(request)
        return page('product_web_check.html')

    @router.get(SIGNED_DOWNLOAD, include_in_schema=False)
    async def state(request: Request, response: Response):
        """Whether this visitor signed in and the spare way is open. Looking costs nothing."""
        await web.current_user(request)
        value = await settings()
        if not spare(value):
            raise HTTPException(404, 'DOWNLOAD_UNAVAILABLE', headers=HEADERS)
        response.headers.update(HEADERS)
        return {'open': spare(value) == 'OPEN', 'account': limits.limits().account}

    @router.post(SIGNED_DOWNLOAD, include_in_schema=False)
    async def address(request: Request, response: Response):
        """One download. The address is good for a moment only, so passing it on is of no use."""
        user = await web.current_user(request)
        try:
            web.accounts.throttle('download:' + user['userId'])
        except AccountError as error:
            raise HTTPException(error.status, error.code, headers=HEADERS) from None
        package, value = own_package(), await settings()
        if not spare(value):
            raise HTTPException(404, 'DOWNLOAD_UNAVAILABLE', headers=HEADERS)
        refused = limits.take(user['userId'], request_address(request), (package or value)['sizeBytes'])
        if refused:
            raise HTTPException(429, refused, headers=HEADERS)
        response.headers.update(HEADERS)
        return {'url': packages.link(package) if package else signed_download(value['serverUrl'], key_file)}

    return router
