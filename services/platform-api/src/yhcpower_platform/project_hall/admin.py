"""项目大厅 in the admin: the rules, verifying a project, signing and finishing a deal, and what our finance reads from the bank statement.

listings: user operations. money: finance. rule and samples: the owner (admin_staff/policy.py)."""
from __future__ import annotations

from datetime import date, timedelta
import json
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Request, Response
from pydantic import BaseModel, ConfigDict, Field

from ..admin_staff.routes import person_of
from ..build_records.routes import refuse, with_connection
from ..settlement.rules import today
from . import flow, rules, samples
from .demo import ADMIN
from .routes import ChooseBody, Fen, WorkBody, pick, send_file, work_on

Text80 = Annotated[str, Field(max_length=80)]
Bps = Annotated[int, Field(ge=0, le=10000)]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class Role(Strict):
    key: Annotated[str, Field(pattern=r"^[A-Z][A-Z_]{1,20}$")]
    name: Annotated[str, Field(min_length=1, max_length=20)]
    bps: Bps | None = None


class Bands(Strict):
    upToFen: Annotated[list[Annotated[int, Field(ge=1, le=100_000_000_000)] | None], Field(min_length=2, max_length=2)] = [None, None]
    bps: Annotated[list[Bps | None], Field(min_length=3, max_length=3)] = [None, None, None]


class Account(Strict):
    bank: Text80 = ""
    name: Text80 = ""
    number: Text80 = ""


class RuleBody(Strict):
    roles: Annotated[list[Role], Field(min_length=1, max_length=20)]
    fallback: Annotated[str, Field(max_length=21)] = rules.US
    bands: Bands = Bands()
    payDays: Annotated[int, Field(ge=1, le=90)] | None = 15
    account: Account = Account()


class CheckBody(Strict):
    ok: bool
    note: Annotated[str, Field(max_length=300)] = ""


class DayBody(Strict):
    day: date


class NoteBody(Strict):
    note: Annotated[str, Field(min_length=1, max_length=200)]


class HolderBody(Strict):
    role: Annotated[str, Field(pattern=r"^[A-Z][A-Z_]{1,20}$")]
    userId: UUID


class MoneyBody(Strict):
    amountFen: Fen
    day: date
    bankRef: Annotated[str, Field(min_length=1, max_length=80)]   # As on the bank statement: the same line is not entered twice.
    note: Annotated[str, Field(max_length=200)] = ""


class DepositBody(MoneyBody):
    accessId: UUID


class PayoutBody(MoneyBody):
    holderId: UUID | None = None   # None: our own share as 运营机构.


EMPTY = RuleBody(roles=[Role(key=key, name=name) for key, name in rules.ROLES]).model_dump()


def create_hall_admin_router(url: str) -> APIRouter:
    router = APIRouter(prefix=ADMIN)

    async def run(request: Request, response: Response, action):
        person = person_of(request)
        response.headers["Cache-Control"] = "no-store"
        return await with_connection(url, lambda connection: action(connection, person.name))

    # ── 大厅规则 ──
    async def rule(connection, _=None) -> dict:
        number, content = await flow.published(connection)
        draft = await connection.fetchrow("SELECT * FROM public.hall_rule WHERE region_code IS NULL AND published_at IS NULL")
        last = await connection.fetchrow("SELECT changed_by,published_at FROM public.hall_rule WHERE rule_id=$1", number) if number else None
        shown = flow.decoded(draft["content"]) if draft else content or EMPTY
        return {"published": content, "publishedAt": flow.iso(last["published_at"]) if last else None, "publishedBy": last["changed_by"] if last else "", "draft": flow.decoded(draft["content"]) if draft else None,
                "empty": EMPTY, "missing": rules.problems(shown), "samples": await connection.fetchval("SELECT count(*) FROM public.hall_listing WHERE project_id IS NULL")}

    @router.get("/rule")
    async def read_rule(request: Request, response: Response):
        return await run(request, response, rule)

    @router.put("/rule")
    async def save_rule(body: RuleBody, request: Request, response: Response):
        async def action(connection, by):
            await connection.execute("INSERT INTO public.hall_rule(content,changed_by) VALUES($1::jsonb,$2) ON CONFLICT(coalesce(region_code,'')) WHERE published_at IS NULL "
                                     "DO UPDATE SET content=excluded.content,changed_by=excluded.changed_by,changed_at=now()", json.dumps(body.model_dump(), ensure_ascii=False), by)
            return await rule(connection)
        return await run(request, response, action)

    @router.post("/rule/publish")
    async def publish_rule(request: Request, response: Response):
        """From now on for every deal that is signed. A signed one keeps the rule of its day."""
        async def action(connection, by):
            draft = await connection.fetchrow("SELECT * FROM public.hall_rule WHERE region_code IS NULL AND published_at IS NULL FOR UPDATE")
            if draft is None:
                refuse(409, "PROJECT_HALL_NO_DRAFT")
            if rules.problems(flow.decoded(draft["content"])):
                refuse(409, "PROJECT_HALL_RULE_OPEN")
            await connection.execute("UPDATE public.hall_rule SET published_at=now(),changed_by=$2,changed_at=now() WHERE rule_id=$1", draft["rule_id"], by)
            return await rule(connection)
        return await run(request, response, action)

    @router.post("/samples")
    async def make_samples(request: Request, response: Response):
        async def action(connection, by):
            await samples.make(connection, by)
            return await rule(connection)
        return await run(request, response, action)

    @router.delete("/samples")
    async def drop_samples(request: Request, response: Response):
        async def action(connection, _):
            await connection.execute("SELECT public.hall_sample_remove()")
            return await rule(connection)
        return await run(request, response, action)

    # ── 项目 ──
    async def full(connection, listing: UUID) -> dict:
        row = await flow.one(connection, listing, None)
        now = facts(row)
        before = flow.decoded(row["checked"]) if row["checked"] else None
        return await flow.detail(connection, row, None) | {"changedSinceCheck": before is not None and before != now, "checked": before}

    async def on(listing: UUID, request: Request, response: Response, states=(), action=None):
        async def work(connection, by):
            if action:
                await action(connection, await flow.one(connection, listing, None, *states, lock=True), by)
            return await full(connection, listing)
        return await run(request, response, work)

    @router.get("/listings")
    async def listings(request: Request, response: Response):
        async def action(connection, _):
            rows = await connection.fetch("SELECT * FROM (" + flow.ROWS + ") r WHERE state<>'DRAFT' ORDER BY state='CHECKING' DESC,updated_at DESC LIMIT 1000", None)
            names = await connection.fetch("SELECT user_id,display_name FROM public.project_hall_grant_names() WHERE public.hall_person(user_id) IS NOT NULL ORDER BY display_name")
            return {"listings": [flow.card(row, True) for row in rows], "people": [{"id": str(row["user_id"]), "name": row["display_name"]} for row in names], "ready": (await flow.published(connection))[0] is not None}
        return await run(request, response, action)

    @router.get("/listings/{listing}")
    async def read(listing: UUID, request: Request, response: Response):
        return await on(listing, request, response)

    @router.get("/listings/{listing}/files/{file}")
    async def read_file(listing: UUID, file: UUID, request: Request, response: Response):
        async def action(connection, _):
            return await connection.fetchrow("SELECT * FROM public.hall_file WHERE file_id=$1 AND listing_id=$2 AND void_at IS NULL", file, listing)
        return await send_file(await run(request, response, action))

    @router.post("/listings/{listing}/check")
    async def check(listing: UUID, body: CheckBody, request: Request, response: Response):
        """Our staff read the project and the released files. A listing that is sent back says why."""
        async def action(connection, row, by):
            if body.ok:
                if (await flow.published(connection))[0] is None:
                    refuse(409, "PROJECT_HALL_NO_RULE")
                await connection.execute("UPDATE public.hall_listing SET checked=$2::jsonb,answer='' WHERE listing_id=$1", listing, json.dumps(facts(row), ensure_ascii=False))
            else:
                if not body.note:
                    refuse(422, "PROJECT_HALL_NOTE_NEEDED")
                await connection.execute("UPDATE public.hall_listing SET answer=$2 WHERE listing_id=$1", listing, body.note)
            await flow.move(connection, listing, "LISTED" if body.ok else "DRAFT")
            await flow.event(connection, listing, "LISTED" if body.ok else "SENT_BACK", by, True, body.note)
        return await on(listing, request, response, ("CHECKING",), action)

    @router.post("/listings/{listing}/choose")
    async def choose(listing: UUID, body: ChooseBody, request: Request, response: Response):
        """Only for the invented listings, which have no owner who could do it."""
        async def action(connection, row, by):
            if row["project_id"] is not None:
                refuse(403, "PROJECT_HALL_NOT_ALLOWED")
            await pick(connection, listing, body.quoteId, by, True)
        return await on(listing, request, response, ("LISTED",) if body.quoteId else ("CHOSEN",), action)

    @router.post("/listings/{listing}/sign")
    async def sign(listing: UUID, body: DayBody, request: Request, response: Response):
        """The contract is signed: from here on the ratios of today's rule are fixed for this listing."""
        async def action(connection, row, by):
            number, content = await flow.published(connection)
            if number is None:
                refuse(409, "PROJECT_HALL_NO_RULE")
            if body.day > today():
                refuse(422, "PROJECT_HALL_DAY")
            await flow.holder_of(connection, row, content["fallback"])
            await connection.execute("UPDATE public.hall_listing SET rule_id=$2,signed_on=$3 WHERE listing_id=$1", listing, number, body.day)
            await flow.move(connection, listing, "SIGNED")
            await flow.event(connection, listing, "SIGNED", by, True)
        return await on(listing, request, response, ("CHOSEN",), action)

    @router.post("/listings/{listing}/complete")
    async def complete(listing: UUID, request: Request, response: Response):
        """The confirmed 并网验收 of 工程记录 is the ground; it is asked for and never entered here."""
        async def action(connection, row, by):
            if row["grid_on"] is None:
                refuse(409, "PROJECT_HALL_NO_GRID")
            await flow.move(connection, listing, "COMPLETED")
            await flow.event(connection, listing, "COMPLETED", by, True)
        return await on(listing, request, response, ("SIGNED",), action)

    @router.post("/listings/{listing}/end")
    async def end(listing: UUID, request: Request, response: Response):
        """Everything came in, every share was paid and no deposit is with us any more."""
        async def action(connection, row, by):
            total = {kind: await flow.total(connection, listing, kind) for kind in ("BROKERAGE_IN", "SHARE_DUE", "SHARE_PAID", "DEPOSIT_IN", "DEPOSIT_BACK")}
            if total["BROKERAGE_IN"] != row["brokerage_fen"] or total["SHARE_DUE"] != total["SHARE_PAID"] or total["DEPOSIT_IN"] + total["DEPOSIT_BACK"]:
                refuse(409, "PROJECT_HALL_NOT_SETTLED")
            await flow.move(connection, listing, "ENDED")
            await flow.event(connection, listing, "ENDED", by, True)
        return await on(listing, request, response, ("COMPLETED",), action)

    @router.post("/listings/{listing}/withdraw")
    async def withdraw(listing: UUID, body: NoteBody, request: Request, response: Response):
        """Also after signing, as long as nothing of the 居间费 is with us."""
        async def action(connection, row, by):
            if await flow.total(connection, listing, "BROKERAGE_IN"):
                refuse(409, "PROJECT_HALL_MONEY_IN")
            await flow.move(connection, listing, "WITHDRAWN")
            await flow.event(connection, listing, "WITHDRAWN", by, True, body.note)
        return await on(listing, request, response, ("CHECKING", "LISTED", "CHOSEN", "SIGNED"), action)

    ROLE_STATES = ("CHECKING", "LISTED", "CHOSEN", "SIGNED", "COMPLETED")

    @router.post("/listings/{listing}/roles")
    async def give_role(listing: UUID, body: HolderBody, request: Request, response: Response):
        """Gives a role to an account that was let into the hall; in place of who held it before, with what is due and not paid."""
        async def action(connection, row, by):
            name = await connection.fetchval("SELECT public.hall_person($1)", body.userId)
            if name is None:
                refuse(404, "PROJECT_HALL_PERSON_UNKNOWN")
            old = next((item for item in await flow.holders(connection, listing) if item["role_key"] == body.role), None)
            if old is None:
                await flow.add_holder(connection, row, body.role, body.userId, name, False)
            else:
                if old["user_id"] == body.userId:
                    refuse(409, "PROJECT_HALL_ROLE_TAKEN")
                await flow.remove_holder(connection, row, old["holder_id"], by, True, (body.userId, name))
        return await on(listing, request, response, ROLE_STATES, action)

    @router.delete("/listings/{listing}/roles/{holder}")
    async def take_role(listing: UUID, holder: UUID, request: Request, response: Response):
        async def action(connection, row, by):
            if await connection.fetchval("SELECT role_key FROM public.hall_holder WHERE holder_id=$1", holder) == rules.US:
                refuse(422, "PROJECT_HALL_ROLE_UNKNOWN")
            await flow.remove_holder(connection, row, holder, by, True)
        return await on(listing, request, response, ROLE_STATES, action)

    @router.put("/listings/{listing}/roles/{holder}")
    async def role_step(listing: UUID, holder: UUID, body: WorkBody, request: Request, response: Response):
        """Our staff confirm the work of a role. For invented listings they also take the steps of the invented holder."""
        async def action(connection, row, by):
            if body.step != "CHECK" and row["project_id"] is not None:
                refuse(403, "PROJECT_HALL_NOT_ALLOWED")
            await work_on(connection, row, holder, body, None, by)
        return await on(listing, request, response, ROLE_STATES, action)

    @router.post("/listings/{listing}/operator")
    async def our_work(listing: UUID, request: Request, response: Response):
        """Our own work as 运营机构 is done."""
        async def action(connection, row, by):
            if any(item["role_key"] == rules.US for item in await flow.holders(connection, listing)):
                return
            await connection.execute("INSERT INTO public.hall_holder(listing_id,role_key,person,accepted_at,done_at,checked_at,checked_by) VALUES($1,$2,'运营机构',now(),now(),now(),$3)", listing, rules.US, by)
        return await on(listing, request, response, ("SIGNED", "COMPLETED"), action)

    # ── 到账和付款 ──
    async def money(connection, _=None) -> dict:
        """What is expected and what was entered, for every listing in which money can move."""
        rows = await connection.fetch("SELECT * FROM (" + flow.ROWS + ") r WHERE state IN ('SIGNED','COMPLETED','ENDED') OR EXISTS(SELECT 1 FROM public.hall_access a WHERE a.listing_id=r.listing_id AND a.way='DEPOSIT') "
                                      "ORDER BY updated_at DESC LIMIT 500", None)
        found = []
        for row in rows:
            listing = row["listing_id"]
            lines = await connection.fetch("SELECT m.*,EXISTS(SELECT 1 FROM public.hall_money b WHERE b.reverses=m.line_id) AS gone FROM public.hall_money m WHERE listing_id=$1 ORDER BY created_at DESC", listing)
            asked = await connection.fetch("SELECT a.*,(SELECT coalesce(sum(m.amount_fen),0)::bigint FROM public.hall_money m WHERE m.access_id=a.access_id) AS held FROM public.hall_access a WHERE a.listing_id=$1 AND a.way='DEPOSIT' ORDER BY a.created_at", listing)
            in_, cut = await flow.total(connection, listing, "BROKERAGE_IN"), await flow.total(connection, listing, "PLATFORM_FEE")
            found.append(flow.card(row, True) | {
                "receivedFen": in_, "feeFen": cut, "gridOn": flow.iso(row["grid_on"]), "signedOn": flow.iso(row["signed_on"]), "roles": await flow.share_views(connection, row) if row["rule_id"] else [],
                "payer": await connection.fetchval("SELECT person FROM public.hall_quote WHERE listing_id=$1 AND state='CHOSEN'", listing) or "",
                "deposits": [{"id": str(item["access_id"]), "person": item["person"], "reference": item["reference"], "heldFen": item["held"], "at": flow.iso(item["created_at"])} for item in asked],
                "lines": [{"id": str(line["line_id"]), "kind": line["kind"], "fen": line["amount_fen"], "day": flow.iso(line["day"]), "person": line["person"], "team": line["team_name"], "role": line["role_key"], "ofRole": line["of_role"],
                           "dueOn": flow.iso(line["due_on"]), "bankRef": line["bank_ref"], "note": line["note"], "by": line["changed_by"], "at": flow.iso(line["created_at"]), "back": line["reverses"] is not None, "gone": line["gone"],
                           "canBack": line["kind"] in ("DEPOSIT_IN", "DEPOSIT_BACK", "BROKERAGE_IN", "SHARE_PAID") and line["reverses"] is None and not line["gone"] and row["state"] != "ENDED"} for line in lines]})
        return {"listings": found, "today": today().isoformat()}

    @router.get("/money")
    async def read_money(request: Request, response: Response):
        return await run(request, response, money)

    async def book(listing: UUID, request: Request, response: Response, states, action, body: MoneyBody | None = None, kind=""):
        async def work(connection, by):
            row = await flow.one(connection, listing, None, *states, lock=True)
            if body is not None:
                if body.day > today() or body.day < today() - timedelta(days=3650):
                    refuse(422, "PROJECT_HALL_DAY")
                if await connection.fetchval("SELECT 1 FROM public.hall_money m WHERE listing_id=$1 AND kind=$2 AND bank_ref=$3 AND reverses IS NULL AND NOT EXISTS(SELECT 1 FROM public.hall_money b WHERE b.reverses=m.line_id)", listing, kind, body.bankRef):
                    refuse(409, "PROJECT_HALL_LINE_TWICE")
            await action(connection, row, by)
            return await money(connection)
        return await run(request, response, work)

    async def deposit_line(connection, listing: UUID, body: DepositBody, kind: str, by: str):
        access = await connection.fetchrow("SELECT * FROM public.hall_access WHERE access_id=$1 AND listing_id=$2 AND way='DEPOSIT'", body.accessId, listing)
        if access is None:
            refuse(404, "PROJECT_HALL_UNKNOWN")
        if kind == "DEPOSIT_BACK" and await flow.held_deposit(connection, body.accessId) < body.amountFen:
            refuse(409, "PROJECT_HALL_TOO_MUCH")
        await connection.execute("INSERT INTO public.hall_money(listing_id,kind,amount_fen,day,user_id,person,team_name,access_id,bank_ref,note,changed_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)", listing, kind,
                                 -body.amountFen if kind == "DEPOSIT_BACK" else body.amountFen, body.day, access["user_id"], access["person"], await flow.team_of(connection, access["user_id"]), body.accessId, body.bankRef, body.note, by)

    @router.post("/money/{listing}/deposits")
    async def deposit_in(listing: UUID, body: DepositBody, request: Request, response: Response):
        """Enough of it on our account, and the project opens for whoever paid."""
        return await book(listing, request, response, ("LISTED", "CHOSEN", "SIGNED", "COMPLETED", "WITHDRAWN"), lambda connection, row, by: deposit_line(connection, listing, body, "DEPOSIT_IN", by), body, "DEPOSIT_IN")

    @router.post("/money/{listing}/deposits/back")
    async def deposit_back(listing: UUID, body: DepositBody, request: Request, response: Response):
        return await book(listing, request, response, ("LISTED", "CHOSEN", "SIGNED", "COMPLETED", "WITHDRAWN"), lambda connection, row, by: deposit_line(connection, listing, body, "DEPOSIT_BACK", by), body, "DEPOSIT_BACK")

    @router.post("/money/{listing}/receipts")
    async def brokerage(listing: UUID, body: MoneyBody, request: Request, response: Response):
        return await book(listing, request, response, ("SIGNED", "COMPLETED"), lambda connection, row, by: flow.receive(connection, row, body.amountFen, body.day, body.bankRef, body.note, by), body, "BROKERAGE_IN")

    @router.post("/money/{listing}/payouts")
    async def payout(listing: UUID, body: PayoutBody, request: Request, response: Response):
        """What was sent to the holder of a role: never more than is due, and not before the work was confirmed."""
        async def action(connection, row, by):
            role = next((item for item in await flow.share_views(connection, row) if item["holder"] == str(body.holderId) or body.holderId is None and item["us"]), None)
            if role is None or role["us"] and body.holderId is not None:
                refuse(404, "PROJECT_HALL_ROLE_UNKNOWN")
            if role["checkedAt"] is None:
                refuse(409, "PROJECT_HALL_SHARE_HELD")
            if body.amountFen > role["openFen"]:
                refuse(409, "PROJECT_HALL_TOO_MUCH")
            user = UUID(role["userId"]) if role["userId"] else None
            await connection.execute("INSERT INTO public.hall_money(listing_id,kind,amount_fen,day,user_id,person,team_name,role_key,holder_id,bank_ref,note,changed_by) VALUES($1,'SHARE_PAID',$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)",
                                     listing, body.amountFen, body.day, user, role["person"], role["team"], role["role"], body.holderId, body.bankRef, body.note, by)
        return await book(listing, request, response, ("SIGNED", "COMPLETED"), action, body, "SHARE_PAID")

    @router.post("/money/{listing}/lines/{line}/back")
    async def line_back(listing: UUID, line: UUID, body: NoteBody, request: Request, response: Response):
        return await book(listing, request, response, ("LISTED", "CHOSEN", "SIGNED", "COMPLETED", "WITHDRAWN"), lambda connection, row, by: flow.take_back(connection, row, line, body.note, by))

    return router


def facts(row) -> dict:
    """What our staff verified: a later change of the project shows next to it."""
    return {"name": row["name"], "kind": row["kind"], "place": row["place"], "regionCode": row["region_code"], "longitude": str(row["longitude"]), "latitude": str(row["latitude"]),
            "pvKw": float(row["pv_kw"]), "windKw": float(row["wind_kw"]), "storageKwh": float(row["storage_kwh"])}
