"""电费结算和分配 of one project.

The electricity user pays the owner of the project straight into the owner's account. This only writes down: what was agreed, the bill of
a month, what was received for it, and what each 出资方 gets of it. No payment, order or fee of the platform is touched, and nothing in here is logged.
Whoever answers for the project writes (its owner, who manages its team); the rest of the team reads; a linked 出资方 sees its own lines and the bills."""
from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
import json
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Request, Response
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

from ..account_access.routes import signed_in
from ..build_records.routes import PROJECTS, refuse, retired_in, role_in, with_connection
from ..power_ledger.repository import VALID
from ..projects.routes import is_late
from ..settlement.rules import last_day, month_of, next_month, today
from ..teams.routes import digest, new_code
from . import rules

SHARES = "/api/v2/account/project-shares"
CODE_DAYS = 7
MOST_PARTIES, MOST_VERSIONS, MOST_LINES = 50, 200, 200
MOST_FEN = 10_000_000_000_00
MONTH = r"^20[0-9]{2}-(0[1-9]|1[0-2])$"
Month = Annotated[str, StringConstraints(pattern=MONTH)]
Tier = Literal["SHARP", "PEAK", "FLAT", "VALLEY", "DEEP_VALLEY", "ALL"]
Price = Annotated[Decimal, Field(ge=0, le=1000, max_digits=12, decimal_places=8)]
Bps = Annotated[int, Field(ge=1, le=10000)]
Fen = Annotated[int, Field(ge=1, le=MOST_FEN)]
Kwh = Annotated[Decimal, Field(ge=0, le=Decimal("99999999999"), max_digits=14, decimal_places=3)]
Note = Annotated[str, Field(max_length=200)]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class Account(Strict):
    bank: Annotated[str, Field(max_length=80)] = ""
    name: Annotated[str, Field(max_length=80)] = ""
    number: Annotated[str, Field(max_length=60)] = ""


class PriceKey(Strict):
    """Which of the published prices the user pays the grid."""
    userCategory: Annotated[str, Field(max_length=120)] | None = None
    userType: Annotated[str, Field(max_length=120)] | None = None
    voltageLevel: Annotated[str, Field(max_length=120)] | None = None
    billingMode: Annotated[str, Field(max_length=120)] | None = None
    priceComponent: Annotated[str, Field(max_length=120)] | None = None
    taxIncluded: bool | None = None


class AgreementBody(Strict):
    fromDay: date
    userName: Annotated[str, Field(min_length=1, max_length=80)]
    userContact: Annotated[str, Field(max_length=80)] = ""
    mode: Literal["DISCOUNT", "FIXED", "SAVING"]
    discounts: dict[Tier, Bps] = {}
    fixedPrice: Annotated[Price, Field(gt=0)] | None = None
    savingBps: Bps | None = None
    priceKey: PriceKey | None = None
    surplusPrice: Price | None = None
    billDay: Annotated[int, Field(ge=1, le=28)] = 5
    payDays: Annotated[int, Field(ge=0, le=180)] = 15
    account: Account = Account()

    @model_validator(mode="after")
    def one_way(self):
        if (self.mode == "DISCOUNT") != bool(self.discounts) or (self.mode == "FIXED") != (self.fixedPrice is not None) or (self.mode == "SAVING") != (self.savingBps is not None):
            raise ValueError("BUILD_SALE_MODE")
        if "ALL" in self.discounts and len(self.discounts) > 1:
            raise ValueError("BUILD_SALE_MODE")
        return self


class NewBill(Strict):
    month: Month


class BillBody(Strict):
    """What was typed by hand; whatever is left out comes from the ledger and from the published prices."""
    kwh: dict[Tier, Kwh] | None = None
    surplusKwh: Kwh | None = None
    prices: dict[Tier, Price] = {}

    @model_validator(mode="after")
    def total_or_periods(self):
        if self.kwh is not None and (not self.kwh or "ALL" in self.kwh and len(self.kwh) > 1):
            raise ValueError("BUILD_SALE_KWH")
        return self


class StateBody(Strict):
    state: Literal["ISSUED", "CONFIRMED", "DISPUTED", "VOID"]
    note: Annotated[str, Field(max_length=300)] = ""


class InvoiceBody(Strict):
    invoiced: bool
    note: Note = ""


class MoneyBody(Strict):
    amountFen: Fen
    day: date
    note: Note = ""


class BackBody(Strict):
    note: Note = ""


class PartyOf(Strict):
    id: UUID | None = None   # None: a new one.
    name: Annotated[str, Field(min_length=1, max_length=60)]
    bps: Bps


class DeductionOf(Strict):
    name: Annotated[str, Field(min_length=1, max_length=30)]
    fen: Fen | None = None
    bps: Bps | None = None

    @model_validator(mode="after")
    def one_way(self):
        if (self.fen is None) == (self.bps is None):
            raise ValueError("BUILD_SALE_DEDUCTION")
        return self


class ShareBody(Strict):
    fromDay: date
    parties: Annotated[list[PartyOf], Field(min_length=1, max_length=20)]
    deductions: Annotated[list[DeductionOf], Field(max_length=10)] = []

    @model_validator(mode="after")
    def whole(self):
        known = [party.id for party in self.parties if party.id]
        if sum(party.bps for party in self.parties) != 10000 or len(set(known)) != len(known):
            raise ValueError("BUILD_SALE_SHARES")
        if len({row.name for row in self.deductions}) != len(self.deductions) or sum(row.bps or 0 for row in self.deductions) > 10000:
            raise ValueError("BUILD_SALE_DEDUCTION")
        return self


class CodeBody(Strict):
    code: Annotated[str, Field(min_length=8, max_length=20)]


def decoded(value):
    return json.loads(value) if isinstance(value, str) else value


def iso(value) -> str | None:
    return value.isoformat() if value else None


def text(value) -> str | None:
    """A price without the zeros that the database adds."""
    return None if value is None else format(Decimal(value).normalize(), "f")


def first_of(month: str) -> date:
    return date.fromisoformat(month + "-01")


def agreement_view(row) -> dict:
    return {"id": row["agreement_id"], "fromDay": iso(row["from_day"]), "userName": row["user_name"], "userContact": row["user_contact"], "mode": row["mode"], "discounts": decoded(row["discounts"]),
            "fixedPrice": text(row["fixed_price"]), "savingBps": row["saving_bps"], "priceKey": decoded(row["price_key"]), "surplusPrice": text(row["surplus_price"]), "billDay": row["bill_day"],
            "payDays": row["pay_days"], "account": decoded(row["account"])}


def shown(terms: dict, whose: str, owner: UUID, answers: bool) -> dict:
    """The terms as somebody of the project sees them. The account of an owner before is for nobody of the new side;
    the one of now is for who answers for the project (and, on a bill that is out, for the whole team: the payer has it too)."""
    hidden = "OWNER_BEFORE" if whose != str(owner) else None if answers else "MEMBER"
    return {**terms, "account": None, "accountHidden": hidden} if hidden else terms


async def owner_of(connection, project: UUID) -> UUID:
    return await connection.fetchval("SELECT owner_user_id FROM public.platform_project WHERE project_id=$1", project)


def bill_view(row, day: date) -> dict:
    received, total = row["received"], row["total_fen"]
    open_ = max(0, total - received) if total is not None and row["state"] in ("ISSUED", "CONFIRMED", "DISPUTED") else 0
    return {"id": str(row["bill_id"]), "month": month_of(row["month"]), "state": row["state"], "totalFen": total, "receivedFen": received, "openFen": open_, "issuedOn": iso(row["issued_on"]), "dueOn": iso(row["due_on"]),
            "overdue": bool(open_ and row["due_on"] < day), "invoicedOn": iso(row["invoiced_on"]), "invoiceNote": row["invoice_note"], "byHand": decoded(row["body"]).get("byHand", False)}


BILLS = "SELECT b.*,coalesce((SELECT sum(r.amount_fen) FROM public.sale_receipt r WHERE r.bill_id=b.bill_id),0)::bigint AS received FROM public.sale_bill b "


async def agreements_of(connection, project: UUID) -> list[dict]:
    rows = await connection.fetch("SELECT * FROM public.sale_agreement WHERE project_id=$1 ORDER BY from_day,agreement_id", project)
    return [{"from_day": row["from_day"], "id": row["agreement_id"], "row": row} for row in rows]


async def shares_of(connection, project: UUID) -> list[dict]:
    rows = await connection.fetch("SELECT * FROM public.sale_share WHERE project_id=$1 ORDER BY from_day,share_id", project)
    return [{"from_day": row["from_day"], "id": row["share_id"], "parties": decoded(row["parties"]), "deductions": decoded(row["deductions"])} for row in rows]


async def overview(connection, user: UUID, project: UUID) -> dict:
    answers, retired, day = await role_in(connection, user, project) == "ANSWERS", await retired_in(connection, project), today()
    versions, shares = await agreements_of(connection, project), await shares_of(connection, project)
    bills = [bill_view(row, day) for row in await connection.fetch(BILLS + "WHERE b.project_id=$1 ORDER BY b.month DESC,b.created_at DESC,b.bill_id", project)]
    waiting = []
    if versions:   # Finished months without a bill, from their bill day on; the last two years are enough to look at.
        last = month_of(day.replace(day=1) - timedelta(days=1))
        made = {row["month"] for row in bills if row["state"] != "VOID"}
        start = max(month_of(versions[0]["from_day"]), f"{day.year - 2:04d}-{day.month:02d}")
        waiting = [month for month in rules.months_between(start, last) if month not in made
                   and day >= first_of(next_month(month)).replace(day=rules.agreement_for(versions, month)["row"]["bill_day"])]
    parties = await connection.fetch(
        "SELECT p.*,coalesce((SELECT sum(d.amount_fen) FROM public.sale_due d WHERE d.party_id=p.party_id),0)::bigint AS due,"
        "coalesce((SELECT sum(o.amount_fen) FROM public.sale_payout o WHERE o.party_id=p.party_id),0)::bigint AS paid FROM public.sale_party p WHERE p.project_id=$1 ORDER BY p.created_at,p.party_id", project)
    payouts = await connection.fetch("SELECT o.*,EXISTS(SELECT 1 FROM public.sale_payout x WHERE x.reverses=o.payout_id) AS taken_back FROM public.sale_payout o JOIN public.sale_party p USING(party_id) "
                                     "WHERE p.project_id=$1 ORDER BY o.created_at DESC,o.payout_id LIMIT 500", project)
    split = await connection.fetch("SELECT b.month,d.party_id,d.deduction,sum(d.amount_fen)::bigint AS fen FROM public.sale_due d JOIN public.sale_receipt r USING(receipt_id) JOIN public.sale_bill b USING(bill_id) "
                                   "WHERE b.project_id=$1 GROUP BY 1,2,3 HAVING sum(d.amount_fen)<>0 ORDER BY 1 DESC,min(d.line)", project)
    whole = await connection.fetchval("SELECT coalesce(sum(r.amount_fen),0)::bigint FROM public.sale_receipt r JOIN public.sale_bill b USING(bill_id) WHERE b.project_id=$1", project)
    owner = await owner_of(connection, project)
    current = rules.version_on(versions, day) or (versions[-1] if versions else None)
    years: dict[str, dict] = {}
    for row in bills:
        if row["state"] in ("ISSUED", "CONFIRMED", "DISPUTED"):
            year = years.setdefault(row["month"][:4], {"billedFen": 0, "receivedFen": 0})
            year["billedFen"] += row["totalFen"]
            year["receivedFen"] += row["receivedFen"]
    return {"canChange": answers and not retired, "retired": retired, "today": iso(day), "agreements": [shown(agreement_view(row["row"]), str(row["row"]["owner_user_id"]), owner, answers) for row in versions], "currentAgreement": current["id"] if current else None,
            # The project got another owner: the account on the bills must be looked at once.
            "accountOld": bool(current and current["row"]["owner_user_id"] != owner), "bills": bills, "waiting": waiting,
            "years": [{"year": year, **sums} for year, sums in sorted(years.items(), reverse=True)],
            "parties": [{"id": str(row["party_id"]), "name": row["name"], "linked": row["user_id"] is not None, "codeUntil": iso(row["code_until"]) if row["code_until"] and row["code_until"] > datetime.now(timezone.utc) else None,
                         "dueFen": row["due"], "paidFen": row["paid"]} for row in parties],
            "shares": [{"id": row["id"], "fromDay": iso(row["from_day"]), "parties": row["parties"], "deductions": row["deductions"]} for row in shares],
            "split": [{"month": month_of(row["month"]), "party": str(row["party_id"]) if row["party_id"] else None, "deduction": row["deduction"], "fen": row["fen"]} for row in split],
            "unsplitFen": whole - sum(row["fen"] for row in split),
            "payouts": [{"id": str(row["payout_id"]), "party": str(row["party_id"]), "fen": row["amount_fen"], "day": iso(row["day"]), "note": row["note"], "back": row["reverses"] is not None, "takenBack": row["taken_back"]} for row in payouts]}


def public_body(body: dict) -> dict:
    """A bill for somebody outside the project: without the contact of the user and without the account."""
    return {**{name: value for name, value in body.items() if name != "accountOwner"}, "agreement": {name: value for name, value in body["agreement"].items() if name not in ("userContact", "account")}}


async def bill_of(connection, project: UUID, bill: UUID, *, lock=False):
    row = await connection.fetchrow(BILLS + "WHERE b.project_id=$1 AND b.bill_id=$2" + (" FOR UPDATE OF b" if lock else ""), project, bill)
    if row is None:
        refuse(404, "BUILD_SALE_UNKNOWN")
    return row


async def bill_detail(connection, user: UUID, project: UUID, bill: UUID) -> dict:
    answers, owner = await role_in(connection, user, project) == "ANSWERS", await owner_of(connection, project)
    row = await bill_of(connection, project, bill)
    receipts = await connection.fetch("SELECT r.*,EXISTS(SELECT 1 FROM public.sale_receipt x WHERE x.reverses=r.receipt_id) AS taken_back FROM public.sale_receipt r WHERE r.bill_id=$1 ORDER BY r.created_at,r.receipt_id", bill)
    events = await connection.fetch("SELECT state,note,created_at FROM public.sale_bill_event WHERE bill_id=$1 ORDER BY event_id", bill)
    body = decoded(row["body"])
    body["agreement"] = shown(body["agreement"], body.pop("accountOwner"), owner, answers or row["issued_on"] is not None)
    head = await connection.fetchrow("SELECT name,project_code,place FROM public.platform_project WHERE project_id=$1", project)
    return {"bill": {**bill_view(row, today()), "projectName": head["name"], "projectCode": head["project_code"], "place": head["place"], "body": body,
                     "receipts": [{"id": str(one["receipt_id"]), "fen": one["amount_fen"], "day": iso(one["day"]), "note": one["note"], "back": one["reverses"] is not None, "takenBack": one["taken_back"]} for one in receipts],
                     "events": [{"state": one["state"], "note": one["note"], "at": iso(one["created_at"])} for one in events]}}


async def ledger_month(connection, project: UUID, month: str, begin: date, tiers) -> dict | None:
    zone = timezone(timedelta(hours=8))
    start, end = (datetime(day.year, day.month, day.day, tzinfo=zone) for day in (max(begin, first_of(month)), last_day(month) + timedelta(days=1)))
    rows = await connection.fetch(f"SELECT e.body FROM public.power_entry e WHERE e.project_id=$1 AND e.start_at>=$2 AND e.start_at<$3 AND {VALID}", project, start, end)
    return rules.month_energy([json.loads(row["body"]) for row in rows], tiers, int(start.timestamp()), int(end.timestamp()))


async def make_body(connection, project: UUID, month: str, versions: list[dict], published: dict, typed: BillBody) -> tuple[dict, int | None]:
    """The whole bill as it stands now. Everything it rests on is copied into it."""
    version = rules.agreement_for(versions, month)
    if version is None:
        refuse(409, "BUILD_SALE_NO_AGREEMENT")
    terms = agreement_view(version["row"])
    tiers = rules.day_tiers(published["periods"], int(month[5:])) if published["periods"] else None
    ledger = await ledger_month(connection, project, month, versions[0]["from_day"], tiers)
    source, used, surplus = None, None, None
    if typed.kwh is not None:
        used, source = {tier: int(value * 1000) for tier, value in typed.kwh.items()}, {"from": "HAND"}
    elif ledger and not ledger["unclear"]:
        used, source = ledger["used"], {"from": "LEDGER", **{name: ledger[name] for name in ("records", "lastSeq", "missingMinutes", "spreadWh")}}
    if typed.surplusKwh is not None:
        surplus, surplus_from = int(typed.surplusKwh * 1000), "HAND"
    else:
        surplus, surplus_from = (ledger["surplus"], "LEDGER") if ledger else (None, None)
    choice = next((row for row in published["choices"] if row["key"] == terms["priceKey"]), None) if terms["priceKey"] else None
    prices = {"hand": {tier: format(value, "f") for tier, value in typed.prices.items()}, "published": choice["rates"] if choice else {}}
    worked = rules.work_out(terms, used, surplus, prices)
    if worked["surplus"]:
        worked["surplus"]["from"] = surplus_from
    hand = bool(source and source["from"] == "HAND" or worked["surplus"] and surplus_from == "HAND" or any(line["priceFrom"] == "HAND" for line in worked["lines"]))
    body = {"month": month, "agreement": terms, "accountOwner": str(version["row"]["owner_user_id"]),   # Whose account it is; never sent out.
            "energy": source, "ledgerUnclear": bool(ledger and ledger["unclear"]), "periodsKnown": tiers is not None, "pricesPublished": choice is not None,
            "priceRelease": choice["release"] if choice else None, "byHand": hand, "typed": json.loads(typed.model_dump_json()), **worked}
    return body, worked["totalFen"]


async def book_dues(connection, project: UUID, receipt: UUID, amount: int, month: date, shares: list[dict]) -> None:
    """Divides a receipt by the shares of the end of its month. What was booked once stays."""
    version = rules.version_on(shares, last_day(month_of(month)))
    if version is None:
        return
    taken = {row["deduction"]: row["fen"] for row in await connection.fetch(
        "SELECT d.deduction,sum(d.amount_fen)::bigint AS fen FROM public.sale_due d JOIN public.sale_receipt r USING(receipt_id) JOIN public.sale_bill b USING(bill_id) "
        "WHERE b.project_id=$1 AND b.month=$2 AND d.deduction IS NOT NULL GROUP BY 1", project, month)}
    lines = rules.allot(amount, version["parties"], version["deductions"], taken)
    await connection.executemany("INSERT INTO public.sale_due(receipt_id,line,share_id,party_id,deduction,amount_fen) VALUES($1,$2,$3,$4,$5,$6)",
                                 [(receipt, index, version["id"], UUID(party) if party else None, name, fen) for index, (party, name, fen) in enumerate(lines)])


def create_power_sale_router(url: str, accounts, web=None, prices=None) -> APIRouter:
    """`prices.month(region, month)`: the published prices of a place (prices.py)."""
    router, owner = APIRouter(), signed_in(accounts, web)
    BASE = PROJECTS + "/{project}/sale"

    async def person(request: Request, response: Response) -> UUID:
        user = await owner(request)
        if user is None:
            refuse(401, "ACCOUNT_SIGN_IN_REQUIRED")
        response.headers["Cache-Control"] = "private, no-store"
        return user

    async def run(project: UUID, request: Request, response: Response, action=None, user: UUID | None = None):
        user = user or await person(request, response)

        async def work(connection):
            more = await action(connection, user) if action else None
            return {**await overview(connection, user, project), **(more or {})}
        return await with_connection(url, work)

    async def writing(connection, user: UUID, project: UUID):
        """Holds the project: bills, receipts and shares of one project are written one after another."""
        if await role_in(connection, user, project, lock=True) != "ANSWERS":
            refuse(403, "BUILD_SALE_NOT_ALLOWED")

    async def published(user: UUID, project: UUID, month: str) -> dict:
        """Read before the project is held, so that nobody waits for the catalogue."""
        async def region(connection):
            await role_in(connection, user, project)
            return await connection.fetchval("SELECT region_code FROM public.platform_project WHERE project_id=$1", project)
        place = await with_connection(url, region)
        return await prices.month(place, month) if prices else {"periods": None, "choices": []}

    @router.get(BASE)
    async def read(project: UUID, request: Request, response: Response):
        return await run(project, request, response)

    @router.get(BASE + "/prices/{month}")
    async def read_prices(project: UUID, month: Month, request: Request, response: Response):
        """Which published prices there are for the place of the project, to choose the one that the user pays."""
        user = await person(request, response)
        return {"month": month, "choices": [{"key": row["key"], "rates": row["rates"]} for row in (await published(user, project, month))["choices"]]}

    @router.post(BASE + "/agreements")
    async def agree(project: UUID, body: AgreementBody, request: Request, response: Response):
        async def action(connection, user):
            await writing(connection, user, project)
            if await connection.fetchval("SELECT count(*) FROM public.sale_agreement WHERE project_id=$1", project) >= MOST_VERSIONS:
                refuse(409, "BUILD_SALE_TOO_MANY")
            await connection.execute(
                "INSERT INTO public.sale_agreement(project_id,from_day,owner_user_id,user_name,user_contact,mode,discounts,fixed_price,saving_bps,price_key,surplus_price,bill_day,pay_days,account,created_by) "
                "SELECT $1,$2,p.owner_user_id,$3,$4,$5,$6::jsonb,$7,$8,$9::jsonb,$10,$11,$12,$13::jsonb,$14 FROM public.platform_project p WHERE p.project_id=$1",
                project, body.fromDay, body.userName, body.userContact, body.mode, json.dumps(body.discounts), body.fixedPrice, body.savingBps, body.priceKey.model_dump_json() if body.priceKey else None,
                body.surplusPrice, body.billDay, body.payDays, body.account.model_dump_json(), user)
            stages = [row["stage"] for row in await connection.fetch("SELECT stage FROM public.project_stage WHERE project_id=$1", project)]
            if "RUN" not in stages:   # Whoever sells electricity is running.
                await connection.execute("INSERT INTO public.project_stage(project_id,stage,opened_by,late) VALUES($1,'RUN',$2,$3)", project, user, is_late("RUN", stages))
        return await run(project, request, response, action)

    @router.post(BASE + "/bills")
    async def new_bill(project: UUID, body: NewBill, request: Request, response: Response):
        user = await person(request, response)
        if body.month >= month_of(today()):
            refuse(409, "BUILD_SALE_MONTH_OPEN")
        found = await published(user, project, body.month)

        async def action(connection, user):
            await writing(connection, user, project)
            if await connection.fetchval("SELECT 1 FROM public.sale_bill WHERE project_id=$1 AND month=$2 AND state<>'VOID'", project, first_of(body.month)):
                refuse(409, "BUILD_SALE_BILL_EXISTS")
            content, total = await make_body(connection, project, body.month, await agreements_of(connection, project), found, BillBody())
            bill = await connection.fetchval("INSERT INTO public.sale_bill(project_id,month,body,total_fen) VALUES($1,$2,$3::jsonb,$4) RETURNING bill_id", project, first_of(body.month), json.dumps(content, ensure_ascii=False), total)
            await connection.execute("INSERT INTO public.sale_bill_event(bill_id,state,created_by) VALUES($1,'DRAFT',$2)", bill, user)
            return await bill_detail(connection, user, project, bill)
        return await run(project, request, response, action, user)

    @router.get(BASE + "/bills/{bill}")
    async def read_bill(project: UUID, bill: UUID, request: Request, response: Response):
        user = await person(request, response)

        async def work(connection):
            return await bill_detail(connection, user, project, bill)
        return await with_connection(url, work)

    @router.put(BASE + "/bills/{bill}")
    async def save_bill(project: UUID, bill: UUID, body: BillBody, request: Request, response: Response):
        """Works a draft out anew from what was typed, the ledger and the prices of now."""
        user = await person(request, response)

        async def month(connection):
            await role_in(connection, user, project)
            return month_of((await bill_of(connection, project, bill))["month"])
        of = await with_connection(url, month)
        found = await published(user, project, of)

        async def action(connection, user):
            await writing(connection, user, project)
            if (await bill_of(connection, project, bill, lock=True))["state"] != "DRAFT":
                refuse(409, "BUILD_SALE_BILL_FIXED")
            content, total = await make_body(connection, project, of, await agreements_of(connection, project), found, body)
            await connection.execute("UPDATE public.sale_bill SET body=$2::jsonb,total_fen=$3 WHERE bill_id=$1", bill, json.dumps(content, ensure_ascii=False), total)
            return await bill_detail(connection, user, project, bill)
        return await run(project, request, response, action, user)

    @router.post(BASE + "/bills/{bill}/state")
    async def move(project: UUID, bill: UUID, body: StateBody, request: Request, response: Response):
        async def action(connection, user):
            await writing(connection, user, project)
            row = await bill_of(connection, project, bill, lock=True)
            ways = {"DRAFT": ("ISSUED", "VOID"), "ISSUED": ("CONFIRMED", "DISPUTED", "VOID"), "DISPUTED": ("CONFIRMED", "VOID"), "CONFIRMED": ("DISPUTED", "VOID"), "VOID": ()}
            if body.state not in ways[row["state"]]:
                refuse(409, "BUILD_SALE_STATE")
            if body.state == "DISPUTED" and not body.note:
                refuse(422, "BUILD_SALE_NOTE")
            if body.state == "VOID" and row["received"]:
                refuse(409, "BUILD_SALE_HAS_RECEIPTS")
            if body.state == "ISSUED":
                if row["total_fen"] is None:
                    refuse(409, "BUILD_SALE_INCOMPLETE")
                content = decoded(row["body"])
                versions = await agreements_of(connection, project)
                version = next((one["row"] for one in versions if one["id"] == content["agreement"]["id"]), None)
                owner = await owner_of(connection, project)
                if version is None or version["owner_user_id"] != owner:
                    # Money must not go to the account of who gave the project away: the account of the newest agreement of the new owner counts.
                    fresh = [one["row"] for one in versions if one["row"]["owner_user_id"] == owner]
                    if not fresh:
                        refuse(409, "BUILD_SALE_ACCOUNT_OLD")
                    content["agreement"]["account"] = decoded(max(fresh, key=lambda one: one["agreement_id"])["account"])
                    content["accountOwner"] = str(owner)
                day = today()
                await connection.execute("UPDATE public.sale_bill SET state='ISSUED',body=$2::jsonb,issued_on=$3,due_on=$4 WHERE bill_id=$1", bill, json.dumps(content, ensure_ascii=False), day,
                                         day + timedelta(days=content["agreement"]["payDays"]))
            else:
                await connection.execute("UPDATE public.sale_bill SET state=$2 WHERE bill_id=$1", bill, body.state)
            await connection.execute("INSERT INTO public.sale_bill_event(bill_id,state,note,created_by) VALUES($1,$2,$3,$4)", bill, body.state, body.note, user)
            return await bill_detail(connection, user, project, bill)
        return await run(project, request, response, action)

    @router.put(BASE + "/bills/{bill}/invoice")
    async def invoice(project: UUID, bill: UUID, body: InvoiceBody, request: Request, response: Response):
        async def action(connection, user):
            await writing(connection, user, project)
            if (await bill_of(connection, project, bill, lock=True))["state"] in ("DRAFT", "VOID"):
                refuse(409, "BUILD_SALE_STATE")
            await connection.execute("UPDATE public.sale_bill SET invoiced_on=CASE WHEN $2 THEN coalesce(invoiced_on,$3) END,invoice_note=$4 WHERE bill_id=$1", bill, body.invoiced, today(), body.note if body.invoiced else "")
            return await bill_detail(connection, user, project, bill)
        return await run(project, request, response, action)

    @router.post(BASE + "/bills/{bill}/receipts")
    async def receive(project: UUID, bill: UUID, body: MoneyBody, request: Request, response: Response):
        async def action(connection, user):
            await writing(connection, user, project)
            row = await bill_of(connection, project, bill, lock=True)
            if row["state"] in ("DRAFT", "VOID"):
                refuse(409, "BUILD_SALE_STATE")
            if body.day > today():
                refuse(422, "BUILD_SALE_DAY")
            if row["received"] + body.amountFen > row["total_fen"]:
                refuse(409, "BUILD_SALE_TOO_MUCH")
            if await connection.fetchval("SELECT count(*) FROM public.sale_receipt WHERE bill_id=$1", bill) >= MOST_LINES:
                refuse(409, "BUILD_SALE_TOO_MANY")
            receipt = await connection.fetchval("INSERT INTO public.sale_receipt(bill_id,amount_fen,day,note,created_by) VALUES($1,$2,$3,$4,$5) RETURNING receipt_id", bill, body.amountFen, body.day, body.note, user)
            await book_dues(connection, project, receipt, body.amountFen, row["month"], await shares_of(connection, project))
            return await bill_detail(connection, user, project, bill)
        return await run(project, request, response, action)

    @router.post(BASE + "/bills/{bill}/receipts/{receipt}/back")
    async def take_back(project: UUID, bill: UUID, receipt: UUID, body: BackBody, request: Request, response: Response):
        """A wrong receipt stays and gets a line against it, and so does every part that it brought."""
        async def action(connection, user):
            await writing(connection, user, project)
            await bill_of(connection, project, bill, lock=True)
            row = await connection.fetchrow("SELECT * FROM public.sale_receipt r WHERE r.bill_id=$1 AND r.receipt_id=$2 AND r.reverses IS NULL AND NOT EXISTS(SELECT 1 FROM public.sale_receipt x WHERE x.reverses=r.receipt_id)", bill, receipt)
            if row is None:
                refuse(404, "BUILD_SALE_UNKNOWN")
            back = await connection.fetchval("INSERT INTO public.sale_receipt(bill_id,amount_fen,day,note,reverses,created_by) VALUES($1,$2,$3,$4,$5,$6) RETURNING receipt_id", bill, -row["amount_fen"], today(), body.note, receipt, user)
            await connection.execute("INSERT INTO public.sale_due(receipt_id,line,share_id,party_id,deduction,amount_fen) SELECT $1,line,share_id,party_id,deduction,-amount_fen FROM public.sale_due WHERE receipt_id=$2", back, receipt)
            return await bill_detail(connection, user, project, bill)
        return await run(project, request, response, action)

    @router.post(BASE + "/shares")
    async def share(project: UUID, body: ShareBody, request: Request, response: Response):
        async def action(connection, user):
            await writing(connection, user, project)
            known = {row["party_id"] for row in await connection.fetch("SELECT party_id FROM public.sale_party WHERE project_id=$1", project)}
            if any(party.id and party.id not in known for party in body.parties):
                refuse(404, "BUILD_SALE_UNKNOWN")
            if len(known) + sum(party.id is None for party in body.parties) > MOST_PARTIES or await connection.fetchval("SELECT count(*) FROM public.sale_share WHERE project_id=$1", project) >= MOST_VERSIONS:
                refuse(409, "BUILD_SALE_TOO_MANY")
            rows = []
            for party in body.parties:
                key = party.id
                if key is None:
                    key = await connection.fetchval("INSERT INTO public.sale_party(project_id,name) VALUES($1,$2) RETURNING party_id", project, party.name)
                else:
                    await connection.execute("UPDATE public.sale_party SET name=$2 WHERE party_id=$1", key, party.name)
                rows.append({"party": str(key), "bps": party.bps})
            await connection.execute("INSERT INTO public.sale_share(project_id,from_day,parties,deductions,created_by) VALUES($1,$2,$3::jsonb,$4::jsonb,$5)", project, body.fromDay, json.dumps(rows),
                                     json.dumps([row.model_dump(exclude_none=True) for row in body.deductions], ensure_ascii=False), user)
            # What was received before anybody had written down the shares is divided now.
            shares = await shares_of(connection, project)
            for row in await connection.fetch("SELECT r.receipt_id,r.amount_fen,b.month FROM public.sale_receipt r JOIN public.sale_bill b USING(bill_id) WHERE b.project_id=$1 AND r.reverses IS NULL "
                                              "AND NOT EXISTS(SELECT 1 FROM public.sale_receipt x WHERE x.reverses=r.receipt_id) AND NOT EXISTS(SELECT 1 FROM public.sale_due d WHERE d.receipt_id=r.receipt_id) "
                                              "ORDER BY r.created_at,r.receipt_id", project):
                await book_dues(connection, project, row["receipt_id"], row["amount_fen"], row["month"], shares)
        return await run(project, request, response, action)

    async def party_of(connection, project: UUID, party: UUID):
        row = await connection.fetchrow("SELECT * FROM public.sale_party WHERE project_id=$1 AND party_id=$2", project, party)
        if row is None:
            refuse(404, "BUILD_SALE_UNKNOWN")
        return row

    @router.post(BASE + "/parties/{party}/code")
    async def invite(project: UUID, party: UUID, request: Request, response: Response):
        """A code with which a 出资方 links its own account. Shown this once; a new one ends the one before."""
        async def action(connection, user):
            await writing(connection, user, project)
            if (await party_of(connection, project, party))["user_id"]:
                refuse(409, "BUILD_SALE_LINKED")
            code = new_code()
            await connection.execute("UPDATE public.sale_party SET code_sha256=$2,code_until=$3 WHERE party_id=$1", party, digest(code), datetime.now(timezone.utc) + timedelta(days=CODE_DAYS))
            return {"invite": {"party": str(party), "code": code}}
        return await run(project, request, response, action)

    @router.delete(BASE + "/parties/{party}/link")
    async def unlink(project: UUID, party: UUID, request: Request, response: Response):
        """Ends the link or the open code. What was due and paid stays."""
        async def action(connection, user):
            await writing(connection, user, project)
            await party_of(connection, project, party)
            await connection.execute("UPDATE public.sale_party SET user_id=NULL,code_sha256=NULL,code_until=NULL WHERE party_id=$1", party)
        return await run(project, request, response, action)

    @router.post(BASE + "/parties/{party}/payouts")
    async def pay_out(project: UUID, party: UUID, body: MoneyBody, request: Request, response: Response):
        async def action(connection, user):
            await writing(connection, user, project)
            await party_of(connection, project, party)
            if body.day > today():
                refuse(422, "BUILD_SALE_DAY")
            left = await connection.fetchval("SELECT (coalesce((SELECT sum(amount_fen) FROM public.sale_due WHERE party_id=$1),0)-coalesce((SELECT sum(amount_fen) FROM public.sale_payout WHERE party_id=$1),0))::bigint", party)
            if body.amountFen > left:
                refuse(409, "BUILD_SALE_TOO_MUCH")
            await connection.execute("INSERT INTO public.sale_payout(party_id,amount_fen,day,note,created_by) VALUES($1,$2,$3,$4,$5)", party, body.amountFen, body.day, body.note, user)
        return await run(project, request, response, action)

    @router.post(BASE + "/parties/{party}/payouts/{payout}/back")
    async def payout_back(project: UUID, party: UUID, payout: UUID, body: BackBody, request: Request, response: Response):
        async def action(connection, user):
            await writing(connection, user, project)
            await party_of(connection, project, party)
            fen = await connection.fetchval("SELECT amount_fen FROM public.sale_payout o WHERE o.party_id=$1 AND o.payout_id=$2 AND o.reverses IS NULL AND NOT EXISTS(SELECT 1 FROM public.sale_payout x WHERE x.reverses=o.payout_id)", party, payout)
            if fen is None:
                refuse(404, "BUILD_SALE_UNKNOWN")
            await connection.execute("INSERT INTO public.sale_payout(party_id,amount_fen,day,note,reverses,created_by) VALUES($1,$2,$3,$4,$5,$6)", party, -fen, today(), body.note, payout, user)
        return await run(project, request, response, action)

    # The other side: what an account sees as 出资方 of projects that are not its own.

    async def shared(connection, user: UUID) -> dict:
        rows = await connection.fetch("SELECT s.party_id,s.name AS party,p.project_id,p.name,p.project_code FROM public.sale_party s JOIN public.platform_project p USING(project_id) WHERE s.user_id=$1 ORDER BY p.name,p.project_id LIMIT 500", user)
        answer = []
        for row in rows:
            share = rules.version_on(await shares_of(connection, row["project_id"]), today())
            dues = await connection.fetch("SELECT b.month,sum(d.amount_fen)::bigint AS fen FROM public.sale_due d JOIN public.sale_receipt r USING(receipt_id) JOIN public.sale_bill b USING(bill_id) WHERE d.party_id=$1 "
                                          "GROUP BY 1 HAVING sum(d.amount_fen)<>0 ORDER BY 1 DESC", row["party_id"])
            paid = await connection.fetch("SELECT amount_fen,day,note FROM public.sale_payout WHERE party_id=$1 ORDER BY created_at DESC,payout_id", row["party_id"])
            bills = await connection.fetch(BILLS + "WHERE b.project_id=$1 AND b.state IN ('ISSUED','CONFIRMED','DISPUTED') ORDER BY b.month DESC", row["project_id"])
            answer.append({"project": str(row["project_id"]), "name": row["name"], "code": row["project_code"], "party": row["party"],
                           "bps": next((one["bps"] for one in share["parties"] if one["party"] == str(row["party_id"])), None) if share else None,
                           "dueFen": sum(one["fen"] for one in dues), "paidFen": sum(one["amount_fen"] for one in paid),
                           "dues": [{"month": month_of(one["month"]), "fen": one["fen"]} for one in dues], "payouts": [{"fen": one["amount_fen"], "day": iso(one["day"]), "note": one["note"]} for one in paid],
                           "bills": [{"id": str(one["bill_id"]), "month": month_of(one["month"]), "state": one["state"], "totalFen": one["total_fen"], "body": public_body(decoded(one["body"]))} for one in bills]})
        return {"shares": answer}

    async def invited(connection, user: UUID, code: str):
        row = await connection.fetchrow("SELECT s.*,p.name AS project,p.owner_user_id FROM public.sale_party s JOIN public.platform_project p USING(project_id) WHERE s.code_sha256=$1 AND s.code_until>now() AND s.user_id IS NULL "
                                        "AND p.retired_on IS NULL FOR UPDATE OF s", digest(code))
        if row is None:
            refuse(404, "BUILD_SALE_CODE_UNKNOWN")
        if row["owner_user_id"] == user or await connection.fetchval("SELECT 1 FROM public.sale_party WHERE project_id=$1 AND user_id=$2", row["project_id"], user):
            refuse(409, "BUILD_SALE_LINKED")
        return row

    @router.get(SHARES)
    async def my_shares(request: Request, response: Response):
        user = await person(request, response)
        return await with_connection(url, lambda connection: shared(connection, user))

    @router.post(SHARES + "/look")
    async def look(body: CodeBody, request: Request, response: Response):
        user = await person(request, response)

        async def work(connection):
            row = await invited(connection, user, body.code)
            return {"found": {"project": row["project"], "party": row["name"]}}
        return await with_connection(url, work)

    @router.post(SHARES + "/accept")
    async def accept(body: CodeBody, request: Request, response: Response):
        user = await person(request, response)

        async def work(connection):
            row = await invited(connection, user, body.code)
            await connection.execute("UPDATE public.sale_party SET user_id=$2,code_sha256=NULL,code_until=NULL WHERE party_id=$1", row["party_id"], user)
            return await shared(connection, user)
        return await with_connection(url, work)

    return router
