"""What everybody in the hall may see of a listing, and how its money lines are written. The two routers only add who is asking.

Every answer about a listing goes through `card`: this is the one place that decides between the generated name and the real one."""
from __future__ import annotations

from datetime import date, timedelta
import json
from uuid import UUID

from ..build_records.routes import refuse
from ..energy_map.regions import full_name
from ..settlement.rules import BEIJING, fee, today
from . import rules

FINAL = ("ENDED", "WITHDRAWN")
# $1 is who asks; nobody (NULL) for our staff.
ROWS = """SELECT l.*,coalesce(p.name,f.name) AS name,coalesce(p.kind,f.kind) AS kind,coalesce(p.place,f.place,'') AS place,coalesce(p.region_code,f."regionCode") AS region_code,
 coalesce(p.longitude,f.longitude) AS longitude,coalesce(p.latitude,f.latitude) AS latitude,coalesce(p.pv_kw,f."pvKw",0) AS pv_kw,coalesce(p.wind_kw,f."windKw",0) AS wind_kw,
 coalesce(p.storage_kwh,f."storageKwh",0) AS storage_kwh,p.retired_on,coalesce(p.owner_user_id=$1,false) AS own,m.role AS team_role,
 coalesce(d.held,0)::bigint AS held_fen,EXISTS(SELECT 1 FROM public.hall_access a WHERE a.listing_id=l.listing_id AND a.user_id=$1 AND a.way='INVITE') AS invited,
 (SELECT a.reference FROM public.hall_access a WHERE a.listing_id=l.listing_id AND a.user_id=$1 AND a.way='DEPOSIT') AS reference,
 EXISTS(SELECT 1 FROM public.hall_quote q WHERE q.listing_id=l.listing_id AND q.user_id=$1) AS quoted,
 EXISTS(SELECT 1 FROM public.hall_quote q WHERE q.listing_id=l.listing_id AND q.user_id=$1 AND q.state='CHOSEN') AS chosen,
 EXISTS(SELECT 1 FROM public.hall_holder h WHERE h.listing_id=l.listing_id AND h.user_id=$1 AND h.removed_at IS NULL) AS holds,
 EXISTS(SELECT 1 FROM public.hall_holder h WHERE h.listing_id=l.listing_id AND h.user_id=$1 AND h.removed_at IS NULL AND h.accepted_at IS NOT NULL) AS works,
 CASE WHEN l.project_id IS NULL THEN f."gridOn" ELSE (SELECT CASE WHEN bool_and(s.confirmed_at IS NOT NULL) THEN (max(s.confirmed_at) AT TIME ZONE 'Asia/Shanghai')::date END
  FROM public.build_step s WHERE s.project_id=l.project_id AND s.work_order_id IS NULL AND s.mark='GRID') END AS grid_on
 FROM public.hall_listing l LEFT JOIN public.platform_project p ON p.project_id=l.project_id
 LEFT JOIN LATERAL jsonb_to_record(l.sample_project) AS f(name text,kind text,place text,"regionCode" text,longitude numeric,latitude numeric,"pvKw" numeric,"windKw" numeric,"storageKwh" numeric,"gridOn" date) ON true
 LEFT JOIN public.team_member m ON m.user_id=$1 AND m.team_id=p.team_id
 LEFT JOIN LATERAL (SELECT sum(x.amount_fen) AS held FROM public.hall_access a JOIN public.hall_money x USING(access_id) WHERE a.listing_id=l.listing_id AND a.user_id=$1) d ON true """
# A listing that is no longer open to everybody is still there for whoever takes part in it. The invented ones show every state.
SEEN = "SELECT * FROM (" + ROWS + ") r WHERE (own OR team_role IS NOT NULL OR reference IS NOT NULL OR invited OR quoted OR holds OR state='LISTED' OR project_id IS NULL)"


def decoded(value):
    return json.loads(value) if isinstance(value, str) else value


def iso(value):
    return value.isoformat() if value else None


def who(row) -> str:
    """OWNER: the owner of the project or who manages its team. TEAM: another member. OPEN: deposit received or invited, may quote;
    also whom the owner chose, for good and without the deposit, unless the choice is taken back before signing (the quote is then OPEN again).
    ROLE: holds a role and has confirmed it; sees the project it works on, but may not quote. OTHER: everybody else, also who was only offered a role."""
    if row["own"] or row["team_role"] in ("OWNER", "ADMIN"):
        return "OWNER"
    if row["team_role"]:
        return "TEAM"
    if row["chosen"] or row["invited"] or row["held_fen"] >= row["deposit_fen"]:
        return "OPEN"
    return "ROLE" if row["works"] else "OTHER"


def card(row, staff=False) -> dict:
    asks = "STAFF" if staff else who(row)
    code, capacity, clear = rules.district(row["region_code"]), rules.size(row["pv_kw"], row["wind_kw"], row["storage_kwh"]), asks != "OTHER"
    generated = rules.generated(code, row["kind"], capacity)
    answer = {"id": str(row["listing_id"]), "no": row["listing_no"], "sample": row["project_id"] is None, "state": row["state"], "sought": row["sought"], "kind": row["kind"], "size": capacity,
              "regionCode": code, "region": full_name(code), "title": row["name"] if clear else generated, "clear": clear, "who": asks, "brokerageFen": row["brokerage_fen"],
              "firstBps": row["first_bps"], "firstFen": fee(row["brokerage_fen"], row["first_bps"]), "depositFen": row["deposit_fen"], "quoteUntil": iso(row["quote_until"]),
              "canQuote": asks == "OPEN" and row["state"] == "LISTED" and row["quote_until"] >= today(), "chosen": row["chosen"], "asked": row["reference"] is not None}
    if clear:
        answer |= {"generated": generated, "place": row["place"], "longitude": float(row["longitude"]) if row["longitude"] is not None else None,
                   "latitude": float(row["latitude"]) if row["latitude"] is not None else None, "note": row["note"], "owner": row["person"], "pvKw": float(row["pv_kw"]),
                   "windKw": float(row["wind_kw"]), "storageKwh": float(row["storage_kwh"])}
    if asks in ("OWNER", "TEAM", "STAFF"):
        answer |= {"projectId": str(row["project_id"]) if row["project_id"] else None, "answer": row["answer"]}
    return answer


async def event(connection, listing: UUID, what: str, person: str, staff=False, note=""):
    await connection.execute("INSERT INTO public.hall_event(listing_id,what,person,staff,note) VALUES($1,$2,$3,$4,$5)", listing, what, person, staff, note)


async def published(connection):
    row = await connection.fetchrow("SELECT rule_id,content FROM public.hall_rule WHERE region_code IS NULL AND published_at IS NOT NULL ORDER BY rule_id DESC LIMIT 1")
    return (row["rule_id"], decoded(row["content"])) if row else (None, None)


async def rule_of(connection, row) -> dict | None:
    """The locked rule of a signed listing, before that the one that holds now."""
    if row["rule_id"] is None:
        return (await published(connection))[1]
    return decoded(await connection.fetchval("SELECT content FROM public.hall_rule WHERE rule_id=$1", row["rule_id"]))


async def one(connection, listing: UUID, user: UUID | None, *states: str, lock=False):
    """The listing as this person may know it; for our staff without a person. `states`: in which of them the call makes sense."""
    if lock:
        await connection.execute("SELECT 1 FROM public.hall_listing WHERE listing_id=$1 FOR UPDATE", listing)
    row = await connection.fetchrow((SEEN + " AND " if user else "SELECT * FROM (" + ROWS + ") r WHERE ") + "listing_id=$2", user, listing)
    if row is None:
        refuse(404, "PROJECT_HALL_UNKNOWN")
    if states and row["state"] not in states:
        refuse(409, "PROJECT_HALL_STATE")
    return row


async def move(connection, listing: UUID, state: str):
    await connection.execute("UPDATE public.hall_listing SET state=$2,updated_at=now() WHERE listing_id=$1", listing, state)


async def team_of(connection, user: UUID | None) -> str:
    return await connection.fetchval("SELECT t.name FROM public.team_member m JOIN public.team t USING(team_id) WHERE m.user_id=$1", user) or ""


# ── Roles ──
async def holders(connection, listing: UUID):
    return await connection.fetch("SELECT * FROM public.hall_holder WHERE listing_id=$1 AND removed_at IS NULL ORDER BY created_at", listing)


async def add_holder(connection, row, role: str, user: UUID | None, person: str, accepted: bool):
    rule = await rule_of(connection, row)
    if rule is None:
        refuse(409, "PROJECT_HALL_NO_RULE")
    if role == rules.US or role not in {item["key"] for item in rule["roles"]}:
        refuse(422, "PROJECT_HALL_ROLE_UNKNOWN")
    if await connection.fetchval("SELECT 1 FROM public.hall_holder WHERE listing_id=$1 AND role_key=$2 AND removed_at IS NULL", row["listing_id"], role):
        refuse(409, "PROJECT_HALL_ROLE_TAKEN")
    return await connection.fetchval("INSERT INTO public.hall_holder(listing_id,role_key,user_id,person,accepted_at) VALUES($1,$2,$3,$4,CASE WHEN $5 THEN now() END) RETURNING holder_id",
                                     row["listing_id"], role, user, person, accepted)


async def remove_holder(connection, row, holder: UUID, by: str, staff: bool, instead: tuple[UUID, str] | None = None):
    """Takes a role back. What was already due for it goes to who comes instead, otherwise to the fallback role; only our staff may do that, and not after a payout."""
    old = await connection.fetchrow("SELECT * FROM public.hall_holder WHERE listing_id=$1 AND holder_id=$2 AND removed_at IS NULL", row["listing_id"], holder)
    if old is None:
        refuse(404, "PROJECT_HALL_ROLE_UNKNOWN")
    lines = await open_shares(connection, row["listing_id"], "holder_id=$2", holder)
    if lines and not staff:
        refuse(409, "PROJECT_HALL_SHARES_BOOKED")
    if await paid(connection, holder):
        refuse(409, "PROJECT_HALL_SHARE_PAID")
    await connection.execute("UPDATE public.hall_holder SET removed_at=now() WHERE holder_id=$1", holder)
    new = await add_holder(connection, row, old["role_key"], *instead, False) if instead else None
    for line in lines:
        await connection.execute("INSERT INTO public.hall_money(listing_id,kind,amount_fen,day,user_id,person,team_name,of_role,role_key,holder_id,due_on,receipt_id,note,changed_by) "
                                 "VALUES($1,'SHARE_DUE',$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'换人',$12)", row["listing_id"], -line["fen"], line["day"], old["user_id"], old["person"], line["team_name"],
                                 line["of_role"], line["role_key"], holder, line["due_on"], line["receipt_id"], by)
        if new:
            target = {"key": old["role_key"], "holder": new, "user": instead[0], "person": instead[1]}
        else:
            target = await holder_of(connection, row, (await rule_of(connection, row))["fallback"])
        await due(connection, row["listing_id"], line["receipt_id"], line["of_role"], target, line["fen"], line["day"], line["due_on"], by)


async def holder_of(connection, row, role: str) -> dict:
    if role == rules.US:
        return {"key": role, "holder": None, "user": None, "person": ""}
    found = await connection.fetchrow("SELECT * FROM public.hall_holder WHERE listing_id=$1 AND role_key=$2 AND removed_at IS NULL", row["listing_id"], role)
    if found is None:
        refuse(409, "PROJECT_HALL_FALLBACK_OPEN")
    return {"key": role, "holder": found["holder_id"], "user": found["user_id"], "person": found["person"]}


# ── Money ──
async def open_shares(connection, listing: UUID, which: str, value: UUID):
    """The due shares that still stand after everything that was taken back."""
    return await connection.fetch(f"SELECT receipt_id,holder_id,of_role,role_key,due_on,day,max(user_id::text)::uuid AS user_id,max(person) AS person,max(team_name) AS team_name,sum(amount_fen)::bigint AS fen "
                                  f"FROM public.hall_money WHERE listing_id=$1 AND kind='SHARE_DUE' AND {which} GROUP BY receipt_id,holder_id,of_role,role_key,due_on,day HAVING sum(amount_fen)<>0", listing, value)


async def paid(connection, holder: UUID | None, listing: UUID | None = None) -> int:
    """What was sent to a holder; without one, what our company took as 运营机构 of a listing."""
    return await connection.fetchval("SELECT coalesce(sum(amount_fen),0)::bigint FROM public.hall_money WHERE kind='SHARE_PAID' AND CASE WHEN $1::uuid IS NULL THEN holder_id IS NULL AND listing_id=$2 ELSE holder_id=$1 END", holder, listing)


async def due(connection, listing: UUID, receipt: UUID, of_role: str, target: dict, fen: int, day: date, due_on: date, by: str):
    await connection.execute("INSERT INTO public.hall_money(listing_id,kind,amount_fen,day,user_id,person,team_name,of_role,role_key,holder_id,due_on,receipt_id,changed_by) VALUES($1,'SHARE_DUE',$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)",
                             listing, fen, day, target["user"], target["person"], await team_of(connection, target["user"]), of_role, target["key"], target["holder"], due_on, receipt, by)


async def total(connection, listing: UUID, kind: str) -> int:
    return await connection.fetchval("SELECT coalesce(sum(amount_fen),0)::bigint FROM public.hall_money WHERE listing_id=$1 AND kind=$2", listing, kind)


async def receive(connection, row, amount: int, day: date, bank_ref: str, note: str, by: str):
    """A receipt of the 居间费: first our technical service fee, then every role by its ratio."""
    listing, rule = row["listing_id"], await rule_of(connection, row)
    received = await total(connection, listing, "BROKERAGE_IN")
    if received + amount > row["brokerage_fen"]:
        refuse(409, "PROJECT_HALL_TOO_MUCH")
    payer = await connection.fetchrow("SELECT user_id,person,team_name FROM public.hall_quote WHERE listing_id=$1 AND state='CHOSEN'", listing)
    receipt = await connection.fetchval("INSERT INTO public.hall_money(listing_id,kind,amount_fen,day,user_id,person,team_name,bank_ref,note,changed_by) VALUES($1,'BROKERAGE_IN',$2,$3,$4,$5,$6,$7,$8,$9) RETURNING line_id",
                                        listing, amount, day, payer["user_id"], payer["person"], payer["team_name"], bank_ref, note, by)
    held = {item["role_key"] for item in await holders(connection, listing)}
    cut, parts = rules.shares(rule, row["brokerage_fen"], received, await total(connection, listing, "PLATFORM_FEE"), amount, held)
    if cut:
        await connection.execute("INSERT INTO public.hall_money(listing_id,kind,amount_fen,day,receipt_id,changed_by) VALUES($1,'PLATFORM_FEE',$2,$3,$4,$5)", listing, cut, day, receipt, by)
    for of_role, role, fen in parts:
        await due(connection, listing, receipt, of_role, await holder_of(connection, row, role), fen, day, day + timedelta(days=rule["payDays"]), by)


async def take_back(connection, row, line: UUID, note: str, by: str):
    """A wrong entry gets its opposite; a wrong receipt takes the fee and the shares that came from it along."""
    old = await connection.fetchrow("SELECT * FROM public.hall_money WHERE listing_id=$1 AND line_id=$2 AND kind IN ('DEPOSIT_IN','DEPOSIT_BACK','BROKERAGE_IN','SHARE_PAID') AND reverses IS NULL", row["listing_id"], line)
    if old is None:
        refuse(404, "PROJECT_HALL_LINE_UNKNOWN")
    if await connection.fetchval("SELECT 1 FROM public.hall_money WHERE reverses=$1", line):
        refuse(409, "PROJECT_HALL_LINE_BACK")
    if old["kind"] == "DEPOSIT_IN" and await held_deposit(connection, old["access_id"]) < old["amount_fen"]:
        refuse(409, "PROJECT_HALL_DEPOSIT_GONE")
    await connection.execute("INSERT INTO public.hall_money(listing_id,kind,amount_fen,day,user_id,person,team_name,access_id,role_key,holder_id,reverses,note,changed_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)",
                             row["listing_id"], old["kind"], -old["amount_fen"], today(), old["user_id"], old["person"], old["team_name"], old["access_id"], old["role_key"], old["holder_id"], line, note, by)
    if old["kind"] == "BROKERAGE_IN":
        for share in await open_shares(connection, row["listing_id"], "receipt_id=$2", line):
            await connection.execute("INSERT INTO public.hall_money(listing_id,kind,amount_fen,day,user_id,person,team_name,of_role,role_key,holder_id,due_on,receipt_id,note,changed_by) VALUES($1,'SHARE_DUE',$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)",
                                     row["listing_id"], -share["fen"], share["day"], share["user_id"], share["person"], share["team_name"], share["of_role"], share["role_key"], share["holder_id"], share["due_on"], line, note, by)
        cut = await connection.fetchval("SELECT coalesce(sum(amount_fen),0)::bigint FROM public.hall_money WHERE receipt_id=$1 AND kind='PLATFORM_FEE'", line)
        if cut:
            await connection.execute("INSERT INTO public.hall_money(listing_id,kind,amount_fen,day,receipt_id,note,changed_by) VALUES($1,'PLATFORM_FEE',$2,$3,$4,$5,$6)", row["listing_id"], -cut, today(), line, note, by)
        if await connection.fetchval("SELECT 1 FROM public.hall_money WHERE listing_id=$1 AND kind IN ('SHARE_DUE','SHARE_PAID') GROUP BY holder_id "
                                     "HAVING sum(CASE kind WHEN 'SHARE_DUE' THEN amount_fen ELSE -amount_fen END)<0", row["listing_id"]):
            refuse(409, "PROJECT_HALL_SHARE_PAID")   # Undoes everything above.


async def held_deposit(connection, access: UUID) -> int:
    return await connection.fetchval("SELECT coalesce(sum(amount_fen),0)::bigint FROM public.hall_money WHERE access_id=$1", access)


async def share_views(connection, row) -> list[dict]:
    """Every role of the rule: who holds it, how far the work is, what is due and what was paid. The caller picks what may be shown."""
    rule = await rule_of(connection, row)
    if rule is None:
        return []
    lines = await connection.fetch("SELECT * FROM public.hall_money WHERE listing_id=$1 AND kind IN ('SHARE_DUE','SHARE_PAID') ORDER BY day,created_at", row["listing_id"])
    of, found = {item["role_key"]: item for item in await holders(connection, row["listing_id"])}, []
    for role in rule["roles"]:
        holder = of.get(role["key"])
        us, key = role["key"] == rules.US, holder["holder_id"] if holder and role["key"] != rules.US else None
        mine = [line for line in lines if line["role_key"] == role["key"] and line["holder_id"] == key] if us or holder else []
        checked = holder["checked_at"].astimezone(BEIJING).date() if holder and holder["checked_at"] else None
        given, dues = sum(line["amount_fen"] for line in mine if line["kind"] == "SHARE_PAID"), {}
        for line in mine:
            if line["kind"] == "SHARE_DUE":
                at = (line["receipt_id"], line["due_on"], line["day"])
                dues[at] = dues.get(at, 0) + line["amount_fen"]
        whole, rest, pay_by = sum(dues.values()), given, None
        for (_, until, _), fen in sorted(dues.items(), key=lambda item: item[0][1]):
            if fen <= 0:
                continue
            if rest >= fen:
                rest -= fen
                continue
            # A share that was held is to be paid within the same days after its work was confirmed.
            pay_by = max(until, checked + timedelta(days=rule["payDays"])) if checked else until
            break
        found.append({"role": role["key"], "name": role["name"], "bps": role["bps"], "locked": row["rule_id"] is not None, "us": us, "holder": str(holder["holder_id"]) if holder else None,
                      "userId": str(holder["user_id"]) if holder and holder["user_id"] else None, "person": holder["person"] if holder else "", "team": next((line["team_name"] for line in reversed(mine) if line["team_name"]), ""),
                      "accepted": bool(us or holder and holder["accepted_at"]), "doneAt": iso(holder["done_at"]) if holder else None, "checkedAt": iso(holder["checked_at"]) if holder else None,
                      "dueFen": whole, "paidFen": given, "openFen": whole - given if checked else 0, "heldFen": 0 if checked else whole - given, "payBy": iso(pay_by),
                      "paidOn": iso(max((line["day"] for line in mine if line["kind"] == "SHARE_PAID" and line["amount_fen"] > 0 and not any(back["reverses"] == line["line_id"] for back in mine)), default=None))})
    return found


async def received(connection, listing: UUID) -> dict:
    rows = await connection.fetch("SELECT day,amount_fen FROM public.hall_money m WHERE listing_id=$1 AND kind='BROKERAGE_IN' AND reverses IS NULL AND NOT EXISTS(SELECT 1 FROM public.hall_money b WHERE b.reverses=m.line_id) ORDER BY day,created_at", listing)
    return {"receivedFen": sum(line["amount_fen"] for line in rows), "receipts": [{"day": iso(line["day"]), "fen": line["amount_fen"]} for line in rows]}


async def file_views(connection, listing: UUID, which: str, *values) -> list[dict]:
    rows = await connection.fetch(f"SELECT * FROM public.hall_file WHERE listing_id=$1 AND void_at IS NULL AND {which} ORDER BY uploaded_at,file_id", listing, *values)
    return [{"id": str(row["file_id"]), "kind": row["kind"], "name": row["name"], "mime": row["mime"], "bytes": row["bytes"], "sha256": row["sha256"], "released": row["released"],
             "quote": str(row["quote_id"]) if row["quote_id"] else None, "onServer": row["content_gone_at"] is None, "keepUntil": iso(row["keep_until"])} for row in rows]


async def quote_views(connection, row, user: UUID | None, everything: bool) -> list[dict]:
    """All quotes for the owner and our staff; whoever quotes sees only the own ones."""
    rows = await connection.fetch("SELECT * FROM public.hall_quote WHERE listing_id=$1 AND ($2 AND state IN ('OPEN','CHOSEN') OR NOT $2 AND user_id=$3) ORDER BY state='CHOSEN' DESC,created_at DESC", row["listing_id"], everything, user)
    files = await file_views(connection, row["listing_id"], "quote_id=ANY($2::uuid[])", [item["quote_id"] for item in rows])
    return [{"id": str(item["quote_id"]), "person": item["person"], "team": item["team_name"], "amountFen": item["amount_fen"], "days": item["days"], "note": item["note"], "state": item["state"], "mine": item["user_id"] == user,
             "at": iso(item["created_at"]), "files": [file for file in files if file["quote"] == str(item["quote_id"])]} for item in rows]


async def detail(connection, row, user: UUID | None) -> dict:
    """One listing with everything that this person may know of it, and nothing else."""
    staff, asks = user is None, "STAFF" if user is None else who(row)
    manages, listing = asks in ("OWNER", "STAFF"), row["listing_id"]
    answer = card(row, staff) | {"files": [], "quotes": await quote_views(connection, row, user, manages), "gridOn": None, "money": None, "roles": [], "account": None, "reference": row["reference"], "heldFen": row["held_fen"]}
    if asks != "OTHER":
        answer["files"] = await file_views(connection, listing, "quote_id IS NULL" + ("" if asks in ("OWNER", "TEAM", "STAFF") else " AND released"))
    roles = await share_views(connection, row)
    if manages or asks == "TEAM" or row["chosen"] or row["holds"]:
        answer["gridOn"], answer["money"], answer["signedOn"] = iso(row["grid_on"]), await received(connection, listing), iso(row["signed_on"])
    if staff:
        answer["roles"] = roles
    else:
        # Ratio and money of a role are for its holder; the owner sees who does what.
        open_ = ("role", "name", "us", "holder", "person", "accepted", "doneAt", "checkedAt")
        answer["roles"] = [role | {"mine": True} if role["userId"] == str(user) else {key: role[key] for key in open_} | {"mine": False} for role in roles if manages or role["userId"] == str(user)]
    rule = (await published(connection))[1]
    if rule and (row["reference"] or row["chosen"] or staff):
        answer["account"] = rule["account"]
    if manages:
        answer["people"] = [] if staff else await people(connection, row)
        answer["events"] = [{"what": item["what"], "person": item["person"], "staff": item["staff"], "note": item["note"], "at": iso(item["at"])}
                            for item in await connection.fetch("SELECT * FROM public.hall_event WHERE listing_id=$1 ORDER BY event_id", listing)]
        answer["access"] = [{"id": str(item["access_id"]), "person": item["person"], "way": item["way"], "open": item["way"] == "INVITE" or item["held"] >= row["deposit_fen"]}
                            | ({"reference": item["reference"], "heldFen": item["held"], "userId": str(item["user_id"]) if item["user_id"] else None} if staff else {}) for item in await connection.fetch(
            "SELECT a.*,(SELECT coalesce(sum(m.amount_fen),0)::bigint FROM public.hall_money m WHERE m.access_id=a.access_id) AS held FROM public.hall_access a WHERE a.listing_id=$1 ORDER BY a.created_at", listing)]
    return answer


async def people(connection, row) -> list[dict]:
    """Whom the owner may give a role without a code: the own team, and who already takes part. Only accounts that were let into the hall have a name here."""
    rows = await connection.fetch("SELECT user_id,public.hall_person(user_id) AS name FROM (SELECT owner_user_id AS user_id FROM public.platform_project WHERE project_id=$1 "
                                  "UNION SELECT m.user_id FROM public.team_member m JOIN public.platform_project p USING(team_id) WHERE p.project_id=$1 "
                                  "UNION SELECT user_id FROM public.hall_access WHERE listing_id=$2) x WHERE user_id IS NOT NULL", row["project_id"], row["listing_id"])
    return sorted(({"id": str(item["user_id"]), "name": item["name"]} for item in rows if item["name"]), key=lambda item: item["name"])
