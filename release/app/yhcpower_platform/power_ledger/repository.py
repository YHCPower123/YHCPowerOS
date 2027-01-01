"""Projects, meters, rights and records in the database. Records are only ever added."""
from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
import json
import time

import asyncpg
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

from ..database import connect as pooled_connect
from . import carbon, ledger, samples
from .ledger import LedgerError

DAYS = 62
MISSING = LedgerError("POWER_LEDGER_NOT_FOUND", 404)
VALID = "NOT EXISTS(SELECT 1 FROM public.power_entry later WHERE later.project_id=e.project_id AND later.replaces=e.seq)"

LATEST = "SELECT end_at FROM public.power_entry WHERE project_id=p.project_id AND replaces IS NULL ORDER BY start_at DESC LIMIT 1"


def moment(at: int) -> datetime:
    return datetime.fromtimestamp(at, timezone.utc)


def seconds(value: datetime) -> int:
    return int(value.timestamp())


def decoded(value):
    return json.loads(value) if isinstance(value, str) else value


def month_of(day: date) -> str:
    return day.isoformat()[:7]


class PowerLedgerRepository:
    def __init__(self, database_url: str, clock=time.time):
        self.database_url, self.clock = database_url, clock

    async def _run(self, action, *, write=False):
        connection = None
        try:
            connection = await pooled_connect(self.database_url, timeout=5, command_timeout=30)
            if not write:
                return await action(connection)
            async with connection.transaction():
                return await action(connection)
        except asyncpg.UniqueViolationError as error:
            raise LedgerError({"industry_company_code": "COMPANY_EXISTS", "power_green_use_document": "POWER_GREEN_USED_TWICE",
                               "power_green_use_left": "POWER_GREEN_USED_TWICE", "power_green_use_spent": "POWER_GREEN_USED_TWICE"}.get(error.constraint_name, "POWER_LEDGER_CONFLICT"), 409) from None
        except (asyncpg.ForeignKeyViolationError, asyncpg.CheckViolationError, asyncpg.DataError):
            raise LedgerError("POWER_LEDGER_INVALID") from None
        except (asyncpg.PostgresError, OSError, TimeoutError):
            raise LedgerError("POWER_LEDGER_UNAVAILABLE", 503) from None
        finally:
            if connection is not None:
                await connection.close()

    # Records

    async def _add(self, c, project_id, key: str, entries: list[ledger.Written]):
        await c.copy_records_to_table("power_entry", schema_name="public",
            columns=("project_id", "seq", "day", "start_at", "end_at", "replaces", "body", "fingerprint", "key_id", "signature"),
            records=[(project_id, e.seq, e.day, moment(e.start), moment(e.end), e.replaces, e.body, e.fingerprint, key, e.signature) for e in entries])
        await c.copy_records_to_table("power_reading", schema_name="public", columns=("project_id", "seq", "role", "start_wh", "end_wh"),
            records=[(project_id, e.seq, role, a, b) for e in entries for role, (a, b) in e.readings.items()])

    async def _close_days(self, c, project_id):
        """Sums up every finished day that has new records."""
        for row in await c.fetch(
                "SELECT e.day,max(e.seq) last,count(*) records FROM public.power_entry e WHERE e.project_id=$1 "
                "AND e.day<(SELECT (end_at AT TIME ZONE 'Asia/Shanghai')::date FROM public.power_entry WHERE project_id=$1 AND replaces IS NULL ORDER BY start_at DESC LIMIT 1) "
                "GROUP BY e.day HAVING max(e.seq)>coalesce((SELECT max(d.last_seq) FROM public.power_day d WHERE d.project_id=$1 AND d.day=e.day),0) ORDER BY e.day", project_id):
            found = await c.fetch("SELECT body,fingerprint FROM public.power_entry WHERE project_id=$1 AND day=$2 ORDER BY seq", project_id, row["day"])
            await c.execute("INSERT INTO public.power_day(project_id,day,revision,records,last_seq,root,sums) VALUES($1,$2,"
                            "1+coalesce((SELECT max(revision) FROM public.power_day WHERE project_id=$1 AND day=$2),0),$3,$4,$5,$6::jsonb)",
                            project_id, row["day"], row["records"], row["last"], ledger.root([r["fingerprint"] for r in found]),
                            json.dumps(ledger.sums([json.loads(r["body"]) for r in found])))

    async def keep_samples(self):
        """Brings the made-up stations up to the last full quarter of an hour. Another process may be at it already."""
        now = int(self.clock()) // ledger.STEP * ledger.STEP

        async def work(c):
            fresh = await c.fetchval(f"SELECT count(*) FROM public.platform_project p WHERE p.sample AND ({LATEST})>=$1", moment(now - 7200 if self._in_gap(now) else now))
            if fresh >= len(samples.SAMPLES) or not await c.fetchval("SELECT pg_try_advisory_xact_lock(hashtextextended('power-ledger-samples',0))"):
                return
            for sample in samples.SAMPLES:
                await self._keep_sample(c, sample, now)
        await self._run(work, write=True)

    @staticmethod
    def _in_gap(now: int) -> bool:
        return ledger.day_of(now).day == 8 and 13 * 3600 < (now + 8 * 3600) % 86400 < 15 * 3600

    async def _keep_sample(self, c, sample: samples.Sample, now: int):
        today = ledger.day_of(now)
        this_month = today.replace(day=1)
        project_id = await c.fetchval("SELECT project_id FROM public.platform_project WHERE project_code=$1", sample.code)
        if project_id is None:
            start = ledger.start_of((this_month - timedelta(days=1)).replace(day=1))
            project_id = await self._make_sample(c, sample, start, ledger.start_of(this_month))
        key = await c.fetchrow("SELECT key_id,sample_private_key FROM public.power_key WHERE project_id=$1", project_id)
        rights = [(r["fingerprint"], seconds(r["valid_from"])) for r in await c.fetch(
            "SELECT fingerprint,valid_from FROM public.power_right WHERE project_id=$1 ORDER BY valid_from", project_id)]
        recent = {body["from"]: body for body in [json.loads(r["body"]) | {"fingerprint": r["fingerprint"]} for r in await c.fetch(
            f"SELECT body,fingerprint FROM public.power_entry e WHERE project_id=$1 AND {VALID} AND day>=(SELECT max(day)-2 FROM public.power_entry WHERE project_id=$1)", project_id)]}
        entries = list(samples.records(sample, Ed25519PrivateKey.from_private_bytes(bytes.fromhex(key["sample_private_key"])),
            right_of=lambda at: max((r for r in rights if r[1] <= at), key=lambda r: r[1])[0], start=rights[0][1], end=now, recent=recent))
        if entries:
            await self._add(c, project_id, key["key_id"], entries)
            await self._close_days(c, project_id)
        await self._sample_bills(c, project_id, this_month)
        await self._sample_green(c, sample, project_id)
        await self._book(c, project_id)

    async def _make_sample(self, c, sample: samples.Sample, start: int, this_month: int):
        companies = [str(await c.fetchval("INSERT INTO public.industry_company(full_name,sample) VALUES($1,true) RETURNING company_id", name)) for name in sample.companies]
        project_id = await c.fetchval("INSERT INTO public.platform_project(project_code,name,kind,place,pv_kw,storage_kwh,sample) VALUES($1,$2,$3,$4,$5,$6,true) RETURNING project_id",
                                      sample.code, sample.name, sample.kind, sample.place, sample.pv_kw, sample.storage_kwh)
        for role, name, number, ratio in sample.meters:
            await c.execute("INSERT INTO public.power_meter(project_id,role,name,meter_no,ratio,checked_until) VALUES($1,$2,$3,$4,$5,$6)",
                            project_id, role, name, number, ratio, ledger.day_of(start) + timedelta(days=1500))
        for begin, energy in samples.rights(sample, companies, start, this_month):
            text = ledger.right_text(sample.code, begin, energy)
            await c.execute("INSERT INTO public.power_right(project_id,fingerprint,valid_from,body) VALUES($1,$2,$3,$4)", project_id, ledger.fingerprint(text), moment(begin), text)
        key = Ed25519PrivateKey.generate()
        public = key.public_key().public_bytes_raw().hex()
        await c.execute("INSERT INTO public.power_key(key_id,project_id,algorithm,public_key,sample_private_key,valid_from) VALUES($1,$2,'Ed25519',$3,$4,$5)",
                        ledger.key_id(public), project_id, public, key.private_bytes_raw().hex(), moment(start))
        return project_id

    async def _sample_bills(self, c, project_id, this_month: date):
        """A made-up bill for every finished month: close to the meters, as a real one would be."""
        await c.execute("INSERT INTO public.power_bill(project_id,month,bought_wh,sold_wh) SELECT $1,date_trunc('month',day)::date,"
                        "round(sum((sums->>'IN')::bigint)*0.9988/1000)*1000,round(sum((sums->>'OUT')::bigint)*1.0009/1000)*1000 "
                        "FROM public.power_day d WHERE project_id=$1 AND day<$2 AND revision=(SELECT max(revision) FROM public.power_day WHERE project_id=$1 AND day=d.day) "
                        "GROUP BY 2 ON CONFLICT DO NOTHING", project_id, this_month)

    async def _sample_green(self, c, sample: samples.Sample, project_id):
        for month, days in (await self._finished(c, project_id)).items():
            total = {key: sum(json.loads(d["sums"])[key] for d in days) for key in ("IN", "pvOut")}
            kind, wh, document = samples.green(sample, month, total)
            if wh:
                await c.execute("INSERT INTO public.power_green_use(project_id,month,kind,wh,document) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING",
                                project_id, date.fromisoformat(month + "-01"), kind, wh, document)

    # Carbon

    async def _finished(self, c, project_id) -> dict[str, list]:
        """The latest state of every closed day of the months that are over."""
        months: dict[str, list] = {}
        for row in await c.fetch("SELECT DISTINCT ON (day) day,root,sums::text AS sums FROM public.power_day WHERE project_id=$1 AND day<$2 ORDER BY day,revision DESC",
                                 project_id, ledger.day_of(int(self.clock())).replace(day=1)):
            months.setdefault(month_of(row["day"]), []).append(row)
        return months

    async def _factor(self, c, project, month: str) -> str | None:
        """The published factor of the project's province, the same that energy and carbon management uses."""
        sample = next((s for s in samples.SAMPLES if s.code == project["project_code"]), None)
        if sample:
            return sample.factor
        # Two characters tell the provinces apart, with or without 省 and 自治区.
        row = await c.fetchrow(
            "SELECT p.payload::text AS payload,p.release_id FROM public.province_carbon_reference p JOIN public.catalog_release r USING(release_id) JOIN public.catalog_object o USING(object_id) "
            "WHERE r.status='PUBLISHED' AND o.scope_type='GLOBAL' AND p.country_code='CN' AND length($1)>1 AND left(p.payload->>'displayName',2)=left($1,2) "
            "AND jsonb_typeof(p.payload->'emissionFactorKgCo2PerKwh') IN ('number','string') AND p.effective_from<=$2 AND (p.effective_to IS NULL OR p.effective_to>$2) "
            "ORDER BY (p.payload->>'factorYear')::int DESC NULLS LAST,r.version DESC LIMIT 1", project["place"].strip(), month)
        if row is None:
            return None
        value = json.loads(row["payload"])
        return carbon.factor_text(value["displayName"], "AVERAGE", round(float(value["emissionFactorKgCo2PerKwh"]) * 1e6), year=value.get("factorYear"),
                                  source=value["factorSource"], release=str(row["release_id"]))

    async def _uses(self, c, project_id) -> dict[str, list]:
        """The certificates that count in the carbon ledger; the other kinds are only registered (certificates.py)."""
        uses: dict[str, list] = {}
        for row in await c.fetch("SELECT month,kind,wh,document FROM public.power_green_use WHERE project_id=$1 AND kind=ANY($2) AND void_at IS NULL ORDER BY kind,document", project_id, [carbon.SOLD, carbon.USED]):
            uses.setdefault(month_of(row["month"]), []).append((row["kind"], row["wh"], row["document"]))
        return uses

    async def _booked(self, c, project_id) -> dict:
        return {month_of(row["month"]): row for row in await c.fetch(
            "SELECT DISTINCT ON (month) month,revision,fingerprint,body FROM public.power_carbon_month WHERE project_id=$1 ORDER BY month,revision DESC", project_id)}

    async def _book(self, c, project_id):
        """Books the finished months that are ready, and gives a booked one a new revision when its electricity or certificates changed."""
        project = await c.fetchrow("SELECT * FROM public.platform_project WHERE project_id=$1 FOR UPDATE", project_id)
        booked, uses = await self._booked(c, project_id), await self._uses(c, project_id)
        bills = {month_of(b["month"]): b for b in await c.fetch("SELECT * FROM public.power_bill WHERE project_id=$1", project_id)}
        for month, rows in (await self._finished(c, project_id)).items():
            days = [(row["day"].isoformat(), row["root"], json.loads(row["sums"])) for row in rows]
            last = booked.get(month)
            if self._waits(month, days, bills.get(month), uses.get(month, [])):
                continue
            if last:
                old = json.loads(last["body"])
                average, market = [await c.fetchval("SELECT body FROM public.power_carbon_factor WHERE fingerprint=$1", old[scope]) for scope in ("average", "market")]
            else:
                average, market = await self._factor(c, project, month), carbon.NATIONAL_MARKET
                if average is None:
                    continue
                await c.executemany("INSERT INTO public.power_carbon_factor(fingerprint,body) VALUES($1,$2) ON CONFLICT DO NOTHING", [(ledger.fingerprint(text), text) for text in (average, market)])
            text = lambda revision, replaces: carbon.month_text(project["project_code"], month, revision, replaces, days, average, market, uses.get(month, []))
            if last and text(old["revision"], old["replaces"]) == last["body"]:
                continue
            body = text(last["revision"] + 1, last["fingerprint"]) if last else text(1, None)
            await c.execute("INSERT INTO public.power_carbon_month(project_id,month,revision,fingerprint,body) VALUES($1,$2,$3,$4,$5)",
                            project_id, date.fromisoformat(month + "-01"), last["revision"] + 1 if last else 1, ledger.fingerprint(body), body)

    @staticmethod
    def _compared(total: dict, bill) -> dict | None:
        return {"bought": ledger.compared(total["IN"], bill["bought_wh"]), "sold": ledger.compared(total["OUT"], bill["sold_wh"])} if bill else None

    def _waits(self, month: str, days: list[tuple[str, str, dict]], bill, uses: list) -> str | None:
        after = (date.fromisoformat(month + "-01") + timedelta(days=32)).replace(day=1)
        total = {key: sum(sums[key] for _, _, sums in days) for key in ("IN", "OUT")}
        return carbon.waits([(ledger.start_of(date.fromisoformat(day)), sums) for day, _, sums in days], ledger.start_of(after), self._compared(total, bill), uses)

    async def _carbon(self, c, project, listed: list[dict], bills: dict, rights: list[dict]) -> dict[str, dict]:
        """Carbon of every month for the page: the booked text, or what it comes to so far and what is still missing."""
        booked, uses, view = await self._booked(c, project["project_id"]), await self._uses(c, project["project_id"]), {}
        this_month = month_of(ledger.day_of(int(self.clock())))
        texts = {row["fingerprint"]: row["body"] for row in await c.fetch("SELECT fingerprint,body FROM public.power_carbon_factor WHERE fingerprint=ANY($1::text[])",
                 list({json.loads(row["body"])[scope] for row in booked.values() for scope in ("average", "market")}))}
        for month in {item["day"][:7] for item in listed}:
            days = sorted((item["day"], item["root"], item["sums"]) for item in listed if item["day"].startswith(month))
            total = {key: sum(sums[key] for _, _, sums in days) for key in ("IN", "pvOut", "greenLoad")}
            last = booked.get(month)
            if last:
                body = json.loads(last["body"])
                state, amounts, factors = "BOOKED", body["grams"], [texts[body["average"]], texts[body["market"]]]
            else:
                average = await self._factor(c, project, month)
                state = "OPEN" if month >= this_month else self._waits(month, days, bills.get(month), uses.get(month, [])) or "FACTOR"
                factors = [average, carbon.NATIONAL_MARKET] if average else []
                amounts = carbon.grams(total, *[json.loads(text)["gramsPerMwh"] for text in factors], uses.get(month, [])) if average else None
                state = "FACTOR" if not average else state
            view[month] = {"state": state, "revision": last["revision"] if last else 0, "fingerprint": last["fingerprint"] if last else None, "body": last["body"] if last else None,
                           "factors": factors, "grams": amounts, "green": [{"kind": kind, "wh": wh, "document": document} for kind, wh, document in uses.get(month, [])],
                           "parties": [{"amount": name, "company": company, "grams": part} for name, company, part in carbon.owned(
                               [(ledger.start_of(date.fromisoformat(day)), sums) for day, _, sums in days], rights, amounts)] if amounts else []}
        return view

    # Reading. `user_id` None is the admin, who sees all; a user sees their own projects and the examples.

    async def projects(self, user_id: str | None):
        await self.keep_samples()
        rows = await self._run(lambda c: c.fetch(
            f"SELECT p.*,u.display_name AS owner_name,({LATEST}) AS until,"
            "(SELECT count(*) FROM public.power_meter WHERE project_id=p.project_id) AS meters,"
            "EXISTS(SELECT 1 FROM public.power_right WHERE project_id=p.project_id) AS has_right,"
            "(SELECT jsonb_build_object('PV',coalesce(sum((sums->>'PV')::bigint),0),'load',coalesce(sum((sums->>'load')::bigint),0),'days',count(*)) FROM public.power_day d "
            " WHERE d.project_id=p.project_id AND revision=(SELECT max(revision) FROM public.power_day WHERE project_id=d.project_id AND day=d.day)) AS total "
            "FROM public.platform_project p LEFT JOIN public.power_ledger_owners() u ON u.user_id=p.owner_user_id "
            "WHERE $1::uuid IS NULL OR p.sample OR p.owner_user_id=$1::uuid ORDER BY p.sample,CASE WHEN p.sample THEN p.project_code END,p.project_code DESC LIMIT 1000", user_id))
        return {"items": [self._project(row) | {
            "until": seconds(row["until"]) if row["until"] else None, "meters": row["meters"], "hasRight": row["has_right"], **{
                "pvWh": decoded(row["total"])["PV"], "loadWh": decoded(row["total"])["load"], "days": decoded(row["total"])["days"]},
            **({"owner": row["owner_name"], "ownerId": str(row["owner_user_id"]) if row["owner_user_id"] else None} if user_id is None else {})} for row in rows]}

    @staticmethod
    def _project(row):
        return {"id": str(row["project_id"]), "code": row["project_code"], "name": row["name"], "kind": row["kind"], "place": row["place"],
                "pvKw": float(row["pv_kw"]), "windKw": float(row["wind_kw"]), "storageKwh": float(row["storage_kwh"]), "sample": row["sample"]}

    async def _seen(self, c, project_id: str, user_id: str | None):
        row = await c.fetchrow("SELECT * FROM public.platform_project WHERE project_id=$1::uuid AND ($2::uuid IS NULL OR sample OR owner_user_id=$2::uuid)", project_id, user_id)
        if row is None:
            raise MISSING
        return row

    async def _names(self, c, bodies: list[dict]):
        ids = {company for body in bodies for part in body["energy"].values() for company, _ in part["parties"]}
        return {str(r["company_id"]): {"name": r["full_name"], "checked": r["check_level"] == "CHECKED"} for r in await c.fetch(
            "SELECT company_id,full_name,check_level FROM public.industry_company WHERE company_id=ANY($1::uuid[])", list(ids))}

    async def project(self, project_id: str, user_id: str | None):
        await self.keep_samples()
        return await self._run(lambda c: self.view(c, project_id, user_id))

    async def view(self, c, project_id: str, user_id: str | None) -> dict:
        row = await self._seen(c, project_id, user_id)
        meters = await c.fetch("SELECT m.*,(SELECT max(end_wh) FROM public.power_reading r WHERE r.project_id=m.project_id AND r.role=m.role) AS reading "
                               "FROM public.power_meter m WHERE project_id=$1 ORDER BY array_position(ARRAY['PV','IN','OUT','CHARGE','DISCHARGE','LOAD'],role)", row["project_id"])
        rights = [json.loads(r["body"]) for r in await c.fetch("SELECT body FROM public.power_right WHERE project_id=$1 ORDER BY valid_from", row["project_id"])]
        days = await c.fetch("SELECT DISTINCT ON (day) day,revision,records,root,sums,outside_proof IS NOT NULL AS outside FROM public.power_day "
                             "WHERE project_id=$1 ORDER BY day DESC,revision DESC", row["project_id"])
        open_day = await c.fetch("SELECT day,body FROM public.power_entry WHERE project_id=$1 AND day>coalesce($2::date,'0001-01-01'::date) ORDER BY seq", row["project_id"], days[0]["day"] if days else None)
        bills = {month_of(b["month"]): b for b in await c.fetch("SELECT * FROM public.power_bill WHERE project_id=$1", row["project_id"])}
        listed = [{"day": d["day"].isoformat(), "revision": d["revision"], "records": d["records"], "root": d["root"], "closed": True, "outside": d["outside"], "sums": decoded(d["sums"])} for d in days]
        if open_day:
            listed.insert(0, {"day": open_day[0]["day"].isoformat(), "revision": 0, "records": len(open_day), "root": None, "closed": False, "outside": False,
                              "sums": ledger.sums([json.loads(r["body"]) for r in open_day])})
        names, carbon_ = await self._names(c, rights), await self._carbon(c, row, listed, bills, rights)
        months: dict[str, list] = {}
        for item in listed:
            months.setdefault(item["day"][:7], []).append((ledger.start_of(date.fromisoformat(item["day"])), item["sums"]))
        view = []
        for month, parts in months.items():
            total = {key: sum(part[key] for _, part in parts) for key in parts[0][1]}
            view.append({"month": month, "days": len(parts), "sums": total,
                         "parties": [{"kind": kind, "company": company, "wh": wh, **names[company]} for kind, list_ in ledger.owned(parts, rights).items() for company, wh in list_.items()],
                         "bill": self._compared(total, bills.get(month)),
                         "carbon": carbon_[month] | {"parties": [part | names[part["company"]] for part in carbon_[month]["parties"]]}})
        return {"project": self._project(row),
                "meters": [{"role": m["role"], "name": m["name"], "meterNo": m["meter_no"], "ratio": m["ratio"], "readingWh": m["reading"],
                            "checkedUntil": m["checked_until"].isoformat() if m["checked_until"] else None} for m in meters],
                "rights": [{"from": r["from"], "energy": {kind: {"basis": part["basis"], "parties": [{"company": company, "share": share, **names[company]} for company, share in part["parties"]]}
                                                          for kind, part in r["energy"].items()}} for r in rights],
                "months": view, "days": listed[:DAYS]}

    async def day(self, project_id: str, day: date, user_id: str | None):
        """Everything needed to check a day without us: the signed texts, the public keys, the rights and the day's fingerprint."""
        async def work(c):
            row = await self._seen(c, project_id, user_id)
            entries = await c.fetch("SELECT seq,body,fingerprint,key_id,signature FROM public.power_entry WHERE project_id=$1 AND day=$2 ORDER BY seq", row["project_id"], day)
            if not entries:
                raise MISSING
            closed = await c.fetchrow("SELECT revision,root,created_at FROM public.power_day WHERE project_id=$1 AND day=$2 ORDER BY revision DESC LIMIT 1", row["project_id"], day)
            bodies = [json.loads(e["body"]) for e in entries]
            keys = await c.fetch("SELECT key_id,algorithm,public_key FROM public.power_key WHERE key_id=ANY($1::text[])", list({e["key_id"] for e in entries}))
            rights = await c.fetch("SELECT body FROM public.power_right WHERE project_id=$1 AND fingerprint=ANY($2::text[]) ORDER BY valid_from", row["project_id"], list({b["right"] for b in bodies}))
            return {"format": "yhc-power-ledger-day", "version": 1, "project": row["project_code"], "day": day.isoformat(),
                    "root": closed["root"] if closed else None, "revision": closed["revision"] if closed else 0,
                    "keys": [{"id": k["key_id"], "algorithm": k["algorithm"], "publicKey": k["public_key"]} for k in keys],
                    "rights": [r["body"] for r in rights],
                    "records": [{"body": e["body"], "key": e["key_id"], "signature": e["signature"]} for e in entries]}
        return await self._run(work)

    async def trace(self, project_id: str, role: str, wh: int, user_id: str | None):
        """The one valid record in which the meter passed this total."""
        async def work(c):
            row = await self._seen(c, project_id, user_id)
            found = await c.fetchrow("SELECT e.body FROM public.power_reading r JOIN public.power_entry e USING(project_id,seq) WHERE r.project_id=$1 AND r.role=$2 "
                                     f"AND r.start_wh<=$3 AND r.end_wh>$3 AND {VALID} ORDER BY r.end_wh LIMIT 1", row["project_id"], role, wh)
            if found is None:
                raise LedgerError("POWER_READING_NOT_FOUND", 404)
            body = json.loads(found["body"])
            right = json.loads(await c.fetchval("SELECT body FROM public.power_right WHERE project_id=$1 AND fingerprint=$2", row["project_id"], body["right"]))
            names = await self._names(c, [right])
            return {"project": row["project_code"], "record": body, "right": {"from": right["from"], "energy": {
                kind: {"basis": part["basis"], "parties": [{"company": company, "share": share, **names[company]} for company, share in part["parties"]]} for kind, part in right["energy"].items()}}}
        return await self._run(work)

    # The admin's part: numbers, companies, meters, rights, bills, green certificates.

    async def companies(self, search: str):
        return {"items": [{"id": str(r["company_id"]), "name": r["full_name"], "creditCode": r["credit_code"], "checked": r["check_level"] == "CHECKED"} for r in await self._run(
            lambda c: c.fetch("SELECT * FROM public.industry_company WHERE NOT sample AND ($1='' OR strpos(full_name,$1)>0 OR credit_code=upper($1)) ORDER BY full_name LIMIT 200", search))]}

    async def add_company(self, name: str, credit_code: str | None, checked: bool):
        return {"id": str(await self._run(lambda c: c.fetchval(
            "INSERT INTO public.industry_company(full_name,credit_code,check_level) VALUES($1,$2,$3) RETURNING company_id", name, credit_code, "CHECKED" if checked else "UNCHECKED"), write=True))}

    async def add_project(self, value: dict, owner: str | None):
        async def work(c):
            number = await c.fetchval("SELECT nextval('public.platform_project_number')")
            project = await c.fetchval(
                "INSERT INTO public.platform_project(project_code,name,kind,place,pv_kw,wind_kw,storage_kwh,owner_user_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8::uuid) RETURNING project_id",
                f"YP{number:08d}", value["name"], value["kind"], value["place"], value["pvKw"], value["windKw"], value["storageKwh"], owner)
            # A project with an electricity ledger is a running one (see projects/routes.py).
            await c.execute("INSERT INTO public.project_stage(project_id,stage) VALUES($1,'RUN')", project)
            return {"id": str(project)}
        return await self._run(work, write=True)

    async def _real(self, c, project_id: str):
        row = await c.fetchrow("SELECT * FROM public.platform_project WHERE project_id=$1::uuid FOR UPDATE", project_id)
        if row is None:
            raise MISSING
        if row["sample"]:
            raise LedgerError("POWER_LEDGER_SAMPLE_IS_FIXED", 409)
        return row

    async def save_project(self, project_id: str, value: dict, owner: str | None):
        async def work(c):
            await self._real(c, project_id)
            await c.execute("UPDATE public.platform_project SET name=$2,kind=$3,place=$4,pv_kw=$5,wind_kw=$6,storage_kwh=$7,owner_user_id=$8::uuid,updated_at=now() WHERE project_id=$1::uuid",
                            project_id, value["name"], value["kind"], value["place"], value["pvKw"], value["windKw"], value["storageKwh"], owner)
            # With its province the project may get the factor that finished months waited for.
            await self._book(c, project_id)
        await self._run(work, write=True)

    async def save_meter(self, project_id: str, role: str, value: dict):
        """Once there are records, the number and ratio of a meter are part of them and stay."""
        async def work(c):
            row = await self._real(c, project_id)
            old = await c.fetchrow("SELECT * FROM public.power_meter WHERE project_id=$1 AND role=$2", row["project_id"], role)
            if old and (old["meter_no"], old["ratio"]) != (value["meterNo"], value["ratio"]) and await c.fetchval(
                    "SELECT EXISTS(SELECT 1 FROM public.power_reading WHERE project_id=$1 AND role=$2)", row["project_id"], role):
                raise LedgerError("POWER_METER_IN_USE", 409)
            await c.execute("INSERT INTO public.power_meter(project_id,role,name,meter_no,ratio,checked_until) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(project_id,role) DO UPDATE "
                            "SET name=excluded.name,meter_no=excluded.meter_no,ratio=excluded.ratio,checked_until=excluded.checked_until",
                            row["project_id"], role, value["name"], value["meterNo"], value["ratio"], value["checkedUntil"])
        await self._run(work, write=True)

    async def add_right(self, project_id: str, start: date, energy: dict):
        """The past cannot be given away again: a new division starts after the last one and after the last record."""
        async def work(c):
            row = await self._real(c, project_id)
            text = ledger.right_text(row["project_code"], ledger.start_of(start), energy)
            if await c.fetchval("SELECT EXISTS(SELECT 1 FROM public.power_right WHERE project_id=$1 AND valid_from>=$2) OR EXISTS(SELECT 1 FROM public.power_entry WHERE project_id=$1 AND end_at>$2)",
                                row["project_id"], moment(ledger.start_of(start))):
                raise LedgerError("POWER_RIGHT_TOO_EARLY", 409)
            known = await c.fetchval("SELECT count(*) FROM public.industry_company WHERE company_id=ANY($1::uuid[]) AND NOT sample", list({company for part in energy.values() for company, _ in part["parties"]}))
            if known != len({company for part in energy.values() for company, _ in part["parties"]}):
                raise LedgerError("POWER_LEDGER_INVALID")
            await c.execute("INSERT INTO public.power_right(project_id,fingerprint,valid_from,body) VALUES($1,$2,$3,$4)", row["project_id"], ledger.fingerprint(text), moment(ledger.start_of(start)), text)
        await self._run(work, write=True)

    async def save_bill(self, project_id: str, month: date, bought: int, sold: int):
        async def work(c):
            row = await self._real(c, project_id)
            await c.execute("INSERT INTO public.power_bill(project_id,month,bought_wh,sold_wh) VALUES($1,$2,$3,$4) ON CONFLICT(project_id,month) DO UPDATE SET bought_wh=excluded.bought_wh,sold_wh=excluded.sold_wh",
                            row["project_id"], month, bought, sold)
            await self._book(c, row["project_id"])
        await self._run(work, write=True)

    async def save_green(self, project_id: str, month: date, uses: list[tuple[str, int, str]]):
        """All sold and used certificates of a month. One certificate is taken once on the whole platform, and never for more electricity than there was.
        What the owner registered can be repeated here, but only the owner takes it back."""
        async def work(c):
            row = await self._real(c, project_id)
            days = (await self._finished(c, row["project_id"])).get(month_of(month))
            if days is None:
                raise LedgerError("POWER_GREEN_MONTH_OPEN", 409)
            if not carbon.green_fits({key: sum(json.loads(d["sums"])[key] for d in days) for key in ("IN", "pvOut")}, uses):
                raise LedgerError("POWER_GREEN_TOO_MUCH", 409)
            have = {(old["kind"], old["wh"], old["document"]): old for old in await c.fetch(
                "SELECT use_id,kind,wh,document,by_owner FROM public.power_green_use WHERE project_id=$1 AND month=$2 AND kind=ANY($3) AND void_at IS NULL", row["project_id"], month, [carbon.SOLD, carbon.USED])}
            if len({(kind, document) for kind, _, document in uses}) != len(uses):
                raise LedgerError("POWER_GREEN_USED_TWICE", 409)
            gone = [old for use, old in have.items() if use not in uses]
            if any(old["by_owner"] for old in gone):
                raise LedgerError("POWER_GREEN_BY_OWNER", 409)
            await c.execute("DELETE FROM public.power_green_use WHERE use_id=ANY($1)", [old["use_id"] for old in gone])
            await c.executemany("INSERT INTO public.power_green_use(project_id,month,kind,wh,document) VALUES($1,$2,$3,$4,$5)", [(row["project_id"], month, *use) for use in uses if use not in have])
            await self._book(c, row["project_id"])
        await self._run(work, write=True)
