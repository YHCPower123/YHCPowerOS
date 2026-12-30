from __future__ import annotations

from urllib.parse import quote, unquote
from uuid import UUID

from fastapi import APIRouter, HTTPException, Query, Request, Response

from ..admin_staff.routes import person_of
from . import workbook
from .kinds import ImportError_


def create_data_import_router(service) -> APIRouter:
    router = APIRouter(prefix="/api/v2/admin/data-imports", tags=["data-import"])

    async def call(action):
        try:
            return await action
        except ImportError_ as error:
            raise HTTPException(error.status, {"code": error.code, "message": error.message}) from None

    def given(request: Request) -> dict[str, str]:
        return {name: value for name, value in request.query_params.items() if name not in ("filled", "fileName")}

    @router.get("/kinds")
    async def kinds(request: Request):
        person_of(request)
        return {"items": await service.describe()}

    @router.get("/batches")
    async def batches(request: Request, kind: str | None = None):
        person_of(request)
        return {"items": await call(service.list(kind))}

    @router.get("/batches/{batch_id}")
    async def batch(batch_id: UUID, request: Request):
        person_of(request)
        return await call(service.get(str(batch_id)))

    @router.post("/batches/{batch_id}/submit")
    async def submit(batch_id: UUID, request: Request):
        return await call(service.submit(str(batch_id), person_of(request)))

    @router.post("/batches/{batch_id}/publish")
    async def publish(batch_id: UUID, request: Request):
        return await call(service.publish(str(batch_id), person_of(request)))

    @router.post("/batches/{batch_id}/revert-preview")
    async def revert(batch_id: UUID, request: Request):
        return await call(service.revert(str(batch_id), person_of(request)))

    @router.delete("/batches/{batch_id}")
    async def withdraw(batch_id: UUID, request: Request):
        return await call(service.withdraw(str(batch_id), person_of(request)))

    @router.get("/{kind}/workbook")
    async def download(kind: str, request: Request, filled: bool = Query(True)):
        person_of(request)
        name, raw = await call(service.workbook(kind, given(request), filled=filled))
        return Response(raw, media_type=workbook.MIME, headers={
            "Content-Disposition": f"attachment; filename*=UTF-8''{quote(name)}", "Cache-Control": "no-store"})

    @router.post("/{kind}/preview")
    async def preview(kind: str, request: Request, file_name: str = Query("", alias="fileName")):
        person = person_of(request)
        length = request.headers.get("content-length")
        if length and (not length.isdigit() or int(length) > workbook.MAX_BYTES):
            raise HTTPException(413, {"code": "IMPORT_FILE_TOO_LARGE", "message": "文件超过 8 MB，请分成几个文件导入。"})
        raw = bytearray()
        async for chunk in request.stream():
            if len(raw) + len(chunk) > workbook.MAX_BYTES:
                raise HTTPException(413, {"code": "IMPORT_FILE_TOO_LARGE", "message": "文件超过 8 MB，请分成几个文件导入。"})
            raw.extend(chunk)
        return await call(service.preview(kind, given(request), bytes(raw), unquote(file_name), person))

    return router
