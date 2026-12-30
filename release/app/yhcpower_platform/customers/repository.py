from __future__ import annotations

from contextlib import asynccontextmanager
import json
import re
from uuid import UUID

import asyncpg

from ..database import connect
from .models import CLOSED, SOURCES, WANTS, CustomerError

PAGE = 20
ROLE = "CUSTOMERS"
ENQUIRIES_A_DAY = 5
TODAY = "(now() AT TIME ZONE 'Asia/Shanghai')::date"
# Merged rows and the people who work in the admin site are not customers.
CUSTOMERS = ("public.customer c LEFT JOIN public.customer_account a USING(user_id) "
             "LEFT JOIN public.admin_staff s ON s.user_id=c.owner_id")
LISTED = "c.merged_into IS NULL AND NOT EXISTS(SELECT 1 FROM public.admin_staff w WHERE w.user_id=c.user_id AND w.active)"
NAME = "coalesce(nullif(c.name,''),a.display_name,'')"
OWNER = "CASE WHEN c.owner_id IS NULL THEN '' ELSE coalesce(s.display_name,nullif(c.owner_name,''),'负责人') END"
# Somebody who asked, or whose day has come, or whom the system suggests.
WAITING = (f"NOT c.do_not_contact AND (c.next_contact_on<={TODAY} "
           "OR EXISTS(SELECT 1 FROM public.customer_reminder r WHERE r.customer_id=c.customer_id AND r.done_at IS NULL))")
BASIC = (f"c.customer_id,c.user_id,{NAME} AS name,c.company,c.region,c.phone,c.source,c.owner_id,{OWNER} AS owner_name,c.tags,"
         "c.next_contact_on,c.do_not_contact,c.created_at,a.tier,a.expires_at,a.last_used,a.registered_at")
DEAL = "d.deal_id,d.wants,d.detail,d.amount_fen,d.stage,d.lost_reason,d.closed_at,d.created_at AS deal_created_at,d.updated_at AS deal_updated_at"


def when(value):
    return value.isoformat() if value is not None else None


def masked(phone: str) -> str:
    return phone[:3] + "****" + phone[-4:] if len(phone) >= 8 else "****" if phone else ""


def like(text: str) -> str:
    return "%" + re.sub(r"([\\%_])", r"\\\1", text) + "%"


def basic(row, person) -> dict:
    return {"id": str(row["customer_id"]), "registered": row["user_id"] is not None, "name": row["name"], "company": row["company"],
            "region": row["region"], "phone": masked(row["phone"]), "source": row["source"],
            "ownerId": str(row["owner_id"]) if row["owner_id"] else None, "ownerName": row["owner_name"], "mine": mine(row, person),
            "tags": row["tags"], "nextContactOn": when(row["next_contact_on"]), "doNotContact": row["do_not_contact"],
            "tier": row["tier"], "expiresAt": when(row["expires_at"]), "lastUsedOn": when(row["last_used"]),
            "registeredAt": when(row["registered_at"]), "createdAt": when(row["created_at"])}


def deal(row) -> dict:
    return {"id": str(row["deal_id"]), "wants": row["wants"], "detail": row["detail"], "amountFen": row["amount_fen"], "stage": row["stage"],
            "lostReason": row["lost_reason"], "closedAt": when(row["closed_at"]), "createdAt": when(row["deal_created_at"]),
            "updatedAt": when(row["deal_updated_at"])}


def mine(row, person) -> bool:
    return person.owner or row["owner_id"] is not None and str(row["owner_id"]) == person.user_id


class Query:
    """Collects conditions together with their values."""

    def __init__(self, person):
        self.values, self.conditions = [], [LISTED]
        if not person.owner:
            self.where("(c.owner_id IS NULL OR c.owner_id={})", UUID(person.user_id))

    def value(self, value) -> str:
        self.values.append(value)
        return f"${len(self.values)}"

    def where(self, condition: str, *values):
        self.conditions.append(condition.format(*(self.value(value) for value in values)))

    def __str__(self):
        return " AND ".join(f"({condition})" for condition in self.conditions)


async def waiting(connection) -> int:
    """How many customers wait for somebody, for the daily summary."""
    return await connection.fetchval(f"SELECT count(*) FROM {CUSTOMERS} WHERE {LISTED} AND {WAITING}")


async def collect(connection) -> None:
    await connection.fetchval("SELECT public.customer_collect()")


class CustomerRepository:
    def __init__(self, database_url: str):
        self.database_url = database_url

    @asynccontextmanager
    async def _open(self):
        connection = None
        try:
            connection = await connect(self.database_url, timeout=5, command_timeout=20)
            yield connection
        except (asyncpg.PostgresError, OSError, TimeoutError):
            raise CustomerError("CUSTOMER_STORAGE_UNAVAILABLE", 503) from None
        finally:
            if connection is not None:
                await connection.close()

    @asynccontextmanager
    async def _change(self, person, customer_id):
        """One customer, held for a change. Colleagues change only their own customers."""
        async with self._open() as connection, connection.transaction():
            query = Query(person)
            query.where("c.customer_id={}", customer_id)
            row = await connection.fetchrow(f"SELECT c.*,{NAME} AS shown_name FROM {CUSTOMERS} WHERE {query} FOR UPDATE OF c", *query.values)
            if row is None:
                raise CustomerError("CUSTOMER_NOT_FOUND", 404)
            if not mine(row, person):
                raise CustomerError("CUSTOMER_NOT_TAKEN", 409)
            yield connection, row

    @staticmethod
    async def _note(connection, customer_id, content, person=None, way="SYSTEM"):
        await connection.execute("INSERT INTO public.customer_note(customer_id,way,content,by_id,by_name) VALUES($1,$2,$3,$4,$5)",
                                 customer_id, way, content[:1000], UUID(person.user_id) if person else None, person.name if person else "")

    @staticmethod
    async def _settings(connection) -> dict:
        row = await connection.fetchrow("SELECT revision,content FROM public.customer_settings")
        return {"revision": row["revision"], "content": json.loads(row["content"])}

    @staticmethod
    async def _staff(connection) -> list[dict]:
        return [{"id": str(row["user_id"]), "name": row["display_name"]} for row in await connection.fetch(
            "SELECT user_id,display_name FROM public.admin_staff WHERE active AND $1=ANY(roles) ORDER BY created_at", ROLE)]

    async def options(self, person) -> dict:
        async with self._open() as connection:
            staff = await self._staff(connection)
            if person.owner:
                staff = [{"id": person.user_id, "name": person.name}, *(row for row in staff if row["id"] != person.user_id)]
            regions = await connection.fetch("SELECT DISTINCT region FROM public.customer WHERE region<>'' AND merged_into IS NULL ORDER BY 1 LIMIT 100")
            return {**await self._settings(connection), "me": person.user_id, "owner": person.owner, "staff": staff,
                    "wants": WANTS, "sources": SOURCES, "closed": CLOSED, "regions": [row["region"] for row in regions]}

    # What a user sends from the enquiry form.
    async def enquire(self, user_id: str, client: str, enquiry) -> None:
        async with self._open() as connection, connection.transaction():
            user = UUID(user_id)
            await connection.execute("INSERT INTO public.customer(user_id,source) VALUES($1,'REGISTERED') ON CONFLICT(user_id) DO NOTHING", user)
            # Holding the customer keeps two enquiries of one user apart.
            customer = await connection.fetchrow("SELECT * FROM public.customer WHERE user_id=$1 FOR UPDATE", user)
            known = await connection.fetchval("SELECT user_id FROM public.customer_enquiry WHERE enquiry_id=$1", enquiry.key)
            if known is not None:
                if known != user:
                    raise CustomerError("ENQUIRY_REFUSED", 409)
                return
            if await connection.fetchval("SELECT count(*) FROM public.customer_enquiry WHERE user_id=$1 AND created_at>now()-interval '1 day'",
                                         user) >= ENQUIRIES_A_DAY:
                raise CustomerError("ENQUIRY_LIMIT_REACHED", 429)
            customer_id = customer["customer_id"]
            await connection.execute(
                "INSERT INTO public.customer_enquiry(enquiry_id,user_id,customer_id,name,phone,wants,region,detail,client) "
                "VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)", enquiry.key, user, customer_id, enquiry.name, enquiry.phone, enquiry.wants,
                enquiry.region, enquiry.detail, client)
            # Whoever asks wants to be called back, also after an earlier refusal.
            await connection.execute(
                "UPDATE public.customer SET name=$2,phone=$3,region=coalesce(nullif($4,''),region),do_not_contact=false,updated_at=now() "
                "WHERE customer_id=$1", customer_id, enquiry.name, enquiry.phone, enquiry.region)
            await self._note(connection, customer_id, f"提交咨询：{WANTS[enquiry.wants]}" + (f"\n{enquiry.detail}" if enquiry.detail else ""))
            if not await connection.fetchval("SELECT EXISTS(SELECT 1 FROM public.customer_deal WHERE customer_id=$1 AND wants=$2 AND closed_at IS NULL)",
                                             customer_id, enquiry.wants):
                await connection.execute("INSERT INTO public.customer_deal(customer_id,wants,detail,stage) VALUES($1,$2,$3,'NEW')",
                                         customer_id, enquiry.wants, enquiry.detail)
            await connection.execute("INSERT INTO public.customer_reminder(customer_id,kind,event_key,detail) VALUES($1,'ENQUIRY',$2,$3)",
                                     customer_id, str(enquiry.key), enquiry.wants)
            chosen = (await self._settings(connection))["content"]["assignTo"]
            if customer["owner_id"] is None and chosen:
                colleague = next((row for row in await self._staff(connection) if row["id"] == chosen), None)
                if colleague:
                    await connection.execute("UPDATE public.customer SET owner_id=$2,owner_name=$3 WHERE customer_id=$1",
                                             customer_id, UUID(chosen), colleague["name"])
                    await self._note(connection, customer_id, f"自动分给{colleague['name']}")

    async def today(self, person) -> dict:
        async with self._open() as connection:
            query = Query(person)
            query.where(WAITING)
            rows = await connection.fetch(
                f"SELECT {BASIC},c.next_contact_on<={TODAY} AS due,o.reminders,n.content AS last_note,n.created_at AS noted_at FROM {CUSTOMERS} "
                "LEFT JOIN LATERAL (SELECT jsonb_agg(jsonb_build_object('kind',r.kind,'detail',r.detail,'at',r.created_at) ORDER BY r.reminder_id) AS reminders,"
                " bool_or(r.kind='ENQUIRY') AS asked,min(r.created_at) AS first_at FROM public.customer_reminder r "
                " WHERE r.customer_id=c.customer_id AND r.done_at IS NULL) o ON true "
                "LEFT JOIN LATERAL (SELECT content,created_at FROM public.customer_note x WHERE x.customer_id=c.customer_id AND x.way<>'SYSTEM' "
                " ORDER BY x.note_id DESC LIMIT 1) n ON true "
                f"WHERE {query} ORDER BY coalesce(o.asked,false) DESC,(c.next_contact_on<={TODAY}) DESC NULLS LAST,"
                "coalesce(c.next_contact_on::timestamptz,o.first_at),c.customer_id LIMIT 200", *query.values)
            total = await connection.fetchval(f"SELECT count(*) FROM {CUSTOMERS} WHERE {query}", *query.values)
            return {"total": total, "items": [{**basic(row, person), "due": bool(row["due"]), "reminders": json.loads(row["reminders"] or "[]"),
                                               "lastNote": row["last_note"], "notedAt": when(row["noted_at"])} for row in rows]}

    @staticmethod
    def _find(person, find) -> Query:
        query = Query(person)
        if find.search:
            query.where(f"{NAME} ILIKE {{0}} OR c.company ILIKE {{0}} OR a.display_name ILIKE {{0}} OR a.login_name ILIKE {{0}}", like(find.search))
            if re.fullmatch(r"\+?[0-9]{4,20}", find.search):
                query.conditions[-1] += f" OR right(c.phone,{len(find.search)})={query.value(find.search)}"
        if find.owner == "NONE":
            query.where("c.owner_id IS NULL")
        elif find.owner:
            query.where("c.owner_id={}", UUID(person.user_id if find.owner == "ME" else find.owner))
        if find.tier == "NONE":
            query.where("c.user_id IS NULL")
        elif find.tier:
            query.where("a.tier={}", find.tier)
        if find.stage:
            query.where("EXISTS(SELECT 1 FROM public.customer_deal d WHERE d.customer_id=c.customer_id AND d.stage={})", find.stage)
        if find.region:
            query.where("c.region={}", find.region)
        if find.tag:
            query.where("{}=ANY(c.tags)", find.tag)
        return query

    async def list(self, person, find, page: int) -> dict:
        async with self._open() as connection:
            await connection.execute("SELECT public.customer_sync()")
            query = self._find(person, find)
            total = await connection.fetchval(f"SELECT count(*) FROM {CUSTOMERS} WHERE {query}", *query.values)
            rows = await connection.fetch(
                f"SELECT {BASIC},(SELECT d.stage FROM public.customer_deal d WHERE d.customer_id=c.customer_id "
                f"ORDER BY d.closed_at IS NULL DESC,d.updated_at DESC LIMIT 1) AS stage FROM {CUSTOMERS} WHERE {query} "
                f"ORDER BY c.created_at DESC,c.customer_id LIMIT {PAGE} OFFSET {query.value((page - 1) * PAGE)}", *query.values)
            return {"total": total, "items": [{**basic(row, person), "stage": row["stage"]} for row in rows]}

    async def export(self, find, person) -> list[dict]:
        """Everything that fits the filters, phones included. Only for the owner."""
        async with self._open() as connection:
            await connection.execute("SELECT public.customer_sync()")
            query = self._find(person, find)
            rows = await connection.fetch(f"SELECT {BASIC} FROM {CUSTOMERS} WHERE {query} ORDER BY c.created_at DESC,c.customer_id", *query.values)
            return [{**basic(row, person), "phone": row["phone"]} for row in rows]

    async def detail(self, person, customer_id) -> dict:
        async with self._open() as connection:
            query = Query(person)
            query.where("c.customer_id={}", customer_id)
            row = await connection.fetchrow(f"SELECT {BASIC} FROM {CUSTOMERS} WHERE {query}", *query.values)
            if row is None:
                raise CustomerError("CUSTOMER_NOT_FOUND", 404)
            notes = await connection.fetch("SELECT * FROM public.customer_note WHERE customer_id=$1 ORDER BY note_id DESC LIMIT 200", customer_id)
            deals = await connection.fetch(f"SELECT {DEAL} FROM public.customer_deal d WHERE customer_id=$1 ORDER BY closed_at IS NULL DESC,d.created_at DESC LIMIT 100",
                                           customer_id)
            reminders = await connection.fetch("SELECT kind,detail,created_at FROM public.customer_reminder WHERE customer_id=$1 AND done_at IS NULL "
                                               "ORDER BY reminder_id", customer_id)
            usage, orders = None, []
            if row["user_id"]:
                usage = json.loads(await connection.fetchval("SELECT public.customer_usage($1)", row["user_id"]))
                orders = await connection.fetch("SELECT * FROM public.customer_order WHERE user_id=$1 ORDER BY created_at DESC LIMIT 50", row["user_id"])
            return {**basic(row, person), "usage": usage, "deals": [deal(item) for item in deals],
                    "reminders": [{"kind": item["kind"], "detail": item["detail"], "at": when(item["created_at"])} for item in reminders],
                    "notes": [{"id": item["note_id"], "way": item["way"], "content": item["content"], "by": item["by_name"],
                               "at": when(item["created_at"])} for item in notes],
                    "orders": [{"id": str(item["order_id"]), "kind": item["kind"], "amountFen": item["amount_fen"], "state": item["state"],
                                "gift": item["channel"] == "GIFT", "createdAt": when(item["created_at"]), "paidAt": when(item["paid_at"])} for item in orders]}

    async def create(self, person, body) -> str:
        async with self._open() as connection, connection.transaction():
            if body.phone:
                await self._phone_is_free(connection, body.phone)
            customer_id = await connection.fetchval(
                "INSERT INTO public.customer(name,company,region,phone,source,owner_id,owner_name) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING customer_id",
                body.name, body.company, body.region, body.phone, body.source, UUID(person.user_id), person.name)
            await self._note(connection, customer_id, "添加客户", person)
            return str(customer_id)

    @staticmethod
    async def _phone_is_free(connection, phone, but=None):
        """The same number twice means that two people follow up one customer without knowing it."""
        if await connection.fetchval("SELECT EXISTS(SELECT 1 FROM public.customer WHERE phone=$1 AND merged_into IS NULL AND customer_id IS DISTINCT FROM $2)",
                                     phone, but):
            raise CustomerError("CUSTOMER_PHONE_KNOWN", 409)

    async def change(self, person, customer_id, body) -> None:
        columns = {"name": "name", "company": "company", "region": "region", "phone": "phone", "tags": "tags",
                   "doNotContact": "do_not_contact", "nextContactOn": "next_contact_on"}
        async with self._change(person, customer_id) as (connection, row):
            fields = sorted(body.model_fields_set)
            if body.phone and body.phone != row["phone"]:
                await self._phone_is_free(connection, body.phone, customer_id)
            if row["user_id"] is None and body.name == "":
                raise CustomerError("CUSTOMER_NAME_REQUIRED")
            await connection.execute(
                "UPDATE public.customer SET updated_at=now()," + ",".join(f"{columns[field]}=${index}" for index, field in enumerate(fields, 2))
                + " WHERE customer_id=$1", customer_id, *(getattr(body, field) for field in fields))
            if body.doNotContact is not None and body.doNotContact != row["do_not_contact"]:
                await self._note(connection, customer_id, "标记为不再联系" if body.doNotContact else "恢复联系", person)
                if body.doNotContact:
                    await self._settle(connection, customer_id)

    @staticmethod
    async def _settle(connection, customer_id):
        await connection.execute("UPDATE public.customer_reminder SET done_at=now() WHERE customer_id=$1 AND done_at IS NULL", customer_id)

    async def note(self, person, customer_id, body) -> None:
        """What was said settles every open reminder; the next date brings the customer back."""
        async with self._change(person, customer_id) as (connection, _):
            await self._note(connection, customer_id, body.content, person, body.way)
            await connection.execute("UPDATE public.customer SET next_contact_on=$2,updated_at=now() WHERE customer_id=$1", customer_id, body.nextContactOn)
            await self._settle(connection, customer_id)

    async def dismiss(self, person, customer_id) -> None:
        async with self._change(person, customer_id) as (connection, _):
            await connection.execute(f"UPDATE public.customer SET next_contact_on=NULL,updated_at=now() WHERE customer_id=$1 AND next_contact_on<={TODAY}", customer_id)
            await self._settle(connection, customer_id)
            await self._note(connection, customer_id, "这次不用跟进", person)

    async def take(self, person, customer_id) -> None:
        async with self._open() as connection, connection.transaction():
            query = Query(person)
            query.where("c.customer_id={}", customer_id)
            row = await connection.fetchrow(f"SELECT c.owner_id FROM {CUSTOMERS} WHERE {query} FOR UPDATE OF c", *query.values)
            # A colleague was faster; the customer is no longer in this person's list.
            if row is None or row["owner_id"] is not None and str(row["owner_id"]) != person.user_id:
                raise CustomerError("CUSTOMER_TAKEN", 409)
            if row["owner_id"] is None:
                await self._give(connection, customer_id, person.user_id, person.name, f"{person.name}领取", person)

    async def _give(self, connection, customer_id, owner_id, name, note, person):
        await connection.execute("UPDATE public.customer SET owner_id=$2,owner_name=$3,updated_at=now() WHERE customer_id=$1",
                                 customer_id, UUID(owner_id) if owner_id else None, name)
        await self._note(connection, customer_id, note, person)

    async def assign(self, person, customer_id, owner_id) -> None:
        async with self._change(person, customer_id) as (connection, row):
            if owner_id == row["owner_id"]:
                return
            if owner_id is None:
                return await self._give(connection, customer_id, None, "", "放回待领取", person)
            people = [{"id": person.user_id, "name": person.name}, *await self._staff(connection)]
            colleague = next((item for item in people if item["id"] == str(owner_id)), None)
            if colleague is None:
                raise CustomerError("CUSTOMER_COLLEAGUE_UNKNOWN")
            await self._give(connection, customer_id, colleague["id"], colleague["name"], f"分给{colleague['name']}", person)

    async def phone(self, person, customer_id) -> str:
        async with self._change(person, customer_id) as (_, row):
            return row["phone"]

    async def message(self, person, customer_id, body) -> None:
        async with self._change(person, customer_id) as (connection, row):
            if row["do_not_contact"]:
                raise CustomerError("CUSTOMER_DO_NOT_CONTACT", 409)
            if row["user_id"] is None or not await connection.fetchval(
                    "SELECT public.user_message_direct($1,$2,$3,$4)", row["user_id"], str(body.key), body.title, body.detail):
                raise CustomerError("CUSTOMER_NOT_REACHABLE", 409)
            await self._note(connection, customer_id, f"发送小程序消息：{body.title}\n{body.detail}", person, "MESSAGE")

    async def merge(self, person, customer_id, into) -> None:
        """One person was added by hand and registered later: everything moves to the registered one."""
        if customer_id == into:
            raise CustomerError("CUSTOMER_MERGE_REFUSED")
        async with self._open() as connection, connection.transaction():
            rows = {row["customer_id"]: row for row in await connection.fetch(
                "SELECT * FROM public.customer WHERE customer_id=ANY($1::uuid[]) AND merged_into IS NULL ORDER BY customer_id FOR UPDATE", [customer_id, into])}
            old, new = rows.get(customer_id), rows.get(into)
            if old is None or new is None or old["user_id"] is not None or new["user_id"] is None:
                raise CustomerError("CUSTOMER_MERGE_REFUSED")
            for table in ("customer_note", "customer_deal"):
                await connection.execute(f"UPDATE public.{table} SET customer_id=$2 WHERE customer_id=$1", customer_id, into)
            await self._settle(connection, customer_id)
            await connection.execute(
                "UPDATE public.customer n SET name=coalesce(nullif(n.name,''),o.name),company=coalesce(nullif(n.company,''),o.company),"
                "region=coalesce(nullif(n.region,''),o.region),phone=coalesce(nullif(n.phone,''),o.phone),"
                "tags=(SELECT coalesce(array_agg(tag),'{}') FROM (SELECT DISTINCT tag FROM unnest(n.tags||o.tags) tag ORDER BY 1 LIMIT 20) t),"
                "owner_id=coalesce(n.owner_id,o.owner_id),owner_name=CASE WHEN n.owner_id IS NULL THEN o.owner_name ELSE n.owner_name END,"
                "next_contact_on=least(n.next_contact_on,o.next_contact_on),do_not_contact=n.do_not_contact OR o.do_not_contact,updated_at=now() "
                "FROM public.customer o WHERE n.customer_id=$2 AND o.customer_id=$1", customer_id, into)
            await connection.execute("UPDATE public.customer SET merged_into=$2,phone='',next_contact_on=NULL,updated_at=now() WHERE customer_id=$1", customer_id, into)
            await self._note(connection, into, f"合并了手工添加的客户“{old['name']}”", person)

    async def deals(self, person, stage: str, owner: str, page: int) -> dict:
        async with self._open() as connection:
            query = Query(person)
            if owner == "NONE":
                query.where("c.owner_id IS NULL")
            elif owner:
                query.where("c.owner_id={}", UUID(person.user_id if owner == "ME" else owner))
            source = f"{CUSTOMERS} JOIN public.customer_deal d ON d.customer_id=c.customer_id"
            totals = await connection.fetch(f"SELECT d.stage,count(*) AS deals,coalesce(sum(d.amount_fen),0)::bigint AS fen FROM {source} WHERE {query} GROUP BY 1", *query.values)
            if stage == "OPEN":
                query.where("d.closed_at IS NULL")
            elif stage:
                query.where("d.stage={}", stage)
            total = await connection.fetchval(f"SELECT count(*) FROM {source} WHERE {query}", *query.values)
            rows = await connection.fetch(f"SELECT {BASIC},{DEAL} FROM {source} WHERE {query} ORDER BY d.closed_at IS NULL DESC,d.updated_at DESC,d.deal_id "
                                          f"LIMIT {PAGE} OFFSET {query.value((page - 1) * PAGE)}", *query.values)
            return {"total": total, "stages": {row["stage"]: {"count": row["deals"], "amountFen": row["fen"]} for row in totals},
                    "items": [{**deal(row), "customer": basic(row, person)} for row in rows]}

    async def add_deal(self, person, customer_id, body) -> None:
        async with self._change(person, customer_id) as (connection, _):
            await connection.execute("INSERT INTO public.customer_deal(customer_id,wants,detail,amount_fen,stage) VALUES($1,$2,$3,$4,'NEW')",
                                     customer_id, body.wants, body.detail, body.amountFen)
            await self._note(connection, customer_id, f"新增商机：{WANTS[body.wants]}", person)

    async def change_deal(self, person, customer_id, deal_id, body) -> None:
        async with self._change(person, customer_id) as (connection, _):
            settings = (await self._settings(connection))["content"]
            titles = {**{step["key"]: step["title"] for step in settings["steps"]}, **CLOSED}
            old = await connection.fetchrow("SELECT * FROM public.customer_deal WHERE deal_id=$1 AND customer_id=$2 FOR UPDATE", deal_id, customer_id)
            if old is None:
                raise CustomerError("CUSTOMER_DEAL_NOT_FOUND", 404)
            if body.stage not in titles or (body.stage == "LOST") != bool(body.lostReason):
                raise CustomerError("CUSTOMER_DEAL_INVALID")
            await connection.execute(
                "UPDATE public.customer_deal SET wants=$2,detail=$3,amount_fen=$4,stage=$5,lost_reason=$6,"
                "closed_at=CASE WHEN $5 IN ('WON','LOST') THEN coalesce(closed_at,now()) END,updated_at=now() WHERE deal_id=$1",
                deal_id, body.wants, body.detail, body.amountFen, body.stage, body.lostReason)
            if body.stage != old["stage"]:
                await self._note(connection, customer_id, f"{WANTS[body.wants]}：{titles.get(old['stage'], '—')} 改为 {titles[body.stage]}"
                                 + (f"（{body.lostReason}）" if body.lostReason else ""), person)

    async def save_settings(self, person, body) -> dict:
        async with self._open() as connection, connection.transaction():
            now = await connection.fetchrow("SELECT revision FROM public.customer_settings FOR UPDATE")
            if now["revision"] != body.expectedRevision:
                raise CustomerError("CUSTOMER_SETTINGS_CHANGED", 409)
            content = body.content.model_dump(mode="json")
            used = await connection.fetchval("SELECT EXISTS(SELECT 1 FROM public.customer_deal WHERE closed_at IS NULL AND stage<>ALL($1::text[]))",
                                             [step["key"] for step in content["steps"]])
            if used:
                raise CustomerError("CUSTOMER_STEP_IN_USE", 409)
            if content["assignTo"] and content["assignTo"] not in [row["id"] for row in await self._staff(connection)]:
                raise CustomerError("CUSTOMER_COLLEAGUE_UNKNOWN")
            # The next round looks with the new rules at once.
            await connection.execute("UPDATE public.customer_settings SET revision=revision+1,content=$1::jsonb,updated_at=now(),updated_by=$2,"
                                     "collected_at='-infinity'", json.dumps(content, ensure_ascii=False), UUID(person.user_id))
        return await self.options(person)
