"""数据服务合同: a fee for work with data on some projects, as a share of an amount that is written in the contract.

Written down by the owner alone; the customer pays by bank transfer and nothing here moves money. The contracts of
issuer.py are another thing: they belong to a site, have tiers and get a bill per month from reported orders."""
from __future__ import annotations

from datetime import date
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

from ..admin_staff.routes import person_of
from .issuer import ADMIN, with_connection
from .rules import fee, today

PATH = ADMIN + "/services"
MOST = 2000
Text80 = Annotated[str, StringConstraints(strip_whitespace=True, max_length=80)]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class ContractBody(Strict):
    partyId: UUID | None = None   # One of the companies that we settle with, or a typed one.
    company: Annotated[str, Field(min_length=1, max_length=80)] | None = None
    title: Annotated[str, Field(min_length=1, max_length=120)]
    basis: Literal["CONTRACT", "FINANCING"]
    baseFen: Annotated[int, Field(ge=1, le=100_000_000_000_000)]
    rateBps: Annotated[int, Field(ge=1, le=10000)]
    projects: Annotated[list[Annotated[str, StringConstraints(to_upper=True, pattern=r"^[Yy][Pp][0-9]{8}$")]], Field(max_length=100)] = []
    note: Annotated[str, Field(max_length=500)] = ""

    @model_validator(mode="after")
    def one_customer(self):
        if (self.partyId is None) == (self.company is None):
            raise ValueError("SERVICE_CUSTOMER")
        return self


class ChangeBody(ContractBody):
    expectedRevision: int


class StateBody(Strict):
    state: Literal["DRAFT", "SIGNED", "ENDED"]
    signedOn: date | None = None
    expectedRevision: int


class ReceiptBody(Strict):
    amountFen: Annotated[int, Field(ge=1, le=100_000_000_000_000)]
    day: date
    bankRef: Text80 = ""
    note: Annotated[str, Field(max_length=200)] = ""


class BackBody(Strict):
    note: Annotated[str, Field(max_length=200)] = ""


def refuse(status: int, reason: str):
    raise HTTPException(status, reason, headers={"Cache-Control": "no-store"})


async def listing(connection) -> dict:
    receipts: dict[UUID, list] = {}
    for row in await connection.fetch("SELECT r.*,EXISTS(SELECT 1 FROM public.data_service_receipt x WHERE x.reverses=r.line_id) AS taken_back FROM public.data_service_receipt r ORDER BY r.created_at,r.line_id"):
        receipts.setdefault(row["contract_id"], []).append({"id": str(row["line_id"]), "fen": row["amount_fen"], "day": row["day"].isoformat(), "bankRef": row["bank_ref"], "note": row["note"], "by": row["changed_by"],
                                                            "back": row["reverses"] is not None, "takenBack": row["taken_back"]})
    projects: dict[UUID, list] = {}
    for row in await connection.fetch("SELECT s.contract_id,p.project_code,p.name FROM public.data_service_project s JOIN public.platform_project p USING(project_id) ORDER BY p.project_code"):
        projects.setdefault(row["contract_id"], []).append({"code": row["project_code"], "name": row["name"]})
    contracts = []
    for row in await connection.fetch("SELECT c.*,f.name AS party FROM public.data_service_contract c LEFT JOIN public.fee_party f USING(party_id) ORDER BY c.created_at DESC,c.contract_id"):
        lines = receipts.get(row["contract_id"], [])
        received = sum(line["fen"] for line in lines)
        contracts.append({"id": str(row["contract_id"]), "partyId": str(row["party_id"]) if row["party_id"] else None, "customer": row["party"] or row["company"], "title": row["title"], "basis": row["basis"], "baseFen": row["base_fen"],
                          "rateBps": row["rate_bps"], "dueFen": row["due_fen"], "receivedFen": received, "openFen": max(0, row["due_fen"] - received), "state": row["state"], "signedOn": row["signed_on"].isoformat() if row["signed_on"] else None,
                          "note": row["note"], "revision": row["revision"], "changedBy": row["changed_by"], "projects": projects.get(row["contract_id"], []), "receipts": lines})
    return {"today": today().isoformat(), "contracts": contracts,
            "parties": [{"id": str(row["party_id"]), "name": row["name"]} for row in await connection.fetch("SELECT party_id,name FROM public.fee_party WHERE NOT sample ORDER BY name")]}


def create_service_router(url: str) -> APIRouter:
    router = APIRouter()

    async def run(request: Request, response: Response, action=None):
        person = person_of(request)
        response.headers["Cache-Control"] = "private, no-store"

        async def work(connection):
            if action:
                await action(connection, person.name[:120])
            return await listing(connection)
        return await with_connection(url, work)

    async def held(connection, contract: UUID, revision: int | None = None):
        row = await connection.fetchrow("SELECT * FROM public.data_service_contract WHERE contract_id=$1 FOR UPDATE", contract)
        if row is None:
            refuse(404, "SERVICE_CONTRACT_UNKNOWN")
        if revision is not None and row["revision"] != revision:
            refuse(409, "FEE_CHANGED")
        return row

    async def known_party(connection, party: UUID | None):
        if party and not await connection.fetchval("SELECT 1 FROM public.fee_party WHERE party_id=$1 AND NOT sample", party):
            refuse(404, "SERVICE_CUSTOMER_UNKNOWN")

    async def set_projects(connection, contract: UUID, codes: list[str]):
        rows = await connection.fetch("SELECT project_id FROM public.platform_project WHERE project_code=ANY($1) AND NOT sample", codes)
        if len(rows) != len(set(codes)):
            refuse(404, "SERVICE_PROJECT_UNKNOWN")
        await connection.execute("DELETE FROM public.data_service_project WHERE contract_id=$1", contract)
        await connection.executemany("INSERT INTO public.data_service_project(contract_id,project_id) VALUES($1,$2)", [(contract, row["project_id"]) for row in rows])

    @router.get(PATH)
    async def read(request: Request, response: Response):
        return await run(request, response)

    @router.post(PATH)
    async def create(body: ContractBody, request: Request, response: Response):
        async def action(connection, person):
            if await connection.fetchval("SELECT count(*) FROM public.data_service_contract") >= MOST:
                refuse(409, "SERVICE_TOO_MANY")
            await known_party(connection, body.partyId)
            contract = await connection.fetchval("INSERT INTO public.data_service_contract(party_id,company,title,basis,base_fen,rate_bps,due_fen,note,changed_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING contract_id",
                                                 body.partyId, body.company, body.title, body.basis, body.baseFen, body.rateBps, fee(body.baseFen, body.rateBps), body.note, person)
            await set_projects(connection, contract, body.projects)
        return await run(request, response, action)

    @router.put(PATH + "/{contract}")
    async def change(contract: UUID, body: ChangeBody, request: Request, response: Response):
        """What was signed stays; only the note may still be changed then."""
        async def action(connection, person):
            row = await held(connection, contract, body.expectedRevision)
            if row["state"] == "DRAFT":
                await known_party(connection, body.partyId)
                await set_projects(connection, contract, body.projects)
            else:
                codes = {one["project_code"] for one in await connection.fetch("SELECT p.project_code FROM public.data_service_project s JOIN public.platform_project p USING(project_id) WHERE s.contract_id=$1", contract)}
                if (row["party_id"], row["company"], row["title"], row["basis"], row["base_fen"], row["rate_bps"], codes) != (body.partyId, body.company, body.title, body.basis, body.baseFen, body.rateBps, set(body.projects)):
                    refuse(409, "SERVICE_SIGNED")
            await connection.execute("UPDATE public.data_service_contract SET party_id=$2,company=$3,title=$4,basis=$5,base_fen=$6,rate_bps=$7,due_fen=$8,note=$9,changed_by=$10,revision=revision+1,updated_at=now() WHERE contract_id=$1",
                                     contract, body.partyId, body.company, body.title, body.basis, body.baseFen, body.rateBps, fee(body.baseFen, body.rateBps), body.note, person)
        return await run(request, response, action)

    @router.put(PATH + "/{contract}/state")
    async def move(contract: UUID, body: StateBody, request: Request, response: Response):
        async def action(connection, person):
            row = await held(connection, contract, body.expectedRevision)
            if body.state == "SIGNED" and (body.signedOn or row["signed_on"]) is None or body.signedOn and body.signedOn > today():
                refuse(422, "SERVICE_SIGNED_ON")
            # Back to a draft only as long as nothing was received.
            if body.state == "DRAFT" and await connection.fetchval("SELECT coalesce(sum(amount_fen),0)<>0 FROM public.data_service_receipt WHERE contract_id=$1", contract):
                refuse(409, "SERVICE_HAS_RECEIPTS")
            signed = None if body.state == "DRAFT" else body.signedOn or row["signed_on"]
            await connection.execute("UPDATE public.data_service_contract SET state=$2,signed_on=$3,changed_by=$4,revision=revision+1,updated_at=now() WHERE contract_id=$1", contract, body.state, signed, person)
        return await run(request, response, action)

    @router.post(PATH + "/{contract}/receipts")
    async def receive(contract: UUID, body: ReceiptBody, request: Request, response: Response):
        async def action(connection, person):
            row = await held(connection, contract)
            if row["signed_on"] is None:
                refuse(409, "SERVICE_NOT_SIGNED")
            if body.day > today():
                refuse(422, "SERVICE_RECEIPT_DAY")
            await connection.execute("INSERT INTO public.data_service_receipt(contract_id,amount_fen,day,bank_ref,note,changed_by) VALUES($1,$2,$3,$4,$5,$6)", contract, body.amountFen, body.day, body.bankRef, body.note, person)
        return await run(request, response, action)

    @router.post(PATH + "/{contract}/receipts/{line}/back")
    async def take_back(contract: UUID, line: UUID, body: BackBody, request: Request, response: Response):
        """A line is never changed; one of the opposite amount takes it back."""
        async def action(connection, person):
            await held(connection, contract)
            row = await connection.fetchrow("SELECT * FROM public.data_service_receipt r WHERE contract_id=$1 AND line_id=$2 AND reverses IS NULL AND NOT EXISTS(SELECT 1 FROM public.data_service_receipt x WHERE x.reverses=r.line_id)", contract, line)
            if row is None:
                refuse(404, "SERVICE_RECEIPT_UNKNOWN")
            await connection.execute("INSERT INTO public.data_service_receipt(contract_id,amount_fen,day,note,reverses,changed_by) VALUES($1,$2,$3,$4,$5,$6)", contract, -row["amount_fen"], today(), body.note, line, person)
        return await run(request, response, action)
    return router
