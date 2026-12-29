"""The name and logo of this site, set by its owner in the admin (系统管理 → 品牌设置).

Without a setting everything stays as it comes with the program. With one, the name takes the place of 源和储 in
every page this server sends and in its messages. The logo is served at OWN_LOGO and pages point there: a gateway may
answer the addresses of the shipped pictures itself. <meta> tags tell the web edition both.

The ICP filing number (备案号) goes the same way. It belongs to the address, so the pages of another owner show only
the number entered there (系统管理 → 系统配置 → 网站备案号), and none without it.
"""
import asyncio
from base64 import b64encode
import os
import re
from typing import Annotated, Mapping
from urllib.parse import quote, unquote

import asyncpg
from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from .database import connect

SHIPPED = "源和储"
SHIPPED_NAME = re.compile(SHIPPED + "(?!_注册商标)")  # not in the file name of the shipped logo
LOGO_PATHS = frozenset({"/workspace/brand.png", "/brand/源和储_注册商标_用户提供原图.png", "/brand/proposal-logo.jpg"})
FILING_PLACE = "<!--site-icp-->"  # where the introduction and the download page show the number
AUTHOR_FILING = "粤ICP备2025476984号"
OWN_LOGO = "/workspace/brand.png"
MAX_LOGO = 2 * 1024 * 1024
REFRESH_SECONDS = 20  # Each process keeps its own copy.
# The name is put into pages and their scripts, so it has no characters with a meaning there.
Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=40, pattern=r"^[^<>&\"'`\\\x00-\x1f\x7f-\x9f]+$")]


class SaveBrand(BaseModel):
    model_config = ConfigDict(extra="forbid", hide_input_in_errors=True)
    expectedRevision: int = Field(strict=True, ge=1, lt=9007199254740991)
    name: Name | None  # None: the shipped name
    logoBase64: str | None = Field(default=None, max_length=4 * ((MAX_LOGO + 2) // 3))  # Left out: keep; None: the shipped logo


class SiteBrand:
    def __init__(self):
        self.name: str | None = None
        self.logo: bytes | None = None

    def text(self, value: str) -> str:
        return SHIPPED_NAME.sub(lambda _: self.name, value) if self.name else value

    def take(self, row) -> None:
        self.name, self.logo = row["name"], row["logo"]


BRAND = SiteBrand()


def author_filing(environment: Mapping[str, str]) -> str | None:
    """The number of the author's own address, which needs no setting."""
    from .data_supply.issuer import ISSUER_HOST
    origin = environment.get("YHCPOWER_PRODUCT_WEB_ORIGIN") or environment.get("YHCPOWER_WECHAT_LOGIN_ORIGIN") or ""
    return AUTHOR_FILING if ISSUER_HOST.fullmatch(origin) else None


def filing_number(environment: Mapping[str, str] = os.environ) -> str | None:
    return environment.get("YHCPOWER_ICP_NUMBER") or author_filing(environment)


def branded(value: str) -> str:
    """A message of this server with the name of this site."""
    return BRAND.text(value)


class SiteBrandStore:
    def __init__(self, database_url: str, brand: SiteBrand = BRAND):
        self.database_url, self.brand = database_url, brand

    async def row(self, statement, *values):
        try:
            connection = await connect(self.database_url, timeout=5, command_timeout=10)
            try:
                return await connection.fetchrow(statement, *values)
            finally:
                await connection.close()
        except (asyncpg.PostgresError, OSError, TimeoutError) as error:
            raise HTTPException(503, "SITE_BRAND_STORAGE_UNAVAILABLE") from error

    async def load(self):
        row = await self.row("SELECT revision,name,logo FROM public.site_brand")
        self.brand.take(row)
        return row

    async def save(self, body: SaveBrand, actor):
        from .identity_oem.product_oem_brand import decode_logo  # It imports this module for the messages.
        changes_logo = "logoBase64" in body.model_fields_set
        logo = decode_logo(body.logoBase64) if changes_logo and body.logoBase64 is not None else None
        row = await self.row(
            """UPDATE public.site_brand SET name=$1, logo=CASE WHEN $2 THEN $3 ELSE logo END, revision=revision+1,
                 updated_by=$4::uuid, updated_at=now() WHERE revision=$5 RETURNING revision,name,logo""",
            None if body.name == SHIPPED else body.name, changes_logo, logo, actor, body.expectedRevision)
        if row is None:
            raise HTTPException(409, "SITE_BRAND_REVISION_CONFLICT")
        self.brand.take(row)
        return row

    async def follow(self):
        while True:
            try:
                await self.load()
            except HTTPException:
                pass
            await asyncio.sleep(REFRESH_SECONDS)


def create_site_brand_router(store: SiteBrandStore, access_gate) -> APIRouter:
    router = APIRouter()
    path = "/api/v2/admin/system/site-brand"

    def view(row, response):
        response.headers["Cache-Control"] = "no-store"
        return {"revision": row["revision"], "name": row["name"], "shippedName": SHIPPED,
                "logoBase64": b64encode(row["logo"]).decode() if row["logo"] else None}

    @router.get("/api/v2/system/site-name")
    async def name(response: Response):
        response.headers["Cache-Control"] = "no-store"
        return {"name": BRAND.name or SHIPPED}

    @router.get(path)
    async def read(request: Request, response: Response):
        await access_gate.require_platform_administrator(request)
        return view(await store.load(), response)

    @router.put(path)
    async def save(request: Request, response: Response, body: SaveBrand):
        context = await access_gate.require_platform_administrator(request)
        return view(await store.save(body, context["subject"]["user"]["userId"]), response)

    return router


class BrandedPages:
    """Pure ASGI. Only HTML pages are read and changed; everything else passes through untouched."""

    def __init__(self, app, brand: SiteBrand = BRAND, filing: str | None = None):
        self.app, self.brand, self.filing = app, brand, filing

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http" or scope["method"] not in ("GET", "HEAD") or not (self.brand.name or self.brand.logo or self.filing):
            return await self.app(scope, receive, send)
        if self.brand.logo and unquote(scope["path"]) in LOGO_PATHS:
            answer = Response(self.brand.logo, media_type="image/png",
                              headers={"Cache-Control": "public, max-age=300", "X-Content-Type-Options": "nosniff"})
            return await answer(scope, receive, send)
        start, body = None, []

        async def change(message):
            nonlocal start
            if message["type"] == "http.response.start":
                kinds = {key.lower(): value for key, value in message["headers"]}
                if kinds.get(b"content-type", b"").startswith(b"text/html") and b"content-encoding" not in kinds:
                    start = message
                    return
            if start is None:
                return await send(message)
            body.append(message.get("body", b""))
            if message.get("more_body"):
                return
            page = b"".join(body)
            headers = [(key, value) for key, value in start["headers"] if key.lower() not in (b"etag", b"last-modified")]
            if page:  # The answer to HEAD has none.
                text, tags = self.brand.text(page.decode("utf-8")), ""
                if self.brand.name:
                    tags += f'<meta name="site-brand" content="{self.brand.name}">'
                if self.brand.logo:
                    tags += f'<meta name="site-logo" content="{OWN_LOGO}">'
                    for shipped in LOGO_PATHS:
                        text = text.replace(shipped, OWN_LOGO).replace(quote(shipped), OWN_LOGO)
                if self.filing:
                    tags += f'<meta name="site-icp" content="{self.filing}">'
                    text = text.replace(FILING_PLACE, f'<a href="https://beian.miit.gov.cn/" target="_blank" rel="noopener noreferrer">{self.filing}</a>')
                page = text.replace("<head>", "<head>" + tags, 1).encode()
                headers = [(key, value) for key, value in headers if key.lower() != b"content-length"] + [(b"content-length", str(len(page)).encode())]
            await send({**start, "headers": headers})
            await send({"type": "http.response.body", "body": page})

        await self.app(scope, receive, change)
