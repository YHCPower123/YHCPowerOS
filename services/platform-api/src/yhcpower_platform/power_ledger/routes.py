"""Reading the ledger for users and the admin, and the admin's registration of projects, companies, meters and rights."""
from __future__ import annotations

from datetime import date
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, HTTPException, Query, Request, Response
from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from ..admin_staff.routes import person_of
from ..identity_oem.account_service import AccountError
from .ledger import LedgerError

PATH = "/api/v2/account/power-ledger"
ADMIN_PATH = "/api/v2/admin/power-ledger"
MAX_WH = 2 ** 53 - 1
Role = Literal["PV", "IN", "OUT", "CHARGE", "DISCHARGE", "LOAD"]
Amount = Annotated[float, Field(ge=0, le=100_000_000, allow_inf_nan=False)]
KWh = Annotated[float, Field(ge=0, le=9_000_000_000, allow_inf_nan=False)]


def line(longest: int, shortest: int = 1):
    return Annotated[str, StringConstraints(strip_whitespace=True, min_length=shortest, max_length=longest)]


class Body(BaseModel):
    model_config = ConfigDict(extra="forbid")


class SaveCompany(Body):
    name: line(120)
    creditCode: Annotated[str, StringConstraints(strip_whitespace=True, to_upper=True, pattern=r"^([0-9A-HJ-NP-RT-UW-Y]{18})?$")] = ""
    checked: bool = False


class SaveProject(Body):
    name: line(60)
    kind: Literal["CI", "GROUND", "WIND", "STORAGE", "CHARGING", "HOUSEHOLD", "MIXED"]
    place: line(80, 0) = ""
    pvKw: Amount = 0
    windKw: Amount = 0
    storageKwh: Amount = 0
    ownerId: UUID | None = None


class SaveMeter(Body):
    name: line(60)
    meterNo: Annotated[str, StringConstraints(strip_whitespace=True, pattern=r"^[0-9A-Za-z-]{4,40}$")]
    ratio: Annotated[int, Field(ge=1, le=1_000_000)] = 1
    checkedUntil: date | None = None


class Party(Body):
    company: UUID
    # Of 10000: 45.5 percent is 4550.
    share: Annotated[int, Field(ge=1, le=10000)]


class Owned(Body):
    basis: line(200)
    parties: Annotated[list[Party], Field(min_length=1, max_length=50)]


class SaveRight(Body):
    start: date
    energy: Annotated[dict[Literal["PV", "STORAGE", "LOAD"], Owned], Field(min_length=1)]


class SaveBill(Body):
    boughtKwh: KWh
    soldKwh: KWh


class Certificate(Body):
    kind: Literal["CERT_SOLD", "CERT_USED"]
    # One certificate stands for 1 MWh.
    count: Annotated[int, Field(ge=1, le=9_000_000)]
    document: line(120)


class SaveGreen(Body):
    items: Annotated[list[Certificate], Field(max_length=50)]


def create_power_ledger_router(accounts, repository):
    router = APIRouter()

    async def call(action, *args):
        try:
            return await action(*args)
        except (AccountError, LedgerError) as error:
            raise HTTPException(error.status, error.code) from None

    async def viewer(request: Request, response: Response, admin: bool) -> str | None:
        response.headers["Cache-Control"] = "no-store"
        if admin:
            person_of(request)
            return None
        return (await call(accounts.authenticate, request))["userId"]

    def reading(prefix: str, admin: bool):
        @router.get(prefix)
        async def projects(request: Request, response: Response):
            return await call(repository.projects, await viewer(request, response, admin))

        @router.get(prefix + "/{project}")
        async def project(project: UUID, request: Request, response: Response):
            return await call(repository.project, str(project), await viewer(request, response, admin))

        @router.get(prefix + "/{project}/days/{day}")
        async def day(project: UUID, day: date, request: Request, response: Response):
            return await call(repository.day, str(project), day, await viewer(request, response, admin))

        # The total is part of the path: the desktop only lets known paths without parameters through.
        @router.get(prefix + "/{project}/readings/{role}/{wh}")
        async def trace(project: UUID, role: Role, wh: int, request: Request, response: Response):
            user = await viewer(request, response, admin)
            if not 0 <= wh <= MAX_WH:
                raise HTTPException(404, "POWER_READING_NOT_FOUND")
            return await call(repository.trace, str(project), role, wh, user)

    # Before the addresses with a project in them.
    @router.get(ADMIN_PATH + "/companies")
    async def companies(request: Request, response: Response, search: str = Query("", max_length=60)):
        await viewer(request, response, True)
        return await call(repository.companies, search.strip())

    reading(PATH, False)
    reading(ADMIN_PATH, True)

    @router.post(ADMIN_PATH + "/companies")
    async def add_company(body: SaveCompany, request: Request, response: Response):
        await viewer(request, response, True)
        return await call(repository.add_company, body.name, body.creditCode or None, body.checked)

    @router.post(ADMIN_PATH)
    async def add_project(body: SaveProject, request: Request, response: Response):
        await viewer(request, response, True)
        return await call(repository.add_project, body.model_dump(exclude={"ownerId"}), str(body.ownerId) if body.ownerId else None)

    @router.put(ADMIN_PATH + "/{project}")
    async def save_project(project: UUID, body: SaveProject, request: Request, response: Response):
        await viewer(request, response, True)
        await call(repository.save_project, str(project), body.model_dump(exclude={"ownerId"}), str(body.ownerId) if body.ownerId else None)
        return {"saved": True}

    @router.put(ADMIN_PATH + "/{project}/meters/{role}")
    async def save_meter(project: UUID, role: Role, body: SaveMeter, request: Request, response: Response):
        await viewer(request, response, True)
        await call(repository.save_meter, str(project), role, body.model_dump())
        return {"saved": True}

    @router.post(ADMIN_PATH + "/{project}/rights")
    async def add_right(project: UUID, body: SaveRight, request: Request, response: Response):
        await viewer(request, response, True)
        energy = {kind: {"basis": part.basis, "parties": [[str(p.company), p.share] for p in part.parties]} for kind, part in body.energy.items()}
        await call(repository.add_right, str(project), body.start, energy)
        return {"saved": True}

    @router.put(ADMIN_PATH + "/{project}/bills/{month}")
    async def save_bill(project: UUID, month: date, body: SaveBill, request: Request, response: Response):
        await viewer(request, response, True)
        if month.day != 1:
            raise HTTPException(422, "POWER_LEDGER_INVALID")
        await call(repository.save_bill, str(project), month, round(body.boughtKwh * 1000), round(body.soldKwh * 1000))
        return {"saved": True}

    @router.put(ADMIN_PATH + "/{project}/green/{month}")
    async def save_green(project: UUID, month: date, body: SaveGreen, request: Request, response: Response):
        await viewer(request, response, True)
        if month.day != 1:
            raise HTTPException(422, "POWER_LEDGER_INVALID")
        await call(repository.save_green, str(project), month, [(item.kind, item.count * 1_000_000, item.document) for item in body.items])
        return {"saved": True}

    return router
