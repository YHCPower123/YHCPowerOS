import os
from pathlib import Path
import re

from fastapi import APIRouter, HTTPException, Query, Request, Response
from fastapi.responses import FileResponse

from ..published_answer import PublishedAnswers
from .models import ChangePublication, Expected, Identifier, KnowledgeError, SaveArticle, SaveCategory, SaveFeatured
from .wechat_sync import SaveWechatSettings
from .reading import reader_scope


def create_knowledge_router(service, access_gate, wechat):
    router = APIRouter()
    admin = "/api/v2/admin/knowledge"
    media_directory = os.getenv("YHCPOWER_KNOWLEDGE_MEDIA_ROOT")

    async def call(response, action, *args):
        response.headers["Cache-Control"] = "no-store"
        try:
            return await action(*args)
        except KnowledgeError as error:
            raise HTTPException(error.status, detail=error.code) from None

    async def prepared(request, key, compute, headers=None):
        try:
            return await answers.respond(request, key, compute, headers)
        except KnowledgeError as error:
            raise HTTPException(error.status, detail=error.code) from None

    async def reader(request):
        """What this signed-in reader may read. The right to member articles lasts a minute and is said beside the answer."""
        subject = await access_gate.require_platform_subject(request)
        deadline = None
        if subject.get("provenanceRef") == "web-user-session":
            _, deadline = await reader_scope(service, request, subject)
        headers = {"Cache-Control": "no-store", **({"X-YHCPower-Valid-Until": str(deadline)} if deadline else {})}
        try:
            return await service.reading(member=bool(deadline)), bool(deadline), headers
        except KnowledgeError as error:
            raise HTTPException(error.status, detail=error.code) from None

    async def administrator(request):
        context = await access_gate.require_platform_administrator(request)
        return context["subject"]["user"]["userId"]

    # The names of the 3D scenes come from the model library, which has its own publications.
    answers = PublishedAnswers(service, "publication_mark", size=8)

    @router.get("/api/v2/knowledge/public-snapshot")
    async def public_snapshot(request: Request):
        return await prepared(request, "public", lambda: service.snapshot(False))

    @router.get("/api/v2/knowledge/home")
    async def home(response: Response):
        return await call(response, service.home)

    @router.get("/knowledge-v2/{asset:path}")
    async def reader_asset(asset: str, request: Request):
        image = re.fullmatch(r"assets/(thumbs|covers)/[a-z0-9-]+-landscape\.jpg", asset)
        demo = re.fullmatch(r"demos/[0-9]{2}-[a-z0-9-]+\.html", asset)
        runtime = asset in ("runtime/runtime.js", "runtime/runtime.css")
        if not media_directory or not (image or demo or runtime):
            raise HTTPException(404)
        identifier = request.headers.get('x-yhc-article-id')
        version = request.headers.get('x-yhc-article-version')
        if identifier is not None or version is not None:
            await access_gate.require_platform_subject(request)
            if not identifier or not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9-]{0,63}', identifier) or not version or not re.fullmatch(r'[1-9][0-9]{0,15}', version) or int(version) >= 9007199254740991:
                raise HTTPException(422, 'KNOWLEDGE_MEDIA_BINDING_INVALID')
            try:
                await service.require_reader_media(identifier, int(version), '/knowledge-v2/' + asset, True)
            except KnowledgeError as error:
                raise HTTPException(error.status, error.code) from None
        if not (image and (image[1] == "thumbs" or await service.repository.is_public_cover("/knowledge-v2/" + asset))):
            await access_gate.require_platform_subject(request)
            if demo and not await service.can_read_demo('/knowledge-v2/'+asset,True):
                raise HTTPException(403,detail='KNOWLEDGE_DEMO_NOT_READABLE')
            if image and image[1] == "covers" and not await service.can_read_cover("/knowledge-v2/" + asset, True):
                raise HTTPException(403, detail="KNOWLEDGE_IMAGE_NOT_READABLE")
        root = Path(media_directory).resolve()
        file = root / asset
        if not file.is_file() or file.resolve() != file:
            raise HTTPException(404)
        # Card pictures are public and a changed picture gets a new name, so a browser may keep them.
        kept = "public, max-age=604800" if image and image[1] == "thumbs" else "private, no-store"
        headers = {"X-Content-Type-Options": "nosniff", "Cache-Control": kept}
        if demo:
            # The lessons compile their own data checks when they start; nothing outside this site can be loaded.
            headers["Content-Security-Policy"] = (
                "default-src 'none'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; "
                "frame-src 'self'; img-src 'self' data: blob:; frame-ancestors 'self'; base-uri 'none'; form-action 'none'"
            )
        return FileResponse(file, headers=headers)

    @router.get("/api/v2/knowledge/snapshot")
    async def snapshot(request: Request, response: Response):
        subject = await access_gate.require_platform_subject(request)
        if subject.get("provenanceRef") == "web-user-session":
            _, deadline = await reader_scope(service, request, subject)
            if deadline:
                response.headers["Cache-Control"] = "private, no-store"
                projection = await service.snapshot(True, member=True)
                return {**projection, "retrieval": [], "validUntilEpochSeconds": deadline}
        return await prepared(request, "signed-in", service.snapshot, {"Cache-Control": "no-store"})

    @router.get("/api/v2/knowledge/outline")
    async def library_outline(request: Request):
        """The list of articles without their text."""
        _, member, headers = await reader(request)

        async def compute():
            return (await service.reading(member=member))["outline"]
        return await prepared(request, ("outline", member), compute, headers)

    @router.get("/api/v2/knowledge/articles/{identifier}")
    async def article(identifier: Identifier, request: Request, response: Response):
        reading, _, headers = await reader(request)
        response.headers.update(headers)
        card = reading["articles"].get(identifier)
        if card is None:
            raise HTTPException(404, detail="KNOWLEDGE_ARTICLE_NOT_FOUND")
        return {"schemaVersion": 1, "revision": reading["revision"], "card": card}

    @router.get("/api/v2/knowledge/matches")
    async def matches(request: Request, response: Response, q: str = Query(min_length=1, max_length=160)):
        """The articles whose text contains these words; the list itself is searched by the page."""
        reading, _, headers = await reader(request)
        response.headers.update(headers)
        word = q.strip().lower()
        return {"schemaVersion": 1, "revision": reading["revision"],
                "articles": [identifier for identifier, text in reading["words"].items() if word and word in text]}

    @router.get("/api/v2/knowledge/search")
    async def search(request: Request, response: Response, q: str = Query(min_length=2, max_length=160)):
        await access_gate.require_platform_subject(request)
        return await call(response, service.search, q)

    @router.get(admin)
    async def overview(request: Request, response: Response):
        await administrator(request)
        return await call(response, service.repository.administration)

    @router.get(admin + "/wechat-sync")
    async def wechat_settings(request: Request, response: Response):
        await administrator(request)
        result = await call(response, wechat.status)
        return {key: value for key, value in result.items() if key != "actor"}

    @router.put(admin + "/wechat-sync")
    async def save_wechat_settings(body: SaveWechatSettings, request: Request, response: Response):
        actor = await administrator(request)
        result = await call(response, wechat.save, body, actor)
        return {key: value for key, value in result.items() if key != "actor"}

    @router.post(admin + "/wechat-sync/run")
    async def run_wechat_sync(request: Request, response: Response):
        actor = await administrator(request)
        return await call(response, wechat.run, actor)

    @router.put(admin + "/featured")
    async def save_featured(body: SaveFeatured, request: Request, response: Response):
        await administrator(request)
        await call(response, service.repository.save_featured, body.articles, body.expectedRevision)
        return {"saved": True}

    @router.put(admin + "/categories/{identifier}")
    async def save_category(identifier: Identifier, body: SaveCategory, request: Request, response: Response):
        await administrator(request)
        await call(response, service.repository.save_category, identifier, body)
        return {"saved": True}

    @router.delete(admin + "/categories/{identifier}")
    async def delete_category(identifier: Identifier, request: Request, response: Response,
                              expectedRevision: int = Query(ge=1, lt=9007199254740991)):
        await administrator(request)
        await call(response, service.repository.delete_category, identifier, expectedRevision)
        return {"deleted": True}

    @router.put(admin + "/articles/{identifier}")
    async def save_article(identifier: Identifier, body: SaveArticle, request: Request, response: Response):
        actor = await administrator(request)
        await call(response, service.save_article, identifier, body, actor)
        return {"saved": True}

    @router.post(admin + "/articles/{identifier}/publish")
    async def publish(identifier: Identifier, body: ChangePublication, request: Request, response: Response):
        actor = await administrator(request)
        await call(response, service.publish, identifier, body, actor)
        return {"published": True}

    @router.post(admin + "/articles/{identifier}/withdraw")
    async def withdraw(identifier: Identifier, body: Expected, request: Request, response: Response):
        actor = await administrator(request)
        await call(response, service.repository.withdraw, identifier, body.expectedRevision, actor)
        return {"withdrawn": True}

    @router.delete(admin + "/articles/{identifier}")
    async def delete_article(identifier: Identifier, request: Request, response: Response,
                             expectedRevision: int = Query(ge=1, lt=9007199254740991)):
        await administrator(request)
        await call(response, service.repository.delete_article, identifier, expectedRevision)
        return {"deleted": True}

    return router
