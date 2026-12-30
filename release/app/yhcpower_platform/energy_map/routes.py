from __future__ import annotations

import asyncio
import gzip
import time
from typing import Annotated, Literal
from urllib.parse import quote, unquote
from uuid import UUID

import asyncpg
from fastapi import APIRouter, HTTPException, Path, Query, Request, Response

from ..account_access.models import OEM, REGISTERED, TEAM_OEM, TIERS
from ..account_access.routes import signed_in
from ..admin_staff.routes import person_of
from ..calculation_rules.models import CalculationRuleError
from ..data_import.workbook import MIME
from . import intake, models, regions
from .models import EnergyMapError
from .private import PrivateRepository, add_private_admin

PATH = "/api/v2/energy-map"
ADMIN = "/api/v2/admin/energy-map"
Client = Literal["desktop", "web"]
No = Annotated[int, Path(ge=1, le=2**62)]
KEEP_SECONDS = 15


async def call(action, *args, **more):
    try:
        return await action(*args, **more)
    except EnergyMapError as error:
        raise HTTPException(error.status, {"code": error.code, "message": error.message} if error.message else error.code) from None


def open_files(settings: dict, files, tiers) -> tuple[str, list[str]]:
    """How much somebody of these kinds sees, and the names of the files that hold it."""
    view = max((settings["levels"][tier] for tier in tiers), key=models.VIEWS.__getitem__)
    names = ["totals"]
    if view != "TOTALS":
        names += ["backbone", "companies", *(f"{part}-{settings['exampleProvince']}" for part in ("lines", "places"))]
    if view == "FULL":
        names = list(files)
    return view, [name for name in names if name in files]


def create_energy_map_router(repository, access, accounts, web=None) -> APIRouter:
    """The map for users. The server alone decides what somebody gets; nothing else is ever sent."""
    router = APIRouter()
    owner = signed_in(accounts, web)
    private = PrivateRepository(repository)
    kept: tuple[float, dict | None] = 0.0, None

    async def current() -> dict | None:
        nonlocal kept
        if time.monotonic() - kept[0] > KEEP_SECONDS:
            kept = time.monotonic(), await call(repository.published)
        return kept[1]

    async def admitted(request: Request, client: str):
        user = await owner(request)
        try:
            level, _ = await access.level(user, models.MODULE, client)
            tiers, _ = await access.tiers(user)
        except CalculationRuleError as error:
            raise HTTPException(error.status, error.code) from None
        except (asyncpg.PostgresError, OSError, TimeoutError):
            raise HTTPException(503, "ACCOUNT_ACCESS_UNAVAILABLE") from None
        if level != "USE":
            raise HTTPException(403, "ACCOUNT_ACCESS_REQUIRED")
        published = await current()
        view, names = open_files(published["settings"], published["files"], tiers) if published else ("TOTALS", [])
        return user, tiers, published, view, names

    @router.get(PATH)
    async def overview(request: Request, response: Response, client: Client = Query(...)):
        response.headers["Cache-Control"] = "private, no-store"
        user, _, published, view, names = await admitted(request, client)
        if published is None:
            return {"version": 0, "view": view, "files": {}, "provinces": [], "need": None}
        settings, files = published["settings"], published["files"]
        need = next((tier for tier in (REGISTERED, OEM, TEAM_OEM) if models.VIEWS[settings["levels"][tier]] > models.VIEWS[view]), None)
        provinces = sorted({name.split("-")[1] for name in files if "-" in name})
        # Said only to those who have a grant.
        granted = await call(private.topics, user)
        return {**({"private": granted} if granted else {}), "version": published["version"], "publishedAt": published["publishedAt"], "view": view, "need": need, "example": settings["exampleProvince"],
                "backboneKv": settings["backboneKv"], "files": {name: files[name][0] for name in names},
                "provinces": [{"code": code, "name": regions.name(code), "open": f"places-{code}" in names or f"lines-{code}" in names} for code in provinces]}

    @router.get(PATH + "/files/{name}")
    async def file(name: Annotated[str, Path(pattern=r"^(totals|backbone|companies|(lines|places)-[0-9]{6})$")], request: Request, client: Client = Query(...)):
        user, _, published, _, names = await admitted(request, client)
        if name not in names:
            raise HTTPException(403 if published and name in published["files"] else 404, "ENERGY_MAP_NOT_OPEN" if published and name in published["files"] else "ENERGY_MAP_FILE_NOT_FOUND")
        digest = published["files"][name][0]
        # Kept by the browser, but asked for every time: rights may have ended, and a new publication has another tag.
        headers = {"ETag": f'"{digest}"', "Cache-Control": "private, no-cache", "Vary": "Accept-Encoding, Cookie, Authorization"}
        if request.headers.get("if-none-match", "").removeprefix("W/") == headers["ETag"]:
            return Response(status_code=304, headers=headers)
        if user is not None and "-" in name:
            await call(repository.count_use, user, "files")
        data = await call(repository.file, name, digest)
        if data is None:
            raise HTTPException(404, "ENERGY_MAP_FILE_NOT_FOUND")
        if "gzip" in request.headers.get("accept-encoding", ""):
            headers["Content-Encoding"] = "gzip"
        else:
            data = gzip.decompress(data)
        return Response(data, media_type="application/json", headers=headers)

    @router.get(PATH + "/items/{no}")
    async def detail(no: No, request: Request, response: Response, client: Client = Query(...)):
        response.headers["Cache-Control"] = "private, no-store"
        user, _, _, _, names = await admitted(request, client)
        if user is None:
            raise HTTPException(401, "ACCOUNT_SESSION_REQUIRED")
        await call(repository.count_use, user, "details")
        found = await call(repository.detail, no)
        if found is None:
            raise HTTPException(404, "ENERGY_MAP_ITEM_NOT_FOUND")
        if not any(f"{part}-{code}" in names for part in ("lines", "places") for code in (regions.path(found["region"])[0], *found["alsoIn"])):
            raise HTTPException(403, "ENERGY_MAP_NOT_OPEN")
        return {key: found[key] for key in ("no", "content", "kind", "name", "place", "exact", "voltageKv", "powerKw", "energyKwh", "status", "startYear",
                                            "source", "sourceDate", "reliability")}

    @router.get(PATH + "/private/{province}")
    async def confidential(province: Annotated[str, Path(pattern=r"^[0-9]{2}0000$")], request: Request, response: Response, client: Client = Query(...)):
        response.headers["Cache-Control"] = "private, no-store"
        user, *_ = await admitted(request, client)
        granted = await call(private.topics, user)
        if not granted:
            raise HTTPException(404, "Not Found")   # as at an address that does not exist
        await call(repository.count_use, user, "files")
        return {"items": await call(private.look, user, granted, province)}

    return router


def create_energy_map_admin_router(repository) -> APIRouter:
    """Who may do what is decided in admin_staff/policy.py. Nothing entered here reaches users before the owner publishes it."""
    router = APIRouter(prefix=ADMIN)

    def staff(request: Request, response: Response):
        response.headers["Cache-Control"] = "no-store"
        return person_of(request)

    add_private_admin(router, PrivateRepository(repository), call)

    @router.get("")
    async def overview(request: Request, response: Response):
        staff(request, response)
        return await call(repository.overview)

    @router.get("/names")
    async def names(request: Request, response: Response):
        staff(request, response)
        return {"contents": models.CONTENTS, "kinds": models.KINDS, "statuses": models.STATUSES, "licences": models.LICENCES,
                "reliabilities": models.RELIABILITIES, "figures": models.FIGURES, "categories": models.CATEGORIES, "tiers": TIERS}

    @router.get("/items")
    async def items(request: Request, response: Response, find: Annotated[models.Find, Query()]):
        staff(request, response)
        return await call(repository.list, find)

    @router.post("/items")
    async def add(request: Request, response: Response, body: models.Item):
        return await call(repository.save, None, body, staff(request, response))

    @router.get("/items/{no}")
    async def item(no: No, request: Request, response: Response):
        staff(request, response)
        return await call(repository.item, no)

    @router.put("/items/{no}")
    async def change(no: No, request: Request, response: Response, body: models.Item):
        return await call(repository.save, no, body, staff(request, response))

    @router.delete("/items/{no}")
    async def remove(no: No, request: Request, response: Response):
        await call(repository.remove, no, staff(request, response))
        return {"removed": no}

    @router.get("/figures")
    async def figures(request: Request, response: Response, region: Annotated[str, Query(pattern=r"^([0-9]{6})?$")] = ""):
        staff(request, response)
        return await call(repository.figures, region)

    @router.put("/figures")
    async def save_figure(request: Request, response: Response, body: models.Figure):
        await call(repository.save_figure, body, staff(request, response))
        return {"saved": True}

    @router.delete("/figures/{region}/{figure}")
    async def remove_figure(region: models.Code, figure: str, request: Request, response: Response):
        staff(request, response)
        await call(repository.remove_figure, region, figure)
        return {"removed": True}

    @router.get("/companies")
    async def companies(request: Request, response: Response, find: Annotated[models.FindCompany, Query()]):
        staff(request, response)
        return await call(repository.companies, find)

    @router.post("/companies")
    async def add_company(request: Request, response: Response, body: models.Company):
        return await call(repository.save_company, None, body, staff(request, response))

    @router.put("/companies/{company}")
    async def change_company(company: UUID, request: Request, response: Response, body: models.Company):
        return await call(repository.save_company, company, body, staff(request, response))

    @router.get("/templates/{kind}")
    async def template(kind: Literal["points", "figures", "companies"], request: Request, response: Response):
        staff(request, response)
        name, data = intake.template(kind)
        return Response(data, media_type=MIME, headers={"Content-Disposition": f"attachment; filename*=UTF-8''{quote(name)}", "Cache-Control": "no-store"})

    @router.get("/batches")
    async def batches(request: Request, response: Response):
        staff(request, response)
        return {"items": await call(repository.batches)}

    @router.post("/batches")
    async def upload(request: Request, response: Response, file_name: str = Query("", alias="fileName", max_length=400)):
        person, raw = staff(request, response), bytearray()
        async for chunk in request.stream():
            raw += chunk
            if len(raw) > intake.MAX_UPLOAD:
                raise HTTPException(413, {"code": "ENERGY_MAP_FILE_TOO_LARGE", "message": "文件超过 8 MB，请分成几个文件导入。"})

        async def compared():
            return await repository.compare(await asyncio.to_thread(intake.read, bytes(raw)), unquote(file_name), person)
        return await call(compared)

    @router.get("/batches/{batch}")
    async def batch(batch: UUID, request: Request, response: Response, outcome: Annotated[str, Query(pattern=r"^[A-Z]{0,8}$")] = "",
                    page: Annotated[int, Query(ge=1, le=10000)] = 1):
        staff(request, response)
        return await call(repository.batch, batch, outcome, page)

    @router.post("/batches/{batch}/apply")
    async def apply(batch: UUID, request: Request, response: Response, body: models.ApplyBatch):
        return await call(repository.apply, batch, body.withNear, staff(request, response))

    @router.delete("/batches/{batch}")
    async def withdraw(batch: UUID, request: Request, response: Response):
        staff(request, response)
        await call(repository.withdraw, batch)
        return {"removed": True}

    @router.get("/publication")
    async def waiting(request: Request, response: Response):
        staff(request, response)
        return await call(repository.waiting)

    @router.post("/publish")
    async def publish(request: Request, response: Response):
        return await call(repository.publish, staff(request, response))

    @router.get("/settings")
    async def settings(request: Request, response: Response):
        staff(request, response)
        return await call(repository.settings)

    @router.put("/settings")
    async def save_settings(request: Request, response: Response, body: models.SaveSettings):
        return await call(repository.save_settings, body.expectedRevision, body.content.model_dump(), staff(request, response))

    return router
