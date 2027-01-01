"""融资资料 of a project, the public question about a code, and the switch of the admin.

The pack is assembled and kept by the user. Asked to register one, the server works out the same content from its own records and
compares; only when both are equal it keeps the fingerprint and gives out a code. The public answer says nothing about the project."""
from __future__ import annotations

import json
import re
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Request, Response
from pydantic import AfterValidator, BaseModel, ConfigDict, Field, StringConstraints, model_validator

from ..account_access.routes import signed_in
from ..admin_staff.routes import person_of
from ..build_records.routes import PROJECTS, decoded, record, refuse, retired_in, role_in, with_connection
from ..identity_oem.account_service import AccountError
from ..post_review import routes as post_review
from ..power_ledger import certificates
from ..power_ledger.ledger import LedgerError, text_of
from ..power_ledger.repository import PowerLedgerRepository
from ..power_sale import routes as power_sale
from ..power_sale.routes import MONTH, first_of
from ..projects.routes import listing
from ..request_guard import request_address
from ..settlement.rules import back, month_of, today
from ..teams.routes import digest, new_code
from ..upkeep.routes import upkeep
from . import pack

CHECK, ADMIN = "/api/v2/financing/check", "/api/v2/admin/settlement/financing-check"
MOST_PACKS = 500
PER_ADDRESS, PER_CODE, MADE = 10, 30, 6   # Questions of one address a minute, of one code an hour; packs of one person a minute.
Month = Annotated[str, StringConstraints(pattern=MONTH)]
Sha256 = Annotated[str, StringConstraints(strip_whitespace=True, to_lower=True, pattern=r"^[0-9a-fA-F]{64}$")]


def whole_code(value: str) -> str:
    code = re.sub(r"[\s-]", "", value).upper()
    if not re.fullmatch(r"[A-Z0-9]{20}", code):
        raise ValueError("FINANCING_CODE")
    return code


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class PackBody(Strict):
    first: Month
    last: Month
    sha256: Sha256
    sections: Annotated[dict[str, Sha256], Field(max_length=20)]   # To say which part differs.

    @model_validator(mode="after")
    def period(self):
        if self.first > self.last or self.first <= back(self.last, pack.MOST_MONTHS):
            raise ValueError("BUILD_PACK_PERIOD")
        return self


class CheckBody(Strict):
    code: Annotated[str, Field(max_length=60), AfterValidator(whole_code)]
    sha256: Sha256


class SwitchBody(Strict):
    open: bool


async def seen_by(connection, ledger: PowerLedgerRepository, user: UUID, project: UUID) -> dict:
    """The answers of the project's pages, as this person gets them."""
    mine = next((row for row in (await listing(connection, user))["projects"] if row["id"] == str(project)), None)
    if mine is None:
        refuse(404, "PROJECT_UNKNOWN")
    try:
        days = await ledger.view(connection, str(project), str(user))
    except LedgerError:   # The ledger is shown to the owner of the project alone.
        days = None
    return {"project": mine, "build": await record(connection, user, project), "upkeep": await upkeep(connection, user, project), "sale": await power_sale.overview(connection, user, project),
            "review": await post_review.overview(connection, user, project), "ledger": days, "green": await certificates.overview(connection, ledger, user, project)}


async def packs_of(connection, user: UUID, project: UUID) -> dict:
    if await role_in(connection, user, project) != "ANSWERS":
        refuse(403, "BUILD_PACK_NOT_ALLOWED")
    rows = await connection.fetch("SELECT p.*,(SELECT count(*) FROM public.financing_check c WHERE c.pack_id=p.pack_id) AS checks,(SELECT max(checked_at) FROM public.financing_check c WHERE c.pack_id=p.pack_id) AS checked_at,"
                                  "(SELECT count(*) FROM public.financing_check c WHERE c.pack_id=p.pack_id AND c.result='DIFFERENT') AS different FROM public.financing_pack p WHERE p.project_id=$1 ORDER BY p.created_at DESC,p.pack_id", project)
    retired = await retired_in(connection, project)
    return {"canMake": not retired, "retired": retired, "lastMonth": back(month_of(today()), 1), "mostMonths": pack.MOST_MONTHS, "open": await connection.fetchval("SELECT open FROM public.financing_setting"), "packs": [
        {"id": str(row["pack_id"]), "from": month_of(row["first_month"]), "to": month_of(row["last_month"]), "sha256": row["sha256"], "sources": decoded(row["sources"]), "codeEnd": row["code_end"],
         "createdAt": row["created_at"].isoformat(), "revokedAt": row["revoked_at"].isoformat() if row["revoked_at"] else None, "checks": row["checks"], "different": row["different"],
         "checkedAt": row["checked_at"].isoformat() if row["checked_at"] else None} for row in rows]}


def create_financing_router(url: str, accounts, web=None) -> APIRouter:
    router, owner, ledger = APIRouter(), signed_in(accounts, web), PowerLedgerRepository(url)
    BASE = PROJECTS + "/{project}/financing"

    async def run(project: UUID, request: Request, response: Response, action=None, limited=False):
        user = await owner(request)
        if user is None:
            refuse(401, "ACCOUNT_SIGN_IN_REQUIRED")
        if limited:   # Working out a pack reads the whole project.
            try:
                accounts.throttle(f"financing-pack:{user}", MADE)
            except AccountError:
                refuse(429, "BUILD_PACK_WAIT")
        response.headers["Cache-Control"] = "private, no-store"

        async def work(connection):
            more = await action(connection, user) if action else None
            return {**await packs_of(connection, user, project), **(more or {})}
        return await with_connection(url, work)

    @router.get(BASE)
    async def read(project: UUID, request: Request, response: Response):
        return await run(project, request, response)

    @router.post(BASE)
    async def register(project: UUID, body: PackBody, request: Request, response: Response):
        async def action(connection, user):
            if await role_in(connection, user, project, lock=True) != "ANSWERS":
                refuse(403, "BUILD_PACK_NOT_ALLOWED")
            if body.last >= month_of(today()):
                refuse(409, "BUILD_PACK_MONTH_OPEN")
            if await connection.fetchval("SELECT count(*) FROM public.financing_pack WHERE project_id=$1", project) >= MOST_PACKS:
                refuse(409, "BUILD_PACK_TOO_MANY")
            parts = pack.sections(await seen_by(connection, ledger, user, project), body.first, body.last)
            differs = [name for name, part in parts.items() if body.sections.get(name) != pack.sha256(text_of(part))]
            if differs or body.sha256 != pack.sha256(pack.canonical(body.first, body.last, parts)):
                return {"code": None, "differs": differs or ["all"]}
            code = new_code() + new_code()
            await connection.execute("INSERT INTO public.financing_pack(project_id,first_month,last_month,sha256,sources,code_sha256,code_end,created_by) VALUES($1,$2,$3,$4,$5::jsonb,$6,$7,$8)",
                                     project, first_of(body.first), first_of(body.last), body.sha256, json.dumps(parts["sources"]), digest(code), code[-4:], user)
            return {"code": "-".join(code[at:at + 5] for at in range(0, 20, 5)), "differs": []}   # Shown this once.
        return await run(project, request, response, action, limited=True)

    @router.delete(BASE + "/{key}")
    async def revoke(project: UUID, key: UUID, request: Request, response: Response):
        async def action(connection, user):
            if await role_in(connection, user, project) != "ANSWERS":
                refuse(403, "BUILD_PACK_NOT_ALLOWED")
            if await connection.fetchval("UPDATE public.financing_pack SET revoked_at=coalesce(revoked_at,now()) WHERE project_id=$1 AND pack_id=$2 RETURNING 1", project, key) is None:
                refuse(404, "BUILD_PACK_UNKNOWN")
        return await run(project, request, response, action)

    @router.post(CHECK)
    async def check(body: CheckBody, request: Request, response: Response):
        """For whoever was given a pack. Says whether it is unchanged, when it was made and for which months, and nothing about the project."""
        response.headers["Cache-Control"] = "no-store"
        if web is not None and request.headers.get("authorization") is None:
            web.check(request, write=True)
        try:
            accounts.throttle("financing-check:" + request_address(request), PER_ADDRESS)
        except AccountError:
            refuse(429, "FINANCING_CHECK_LIMIT")
        user = await owner(request)

        async def work(connection):
            if user is None and not await connection.fetchval("SELECT open FROM public.financing_setting"):
                refuse(401, "ACCOUNT_SIGN_IN_REQUIRED")
            row = await connection.fetchrow("SELECT * FROM public.financing_pack WHERE code_sha256=$1 FOR UPDATE", digest(body.code))
            if row is not None and await connection.fetchval("SELECT count(*) FROM public.financing_check WHERE pack_id=$1 AND checked_at>now()-interval '1 hour'", row["pack_id"]) >= PER_CODE:
                refuse(429, "FINANCING_CHECK_LIMIT")
            result = "GONE" if row is None or row["revoked_at"] is not None else "SAME" if row["sha256"] == body.sha256 else "DIFFERENT"
            await connection.execute("INSERT INTO public.financing_check(pack_id,result) VALUES($1,$2)", row["pack_id"] if row else None, result)
            if row is None:
                await connection.execute("SELECT public.financing_check_clear()")
            if result == "GONE":
                return {"result": result}
            return {"result": result, "createdAt": row["created_at"].isoformat(), "from": month_of(row["first_month"]), "to": month_of(row["last_month"])}
        return await with_connection(url, work)
    return router


def create_financing_admin_router(url: str) -> APIRouter:
    """The switch, and how often codes are asked for. The owner alone (admin_staff/policy.py, 结算中心)."""
    router = APIRouter()

    async def view(connection) -> dict:
        row = await connection.fetchrow("SELECT * FROM public.financing_setting")
        count = await connection.fetchrow("SELECT (SELECT count(*) FROM public.financing_pack) AS packs,(SELECT count(*) FROM public.financing_pack WHERE revoked_at IS NOT NULL) AS revoked,"
                                          "count(*) FILTER (WHERE result='SAME') AS same,count(*) FILTER (WHERE result='DIFFERENT') AS different,count(*) FILTER (WHERE result='GONE') AS gone FROM public.financing_check WHERE checked_at>now()-interval '30 days'")
        return {"open": row["open"], "changedBy": row["changed_by"], "changedAt": row["updated_at"].isoformat(), "packs": count["packs"], "revoked": count["revoked"],
                "last30Days": {name: count[name] for name in ("same", "different", "gone")}}

    @router.get(ADMIN)
    async def read(request: Request, response: Response):
        person_of(request)
        response.headers["Cache-Control"] = "private, no-store"
        return await with_connection(url, view)

    @router.put(ADMIN)
    async def change(body: SwitchBody, request: Request, response: Response):
        person = person_of(request)
        response.headers["Cache-Control"] = "private, no-store"

        async def work(connection):
            await connection.execute("UPDATE public.financing_setting SET open=$1,changed_by=left($2,120),updated_at=now()", body.open, person.name)
            return await view(connection)
        return await with_connection(url, work)
    return router
