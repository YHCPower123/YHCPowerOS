"""What only single people may read: node prices, sections and transformers. It never enters the files of the map, no level of
membership opens it, and whoever has no grant is not even told that it exists. Only the owner imports it, reads it and gives grants."""
from __future__ import annotations

from datetime import date
import json
from typing import Annotated, Literal
from uuid import UUID

import asyncpg
from fastapi import APIRouter, HTTPException, Path, Request, Response
from pydantic import Field, ValidationError, field_validator, model_validator

from ..admin_staff.routes import person_of
from . import regions
from .models import Code, EnergyMapError, Province, Strict, clean, first_problem
from .repository import TODAY, plain

FORMAT = "yhc-energy-map-private/1"
TOPICS = {"NODE_PRICE": "节点电价", "SECTION": "断面", "TRANSFORMER": "主变容量"}
MAX_UPLOAD, MAX_ROWS = 8 * 1024 * 1024, 20000
Topic = Literal["NODE_PRICE", "SECTION", "TRANSFORMER"]
Key = Annotated[str, Field(min_length=1, max_length=80)]


class Entry(Strict):
    topic: Topic
    key: Key
    region: Code
    station: Key | None = None      # The number of the station in the data package of the map.
    title: Annotated[str, Field(min_length=1, max_length=120)]
    rows: Annotated[list[tuple[Annotated[str, Field(max_length=40)], Annotated[str, Field(max_length=300)]]], Field(max_length=20)] = []
    hours: Annotated[list[Annotated[float, Field(ge=-1e5, le=1e5, allow_inf_nan=False)]], Field(min_length=24, max_length=24)] | None = None
    source: Annotated[str, Field(min_length=1, max_length=300)]
    asOf: Annotated[str, Field(max_length=40)] = ""

    @field_validator("title", "source")
    @classmethod
    def words(cls, value):
        return clean(value)

    @model_validator(mode="after")
    def fits(self):
        self.rows = [(clean(label), clean(value)) for label, value in self.rows]
        if self.region not in regions.regions():
            raise ValueError("没有找到这个地区")
        return self


class Grant(Strict):
    topics: Annotated[list[Topic], Field(min_length=1, max_length=3)]
    until: date | None = None
    note: Annotated[str, Field(max_length=200)] = ""


def read(raw: bytes) -> list[Entry]:
    try:
        value = json.loads(raw)
        if value["format"] != FORMAT or not isinstance(value["records"], list) or not value["records"]:
            raise ValueError
    except (ValueError, KeyError, TypeError, RecursionError):
        raise EnergyMapError("ENERGY_MAP_FILE_INVALID", 422, "这个文件打不开。请上传整理好的内部资料包。") from None
    if len(value["records"]) > MAX_ROWS:
        raise EnergyMapError("ENERGY_MAP_TOO_MANY_ROWS", 422, f"一次最多导入 {MAX_ROWS} 条，请分成几个文件。")
    found, met = [], set()
    for line, record in enumerate(value["records"], 1):
        try:
            entry = Entry.model_validate(record)
            if (entry.topic, entry.key) in met:
                raise ValueError("和前面的一条重复")
        except ValueError as error:
            raise EnergyMapError("ENERGY_MAP_FILE_INVALID", 422, f"第 {line} 条有问题，整份文件没有导入：{first_problem(error) if isinstance(error, ValidationError) else error}") from None
        met.add((entry.topic, entry.key))
        found.append(entry)
    return found


def shown(row) -> dict:
    return {"topic": row["topic"], "title": row["title"], "region": row["region"], "no": row["item_no"], **json.loads(row["content"]), "source": row["source"], "asOf": row["as_of"]}


LIST = ("SELECT p.*,i.item_no FROM public.energy_map_private p LEFT JOIN public.energy_map_item i ON i.content='STATION' AND i.source_key=p.station_key AND i.shown "
        "WHERE left(p.region,2)=left($1,2) AND p.topic=ANY($2::text[]) ORDER BY p.topic,p.region,p.title,p.private_no")


class PrivateRepository:
    """Uses the connection of the map's own repository."""

    def __init__(self, base):
        self._open = base._open

    async def topics(self, user: UUID | None) -> list[str]:
        if user is None:
            return []
        async with self._open() as connection:
            return sorted(await connection.fetchval(f"SELECT topics FROM public.energy_map_grant WHERE user_id=$1 AND (until IS NULL OR until>={TODAY})", user) or [])

    async def look(self, user: UUID, topics: list[str], province: str) -> list[dict]:
        async with self._open() as connection:
            rows = await connection.fetch(LIST, province, topics)
            await connection.execute("UPDATE public.energy_map_grant SET looks=looks+1,looked_at=now() WHERE user_id=$1", user)
        return [shown(row) for row in rows]

    async def overview(self) -> dict:
        async with self._open() as connection:
            amounts = await connection.fetch("SELECT topic,count(*) AS n,max(changed_at) AS at FROM public.energy_map_private GROUP BY 1")
            grants = await connection.fetch(f"SELECT g.*,a.display_name,(g.until IS NOT NULL AND g.until<{TODAY}) AS ended FROM public.energy_map_grant g "
                                            "JOIN public.energy_map_grant_names() a USING(user_id) ORDER BY g.changed_at DESC")
        known = {row["topic"]: row for row in amounts}
        return {"topics": [{"topic": key, "title": title, "count": known[key]["n"] if key in known else 0, "changedAt": plain(known[key]["at"]) if key in known else None}
                           for key, title in TOPICS.items()],
                "grants": [{"userId": str(row["user_id"]), "name": row["display_name"], "topics": list(row["topics"]), "until": plain(row["until"]) if row["until"] else None,
                            "ended": row["ended"], "note": row["note"], "looks": row["looks"], "lookedAt": plain(row["looked_at"]) if row["looked_at"] else None,
                            "changedBy": row["changed_by"]} for row in grants]}

    async def entries(self, topic: str, province: str) -> list[dict]:
        async with self._open() as connection:
            return [shown(row) for row in await connection.fetch(LIST, province, [topic])]

    async def put(self, entries: list[Entry], person) -> dict:
        rows = [(entry.topic, entry.key, entry.region, entry.station, entry.title, json.dumps({"rows": entry.rows, "hours": entry.hours}, ensure_ascii=False),
                 entry.source, entry.asOf, person.name) for entry in entries]
        async with self._open(60) as connection, connection.transaction():
            await connection.executemany(
                "INSERT INTO public.energy_map_private(topic,entry_key,region,station_key,title,content,source,as_of,changed_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) "
                "ON CONFLICT(topic,entry_key) DO UPDATE SET region=excluded.region,station_key=excluded.station_key,title=excluded.title,content=excluded.content,"
                "source=excluded.source,as_of=excluded.as_of,changed_by=excluded.changed_by,changed_at=now()", rows)
        return await self.overview()

    async def clear(self, topic: str) -> dict:
        async with self._open(60) as connection:
            await connection.execute("DELETE FROM public.energy_map_private WHERE topic=$1", topic)
        return await self.overview()

    async def give(self, user: UUID, grant: Grant, person) -> dict:
        async with self._open() as connection:
            try:
                await connection.execute(
                    "INSERT INTO public.energy_map_grant(user_id,topics,until,note,changed_by) VALUES($1,$2,$3,$4,$5) ON CONFLICT(user_id) DO UPDATE SET "
                    "topics=excluded.topics,until=excluded.until,note=excluded.note,changed_by=excluded.changed_by,changed_at=now()",
                    user, sorted(set(grant.topics)), grant.until, grant.note, person.name)
            except asyncpg.ForeignKeyViolationError:
                raise EnergyMapError("ENERGY_MAP_USER_NOT_FOUND", 404, "没有找到这个账号，请重新查找。") from None
        return await self.overview()

    async def take(self, user: UUID) -> dict:
        async with self._open() as connection:
            await connection.execute("DELETE FROM public.energy_map_grant WHERE user_id=$1", user)
        return await self.overview()


def add_private_admin(router: APIRouter, repository: PrivateRepository, call) -> None:
    def owner(request: Request, response: Response):
        response.headers["Cache-Control"] = "no-store"
        person = person_of(request)
        if not person.owner:    # admin_staff/policy.py says so too
            raise HTTPException(403, "ADMIN_OWNER_REQUIRED")
        return person

    @router.get("/private")
    async def overview(request: Request, response: Response):
        owner(request, response)
        return await call(repository.overview)

    @router.get("/private/{topic}/{province}")
    async def entries(topic: Topic, province: Province, request: Request, response: Response):
        owner(request, response)
        return {"items": await call(repository.entries, topic, province)}

    @router.post("/private/import")
    async def put(request: Request, response: Response):
        person, raw = owner(request, response), bytearray()
        async for chunk in request.stream():
            raw += chunk
            if len(raw) > MAX_UPLOAD:
                raise HTTPException(413, {"code": "ENERGY_MAP_FILE_TOO_LARGE", "message": "文件超过 8 MB，请分成几个文件导入。"})

        async def taken():
            entries = read(bytes(raw))
            return {**await repository.put(entries, person), "taken": len(entries)}
        return await call(taken)

    @router.delete("/private/{topic}")
    async def clear(topic: Topic, request: Request, response: Response):
        owner(request, response)
        return await call(repository.clear, topic)

    @router.put("/private/grants/{user}")
    async def give(user: Annotated[UUID, Path()], request: Request, response: Response, body: Grant):
        return await call(repository.give, user, body, owner(request, response))

    @router.delete("/private/grants/{user}")
    async def take(user: Annotated[UUID, Path()], request: Request, response: Response):
        owner(request, response)
        return await call(repository.take, user)
