from __future__ import annotations

from uuid import UUID

from fastapi import APIRouter, HTTPException, Request, Response

from ..catalog_runtime.models import CatalogRuntimeError
from .format import Price
from .workbook import MAX_BYTES, MIME


def create_residential_book_router(book, access_gate):
    router = APIRouter(prefix="/api/v2/admin/catalog/retail-tou-tariffs/book")

    async def actor(request: Request) -> str:
        await access_gate.require_maintenance_context(request, "RETAIL_TOU_TARIFF")
        context = await access_gate.require(request, "RETAIL_TOU_TARIFF", "MAINTAIN", "CN", "GLOBAL", None)
        return context["subject"]["user"]["userId"]

    async def call(action, *args, **kwargs):
        try:
            return await action(*args, **kwargs)
        except CatalogRuntimeError as error:
            raise HTTPException(error.status_code, detail=str(error)) from None

    @router.get("")
    async def listing(request: Request):
        await actor(request)
        return await call(book.listing)

    @router.get("/workbook")
    async def workbook(request: Request):
        await actor(request)
        return Response(await call(book.workbook), media_type=MIME, headers={"Cache-Control": "no-store",
            "Content-Disposition": 'attachment; filename="residential-prices.xlsx"'})

    @router.post("/workbook-preview")
    async def compare(request: Request):
        await actor(request)
        raw = bytearray()
        async for chunk in request.stream():
            raw.extend(chunk)
            if len(raw) > MAX_BYTES:
                raise HTTPException(413, detail="表格太大")
        return {"items": await call(book.compare, bytes(raw))}

    @router.put("/draft")
    async def draft(request: Request, price: Price):
        return await call(book.save, price, await actor(request), publish=False)

    @router.post("/publish")
    async def publish(request: Request, price: Price):
        return await call(book.save, price, await actor(request), publish=True)

    @router.delete("/drafts/{release_id}")
    async def discard(request: Request, release_id: UUID):
        await actor(request)
        await call(book.discard, str(release_id))
        return {"discarded": True}

    @router.post("/{object_id}/stop")
    async def stop(request: Request, object_id: UUID):
        await actor(request)
        await call(book.stop, str(object_id))
        return {"stopped": True}

    return router
