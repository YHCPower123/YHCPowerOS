"""项目大厅 for the accounts that were let in (demo.py). Nobody else reaches anything here, whatever the switch of the page says:
opening the hall to everybody is another step. No money moves; the bank receipts are written down by our finance (admin.py)."""
from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
import hashlib
from typing import Annotated, Literal
from urllib.parse import quote as quoted
from uuid import UUID

from fastapi import APIRouter, HTTPException, Query, Request, Response
from pydantic import BaseModel, ConfigDict, Field

from ..account_access.routes import signed_in
from ..build_records import storage
from ..build_records.limits import MOST_FILE, SITE
from ..build_records.routes import KINDS as MIMES, decoded, refuse, role_in, room_of, with_connection
from ..settlement.rules import today
from ..teams.routes import digest, new_code
from . import flow, rules

PATH = "/api/v2/account/hall"
CODE_DAYS, MOST_FILES, MOST_CODES = 7, 100, 200
Fen = Annotated[int, Field(ge=1, le=100_000_000_000)]
Material = Literal["REPORT", "BILL", "PHOTO", "CONTRACT", "OTHER"]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class Terms(Strict):
    sought: Literal["INVEST", "EPC", "GOODS", "OPERATE", "OTHER"]
    brokerageFen: Fen
    firstBps: Annotated[int, Field(ge=1, le=10000)]
    depositFen: Fen
    quoteUntil: date
    note: Annotated[str, Field(max_length=1000)] = ""
    noTender: Literal[True]   # The publisher states that the law does not demand a tender.


class NewListing(Terms):
    projectId: UUID


class QuoteBody(Strict):
    amountFen: Annotated[int, Field(ge=1, le=100_000_000_000_000)]
    days: Annotated[int, Field(ge=1, le=3650)]
    note: Annotated[str, Field(max_length=1000)] = ""


class ChooseBody(Strict):
    quoteId: UUID | None   # None: the choice did not work out, back to the quotes.


class RoleBody(Strict):
    role: Annotated[str, Field(pattern=r"^[A-Z][A-Z_]{1,20}$")]
    userId: UUID | None = None   # None: a code for whoever shall take it.


class WorkBody(Strict):
    """What changes about a role: its holder accepts it or says the work is done; the owner confirms the work."""
    step: Literal["ACCEPT", "DONE", "CHECK"]
    on: bool = True


class CodeBody(Strict):
    code: Annotated[str, Field(min_length=8, max_length=20)]


class FileBody(Strict):
    released: bool


async def send_file(row) -> Response:
    if row is None:
        refuse(404, "BUILD_FILE_UNKNOWN")
    if row["content_gone_at"] is not None:
        refuse(410, "BUILD_FILE_NOT_ON_SERVER")
    try:
        data = await storage.fetch(row["place"], row["sha256"])
    except storage.ContentError:
        refuse(503, "BUILD_FILE_UNREADABLE")
    return Response(data, media_type=row["mime"], headers={"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
                    "Content-Disposition": f"{'inline' if row['mime'].startswith('image/') else 'attachment'}; filename*=UTF-8''{quoted(row['name'])}"})


async def work_on(connection, row, holder: UUID, body: WorkBody, user: UUID | None, by: str):
    """The steps of a role. Nobody confirms the own work; a confirmation stays once a share was paid for it."""
    role = await connection.fetchrow("SELECT * FROM public.hall_holder WHERE listing_id=$1 AND holder_id=$2 AND removed_at IS NULL", row["listing_id"], holder)
    if role is None:
        refuse(404, "PROJECT_HALL_ROLE_UNKNOWN")
    own = user is not None and role["user_id"] == user
    if body.step == "CHECK":
        if own or user is not None and flow.who(row) != "OWNER":
            refuse(403, "PROJECT_HALL_NOT_ALLOWED")
        if not role["done_at"] or not role["accepted_at"]:
            refuse(409, "PROJECT_HALL_WORK_OPEN")
        if not body.on and await flow.paid(connection, None if role["role_key"] == rules.US else holder, row["listing_id"]):
            refuse(409, "PROJECT_HALL_SHARE_PAID")
        await connection.execute("UPDATE public.hall_holder SET checked_at=CASE WHEN $2 THEN coalesce(checked_at,now()) END,checked_by=CASE WHEN $2 THEN $3 ELSE '' END WHERE holder_id=$1", holder, body.on, by)
        return
    if user is not None and not own:
        refuse(403, "PROJECT_HALL_NOT_ALLOWED")
    if body.step == "ACCEPT":
        if not body.on:
            refuse(422, "PROJECT_HALL_STATE")
        await connection.execute("UPDATE public.hall_holder SET accepted_at=coalesce(accepted_at,now()) WHERE holder_id=$1", holder)
        return
    if role["accepted_at"] is None:
        refuse(409, "PROJECT_HALL_ROLE_NOT_ACCEPTED")
    if role["checked_at"] is not None:
        refuse(409, "PROJECT_HALL_WORK_CHECKED")
    await connection.execute("UPDATE public.hall_holder SET done_at=CASE WHEN $2 THEN now() END WHERE holder_id=$1", holder, body.on)


def create_hall_router(url: str, accounts, web, hall) -> APIRouter:
    router, owner = APIRouter(prefix=PATH), signed_in(accounts, web)

    async def entered(request: Request, response: Response) -> UUID:
        user = await owner(request)
        if user is None:
            refuse(401, "ACCOUNT_SIGN_IN_REQUIRED")
        if not await hall.modules(user):
            refuse(403, "PROJECT_HALL_CLOSED")
        response.headers["Cache-Control"] = "private, no-store"
        return user

    async def named(connection, user: UUID) -> str:
        return await connection.fetchval("SELECT public.hall_person($1)", user) or refuse(403, "PROJECT_HALL_CLOSED")

    async def on(listing: UUID, request: Request, response: Response, action=None):
        user = await entered(request, response)

        async def work(connection):
            more = await action(connection, user) if action else None
            return await flow.detail(connection, await flow.one(connection, listing, user), user) | (more or {})
        return await with_connection(url, work)

    async def managed(connection, listing: UUID, user: UUID, *states: str):
        row = await flow.one(connection, listing, user, *states, lock=True)
        if flow.who(row) != "OWNER":
            refuse(403, "PROJECT_HALL_NOT_ALLOWED")
        return row

    # ── What is there ──
    @router.get("")
    async def overview(request: Request, response: Response):
        user = await entered(request, response)

        async def work(connection):
            rows = await connection.fetch(flow.SEEN + " ORDER BY created_at DESC LIMIT 500", user)
            roles, quotes = [], []
            for row in rows:
                if row["holds"]:
                    money = await flow.received(connection, row["listing_id"])
                    roles += [role | {"listing": str(row["listing_id"]), "receivedFen": money["receivedFen"], "gridOn": flow.iso(row["grid_on"])} for role in await flow.share_views(connection, row) if role["userId"] == str(user)]
                if row["quoted"]:
                    quotes += [quote | {"listing": str(row["listing_id"])} for quote in await flow.quote_views(connection, row, user, False) if quote["state"] != "REPLACED"]
            return {"listings": [flow.card(row) for row in rows], "roles": roles, "quotes": quotes, "ready": (await flow.published(connection))[0] is not None}
        return await with_connection(url, work)

    @router.get("/map")
    async def points(request: Request, response: Response):
        """The layer of the map: a masked listing has its district only."""
        user = await entered(request, response)

        async def work(connection):
            cards = [flow.card(row) for row in await connection.fetch(flow.SEEN + " AND state NOT IN ('DRAFT','CHECKING','WITHDRAWN') ORDER BY created_at DESC LIMIT 500", user)]
            return {"points": [{key: card[key] for key in ("id", "title", "kind", "size", "state", "sought", "sample", "clear", "regionCode", "region")}
                               | ({"longitude": card["longitude"], "latitude": card["latitude"]} if card["clear"] else {}) for card in cards]}
        return await with_connection(url, work)

    @router.get("/listings/{listing}")
    async def read(listing: UUID, request: Request, response: Response):
        return await on(listing, request, response)

    # ── The owner ──
    @router.post("/listings")
    async def publish(body: NewListing, request: Request, response: Response):
        """A draft for a project of the own account or team. It is shown after our staff verified it."""
        user = await entered(request, response)

        async def work(connection):
            if await role_in(connection, user, body.projectId, lock=True) != "ANSWERS":
                refuse(403, "PROJECT_HALL_NOT_ALLOWED")
            if await connection.fetchval("SELECT 1 FROM public.hall_listing WHERE project_id=$1 AND state<>ALL($2::text[])", body.projectId, list(flow.FINAL)):
                refuse(409, "PROJECT_HALL_ALREADY")
            person, number = await named(connection, user), await connection.fetchval("SELECT nextval('public.hall_listing_number')")
            listing = await connection.fetchval("INSERT INTO public.hall_listing(listing_no,project_id,sought,brokerage_fen,first_bps,deposit_fen,quote_until,note,no_tender,published_by,person) "
                                                "VALUES($1,$2,$3,$4,$5,$6,$7,$8,true,$9,$10) RETURNING listing_id", f"DT{number:08d}", body.projectId, body.sought, body.brokerageFen, body.firstBps, body.depositFen, body.quoteUntil, body.note, user, person)
            await flow.event(connection, listing, "DRAFT", person)
            return await flow.detail(connection, await flow.one(connection, listing, user), user)
        return await with_connection(url, work)

    @router.put("/listings/{listing}")
    async def change(listing: UUID, body: Terms, request: Request, response: Response):
        async def action(connection, user):
            await managed(connection, listing, user, "DRAFT")
            await connection.execute("UPDATE public.hall_listing SET sought=$2,brokerage_fen=$3,first_bps=$4,deposit_fen=$5,quote_until=$6,note=$7,updated_at=now() WHERE listing_id=$1",
                                     listing, body.sought, body.brokerageFen, body.firstBps, body.depositFen, body.quoteUntil, body.note)
        return await on(listing, request, response, action)

    @router.post("/listings/{listing}/submit")
    async def submit(listing: UUID, request: Request, response: Response):
        """Only a complete project is verified: its district and spot, a capacity, and our calculation as a released file."""
        async def action(connection, user):
            row = await managed(connection, listing, user, "DRAFT")
            if row["retired_on"]:
                refuse(409, "PROJECT_RETIRED")
            if not rules.district(row["region_code"]) or row["longitude"] is None:
                refuse(409, "PROJECT_HALL_NO_PLACE")
            if not rules.size(row["pv_kw"], row["wind_kw"], row["storage_kwh"]):
                refuse(409, "PROJECT_HALL_NO_SIZE")
            if not await connection.fetchval("SELECT 1 FROM public.hall_file WHERE listing_id=$1 AND kind='REPORT' AND released AND void_at IS NULL LIMIT 1", listing):
                refuse(409, "PROJECT_HALL_NO_REPORT")
            if row["quote_until"] < today():
                refuse(409, "PROJECT_HALL_LATE")
            await connection.execute("UPDATE public.hall_listing SET answer='' WHERE listing_id=$1", listing)
            await flow.move(connection, listing, "CHECKING")
            await flow.event(connection, listing, "CHECKING", await named(connection, user))
        return await on(listing, request, response, action)

    @router.post("/listings/{listing}/withdraw")
    async def withdraw(listing: UUID, request: Request, response: Response):
        """Until the deal is signed. Deposits that are still with us stay on the list of our finance."""
        async def action(connection, user):
            await managed(connection, listing, user, "DRAFT", "CHECKING", "LISTED", "CHOSEN")
            await flow.move(connection, listing, "WITHDRAWN")
            await flow.event(connection, listing, "WITHDRAWN", await named(connection, user))
        return await on(listing, request, response, action)

    async def code_for(connection, listing: UUID, role: str | None, person: str) -> dict:
        if await connection.fetchval("SELECT count(*) FROM public.hall_code WHERE listing_id=$1", listing) >= MOST_CODES:
            refuse(409, "PROJECT_HALL_TOO_MANY")
        code, until = new_code(), datetime.now(timezone.utc) + timedelta(days=CODE_DAYS)
        await connection.execute("INSERT INTO public.hall_code(code_sha256,listing_id,role_key,made_by,expires_at) VALUES($1,$2,$3,$4,$5)", digest(code), listing, role, person, until)
        return {"code": {"code": code, "until": until.isoformat(), "role": role}}

    @router.post("/listings/{listing}/invite")
    async def invite(listing: UUID, request: Request, response: Response):
        """A code for one person, who then sees the project without a deposit. It is shown this once."""
        async def action(connection, user):
            await managed(connection, listing, user, "LISTED")
            return await code_for(connection, listing, None, await named(connection, user))
        return await on(listing, request, response, action)

    @router.post("/listings/{listing}/choose")
    async def choose(listing: UUID, body: ChooseBody, request: Request, response: Response):
        async def action(connection, user):
            await managed(connection, listing, user, "LISTED" if body.quoteId else "CHOSEN")
            await pick(connection, listing, body.quoteId, await named(connection, user))
        return await on(listing, request, response, action)

    @router.post("/listings/{listing}/roles")
    async def give_role(listing: UUID, body: RoleBody, request: Request, response: Response):
        async def action(connection, user):
            row = await managed(connection, listing, user, "DRAFT", "CHECKING", "LISTED", "CHOSEN", "SIGNED", "COMPLETED")
            if body.userId is None:
                rule = await flow.rule_of(connection, row)
                if rule is None:
                    refuse(409, "PROJECT_HALL_NO_RULE")
                if body.role == rules.US or body.role not in {role["key"] for role in rule["roles"]}:
                    refuse(422, "PROJECT_HALL_ROLE_UNKNOWN")
                return await code_for(connection, listing, body.role, await named(connection, user))
            found = next((person for person in await flow.people(connection, row) if person["id"] == str(body.userId)), None)
            if found is None:
                refuse(404, "PROJECT_HALL_PERSON_UNKNOWN")
            await flow.add_holder(connection, row, body.role, body.userId, found["name"], body.userId == user)
        return await on(listing, request, response, action)

    @router.delete("/listings/{listing}/roles/{holder}")
    async def take_role(listing: UUID, holder: UUID, request: Request, response: Response):
        async def action(connection, user):
            row = await managed(connection, listing, user, "DRAFT", "CHECKING", "LISTED", "CHOSEN", "SIGNED", "COMPLETED")
            await flow.remove_holder(connection, row, holder, await named(connection, user), False)
        return await on(listing, request, response, action)

    @router.put("/listings/{listing}/roles/{holder}")
    async def role_step(listing: UUID, holder: UUID, body: WorkBody, request: Request, response: Response):
        async def action(connection, user):
            row = await flow.one(connection, listing, user, "DRAFT", "CHECKING", "LISTED", "CHOSEN", "SIGNED", "COMPLETED", lock=True)
            await work_on(connection, row, holder, body, user, await named(connection, user))
        return await on(listing, request, response, action)

    # ── The other parties ──
    @router.post("/listings/{listing}/deposit")
    async def deposit(listing: UUID, request: Request, response: Response):
        """Says that a deposit will come and gives the reference for the bank transfer. Nothing is opened by this."""
        async def action(connection, user):
            row = await flow.one(connection, listing, user, "LISTED", lock=True)
            if flow.who(row) in ("OWNER", "TEAM"):
                refuse(409, "PROJECT_HALL_OWN")
            if row["reference"] is None:
                number = await connection.fetchval("SELECT count(*)+1 FROM public.hall_access WHERE listing_id=$1", listing)
                await connection.execute("INSERT INTO public.hall_access(listing_id,user_id,person,way,reference) VALUES($1,$2,$3,'DEPOSIT',$4)", listing, user, await named(connection, user), f"{row['listing_no']}-{number}")
        return await on(listing, request, response, action)

    @router.post("/accept")
    async def accept(body: CodeBody, request: Request, response: Response):
        """A code of an owner: to see a listing, or to take a role in it."""
        user = await entered(request, response)

        async def work(connection):
            code = await connection.fetchrow("SELECT * FROM public.hall_code WHERE code_sha256=$1 AND used_at IS NULL AND expires_at>now() FOR UPDATE", digest(body.code))
            row = await connection.fetchrow("SELECT * FROM (" + flow.ROWS + ") r WHERE listing_id=$2", user, code["listing_id"]) if code else None
            if row is None or row["state"] in flow.FINAL or code["role_key"] is None and row["state"] != "LISTED":
                refuse(404, "PROJECT_HALL_CODE_UNKNOWN")
            person = await named(connection, user)
            if code["role_key"]:
                await connection.execute("SELECT 1 FROM public.hall_listing WHERE listing_id=$1 FOR UPDATE", row["listing_id"])
                await flow.add_holder(connection, row, code["role_key"], user, person, True)
            else:
                if flow.who(row) in ("OWNER", "TEAM"):
                    refuse(409, "PROJECT_HALL_OWN")
                await connection.execute("INSERT INTO public.hall_access(listing_id,user_id,person,way,reference) VALUES($1,$2,$3,'INVITE',$4) ON CONFLICT(listing_id,user_id,way) DO NOTHING",
                                         row["listing_id"], user, person, "YQ" + digest(body.code)[:14].upper())
            await connection.execute("UPDATE public.hall_code SET used_at=now() WHERE code_sha256=$1", code["code_sha256"])
            return await flow.detail(connection, await flow.one(connection, row["listing_id"], user), user)
        return await with_connection(url, work)

    @router.post("/listings/{listing}/quotes")
    async def make_quote(listing: UUID, body: QuoteBody, request: Request, response: Response):
        """One quote of a person counts; a new one replaces it and keeps its files."""
        async def action(connection, user):
            row = await flow.one(connection, listing, user, "LISTED", lock=True)
            if flow.who(row) != "OPEN":
                refuse(403, "PROJECT_HALL_NO_ACCESS")
            if row["quote_until"] < today():
                refuse(409, "PROJECT_HALL_LATE")
            old = await connection.fetchval("UPDATE public.hall_quote SET state='REPLACED' WHERE listing_id=$1 AND user_id=$2 AND state='OPEN' RETURNING quote_id", listing, user)
            new = await connection.fetchval("INSERT INTO public.hall_quote(listing_id,user_id,person,team_name,amount_fen,days,note) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING quote_id",
                                            listing, user, await named(connection, user), await flow.team_of(connection, user), body.amountFen, body.days, body.note)
            if old:
                await connection.execute("UPDATE public.hall_file SET quote_id=$2 WHERE quote_id=$1", old, new)
        return await on(listing, request, response, action)

    @router.delete("/listings/{listing}/quotes/{quote}")
    async def drop_quote(listing: UUID, quote: UUID, request: Request, response: Response):
        async def action(connection, user):
            await flow.one(connection, listing, user, "LISTED", lock=True)
            if await connection.fetchval("UPDATE public.hall_quote SET state='TAKEN_BACK' WHERE quote_id=$1 AND listing_id=$2 AND user_id=$3 AND state='OPEN' RETURNING 1", quote, listing, user) is None:
                refuse(404, "PROJECT_HALL_QUOTE_UNKNOWN")
        return await on(listing, request, response, action)

    # ── Files: size, room and days as in 工程记录 (build_records) ──
    @router.post("/listings/{listing}/files")
    async def add_file(listing: UUID, request: Request, response: Response, name: str = Query(min_length=1, max_length=120), kind: Material | None = None, quote: UUID | None = None):
        """The body is the file. With `quote` it belongs to the own quote, otherwise it is a material of the owner, released or not."""
        user = await entered(request, response)
        mime = request.headers.get("content-type", "").split(";")[0].strip().lower()
        if mime not in MIMES or (kind is None) == (quote is None):
            refuse(415, "BUILD_FILE_KIND")
        body = bytearray()
        async for chunk in request.stream():
            body += chunk
            if len(body) > MOST_FILE:
                refuse(413, "BUILD_FILE_TOO_LARGE")
        if not body:
            refuse(422, "BUILD_FILE_EMPTY")
        data = bytes(body)
        sha256, place = hashlib.sha256(data).hexdigest(), storage.place_now()

        async def allowed(connection):
            if quote is None:
                row = await managed(connection, listing, user, "DRAFT", "CHECKING", "LISTED", "CHOSEN", "SIGNED", "COMPLETED")
                room = await room_of(connection, row["project_id"])
            else:
                await flow.one(connection, listing, user, "LISTED", lock=True)
                if not await connection.fetchval("SELECT 1 FROM public.hall_quote WHERE quote_id=$1 AND listing_id=$2 AND user_id=$3 AND state='OPEN'", quote, listing, user):
                    refuse(404, "PROJECT_HALL_QUOTE_UNKNOWN")
                room = decoded(await connection.fetchval("SELECT public.build_space_terms($1)", user)) | {"payer": user, "usedBytes": await connection.fetchval("SELECT public.build_space_used($1)", user)}
            await connection.execute("SELECT pg_advisory_xact_lock(192)")
            if await connection.fetchval("SELECT count(*) FROM public.hall_file WHERE listing_id=$1 AND account_id=$2", listing, room["payer"]) >= MOST_FILES:
                refuse(409, "PROJECT_HALL_TOO_MANY")
            if len(data) > room["fileBytes"]:
                refuse(413, "BUILD_FILE_TOO_LARGE")
            if await connection.fetchval("SELECT public.build_space_used($1)", room["payer"]) + len(data) > room["mostBytes"]:
                refuse(409, "BUILD_STORAGE_FULL")
            if place == storage.DISK:
                site = await connection.fetchval("SELECT coalesce(sum(bytes),0) FROM (SELECT DISTINCT sha256,bytes FROM public.kept_file WHERE place=$1 AND sha256<>$2 AND content_gone_at IS NULL) kept", place, sha256)
                if site + len(data) > SITE:
                    refuse(409, "BUILD_SITE_STORAGE_FULL")
            return room, await connection.fetchval("SELECT clock_timestamp()")

        async def keep():
            try:
                await storage.keep(place, sha256, data)
            except storage.ContentError:
                refuse(503, "BUILD_FILE_NOT_KEPT")
        _, asked = await with_connection(url, allowed)
        await keep()

        async def work(connection):
            room, _ = await allowed(connection)
            if await connection.fetchval("SELECT EXISTS(SELECT 1 FROM public.kept_file WHERE place=$1 AND sha256=$2 AND content_gone_at>=$3)", place, sha256, asked):
                await keep()
            await connection.execute("INSERT INTO public.hall_file(listing_id,quote_id,kind,name,mime,bytes,sha256,place,account_id,keep_until) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,now()+make_interval(days=>$10::integer))",
                                     listing, quote, kind or "QUOTE", name.strip() or "file", mime, len(data), sha256, place, room["payer"], room["keepDays"])
            return await flow.detail(connection, await flow.one(connection, listing, user), user)
        return await with_connection(url, work)

    @router.get("/listings/{listing}/files/{file}")
    async def read_file(listing: UUID, file: UUID, request: Request, response: Response):
        user = await entered(request, response)

        async def work(connection):
            asks = flow.who(await flow.one(connection, listing, user))
            return await connection.fetchrow("SELECT f.* FROM public.hall_file f LEFT JOIN public.hall_quote q USING(quote_id) WHERE f.file_id=$1 AND f.listing_id=$2 AND f.void_at IS NULL AND "
                                             "CASE WHEN f.quote_id IS NULL THEN $3 OR $4 AND f.released ELSE $5 OR q.user_id=$6 END", file, listing, asks in ("OWNER", "TEAM"), asks in ("OPEN", "ROLE"), asks == "OWNER", user)
        return await send_file(await with_connection(url, work))

    @router.put("/listings/{listing}/files/{file}")
    async def release(listing: UUID, file: UUID, body: FileBody, request: Request, response: Response):
        async def action(connection, user):
            await managed(connection, listing, user)
            if await connection.fetchval("UPDATE public.hall_file SET released=$3 WHERE file_id=$1 AND listing_id=$2 AND quote_id IS NULL AND void_at IS NULL RETURNING 1", file, listing, body.released) is None:
                refuse(404, "BUILD_FILE_UNKNOWN")
        return await on(listing, request, response, action)

    @router.delete("/listings/{listing}/files/{file}")
    async def void(listing: UUID, file: UUID, request: Request, response: Response):
        """Marked as void and shown to nobody any more; the entry stays."""
        async def action(connection, user):
            row = await flow.one(connection, listing, user, lock=True)
            if await connection.fetchval("UPDATE public.hall_file f SET void_at=now() WHERE file_id=$1 AND listing_id=$2 AND void_at IS NULL AND CASE WHEN quote_id IS NULL THEN $3 ELSE EXISTS("
                                         "SELECT 1 FROM public.hall_quote q WHERE q.quote_id=f.quote_id AND q.user_id=$4 AND q.state='OPEN') END RETURNING 1", file, listing, flow.who(row) == "OWNER", user) is None:
                refuse(404, "BUILD_FILE_UNKNOWN")
        return await on(listing, request, response, action)

    return router


async def pick(connection, listing: UUID, quote: UUID | None, person: str, staff=False):
    if quote is None:
        await connection.execute("UPDATE public.hall_quote SET state='OPEN' WHERE listing_id=$1 AND state='CHOSEN'", listing)
    elif await connection.fetchval("UPDATE public.hall_quote SET state='CHOSEN' WHERE quote_id=$1 AND listing_id=$2 AND state='OPEN' RETURNING 1", quote, listing) is None:
        refuse(404, "PROJECT_HALL_QUOTE_UNKNOWN")
    await flow.move(connection, listing, "CHOSEN" if quote else "LISTED")
    await flow.event(connection, listing, "CHOSEN" if quote else "CHOICE_BACK", person, staff)
