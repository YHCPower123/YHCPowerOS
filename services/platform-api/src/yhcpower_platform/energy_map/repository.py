from __future__ import annotations

import asyncio
from collections import Counter, defaultdict
from contextlib import asynccontextmanager
from datetime import date
import gzip
import json
from uuid import UUID

import asyncpg

from ..database import connect
from . import cut, regions
from .models import DETAILS_A_DAY, FILES_A_DAY, Company, EnergyMapError, Figure, Find, FindCompany, Item

PAGE = 20
NEAR = 3        # Thousandths of a degree: two things of one kind closer than about 300 m are probably the same.
FIELDS = ("content", "kind", "name", "province", "city", "county", "also_in", "x", "y", "shape", "exact", "voltage_kv", "power_kw", "energy_kwh",
          "status", "start_year", "remark", "source", "source_date", "licence", "reliability", "shown")
# A later delivery of a source does not know these: they are the staff's.
OURS = ("reliability", "shown")
SOURCE_FIELDS = tuple(field for field in FIELDS if field not in OURS)
# Taking over an upload and publishing wait for each other.
LOCK = "SELECT pg_advisory_xact_lock(hashtextextended('energy-map',0))"
TODAY = "(now() AT TIME ZONE 'Asia/Shanghai')::date"


def columns(item: Item) -> dict:
    province, city, county = regions.path(item.region)
    return {"content": item.content, "kind": item.kind, "name": item.name, "province": province, "city": city, "county": county,
            "also_in": sorted({code for code in item.alsoIn if code != province and code in regions.regions()}), "x": item.x, "y": item.y, "shape": item.shape,
            "exact": item.exact, "voltage_kv": item.voltageKv, "power_kw": item.powerKw, "energy_kwh": item.energyKwh, "status": item.status,
            "start_year": item.startYear, "remark": item.remark, "source": item.source, "source_date": item.sourceDate, "licence": item.licence,
            "reliability": item.reliability, "shown": item.shown}


def plain(value):
    return float(value) if type(value).__name__ == "Decimal" else value.isoformat() if hasattr(value, "isoformat") else value


def differs(row, wanted: dict, fields=FIELDS) -> bool:
    return any(plain(row[field]) != plain(wanted[field]) for field in fields)


def view(row) -> dict:
    region = row["county"] or row["city"] or row["province"]
    return {"no": row["item_no"], "content": row["content"], "kind": row["kind"], "name": row["name"], "region": region, "place": regions.full_name(region),
            "alsoIn": list(row["also_in"]), "x": row["x"], "y": row["y"], "exact": row["exact"], "voltageKv": row["voltage_kv"], "powerKw": plain(row["power_kw"]),
            "energyKwh": plain(row["energy_kwh"]), "status": row["status"], "startYear": row["start_year"], "remark": row["remark"], "source": row["source"],
            "sourceDate": plain(row["source_date"]), "licence": row["licence"], "reliability": row["reliability"], "shown": row["shown"], "edited": row["edited"],
            "changedAt": plain(row["changed_at"]), "changedBy": row["changed_by"]}


COMPANY = ("SELECT m.*,c.full_name,c.credit_code,c.check_level FROM public.energy_map_company m JOIN public.industry_company c USING(company_id) WHERE NOT c.sample")


def company_view(row) -> dict:
    return {"id": str(row["company_id"]), "fullName": row["full_name"], "creditCode": row["credit_code"] or "", "category": row["category"], "products": row["products"],
            "region": row["region"], "place": regions.full_name(row["region"]), "serves": list(row["serves"]), "website": row["website"], "phone": row["phone"],
            "source": row["source"], "sourceDate": plain(row["source_date"]), "licence": row["licence"], "checked": row["check_level"] == "CHECKED", "shown": row["shown"],
            "changedAt": plain(row["changed_at"]), "changedBy": row["changed_by"]}


def like(text: str) -> str:
    return "%" + text.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"


class EnergyMapRepository:
    def __init__(self, database_url: str):
        self.database_url = database_url

    @asynccontextmanager
    async def _open(self, seconds: float = 20):
        connection = None
        try:
            connection = await connect(self.database_url, timeout=5, command_timeout=seconds)
            yield connection
        except (asyncpg.PostgresError, OSError, TimeoutError):
            raise EnergyMapError("ENERGY_MAP_UNAVAILABLE", 503) from None
        finally:
            if connection is not None:
                await connection.close()

    # What users read.
    async def published(self) -> dict | None:
        async with self._open() as connection:
            row = await connection.fetchrow("SELECT version,files,settings,published_at FROM public.energy_map_publication ORDER BY version DESC LIMIT 1")
        return row and {"version": row["version"], "files": json.loads(row["files"]), "settings": json.loads(row["settings"]), "publishedAt": plain(row["published_at"])}

    async def file(self, name: str, digest: str) -> bytes | None:
        async with self._open() as connection:
            return await connection.fetchval("SELECT data FROM public.energy_map_file WHERE name=$1 AND digest=$2", name, digest)

    async def count_use(self, user: UUID, what: str) -> None:
        """Counts first and refuses above the limit of the day."""
        limit = {"files": FILES_A_DAY, "details": DETAILS_A_DAY}[what]
        async with self._open() as connection:
            allowed = await connection.fetchval(
                f"INSERT INTO public.energy_map_use AS u(user_id,day,{what}) VALUES($1,{TODAY},1) ON CONFLICT(user_id,day) "
                f"DO UPDATE SET {what}=u.{what}+1 WHERE u.{what}<$2 RETURNING true", user, limit)
        if not allowed:
            raise EnergyMapError("ENERGY_MAP_LIMIT_REACHED", 429)

    async def detail(self, no: int) -> dict | None:
        """One thing, as it is published: nothing that waits for the next publication."""
        async with self._open() as connection:
            row = await connection.fetchrow("SELECT * FROM public.energy_map_item WHERE item_no=$1 AND shown AND changed_at<="
                                            "(SELECT max(published_at) FROM public.energy_map_publication)", no)
        return row and view(row)

    # What the staff keep.
    async def overview(self) -> dict:
        async with self._open() as connection:
            last = await connection.fetchrow("SELECT version,published_at,by_name FROM public.energy_map_publication ORDER BY version DESC LIMIT 1")
            counts = await connection.fetch("SELECT content,count(*) AS n FROM public.energy_map_item GROUP BY 1")
            return {"counts": {row["content"]: row["n"] for row in counts},
                    "figures": await connection.fetchval("SELECT count(*) FROM public.energy_map_figure"),
                    "companies": await connection.fetchval("SELECT count(*) FROM public.energy_map_company"),
                    "contributions": await connection.fetchval("SELECT count(*) FROM public.energy_map_contribution WHERE state='WAITING'"),
                    "waiting": sum((await self._waiting(connection)).values()),
                    "published": {"version": last["version"], "at": plain(last["published_at"]), "by": last["by_name"]} if last else None}

    @staticmethod
    async def _waiting(connection) -> dict[str, int]:
        """How many changes of each province wait for the next publication."""
        rows = await connection.fetch(
            "WITH last AS (SELECT coalesce(max(published_at),'-infinity') AS at FROM public.energy_map_publication) "
            "SELECT province,sum(n)::int AS n FROM ("
            " SELECT province,count(*) AS n FROM public.energy_map_item,last WHERE changed_at>last.at GROUP BY 1"
            " UNION ALL SELECT province,count(*) FROM public.energy_map_history,last WHERE action='REMOVE' AND energy_map_history.at>last.at GROUP BY 1"
            " UNION ALL SELECT left(region,2)||'0000',count(*) FROM public.energy_map_figure,last WHERE changed_at>last.at GROUP BY 1"
            " UNION ALL SELECT left(region,2)||'0000',count(*) FROM public.energy_map_company,last WHERE changed_at>last.at GROUP BY 1) changes GROUP BY 1")
        return {row["province"]: row["n"] for row in rows}

    async def list(self, find: Find) -> dict:
        values, conditions = [find.content], ["content=$1"]

        def where(condition: str, *given):
            for value in given:
                values.append(value)
                condition = condition.replace("?", f"${len(values)}", 1)
            conditions.append(condition)
        if find.kind:
            where("kind=?", find.kind)
        if find.region:
            province, city, county = regions.path(find.region)
            if not province:
                raise EnergyMapError("ENERGY_MAP_REGION_UNKNOWN")
            where("(province=? OR ?=ANY(also_in))", province, province)
            if city:
                where("city=?", city)
            if county:
                where("county=?", county)
        if find.voltageKv:
            where("voltage_kv=?", find.voltageKv)
        if find.search.strip():
            where("(name ILIKE ? OR source ILIKE ?)", like(find.search.strip()), like(find.search.strip()))
        if find.state:
            where({"HIDDEN": "NOT shown", "ROUGH": "NOT exact",
                   "CHANGED": "changed_at>coalesce((SELECT max(published_at) FROM public.energy_map_publication),'-infinity')"}[find.state])
        condition = " AND ".join(conditions)
        async with self._open() as connection:
            total = await connection.fetchval(f"SELECT count(*) FROM public.energy_map_item WHERE {condition}", *values)
            rows = await connection.fetch(f"SELECT * FROM public.energy_map_item WHERE {condition} ORDER BY province,city,voltage_kv DESC NULLS LAST,name,item_no "
                                          f"LIMIT {PAGE} OFFSET {(find.page - 1) * PAGE}", *values)
            return {"total": total, "items": [view(row) for row in rows]}

    async def item(self, no: int) -> dict:
        async with self._open() as connection:
            row = await connection.fetchrow("SELECT * FROM public.energy_map_item WHERE item_no=$1", no)
            if row is None:
                raise EnergyMapError("ENERGY_MAP_ITEM_NOT_FOUND", 404)
            history = await connection.fetch("SELECT action,before,by_name,at FROM public.energy_map_history WHERE item_no=$1 ORDER BY history_no DESC LIMIT 20", no)
        return {**view(row), "shape": row["shape"], "history": [{"at": plain(entry["at"]), "by": entry["by_name"], "before": {
            key: json.loads(entry["before"]).get(key) for key in ("name", "status", "voltage_kv", "source", "shown")}} for entry in history]}

    async def save(self, no: int | None, item: Item, person) -> dict:
        wanted = columns(item)
        async with self._open() as connection, connection.transaction():
            if no is None:
                no = await self._insert(connection, wanted, None, person, edited=True)
            else:
                row = await connection.fetchrow("SELECT * FROM public.energy_map_item WHERE item_no=$1 FOR UPDATE", no)
                if row is None:
                    raise EnergyMapError("ENERGY_MAP_ITEM_NOT_FOUND", 404)
                if row["content"] != wanted["content"]:
                    raise EnergyMapError("ENERGY_MAP_CONTENT_FIXED")
                if differs(row, wanted):
                    await self._update(connection, row, wanted, person, edited=True)
        return await self.item(no)

    async def remove(self, no: int, person) -> None:
        async with self._open() as connection, connection.transaction():
            row = await connection.fetchrow("SELECT * FROM public.energy_map_item WHERE item_no=$1 FOR UPDATE", no)
            if row is None:
                raise EnergyMapError("ENERGY_MAP_ITEM_NOT_FOUND", 404)
            await self._remember(connection, [row], "REMOVE", person)
            await connection.execute("DELETE FROM public.energy_map_item WHERE item_no=$1", no)

    @staticmethod
    async def _remember(connection, rows, action: str, person) -> None:
        await connection.executemany("INSERT INTO public.energy_map_history(item_no,province,action,before,by_name) VALUES($1,$2,$3,$4,$5)", [
            (row["item_no"], row["province"], action, json.dumps({field: plain(row[field]) for field in (*FIELDS, "source_key")}, ensure_ascii=False), person.name) for row in rows])

    @staticmethod
    async def _insert(connection, wanted: dict, key: str | None, person, edited: bool) -> int:
        marks = ",".join(f"${index}" for index in range(1, len(FIELDS) + 4))
        return await connection.fetchval(f"INSERT INTO public.energy_map_item({','.join(FIELDS)},source_key,changed_by,edited) VALUES({marks}) RETURNING item_no",
                                         *(wanted[field] for field in FIELDS), key, person.name, edited)

    async def _update(self, connection, row, wanted: dict, person, edited: bool, fields=FIELDS) -> None:
        await self._remember(connection, [row], "CHANGE", person)
        sets = ",".join(f"{field}=${index}" for index, field in enumerate(fields, 4))
        await connection.execute(f"UPDATE public.energy_map_item SET {sets},changed_by=$2,edited=edited OR $3,changed_at=now() WHERE item_no=$1",
                                 row["item_no"], person.name, edited, *(wanted[field] for field in fields))

    # Totals of regions.
    async def figures(self, region: str) -> dict:
        wanted = [code for code, found in regions.regions().items() if code == region or found.parent == region]
        async with self._open() as connection:
            rows = await connection.fetch("SELECT * FROM public.energy_map_figure WHERE region=ANY($1::text[])", wanted)
        kept = defaultdict(dict)
        for row in rows:
            kept[row["region"]][row["figure"]] = {"value": plain(row["value"]), "asOf": plain(row["as_of"]), "source": row["source"], "licence": row["licence"]}
        return {"items": [{"region": code, "name": regions.name(code), "figures": kept.get(code, {})} for code in wanted]}

    async def save_figure(self, figure: Figure, person) -> None:
        async with self._open() as connection:
            await self._put_figures(connection, [figure], person)

    async def remove_figure(self, region: str, figure: str) -> None:
        async with self._open() as connection:
            await connection.execute("DELETE FROM public.energy_map_figure WHERE region=$1 AND figure=$2", region, figure)

    @staticmethod
    async def _put_figures(connection, figures: list[Figure], person) -> None:
        await connection.executemany(
            "INSERT INTO public.energy_map_figure(region,figure,value,as_of,source,licence,changed_by,changed_at) VALUES($1,$2,$3::float8,$4,$5,$6,$7,clock_timestamp()) "
            "ON CONFLICT(region,figure) DO UPDATE SET value=excluded.value,as_of=excluded.as_of,source=excluded.source,licence=excluded.licence,"
            "changed_by=excluded.changed_by,changed_at=clock_timestamp()", [(row.region, row.figure, row.value, row.asOf, row.source, row.licence, person.name) for row in figures])

    # Companies of the industry. Name, code and whether somebody checked them are shared with the electricity ledger.
    async def companies(self, find: FindCompany) -> dict:
        values, condition = [], COMPANY

        def where(text: str, value=None):
            nonlocal condition
            if value is not None:
                values.append(value)
            condition += " AND " + text.replace("?", f"${len(values)}")
        if find.category:
            where("m.category=?", find.category)
        if find.region:
            inside = [code for code in regions.regions() if find.region in regions.path(code)]
            where("m.region=ANY(?::text[])", inside)
        if find.search.strip():
            where("(c.full_name ILIKE ? OR m.products ILIKE ? OR c.credit_code ILIKE ?)", like(find.search.strip()))
        if find.state:
            where({"HIDDEN": "NOT m.shown", "UNCHECKED": "c.check_level='UNCHECKED'",
                   "CHANGED": "m.changed_at>coalesce((SELECT max(published_at) FROM public.energy_map_publication),'-infinity')"}[find.state])
        async with self._open() as connection:
            total = await connection.fetchval(f"SELECT count(*) FROM ({condition}) found", *values)
            rows = await connection.fetch(f"{condition} ORDER BY m.region,c.full_name LIMIT {PAGE} OFFSET {(find.page - 1) * PAGE}", *values)
        return {"total": total, "items": [company_view(row) for row in rows]}

    async def save_company(self, company_id: UUID | None, company: Company, person) -> dict:
        async with self._open() as connection, connection.transaction():
            await connection.execute(LOCK)
            if company_id and not await connection.fetchval("SELECT true FROM public.energy_map_company WHERE company_id=$1", company_id):
                raise EnergyMapError("ENERGY_MAP_COMPANY_NOT_FOUND", 404)
            same = await self._same_company(connection, company)
            if same and same["company_id"] != company_id and (company_id or same["listed"]):
                raise EnergyMapError("ENERGY_MAP_COMPANY_EXISTS", 409, f"已经有“{same['full_name']}”，请直接修改那一条。")
            company_id = await self._put_company(connection, company_id or (same and same["company_id"]), company, person)
            row = await connection.fetchrow(COMPANY + " AND m.company_id=$1", company_id)
        return company_view(row)

    @staticmethod
    async def _same_company(connection, company: Company):
        """The code decides; a name only when one of the two has no code."""
        return await connection.fetchrow(
            "SELECT c.company_id,c.full_name,m.company_id IS NOT NULL AS listed FROM public.industry_company c LEFT JOIN public.energy_map_company m USING(company_id) "
            "WHERE NOT c.sample AND c.country_code='CN' AND (c.credit_code=$1 OR (c.full_name=$2 AND (c.credit_code IS NULL OR $1=''))) ORDER BY c.credit_code=$1 DESC NULLS LAST LIMIT 1",
            company.creditCode, company.fullName)

    @staticmethod
    async def _put_company(connection, company_id: UUID | None, company: Company, person) -> UUID:
        shared = company.fullName, company.creditCode or None, "CHECKED" if company.checked else "UNCHECKED"
        if company_id is None:
            company_id = await connection.fetchval("INSERT INTO public.industry_company(full_name,credit_code,check_level) VALUES($1,$2,$3) RETURNING company_id", *shared)
        else:
            await connection.execute("UPDATE public.industry_company SET full_name=$2,credit_code=$3,check_level=$4,updated_at=now() WHERE company_id=$1", company_id, *shared)
        names = ("category", "products", "region", "serves", "website", "phone", "source", "source_date", "licence", "shown")
        await connection.execute(
            f"INSERT INTO public.energy_map_company(company_id,changed_by,changed_at,{','.join(names)}) VALUES($1,$2,clock_timestamp(),{','.join(f'${index}' for index in range(3, len(names) + 3))}) "
            f"ON CONFLICT(company_id) DO UPDATE SET changed_by=excluded.changed_by,changed_at=excluded.changed_at,{','.join(f'{name}=excluded.{name}' for name in names)}",
            company_id, person.name, company.category, company.products, company.region, company.serves, company.website, company.phone, company.source, company.sourceDate,
            company.licence, company.shown)
        return company_id

    # Uploads: compared first, taken over when somebody has looked at the result.
    async def compare(self, rows: list[dict], file_name: str, person) -> dict:
        async with self._open(120) as connection:
            contents = sorted({row["item"].content for row in rows if "item" in row})
            known = await connection.fetch("SELECT * FROM public.energy_map_item WHERE content=ANY($1::text[])", contents)
            totals = {(row["region"], row["figure"]): row for row in await connection.fetch("SELECT * FROM public.energy_map_figure")} if any("figure" in row for row in rows) else {}
            firms = await connection.fetch(COMPANY) if any("company" in row for row in rows) else []
            compared = await asyncio.to_thread(compare, rows, known, totals, firms)
            counts = dict(Counter(row[1] for row in compared))
            async with connection.transaction():
                # Uploads that nobody finished do not pile up.
                await connection.execute("DELETE FROM public.energy_map_batch WHERE status='PREVIEW' AND (by_id=$1 OR created_at<now()-interval '7 days')", UUID(person.user_id))
                batch = await connection.fetchval("INSERT INTO public.energy_map_batch(file_name,counts,by_id,by_name) VALUES($1,$2,$3,$4) RETURNING batch_id",
                                                  file_name[:120], json.dumps(counts), UUID(person.user_id), person.name)
                await connection.copy_records_to_table("energy_map_batch_row", schema_name="public", columns=("batch_id", "row_no", "outcome", "message", "record", "item_no"),
                                                       records=[(batch, number, *row[1:]) for number, row in enumerate(compared, 1)])
        return await self.batch(batch)

    async def batches(self) -> list[dict]:
        async with self._open() as connection:
            rows = await connection.fetch("SELECT * FROM public.energy_map_batch ORDER BY created_at DESC LIMIT 20")
        return [self._batch(row) for row in rows]

    @staticmethod
    def _batch(row) -> dict:
        return {"id": str(row["batch_id"]), "fileName": row["file_name"], "status": row["status"], "counts": json.loads(row["counts"]), "by": row["by_name"],
                "createdAt": plain(row["created_at"]), "appliedAt": plain(row["applied_at"]) if row["applied_at"] else None}

    async def batch(self, batch: UUID, outcome: str = "", page: int = 1) -> dict:
        async with self._open() as connection:
            row = await connection.fetchrow("SELECT * FROM public.energy_map_batch WHERE batch_id=$1", batch)
            if row is None:
                raise EnergyMapError("ENERGY_MAP_BATCH_NOT_FOUND", 404)
            rows = await connection.fetch("SELECT outcome,message,record FROM public.energy_map_batch_row WHERE batch_id=$1 AND ($2='' OR outcome=$2) "
                                          "ORDER BY array_position(ARRAY['PROBLEM','NEAR','CHANGED','NEW','KEPT','SAME'],outcome),row_no LIMIT $3 OFFSET $4",
                                          batch, outcome, PAGE, (page - 1) * PAGE)
        return {**self._batch(row), "rows": [{"outcome": entry["outcome"], "message": entry["message"], **shown(json.loads(entry["record"]))} for entry in rows]}

    async def withdraw(self, batch: UUID) -> None:
        async with self._open() as connection:
            await connection.execute("DELETE FROM public.energy_map_batch WHERE batch_id=$1 AND status='PREVIEW'", batch)

    async def apply(self, batch: UUID, with_near: bool, person) -> dict:
        async with self._open(180) as connection, connection.transaction():
            await connection.execute(LOCK)
            state = await connection.fetchval("SELECT status FROM public.energy_map_batch WHERE batch_id=$1 FOR UPDATE", batch)
            if state != "PREVIEW":
                raise EnergyMapError("ENERGY_MAP_BATCH_NOT_FOUND" if state is None else "ENERGY_MAP_BATCH_DONE", 404 if state is None else 409)
            rows = await connection.fetch("SELECT outcome,record,item_no FROM public.energy_map_batch_row WHERE batch_id=$1 AND outcome=ANY($2::text[]) ORDER BY row_no",
                                          batch, ["NEW", "CHANGED", *(["NEAR"] if with_near else [])])
            added, figures = [], []
            changed = {row["item_no"]: json.loads(row["record"]) for row in rows if row["outcome"] == "CHANGED" and row["item_no"]}
            for row in rows:
                record = json.loads(row["record"])
                if "company" in record:
                    company = Company.model_validate(record["company"])
                    same = await self._same_company(connection, company)
                    await self._put_company(connection, same and same["company_id"], company, person)
                elif "figure" in record:
                    figures.append(Figure.model_validate(record["figure"]))
                elif row["outcome"] != "CHANGED":
                    added.append((columns(Item.model_validate(record["item"])), record["key"]))
            # Somebody may have changed or removed one of them by hand since the comparison: that stays.
            before = await connection.fetch("SELECT * FROM public.energy_map_item WHERE item_no=ANY($1::bigint[]) AND NOT edited FOR UPDATE", list(changed))
            await self._remember(connection, before, "CHANGE", person)
            sets = ",".join(f"{field}=${index}" for index, field in enumerate(SOURCE_FIELDS, 3))
            await connection.executemany(f"UPDATE public.energy_map_item SET {sets},changed_by=$2,changed_at=clock_timestamp() WHERE item_no=$1",
                                         [(row["item_no"], person.name, *taken(row, changed[row["item_no"]])) for row in before])
            marks = ",".join(f"${index}" for index in range(1, len(FIELDS) + 3))
            await connection.executemany(f"INSERT INTO public.energy_map_item({','.join(FIELDS)},source_key,changed_by,changed_at) VALUES({marks},clock_timestamp()) "
                                         "ON CONFLICT(content,source_key) WHERE source_key IS NOT NULL DO NOTHING",
                                         [(*(wanted[field] for field in FIELDS), key, person.name) for wanted, key in added])
            await self._put_figures(connection, figures, person)
            await connection.execute("UPDATE public.energy_map_batch SET status='APPLIED',applied_at=now() WHERE batch_id=$1", batch)
            await connection.execute("DELETE FROM public.energy_map_batch_row WHERE batch_id=$1", batch)
        return await self.batch(batch)

    # Publishing.
    async def settings(self) -> dict:
        async with self._open() as connection:
            row = await connection.fetchrow("SELECT revision,content FROM public.energy_map_settings")
        return {"revision": row["revision"], "content": json.loads(row["content"])}

    async def save_settings(self, expected: int, content: dict, person) -> dict:
        async with self._open() as connection:
            if not await connection.fetchval("UPDATE public.energy_map_settings SET content=$1,revision=revision+1,updated_at=now(),by_name=$2 WHERE revision=$3 RETURNING true",
                                             json.dumps(content), person.name, expected):
                raise EnergyMapError("ENERGY_MAP_SETTINGS_CHANGED", 409)
        return await self.settings()

    async def waiting(self) -> dict:
        async with self._open() as connection:
            waiting = await self._waiting(connection)
            published = json.loads(await connection.fetchval("SELECT settings FROM public.energy_map_publication ORDER BY version DESC LIMIT 1") or "null")
            history = await connection.fetch("SELECT version,published_at,by_name,counts FROM public.energy_map_publication ORDER BY version DESC LIMIT 20")
        return {"provinces": [{"code": code, "name": regions.name(code), "changes": count} for code, count in sorted(waiting.items())],
                "settingsChanged": published != (await self.settings())["content"],
                "history": [{"version": row["version"], "at": plain(row["published_at"]), "by": row["by_name"], **json.loads(row["counts"])} for row in history]}

    async def publish(self, person) -> dict:
        async with self._open(180) as connection, connection.transaction():
            await connection.execute(LOCK)
            # A change made while the files are cut counts for the next publication.
            at = await connection.fetchval("SELECT clock_timestamp()")
            items = await connection.fetch(f"SELECT item_no,{','.join(FIELDS)} FROM public.energy_map_item WHERE shown ORDER BY item_no")
            figures = await connection.fetch("SELECT * FROM public.energy_map_figure ORDER BY region,figure")
            companies = await connection.fetch(COMPANY + " AND m.shown AND c.check_level='CHECKED' ORDER BY m.region,c.full_name")
            if not items and not figures and not companies:
                raise EnergyMapError("ENERGY_MAP_NOTHING_TO_PUBLISH", 409)
            settings = json.loads(await connection.fetchval("SELECT content FROM public.energy_map_settings"))
            packed = await asyncio.to_thread(lambda: {name: cut.pack(content) for name, content in cut.cut(items, figures, settings, companies).items()})
            before = json.loads(await connection.fetchval("SELECT files FROM public.energy_map_publication ORDER BY version DESC LIMIT 1") or "{}")
            files = {name: [digest, len(data)] for name, (digest, data) in packed.items()}
            fresh = [name for name, (digest, _) in files.items() if before.get(name, [""])[0] != digest]
            await connection.executemany("INSERT INTO public.energy_map_file(name,digest,data) VALUES($1,$2,$3) ON CONFLICT DO NOTHING",
                                         [(name, packed[name][0], packed[name][1]) for name in fresh])
            counts = {"items": len(items) + len(companies), "files": len(files), "changedFiles": len(fresh), "changedKb": round(sum(files[name][1] for name in fresh) / 1024)}
            await connection.execute("INSERT INTO public.energy_map_publication(files,counts,settings,published_at,by_id,by_name) VALUES($1,$2,$3,$4,$5,$6)",
                                     json.dumps(files), json.dumps(counts), json.dumps(settings), at, UUID(person.user_id), person.name)
            # The files of the version before stay for pages that are open now; older ones go.
            await connection.execute("DELETE FROM public.energy_map_file f WHERE NOT EXISTS(SELECT 1 FROM (SELECT files FROM public.energy_map_publication "
                                     "ORDER BY version DESC LIMIT 2) kept WHERE kept.files->f.name->>0=f.digest)")
        return await self.waiting()


def filled(wanted: dict) -> list[str]:
    """What a line of a sheet says; a cell left empty leaves the thing as it is."""
    return [field for field in SOURCE_FIELDS if wanted[field] not in (None, "", [])]


def shown(record: dict) -> dict:
    """What the comparison page shows of one row."""
    if "company" in record:
        company = record["company"]
        return {"name": company["fullName"], "kind": company["category"], "place": regions.full_name(company["region"]), "source": company["source"]}
    if "figure" in record:
        figure = record["figure"]
        return {"name": regions.full_name(figure["region"]), "kind": figure["figure"], "place": regions.full_name(figure["region"]), "value": figure["value"], "source": figure["source"]}
    if "item" in record:
        item = record["item"]
        return {"name": item["name"], "kind": item["kind"], "place": regions.full_name(item["region"]), "voltageKv": item["voltageKv"], "source": item["source"]}
    return {"name": record.get("name", ""), "kind": "", "place": "", "source": ""}


def taken(row, record: dict) -> list:
    wanted = columns(Item.model_validate(record["item"]))
    kept = set(SOURCE_FIELDS) if record["key"] else set(filled(wanted))
    return [wanted[field] if field in kept else row[field] for field in SOURCE_FIELDS]


def merged(company: Company, old: dict) -> Company:
    """What the sheet says, and for cells left empty what is there already."""
    given = {key: value for key, value in company.model_dump().items() if value not in (None, "", [], False)}
    return Company.model_validate({key: old[key] for key in Company.model_fields} | given | {"shown": old["shown"]})


def compare(rows: list[dict], known, totals, firms=()) -> list[tuple]:
    """(line, outcome, message, record, item number) for every row, against what is there already."""
    by_key = {(row["content"], row["source_key"]): row for row in known if row["source_key"]}
    grid = defaultdict(list)
    for row in known:
        if row["x"] is not None:
            grid[row["x"] // 10, row["y"] // 10].append(row)
    result, met = [], set()
    known_firms = [company_view(row) for row in firms]
    by_code, by_title = {row["creditCode"]: row for row in known_firms if row["creditCode"]}, {row["fullName"]: row for row in known_firms}
    for row in rows:
        line = f"第 {row['line']} 行"
        if "problem" in row:
            result.append((row["line"], "PROBLEM", f"{line}：{row['problem']}", json.dumps(row["shown"], ensure_ascii=False), None))
            continue
        if "company" in row:
            company = row["company"]
            old = by_code.get(company.creditCode) or by_title.get(company.fullName)
            if old and old["creditCode"] and company.creditCode and old["creditCode"] != company.creditCode:
                old = None
            if old:
                company = merged(company, old)
            record = json.dumps({"company": company.model_dump(mode="json")}, ensure_ascii=False)
            names = {name for name in (company.creditCode, company.fullName) if name}
            if names & met:
                result.append((row["line"], "PROBLEM", f"{line}：同一家公司在文件里出现了两次", record, None))
                continue
            met |= names
            same = old and company.model_dump(mode="json") == {key: old[key] for key in Company.model_fields}
            result.append((row["line"], "SAME" if same else "CHANGED" if old else "NEW", "和现有内容不同" if old and not same else "", record, None))
            continue
        if "figure" in row:
            figure = row["figure"]
            old, record = totals.get((figure.region, figure.figure)), json.dumps({"figure": figure.model_dump(mode="json")}, ensure_ascii=False)
            if (figure.region, figure.figure) in met:
                result.append((row["line"], "PROBLEM", f"{line}：同一个地区的这项数据在文件里出现了两次", record, None))
                continue
            met.add((figure.region, figure.figure))
            same = old and (float(old["value"]), old["as_of"], old["source"], old["licence"]) == (figure.value, figure.asOf, figure.source, figure.licence)
            result.append((row["line"], "SAME" if same else "CHANGED" if old else "NEW", f"现在是 {plain(old['value']):g}" if old and not same else "", record, None))
            continue
        item, key = row["item"], row.get("key")
        wanted, record = columns(item), json.dumps({"item": item.model_dump(mode="json"), "key": key}, ensure_ascii=False)
        identity = (item.content, key) if key else (item.kind, item.name, item.x, item.y)
        if identity in met:
            result.append((row["line"], "PROBLEM", f"{line}：同一条在文件里出现了两次", record, None))
            continue
        met.add(identity)
        old, near = by_key.get((item.content, key)) if key else None, None
        if old is None and item.x is not None:
            around = [other for dx in (-1, 0, 1) for dy in (-1, 0, 1) for other in grid.get((item.x // 10 + dx, item.y // 10 + dy), ()) if other["kind"] == item.kind]
            if not key and item.name:
                # A sheet has no numbers of its own: the same name in the same place is the same thing.
                old = next((other for other in around if other["name"] == item.name and other["province"] == wanted["province"]), None)
            if old is None and item.exact:
                near = next((other for other in around if other["exact"] and other["source_key"] != key and max(abs(other["x"] - item.x), abs(other["y"] - item.y)) <= NEAR
                             and other["voltage_kv"] == item.voltageKv and not (key and (other["source"] == item.source))), None)
        if old is not None:
            fields = SOURCE_FIELDS if key else filled(wanted)
            outcome = "SAME" if not differs(old, wanted, fields) else "KEPT" if old["edited"] else "CHANGED"
            message = {"KEPT": "这一条在后台改过，保留后台的内容", "CHANGED": "和现有内容不同"}.get(outcome, "")
            result.append((row["line"], outcome, message, record, old["item_no"]))
        elif near is not None:
            result.append((row["line"], "NEAR", f"附近已经有“{near['name'] or regions.name(near['county'] or near['city'] or near['province'])}”（{near['source']}）", record, near["item_no"]))
        else:
            result.append((row["line"], "NEW", "", record, None))
    return result
