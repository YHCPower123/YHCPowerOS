"""设备和质保、到期提醒 of one project: which devices were delivered, and which days must not be missed.

Records only; nothing here is linked to the devices of the measuring system. The end of a warranty is not written down twice:
the view project_due_item takes it from the device. Reminders are sent by public.project_due_remind (notifications/schedule.py).
Everybody in the project may add an entry; who added it and who answers for the project change and remove it."""
from __future__ import annotations

from datetime import date
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Request, Response
from pydantic import BaseModel, ConfigDict, Field, model_validator

from ..account_access.routes import signed_in
from ..build_records.routes import PROJECTS, refuse, retired_in, role_in, with_connection

MOST_DEVICES, MOST_DATES, WARRANTY_DAYS = 500, 300, 30
TODAY = "(now() AT TIME ZONE 'Asia/Shanghai')::date"
TABLES = {"devices": ("project_device", "device_id", MOST_DEVICES), "dates": ("project_due_date", "due_id", MOST_DATES)}
Entry = Literal["devices", "dates"]
Short = Annotated[str, Field(max_length=60)]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class DeviceBody(Strict):
    kind: Literal["MODULE", "INVERTER", "STORAGE", "TRANSFORMER", "OTHER"]
    name: Annotated[str, Field(min_length=1, max_length=60)]
    brand: Short = ""
    model: Short = ""
    serials: Annotated[list[Annotated[str, Field(min_length=1, max_length=60)]], Field(max_length=2000)] = []
    quantity: Annotated[int, Field(ge=1, le=9_999_999)] = 1
    deliveredOn: date | None = None
    warrantyUntil: date | None = None
    note: Annotated[str, Field(max_length=300)] = ""

    @model_validator(mode="after")
    def days(self):
        if self.deliveredOn and self.warrantyUntil and self.warrantyUntil < self.deliveredOn:
            raise ValueError("BUILD_DEVICE_DAYS")
        return self


class DateBody(Strict):
    kind: Literal["FILING", "PERMIT", "INSURANCE", "WARRANTY", "GREEN", "CONTRACT", "OTHER"]
    title: Annotated[str, Field(min_length=1, max_length=60)]
    dueOn: date
    daysBefore: Annotated[int, Field(ge=0, le=365)] = 30


class Handled(Strict):
    handled: bool


def day(value) -> str | None:
    return value.isoformat() if value else None


async def upkeep(connection, user: UUID, project: UUID) -> dict:
    answers, retired = await role_in(connection, user, project) == "ANSWERS", await retired_in(connection, project)
    devices = await connection.fetch("SELECT * FROM public.project_device WHERE project_id=$1 ORDER BY created_at,device_id", project)
    dates = await connection.fetch(f"SELECT *,due_on-{TODAY} AS days FROM public.project_due_item WHERE project_id=$1 AND kind<>'BILL' ORDER BY handled_on IS NOT NULL,due_on,title,item_id", project)
    may = lambda row: not retired and not dict(row).get("certificate") and (answers or row["created_by"] == user)
    return {"retired": retired, "devices": [{"id": str(row["device_id"]), "kind": row["kind"], "name": row["name"], "brand": row["brand"], "model": row["model"], "serialCount": len(row["serials"]), "quantity": row["quantity"],
                         "deliveredOn": day(row["delivered_on"]), "warrantyUntil": day(row["warranty_until"]), "note": row["note"], "canChange": may(row)} for row in devices],
            "dates": [{"id": str(row["item_id"]), "device": row["device"], "certificate": row["certificate"], "kind": row["kind"], "title": row["title"], "dueOn": day(row["due_on"]), "daysBefore": row["days_before"],
                       "days": row["days"], "handledOn": day(row["handled_on"]), "canChange": may(row)} for row in dates]}


async def dues(connection, projects: list[UUID]) -> list[dict]:
    """What is about to end, or has ended, in these projects and was not dealt with; the first day first."""
    rows = await connection.fetch(f"SELECT *,due_on-{TODAY} AS days FROM public.project_due_item WHERE project_id=ANY($1) AND NOT EXISTS(SELECT 1 FROM public.platform_project p WHERE p.project_id=project_due_item.project_id AND p.retired_on IS NOT NULL) AND handled_on IS NULL AND due_on-days_before<={TODAY} "
                                  "ORDER BY due_on,title,item_id LIMIT 5000", projects)
    return [{"id": str(row["item_id"]), "project": str(row["project_id"]), "kind": row["kind"], "title": row["title"], "dueOn": day(row["due_on"]), "days": row["days"]} for row in rows]


def create_upkeep_router(url: str, accounts, web=None) -> APIRouter:
    router, owner = APIRouter(), signed_in(accounts, web)
    BASE = PROJECTS + "/{project}/upkeep"

    async def run(project: UUID, request: Request, response: Response, action=None):
        user = await owner(request)
        if user is None:
            refuse(401, "ACCOUNT_SIGN_IN_REQUIRED")
        response.headers["Cache-Control"] = "private, no-store"

        async def work(connection):
            answer = await action(connection, user) if action else None
            return answer or await upkeep(connection, user, project)
        return await with_connection(url, work)

    async def adding(connection, user: UUID, project: UUID, entry: Entry):
        await role_in(connection, user, project, lock=True)
        table, _, most = TABLES[entry]
        if await connection.fetchval(f"SELECT count(*) FROM public.{table} WHERE project_id=$1", project) >= most:
            refuse(409, "BUILD_UPKEEP_TOO_MANY")

    async def changing(connection, user: UUID, project: UUID, entry: Entry, key: UUID):
        role = await role_in(connection, user, project, write=True)
        table, name, _ = TABLES[entry]
        row = await connection.fetchrow(f"SELECT * FROM public.{table} WHERE project_id=$1 AND {name}=$2 FOR UPDATE", project, key)
        if row is None:
            refuse(404, "BUILD_UPKEEP_UNKNOWN")
        if role != "ANSWERS" and row["created_by"] != user:
            refuse(403, "BUILD_NOT_ALLOWED")

    @router.get(BASE)
    async def read(project: UUID, request: Request, response: Response):
        return await run(project, request, response)

    @router.get(BASE + "/devices/{key}")
    async def read_device(project: UUID, key: UUID, request: Request, response: Response):
        """The serial numbers, which the list only counts."""
        async def action(connection, user):
            await role_in(connection, user, project)
            serials = await connection.fetchval("SELECT serials FROM public.project_device WHERE project_id=$1 AND device_id=$2", project, key)
            if serials is None:
                refuse(404, "BUILD_UPKEEP_UNKNOWN")
            return {"serials": serials}
        return await run(project, request, response, action)

    @router.post(BASE + "/devices")
    async def add_device(project: UUID, body: DeviceBody, request: Request, response: Response):
        async def action(connection, user):
            await adding(connection, user, project, "devices")
            await connection.execute("INSERT INTO public.project_device(project_id,created_by,kind,name,brand,model,serials,quantity,delivered_on,warranty_until,note) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)",
                                     project, user, body.kind, body.name, body.brand, body.model, body.serials, body.quantity, body.deliveredOn, body.warrantyUntil, body.note)
        return await run(project, request, response, action)

    @router.put(BASE + "/devices/{key}")
    async def save_device(project: UUID, key: UUID, body: DeviceBody, request: Request, response: Response):
        async def action(connection, user):
            await changing(connection, user, project, "devices", key)
            # A new end of the warranty is watched anew.
            await connection.execute("UPDATE public.project_device SET kind=$2,name=$3,brand=$4,model=$5,serials=$6,quantity=$7,delivered_on=$8,note=$10,updated_at=now(),"
                                     "warranty_handled_on=CASE WHEN warranty_until IS NOT DISTINCT FROM $9 THEN warranty_handled_on END,warranty_until=$9 WHERE device_id=$1",
                                     key, body.kind, body.name, body.brand, body.model, body.serials, body.quantity, body.deliveredOn, body.warrantyUntil, body.note)
        return await run(project, request, response, action)

    @router.post(BASE + "/dates")
    async def add_date(project: UUID, body: DateBody, request: Request, response: Response):
        async def action(connection, user):
            await adding(connection, user, project, "dates")
            await connection.execute("INSERT INTO public.project_due_date(project_id,created_by,kind,title,due_on,days_before) VALUES($1,$2,$3,$4,$5,$6)", project, user, body.kind, body.title, body.dueOn, body.daysBefore)
        return await run(project, request, response, action)

    @router.put(BASE + "/dates/{key}")
    async def save_date(project: UUID, key: UUID, body: DateBody, request: Request, response: Response):
        async def action(connection, user):
            await changing(connection, user, project, "dates", key)
            await connection.execute("UPDATE public.project_due_date SET kind=$2,title=$3,handled_on=CASE WHEN due_on=$4 THEN handled_on END,due_on=$4,days_before=$5,updated_at=now() WHERE due_id=$1",
                                     key, body.kind, body.title, body.dueOn, body.daysBefore)
        return await run(project, request, response, action)

    @router.put(BASE + "/{entry}/{key}/handled")
    async def handle(project: UUID, entry: Entry, key: UUID, body: Handled, request: Request, response: Response):
        async def action(connection, user):
            await changing(connection, user, project, entry, key)
            column = "warranty_handled_on" if entry == "devices" else "handled_on"
            await connection.execute(f"UPDATE public.{TABLES[entry][0]} SET {column}=CASE WHEN $2 THEN coalesce({column},{TODAY}) END,updated_at=now() WHERE {TABLES[entry][1]}=$1", key, body.handled)
        return await run(project, request, response, action)

    @router.delete(BASE + "/{entry}/{key}")
    async def drop(project: UUID, entry: Entry, key: UUID, request: Request, response: Response):
        async def action(connection, user):
            await changing(connection, user, project, entry, key)
            await connection.execute(f"DELETE FROM public.{TABLES[entry][0]} WHERE {TABLES[entry][1]}=$1", key)
        return await run(project, request, response, action)

    return router
