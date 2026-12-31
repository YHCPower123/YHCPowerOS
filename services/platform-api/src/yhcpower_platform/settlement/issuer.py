"""The side that keeps contracts and bills. Customers' sites report here with the licence code of 数据授权.

The code also works for reporting after the data service has ended: what was sold until then is still owed."""
from __future__ import annotations

import asyncio
from datetime import date, datetime, timedelta, timezone
import json
import logging
from typing import Annotated, Literal
from uuid import UUID, uuid4

import asyncpg
from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field

from ..admin_staff.routes import person_of
from ..data_supply.issuer import CODE, code_digest
from ..database import connect
from .rules import BEIJING, bill, day_of, fee, month_of, next_month, ready_until, refund_fee, term_on, today

LOG = logging.getLogger(__name__)
PREFIX = "/api/v2/settlement"
ADMIN = "/api/v2/admin/settlement"
MOST_ORDERS = 500
SITE_ORDER = "SITE_ORDER"
BILL_EVERY = 1800

Fen = Annotated[int, Field(ge=1, le=10_000_000_000)]
Reference = Annotated[str, Field(pattern=r"^[A-Za-z0-9_-]{1,80}$")]
Text80 = Annotated[str, Field(max_length=80)]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class RefundRow(Strict):
    ref: Reference
    amountFen: Fen
    at: AwareDatetime


class OrderRow(Strict):
    ref: Reference
    amountFen: Fen
    paidAt: AwareDatetime
    refunds: Annotated[list[RefundRow], Field(max_length=50)] = []


class ReportBody(Strict):
    orders: Annotated[list[OrderRow], Field(max_length=MOST_ORDERS)]


async def with_connection(url: str, action):
    connection = None
    try:
        connection = await connect(url, timeout=5, command_timeout=60)
        async with connection.transaction():
            return await action(connection)
    except (asyncpg.PostgresError, OSError, TimeoutError) as error:
        LOG.warning("settlement storage: %s", type(error).__name__)
        raise HTTPException(503, "SETTLEMENT_UNAVAILABLE", headers={"Cache-Control": "no-store"}) from None
    finally:
        if connection is not None:
            await connection.close()


async def hold(connection, contract: UUID) -> None:
    """Booking and billing of one contract never run at the same time."""
    await connection.execute("SELECT pg_advisory_xact_lock(187,hashtext($1))", str(contract))


async def book(connection, contract, site: UUID, orders: list[OrderRow], source: str = SITE_ORDER) -> dict:
    """Books what one site took in and is new. The caller holds the contract. Orders outside the contract are left out and counted."""
    terms = await connection.fetch("SELECT * FROM public.fee_term WHERE contract_id=$1", contract["contract_id"])
    known: dict[str, dict] = {}
    for row in await connection.fetch("SELECT source_ref,refund_ref,amount_fen,rate_bps FROM public.fee_entry WHERE site_id=$1 AND source=$2 AND source_ref=ANY($3)",
                                      site, source, [order.ref for order in orders]):
        entry = known.setdefault(row["source_ref"], {"amount": 0, "rate": row["rate_bps"], "refunds": {}})
        if row["refund_ref"]:
            entry["refunds"][row["refund_ref"]] = -row["amount_fen"]
        else:
            entry["amount"] = row["amount_fen"]
    latest = await connection.fetchval("SELECT max(month) FROM public.fee_bill WHERE contract_id=$1", contract["contract_id"])
    now, new, left_out = datetime.now(timezone.utc) + timedelta(minutes=10), 0, 0

    async def add(order_ref, refund_ref, at, amount, rate, charge):
        # A closed bill stays as it is; what arrives late goes into the next one.
        month = month_of(day_of(at))
        if latest is not None and month <= latest:
            month = next_month(latest)
        await connection.execute("INSERT INTO public.fee_entry(contract_id,site_id,source,source_ref,refund_ref,happened_at,month,amount_fen,rate_bps,fee_fen) "
                                 "VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)", contract["contract_id"], site, source, order_ref, refund_ref, at, month, amount, rate, charge)

    for order in orders:
        entry = known.get(order.ref)
        if entry is None:
            day, term = day_of(order.paidAt), term_on(terms, day_of(order.paidAt))
            if order.paidAt > now or day < contract["starts_on"] or contract["ends_on"] is not None and day > contract["ends_on"] or term is None:
                left_out += 1
                continue
            entry = known[order.ref] = {"amount": order.amountFen, "rate": term["rate_bps"], "refunds": {}}
            await add(order.ref, "", order.paidAt, order.amountFen, term["rate_bps"], fee(order.amountFen, term["rate_bps"]))
            new += 1
        for refund in order.refunds:
            before = sum(entry["refunds"].values())
            if refund.ref in entry["refunds"]:
                continue
            if refund.at > now or before + refund.amountFen > entry["amount"]:
                left_out += 1
                continue
            await add(order.ref, refund.ref, refund.at, -refund.amountFen, entry["rate"], refund_fee(entry["amount"], before, refund.amountFen, entry["rate"]))
            entry["refunds"][refund.ref] = refund.amountFen
            new += 1
    return {"booked": new, "leftOut": left_out}


async def close_months(connection, contract: UUID, until: str, rule) -> int:
    """Makes every bill that is missing up to this month. The caller holds the contract."""
    last = await connection.fetchrow("SELECT * FROM public.fee_bill WHERE contract_id=$1 ORDER BY month DESC LIMIT 1", contract)
    month = next_month(last["month"]) if last else await connection.fetchval("SELECT min(month) FROM public.fee_entry WHERE contract_id=$1", contract)
    brought, made = last["total_fen"] if last and last["state"] == "CARRIED" else 0, 0
    while month is not None and month <= until:
        sums = await connection.fetchrow("SELECT count(*) FILTER(WHERE refund_ref='')::int AS orders,coalesce(sum(amount_fen),0)::bigint AS income,"
                                         "coalesce(sum(fee_fen),0)::bigint AS fee FROM public.fee_entry WHERE contract_id=$1 AND month=$2", contract, month)
        total, state = bill(sums["fee"], brought, rule["carry_fen"])
        await connection.execute("INSERT INTO public.fee_bill(contract_id,month,orders,income_fen,fee_fen,brought_fen,total_fen,state,due_on) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)",
                                 contract, month, sums["orders"], sums["income"], sums["fee"], brought, total, state,
                                 today() + timedelta(days=rule["due_days"]) if state == "DUE" else None)
        brought, month, made = total if state == "CARRIED" else 0, next_month(month), made + 1
    return made


def latest_rule(connection):
    return connection.fetchrow("SELECT * FROM public.fee_rule ORDER BY revision DESC LIMIT 1")


async def close_all(url: str, day: date | None = None) -> int:
    """All contracts. One that fails does not hold up the others."""
    until, made = ready_until(day or today()), 0
    for row in await with_connection(url, lambda c: c.fetch("SELECT contract_id FROM public.fee_contract")):
        async def one(connection, contract=row["contract_id"]):
            await hold(connection, contract)
            return await close_months(connection, contract, until, await latest_rule(connection))
        try:
            made += await with_connection(url, one)
        except HTTPException:
            LOG.warning("a bill could not be made")
    return made


async def keep_billed(url: str, stop: asyncio.Event) -> None:
    while not stop.is_set():
        try:
            await close_all(url)
        except Exception as error:
            LOG.warning("bills not checked: %s", type(error).__name__)
        try:
            await asyncio.wait_for(stop.wait(), BILL_EVERY)
        except TimeoutError:
            pass


def iso(value) -> str | None:
    return value.isoformat() if value is not None else None


def bill_view(row) -> dict:
    return {"id": str(row["bill_id"]), "month": row["month"], "orders": row["orders"], "incomeFen": row["income_fen"], "feeFen": row["fee_fen"],
            "broughtFen": row["brought_fen"], "totalFen": row["total_fen"], "state": row["state"], "dueOn": iso(row["due_on"]),
            "overdue": row["state"] == "DUE" and row["due_on"] < today(), "paidOn": iso(row["paid_on"]), "receipt": row["receipt"], "invoiceNo": row["invoice_no"]}


def term_view(row) -> dict:
    return {"from": iso(row["from_day"]), "tier": row["tier"], "licenceFen": row["licence_fen"], "rateBps": row["rate_bps"], "dueFen": row["due_fen"],
            "paidOn": iso(row["paid_on"]), "receipt": row["receipt"], "invoiceNo": row["invoice_no"]}


async def entries_of(connection, contract: UUID, month: str, site: UUID | None = None) -> list[dict]:
    """The lines of a month, of one site or of all."""
    rows = await connection.fetch("SELECT e.*,s.name AS site FROM public.fee_entry e JOIN public.fee_contract_site s USING(site_id) WHERE e.contract_id=$1 AND e.month=$2 "
                                  "AND ($3::uuid IS NULL OR e.site_id=$3) ORDER BY e.happened_at DESC,e.entry_id DESC LIMIT 2000", contract, month, site)
    return [{"site": row["site"], "ref": row["source_ref"], "refund": row["refund_ref"], "at": iso(row["happened_at"]), "amountFen": row["amount_fen"], "rateBps": row["rate_bps"], "feeFen": row["fee_fen"]}
            for row in rows]


def create_report_router(url: str) -> APIRouter:
    """What customers' sites call. No person is signed in here; the licence code decides."""
    router = APIRouter(prefix=PREFIX)

    async def mine(connection, request: Request):
        code = request.headers.get("authorization", "").removeprefix("Bearer ").strip()
        grant = await connection.fetchval("SELECT grant_id FROM public.data_grant WHERE code_sha256=$1", code_digest(code)) if CODE.fullmatch(code) else None
        if grant is None:
            raise HTTPException(401, "DATA_CODE_UNKNOWN", headers={"Cache-Control": "no-store"})
        return await connection.fetchrow("SELECT c.*,p.name,s.site_id,s.name AS site FROM public.fee_contract_site s JOIN public.fee_contract c USING(contract_id) "
                                         "JOIN public.fee_party p USING(party_id) WHERE s.grant_id=$1", grant)

    async def account(connection, contract) -> dict:
        if contract is None:
            return {"contract": None, "terms": [], "bills": []}
        terms = await connection.fetch("SELECT * FROM public.fee_term WHERE contract_id=$1 ORDER BY from_day DESC", contract["contract_id"])
        bills = await connection.fetch("SELECT * FROM public.fee_bill WHERE contract_id=$1 ORDER BY month DESC LIMIT 60", contract["contract_id"])
        return {"contract": {"name": contract["name"], "site": contract["site"], "startsOn": iso(contract["starts_on"]), "endsOn": iso(contract["ends_on"])},
                "terms": [term_view(row) for row in terms], "bills": [bill_view(row) for row in bills]}

    @router.get("/account")
    async def read(request: Request, response: Response):
        response.headers["Cache-Control"] = "no-store"

        async def action(connection):
            return await account(connection, await mine(connection, request))
        return await with_connection(url, action)

    @router.get("/entries/{month}")
    async def entries(month: Annotated[str, Field(pattern=r"^\d{4}-\d{2}$")], request: Request, response: Response):
        response.headers["Cache-Control"] = "no-store"

        async def action(connection):
            contract = await mine(connection, request)
            return {"entries": await entries_of(connection, contract["contract_id"], month, contract["site_id"]) if contract else []}
        return await with_connection(url, action)

    @router.post("/orders")
    async def report(body: ReportBody, request: Request, response: Response):
        response.headers["Cache-Control"] = "no-store"

        async def action(connection):
            contract = await mine(connection, request)
            if contract is None:
                raise HTTPException(409, "FEE_NO_CONTRACT")
            await hold(connection, contract["contract_id"])
            done = await book(connection, contract, contract["site_id"], body.orders)
            await connection.execute("UPDATE public.fee_contract_site SET last_report_at=now() WHERE site_id=$1", contract["site_id"])
            return done
        return await with_connection(url, action)

    return router


class Tier(Strict):
    name: Annotated[str, Field(min_length=1, max_length=20)]
    licenceFen: Annotated[int, Field(ge=0, le=10_000_000_000)]
    rateBps: Annotated[int, Field(ge=0, le=3000)]


class RuleBody(Strict):
    tiers: Annotated[list[Tier], Field(min_length=1, max_length=10)]
    dueDays: Annotated[int, Field(ge=1, le=90)]
    carryFen: Annotated[int, Field(ge=0, le=10_000_000)]
    expectedRevision: int


class ContractBody(Strict):
    name: Annotated[str, Field(min_length=1, max_length=80)]
    grantIds: Annotated[list[UUID], Field(min_length=1, max_length=50)]
    tier: Tier
    startsOn: date
    note: Annotated[str, Field(max_length=500)] = ""


class ContractChange(Strict):
    name: Annotated[str, Field(min_length=1, max_length=80)]
    endsOn: date | None = None
    note: Annotated[str, Field(max_length=500)] = ""
    expectedRevision: int


class SiteBody(Strict):
    grantId: UUID


class TermBody(Strict):
    fromDay: date
    tier: Tier


class PaymentBody(Strict):
    """Without a day the payment is taken back."""
    paidOn: date | None = None
    receipt: Text80 = ""
    invoiceNo: Text80 = ""


def create_contract_router(url: str, *, issuing: bool) -> APIRouter:
    """The admin page 结算中心."""
    router = APIRouter(prefix=ADMIN)

    def refuse(status: int, reason: str):
        raise HTTPException(status, reason, headers={"Cache-Control": "no-store"})

    async def view(connection) -> dict:
        rule = await latest_rule(connection)
        contracts = await connection.fetch("SELECT c.*,p.name,p.sample FROM public.fee_contract c JOIN public.fee_party p USING(party_id) ORDER BY p.sample,c.created_at DESC")
        sites = await connection.fetch("SELECT s.*,g.code_hint,g.active FROM public.fee_contract_site s LEFT JOIN public.data_grant g USING(grant_id) ORDER BY s.added_at,s.name")
        terms = await connection.fetch("SELECT * FROM public.fee_term ORDER BY from_day DESC")
        bills = await connection.fetch("SELECT * FROM public.fee_bill ORDER BY month DESC,made_at DESC LIMIT 1000")
        # What each site brought, for the months not billed yet and for the bills shown.
        months = await connection.fetch("SELECT e.contract_id,e.month,e.site_id,count(*) FILTER(WHERE e.refund_ref='')::int AS orders,sum(e.amount_fen)::bigint AS income,sum(e.fee_fen)::bigint AS fee,"
                                        "EXISTS(SELECT 1 FROM public.fee_bill b WHERE b.contract_id=e.contract_id AND b.month=e.month) AS billed FROM public.fee_entry e GROUP BY 1,2,3 ORDER BY 2")
        free = await connection.fetch("SELECT grant_id,name,code_hint FROM public.data_grant g WHERE NOT sample AND NOT EXISTS(SELECT 1 FROM public.fee_contract_site s WHERE s.grant_id=g.grant_id) ORDER BY created_at DESC")
        names, site_names = {row["contract_id"]: row for row in contracts}, {row["site_id"]: row["name"] for row in sites}
        months = sorted(months, key=lambda item: (item["month"], site_names[item["site_id"]]))
        share = lambda item: {"site": site_names[item["site_id"]], "orders": item["orders"], "incomeFen": item["income"], "feeFen": item["fee"]}

        def running(contract) -> list[dict]:
            found: dict[str, dict] = {}
            for item in months:
                if item["contract_id"] == contract and not item["billed"]:
                    month = found.setdefault(item["month"], {"month": item["month"], "orders": 0, "incomeFen": 0, "feeFen": 0, "sites": []})
                    month["orders"], month["incomeFen"], month["feeFen"] = month["orders"] + item["orders"], month["incomeFen"] + item["income"], month["feeFen"] + item["fee"]
                    month["sites"].append(share(item))
            return list(found.values())
        return {"issuing": True, "today": today().isoformat(),
                "rule": {"revision": rule["revision"], "tiers": json.loads(rule["tiers"]) if isinstance(rule["tiers"], str) else rule["tiers"],
                         "dueDays": rule["due_days"], "carryFen": rule["carry_fen"], "changedAt": iso(rule["changed_at"]), "changedBy": rule["changed_by"]},
                "contracts": [{"id": str(row["contract_id"]), "name": row["name"], "sample": row["sample"], "startsOn": iso(row["starts_on"]),
                               "endsOn": iso(row["ends_on"]), "note": row["note"], "revision": row["revision"],
                               "sites": [{"id": str(site["site_id"]), "name": site["name"], "hint": site["code_hint"] or "", "lastReportAt": iso(site["last_report_at"]), "dataActive": site["active"]}
                                         for site in sites if site["contract_id"] == row["contract_id"]],
                               "terms": [term_view(term) for term in terms if term["contract_id"] == row["contract_id"]], "running": running(row["contract_id"])}
                              for row in contracts],
                "bills": [{**bill_view(row), "contractId": str(row["contract_id"]), "name": names[row["contract_id"]]["name"], "sample": names[row["contract_id"]]["sample"],
                           "sites": [share(item) for item in months if item["contract_id"] == row["contract_id"] and item["month"] == row["month"]]} for row in bills],
                "grants": [{"id": str(row["grant_id"]), "name": row["name"], "hint": row["code_hint"]} for row in free]}

    async def run(request: Request, response: Response, action=None):
        person = person_of(request)
        response.headers["Cache-Control"] = "no-store"
        if not issuing:
            return {"issuing": False} if action is None else refuse(404, "SETTLEMENT_OFF")

        async def work(connection):
            if action is not None:
                await action(connection, person)
            return await view(connection)
        return await with_connection(url, work)

    def paid(body: PaymentBody):
        if body.paidOn is not None and body.paidOn > today():
            refuse(422, "FEE_PAID_IN_FUTURE")
        return body.paidOn, body.receipt.strip(), body.invoiceNo.strip()

    @router.get("")
    async def read(request: Request, response: Response):
        return await run(request, response)

    @router.put("/rule")
    async def rule(request: Request, response: Response, body: RuleBody):
        if len({tier.name.strip() for tier in body.tiers}) != len(body.tiers) or not all(tier.name.strip() for tier in body.tiers):
            refuse(422, "FEE_TIER_NAMES")

        async def action(connection, person):
            await connection.execute("SELECT pg_advisory_xact_lock(187,0)")
            if (await latest_rule(connection))["revision"] != body.expectedRevision:
                refuse(409, "FEE_CHANGED")
            await connection.execute("INSERT INTO public.fee_rule(tiers,due_days,carry_fen,changed_by) VALUES($1::jsonb,$2,$3,$4)",
                                     json.dumps([{**tier.model_dump(), "name": tier.name.strip()} for tier in body.tiers], ensure_ascii=False), body.dueDays, body.carryFen, person.name)
        return await run(request, response, action)

    async def add_term(connection, contract: UUID, day: date, tier: Tier, person: str) -> None:
        """The licence fee due is the difference to what earlier terms already cost."""
        before = await connection.fetchval("SELECT coalesce(max(licence_fen),0) FROM public.fee_term WHERE contract_id=$1 AND from_day<$2", contract, day)
        await connection.execute("INSERT INTO public.fee_term(contract_id,from_day,tier,licence_fen,rate_bps,due_fen,changed_by) VALUES($1,$2,$3,$4,$5,$6,$7)",
                                 contract, day, tier.name.strip() or refuse(422, "FEE_TIER_NAMES"), tier.licenceFen, tier.rateBps, max(0, tier.licenceFen - before), person)

    async def add_site(connection, contract: UUID, grant: UUID) -> None:
        name = await connection.fetchval("SELECT name FROM public.data_grant WHERE grant_id=$1 AND NOT sample", grant)
        if name is None:
            refuse(404, "FEE_GRANT_UNKNOWN")
        if await connection.fetchval("INSERT INTO public.fee_contract_site(site_id,contract_id,grant_id,name) VALUES($1,$2,$3,$4) ON CONFLICT(grant_id) DO NOTHING RETURNING 1",
                                     uuid4(), contract, grant, name) is None:
            refuse(409, "FEE_SITE_TAKEN")

    @router.post("/contracts")
    async def create(request: Request, response: Response, body: ContractBody):
        async def action(connection, person):
            name, party, key = body.name.strip() or refuse(422, "FEE_CONTRACT_INPUT"), uuid4(), uuid4()
            if len(set(body.grantIds)) != len(body.grantIds):
                refuse(422, "FEE_CONTRACT_INPUT")
            if await connection.fetchval("INSERT INTO public.fee_party(party_id,name) VALUES($1,$2) ON CONFLICT(name) DO NOTHING RETURNING 1", party, name) is None:
                refuse(409, "FEE_CONTRACT_EXISTS")
            await connection.execute("INSERT INTO public.fee_contract(contract_id,party_id,starts_on,note) VALUES($1,$2,$3,$4)", key, party, body.startsOn, body.note.strip())
            for grant in body.grantIds:
                await add_site(connection, key, grant)
            await add_term(connection, key, body.startsOn, body.tier, person.name)
        return await run(request, response, action)

    @router.put("/contracts/{contract}")
    async def change(contract: UUID, request: Request, response: Response, body: ContractChange):
        async def action(connection, person):
            row = await connection.fetchrow("SELECT c.starts_on,c.party_id,p.sample FROM public.fee_contract c JOIN public.fee_party p USING(party_id) WHERE contract_id=$1", contract)
            if row is None or row["sample"]:
                refuse(404, "FEE_CONTRACT_UNKNOWN")
            if not body.name.strip() or body.endsOn is not None and body.endsOn < row["starts_on"]:
                refuse(422, "FEE_CONTRACT_INPUT")
            if await connection.fetchval("UPDATE public.fee_contract SET ends_on=$2,note=$3,revision=revision+1 WHERE contract_id=$1 AND revision=$4 RETURNING 1",
                                         contract, body.endsOn, body.note.strip(), body.expectedRevision) is None:
                refuse(409, "FEE_CHANGED")
            if await connection.fetchval("SELECT 1 FROM public.fee_party WHERE name=$1 AND party_id<>$2", body.name.strip(), row["party_id"]):
                refuse(409, "FEE_CONTRACT_EXISTS")
            await connection.execute("UPDATE public.fee_party SET name=$2 WHERE party_id=$1", row["party_id"], body.name.strip())
        return await run(request, response, action)

    @router.post("/contracts/{contract}/sites")
    async def site(contract: UUID, request: Request, response: Response, body: SiteBody):
        async def action(connection, person):
            if not await connection.fetchval("SELECT 1 FROM public.fee_contract c JOIN public.fee_party p USING(party_id) WHERE contract_id=$1 AND NOT sample", contract):
                refuse(404, "FEE_CONTRACT_UNKNOWN")
            await add_site(connection, contract, body.grantId)
        return await run(request, response, action)

    @router.delete("/contracts/{contract}/sites/{key}")
    async def no_site(contract: UUID, key: UUID, request: Request, response: Response):
        """Only a site that never reported, and never the last one."""
        async def action(connection, person):
            await hold(connection, contract)
            if not await connection.fetchval("SELECT 1 FROM public.fee_contract_site WHERE site_id=$1 AND contract_id=$2 AND grant_id IS NOT NULL", key, contract):
                refuse(404, "FEE_CONTRACT_UNKNOWN")
            if not await connection.fetchval("SELECT public.fee_site_remove($1)", key):
                refuse(409, "FEE_SITE_USED")
        return await run(request, response, action)

    @router.post("/contracts/{contract}/terms")
    async def term(contract: UUID, request: Request, response: Response, body: TermBody):
        async def action(connection, person):
            await hold(connection, contract)
            row = await connection.fetchrow("SELECT c.starts_on,max(t.from_day) AS last FROM public.fee_contract c JOIN public.fee_term t USING(contract_id) WHERE contract_id=$1 GROUP BY 1", contract)
            if row is None:
                refuse(404, "FEE_CONTRACT_UNKNOWN")
            if body.fromDay <= today():   # Orders of today may be booked already.
                refuse(422, "FEE_TERM_PAST")
            if body.fromDay <= row["last"]:
                refuse(409, "FEE_TERM_ORDER")
            await add_term(connection, contract, body.fromDay, body.tier, person.name)
        return await run(request, response, action)

    @router.put("/contracts/{contract}/terms/{day}/payment")
    async def licence_paid(contract: UUID, day: date, request: Request, response: Response, body: PaymentBody):
        values = paid(body)

        async def action(connection, person):
            if await connection.fetchval("UPDATE public.fee_term SET paid_on=$3,receipt=$4,invoice_no=$5,changed_at=now(),changed_by=$6 WHERE contract_id=$1 AND from_day=$2 AND due_fen>0 RETURNING 1",
                                         contract, day, *values, person.name) is None:
                refuse(404, "FEE_CONTRACT_UNKNOWN")
        return await run(request, response, action)

    @router.put("/bills/{key}/payment")
    async def bill_paid(key: UUID, request: Request, response: Response, body: PaymentBody):
        values = paid(body)

        async def action(connection, person):
            if await connection.fetchval("UPDATE public.fee_bill SET state=CASE WHEN $2::date IS NULL THEN 'DUE' ELSE 'PAID' END,paid_on=$2,receipt=$3,invoice_no=$4,changed_by=$5 "
                                         "WHERE bill_id=$1 AND state<>'CARRIED' RETURNING 1", key, *values, person.name) is None:
                refuse(404, "FEE_BILL_UNKNOWN")
        return await run(request, response, action)

    @router.get("/contracts/{contract}/entries/{month}")
    async def entries(contract: UUID, month: Annotated[str, Field(pattern=r"^\d{4}-\d{2}$")], request: Request, response: Response):
        person_of(request)
        response.headers["Cache-Control"] = "no-store"
        if not issuing:
            refuse(404, "SETTLEMENT_OFF")

        async def action(connection):
            return {"entries": await entries_of(connection, contract, month)}
        return await with_connection(url, action)

    @router.post("/sample")
    async def sample(request: Request, response: Response):
        async def action(connection, person):
            await put_sample(connection, person.name)
        return await run(request, response, action)

    @router.delete("/sample")
    async def no_sample(request: Request, response: Response):
        return await run(request, response, lambda connection, person: connection.execute("SELECT public.fee_sample_remove()"))

    async def put_sample(connection, person: str) -> None:
        """An invented company with two sites, three closed months, a refund and a change to the next tier."""
        await connection.execute("SELECT public.fee_sample_remove()")
        rule = await latest_rule(connection)
        tiers = [Tier(**row) for row in (json.loads(rule["tiers"]) if isinstance(rule["tiers"], str) else rule["tiers"])]
        if not tiers:
            refuse(409, "FEE_NO_TIERS")
        first = today().replace(day=1)
        months = [first]
        for _ in range(3):
            months.insert(0, (months[0] - timedelta(days=1)).replace(day=1))
        party, key, sites = uuid4(), uuid4(), (uuid4(), uuid4())
        await connection.execute("INSERT INTO public.fee_party(party_id,name,sample) VALUES($1,'示例客户（虚构）',true)", party)
        await connection.execute("INSERT INTO public.fee_contract(contract_id,party_id,starts_on,note) VALUES($1,$2,$3,'用来试用，订单都是虚构的')", key, party, months[0])
        for number, name in enumerate(("示例一号站", "示例二号站")):
            await connection.execute("INSERT INTO public.fee_contract_site(site_id,contract_id,name,last_report_at) VALUES($1,$2,$3,now())", sites[number], key, name)
        await hold(connection, key)
        await add_term(connection, key, months[0], tiers[0], person)
        if len(tiers) > 1:
            await add_term(connection, key, months[2], tiers[1], person)
        contract = await connection.fetchrow("SELECT * FROM public.fee_contract WHERE contract_id=$1", key)
        at = lambda month, day, hour: datetime(month.year, month.month, day, hour, tzinfo=BEIJING)
        orders = [(n % 3 == 2, OrderRow(ref=f"DEMO-{m + 1}-{n + 1:02d}", amountFen=price, paidAt=at(month, 1 + n % 28, 9 + n % 9)))
                  for m, month in enumerate(months[:3]) for n, price in enumerate([99900, 29900, 9900, 299900, 1000][m:] * (4 + 4 * m))]
        orders[3][1].refunds.append(RefundRow(ref="DEMO-R1", amountFen=orders[3][1].amountFen, at=at(months[1], 6, 10)))
        for second in (False, True):
            await book(connection, contract, sites[second], [order for where, order in orders if where is second])
        await close_months(connection, key, month_of(months[2]), rule)

    return router
