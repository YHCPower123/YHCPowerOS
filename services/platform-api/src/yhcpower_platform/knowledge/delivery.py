"""Published article exports: authoritative source plus the existing wallet/file-export lifecycle."""
import asyncio
import os
import re
import base64
from pathlib import Path
from hashlib import sha256
from uuid import UUID
from typing import Literal
from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import Field
from ..identity_oem.account_service import AccountError
from .models import Identifier, Input
from .service import reader_allows

from .reading import SOURCE_FIELDS, source_fingerprint


class ExportQuote(Input):
    articleId: Identifier
    version: int = Field(strict=True, ge=1, lt=9007199254740991)
    sourceSha256: str = Field(pattern=r"^[a-f0-9]{64}$")
    maxPoints: int = Field(strict=True, ge=0, le=300)

class KnowledgeDelivery:
    def __init__(self, knowledge, commerce, assets=None):
        self.knowledge, self.commerce, self.assets = knowledge, commerce, assets

    async def source(self, owner, identifier, *, member=None):
        if member is None:
            member = await self.commerce.knowledge_member(owner)
        publication = await self.knowledge.repository.publication()
        row = next((row for row in publication["articles"] if row["id"] == identifier and row["desktop"]), None)
        if row is None:
            raise HTTPException(404, "KNOWLEDGE_ARTICLE_NOT_FOUND")
        if not reader_allows(row, True, member=member):
            raise HTTPException(403, "KNOWLEDGE_ARTICLE_NOT_READABLE")
        article = {key: row.get(key) for key in SOURCE_FIELDS}
        return {"article": article, "sourceSha256": source_fingerprint(article), "points": 0 if member else 300}

    async def export(self, owner, request_id, action, quote):
        async def authorize(member):
            source = await self.source(owner, quote.articleId, member=member)
            if (source["article"]["version"], source["sourceSha256"]) != (quote.version, quote.sourceSha256):
                raise HTTPException(409, "KNOWLEDGE_EXPORT_SOURCE_CHANGED")
        return await self.commerce.file_export(owner, request_id, action, max_points=quote.maxPoints,
            knowledge=quote.model_dump(), authorize=authorize)

def create_delivery_router(delivery, accounts):
    router = APIRouter()
    async def owner(request):
        try:
            return UUID((await accounts.authenticate(request))["userId"])
        except AccountError as error:
            raise HTTPException(error.status, error.code) from None

    async def member(request):
        identity=await owner(request)
        deadline=await delivery.commerce.member_access_until(identity)
        if deadline is None:raise HTTPException(403,'KNOWLEDGE_MEMBERSHIP_REQUIRED')
        return deadline

    @router.get('/api/v2/knowledge/member-articles')
    async def member_articles(request:Request,response:Response):
        deadline=await member(request)
        response.headers['Cache-Control']='private, no-store'
        snapshot=await delivery.knowledge.snapshot(True,member=True)
        # A separate live-only projection, never placed in the general offline snapshot.
        snapshot['cards']=[card for card in snapshot['cards'] if card.get('visibility')=='MEMBER']
        snapshot['retrieval']=[]
        snapshot['validUntilEpochSeconds']=deadline
        return snapshot

    @router.get('/api/v2/knowledge/member-assets')
    async def member_release(request:Request,response:Response):
        deadline=await member(request)
        response.headers['Cache-Control']='private, no-store'
        if delivery.assets is None:raise HTTPException(503,'KNOWLEDGE_MEMBER_RELEASE_UNAVAILABLE')
        return {'release':delivery.assets.release,'version':'V62','validUntilEpochSeconds':deadline}

    @router.get('/api/v2/knowledge/member-assets/{release}/{kind}/{asset:path}')
    async def member_asset(release:str,kind:Literal['metadata','content'],asset:str,request:Request,response:Response):
        await member(request)  # Recheck even metadata/cache hits. A cached asset is never an entitlement.
        response.headers['Cache-Control']='private, no-store'
        response.headers['X-Content-Type-Options']='nosniff'
        if delivery.assets is None:raise HTTPException(503,'KNOWLEDGE_MEMBER_RELEASE_UNAVAILABLE')
        try:return await asyncio.to_thread(delivery.assets.read,release,asset,kind=='content')
        except (ValueError,OSError):raise HTTPException(404,'KNOWLEDGE_ASSET_UNAVAILABLE') from None

    @router.get('/api/v2/knowledge/member-image/{article_id}/{version}/{size}')
    async def member_image(article_id:Identifier,version:int,size:Literal['thumbs','covers'],request:Request,response:Response):
        await member(request)
        response.headers['Cache-Control']='private, no-store'
        publication=await delivery.knowledge.repository.publication()
        row=next((item for item in publication['articles'] if item['id']==article_id and item['version']==version
            and item['desktop'] and item.get('visibility')=='MEMBER'),None)
        declared=(row or {}).get('reader') or {}
        asset=declared.get('thumbnail' if size=='thumbs' else 'image','')
        if not re.fullmatch(r'/knowledge-v2/assets/'+size+r'/[a-z0-9-]+-landscape\.jpg',asset):raise HTTPException(404,'KNOWLEDGE_IMAGE_NOT_FOUND')
        root=os.getenv('YHCPOWER_KNOWLEDGE_MEDIA_ROOT')
        if not root:raise HTTPException(503,'KNOWLEDGE_IMAGE_UNAVAILABLE')
        from .member_assets import regular
        def load():
            file=Path(root).absolute()/asset.removeprefix('/knowledge-v2/')
            regular(file)
            with file.open('rb') as stream:data=stream.read(1024*1024+1)
            if len(data)>1024*1024 or not data.startswith(b'\xff\xd8\xff'):raise ValueError('KNOWLEDGE_IMAGE_INVALID')
            return {'contentBase64':base64.b64encode(data).decode('ascii'),'sha256':sha256(data).hexdigest(),'byteLength':len(data)}
        try:return await asyncio.to_thread(load)
        except (OSError,ValueError):raise HTTPException(404,'KNOWLEDGE_IMAGE_UNAVAILABLE') from None

    @router.get('/api/v2/knowledge/member-demo/{article_id}/{version}/{kind}')
    async def member_demo(article_id:Identifier,version:int,kind:Literal['access','document','script','style'],request:Request,response:Response):
        deadline=await member(request)
        response.headers['Cache-Control']='private, no-store'
        publication=await delivery.knowledge.repository.publication()
        row=next((item for item in publication['articles'] if item['id']==article_id and item['version']==version
            and item['desktop'] and item.get('visibility')=='MEMBER'),None)
        demo=(((row or {}).get('reader') or {}).get('demo') or {}).get('path','')
        if not re.fullmatch(r'/knowledge-v2/demos/[0-9]{2}-[a-z0-9-]+\.html',demo):raise HTTPException(404,'KNOWLEDGE_DEMO_NOT_FOUND')
        result={'declaredPath':demo,'validUntilEpochSeconds':deadline}
        if kind=='access':return result
        root=os.getenv('YHCPOWER_KNOWLEDGE_MEDIA_ROOT')
        if not root:raise HTTPException(503,'KNOWLEDGE_DEMO_UNAVAILABLE')
        relative,mime={'document':(demo.removeprefix('/knowledge-v2/'),'text/html'),
            'script':('runtime/runtime.js','text/javascript'),'style':('runtime/runtime.css','text/css')}[kind]
        from .member_assets import regular
        def load():
            file=Path(root).absolute()/relative;regular(file)
            with file.open('rb') as stream:data=stream.read(3*1024*1024+1)
            if len(data)>3*1024*1024:raise ValueError('KNOWLEDGE_DEMO_BUDGET')
            return {**result,'mime':mime,'contentBase64':base64.b64encode(data).decode('ascii'),'sha256':sha256(data).hexdigest(),'byteLength':len(data)}
        try:return await asyncio.to_thread(load)
        except (OSError,ValueError):raise HTTPException(404,'KNOWLEDGE_DEMO_UNAVAILABLE') from None

    @router.get("/api/v2/knowledge/export/{article_id}")
    async def source(article_id: Identifier, request: Request, response: Response):
        response.headers["Cache-Control"] = "private, no-store"
        return await delivery.source(await owner(request), article_id)

    @router.post("/api/v2/knowledge/export/{request_id}/{action}")
    async def export(request_id: UUID, action: Literal["reserve", "settle", "cancel"], quote: ExportQuote,
                     request: Request, response: Response):
        response.headers["Cache-Control"] = "private, no-store"
        return await delivery.export(await owner(request), request_id, action, quote)
    return router
