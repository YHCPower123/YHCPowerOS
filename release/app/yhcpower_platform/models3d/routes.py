from __future__ import annotations

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import Base64Bytes, Field, StrictInt, ValidationError

from ..calculation_rules.models import CalculationRuleError
from ..identity_oem.account_service import AccountError
from .files import MAX_MODEL, MAX_THUMB, ModelFileError
from .models import FileId, Floor, ProductId, ProjectId, Size, Strict, Text, TwinSite

PATH = "/api/v2/models-3d"
OWN = "/api/v2/account/models-3d"
OWN_TWINS = "/api/v2/account/twins-3d"
ADMIN_TWINS = "/api/v2/admin/twins-3d"
ADMIN = "/api/v2/admin/models-3d/files"
ADMIN_INTERIOR = "/api/v2/admin/models-3d/interior"
FOREVER = "public, max-age=31536000, immutable"


class OwnFile(Strict):
    model: Base64Bytes
    thumb: Base64Bytes
    size: Size
    floor: Floor


class SaveOwn(Strict):
    name: Text
    products: Annotated[list[ProductId], Field(max_length=50)] = []
    file: OwnFile | None = None


class SaveTwin(Strict):
    name: Text
    site: TwinSite
    projects: Annotated[list[ProjectId], Field(max_length=50)] = []
    # Which place a device has; the others follow in their own order.
    units: Annotated[dict[ProjectId, Annotated[StrictInt, Field(ge=0, le=99)]], Field(max_length=200)] = {}


async def read_body(request: Request, limit: int) -> bytes:
    body = bytearray()
    async for chunk in request.stream():
        body += chunk
        if len(body) > limit:
            raise HTTPException(413, "MODEL_3D_FILE_TOO_LARGE")
    return bytes(body)


def create_models3d_router(service, accounts, access_gate, web=None, member=None):
    router = APIRouter()

    async def call(action, *args):
        try:
            return await action(*args)
        except (AccountError, ModelFileError, CalculationRuleError) as error:
            raise HTTPException(error.status, error.code) from None

    async def owner(request: Request, response: Response) -> str:
        """The account comes from the sign-in only, on the web from its cookie."""
        response.headers["Cache-Control"] = "private, no-store"
        if web is not None and request.headers.get("authorization") is None:
            return (await web.current_user(request))["userId"]
        return (await call(accounts.authenticate, request))["userId"]

    @router.get(PATH)
    async def current(response: Response):
        response.headers["Cache-Control"] = "no-cache"
        return await call(service.current)

    @router.get(PATH + "/files/{name}")
    async def file(name: FileId):
        data = await call(service.file, name)
        return Response(data, media_type="image/webp" if data[:4] == b"RIFF" else "application/octet-stream",
                        headers={"Cache-Control": FOREVER, "X-Content-Type-Options": "nosniff"})

    @router.get(PATH + "/interior/{name}")
    async def interior(name: FileId, request: Request, response: Response):
        user = UUID(await owner(request, response))
        found = await call(service.interior, name)  # First: nobody shall buy a membership for something this site does not have.
        if member is None or not await member(user):
            raise HTTPException(403, "KNOWLEDGE_MEMBERSHIP_REQUIRED")
        return found

    @router.get(ADMIN_INTERIOR + "/{name}")
    async def admin_interior(name: FileId, request: Request):
        await access_gate.require_platform_administrator(request)
        return Response(await call(service.interior_file, name), media_type="application/octet-stream",
                        headers={"Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff"})

    @router.post(ADMIN)
    async def upload(request: Request):
        context = await access_gate.require_platform_administrator(request)
        return await call(service.keep, await read_body(request, MAX_MODEL), context["subject"]["user"]["userId"])

    @router.get(OWN)
    async def own(request: Request, response: Response):
        return await call(service.own, await owner(request, response))

    @router.get(OWN + "/{model}/file")
    async def own_file(model: UUID, request: Request, response: Response):
        return await call(service.own_file, await owner(request, response), str(model))

    @router.put(OWN + "/{model}")
    async def save_own(model: UUID, request: Request, response: Response):
        user = await owner(request, response)
        try:
            body = SaveOwn.model_validate_json(await read_body(request, (MAX_MODEL + MAX_THUMB) * 4 // 3 + 16384))
        except ValidationError:
            raise HTTPException(422, "MODEL_3D_FILE_INVALID") from None
        return await call(service.save_own, user, str(model), body)

    @router.delete(OWN + "/{model}")
    async def remove_own(model: UUID, request: Request, response: Response):
        await call(service.remove_own, await owner(request, response), str(model))
        return {"removed": str(model)}

    @router.get(ADMIN_TWINS)
    async def user_twins(request: Request, response: Response):
        await access_gate.require_platform_administrator(request)
        response.headers["Cache-Control"] = "private, no-store"
        return await call(service.user_twins)

    @router.get(OWN_TWINS)
    async def own_twins(request: Request, response: Response):
        return await call(service.own_twins, await owner(request, response))

    @router.put(OWN_TWINS + "/{twin}")
    async def save_twin(twin: UUID, body: SaveTwin, request: Request, response: Response):
        return await call(service.save_twin, await owner(request, response), str(twin), body)

    @router.delete(OWN_TWINS + "/{twin}")
    async def remove_twin(twin: UUID, request: Request, response: Response):
        await call(service.remove_twin, await owner(request, response), str(twin))
        return {"removed": str(twin)}

    return router
