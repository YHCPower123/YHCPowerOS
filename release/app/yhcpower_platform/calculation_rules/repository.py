from __future__ import annotations
from ..database import connect as pooled_connect

import asyncio
from copy import deepcopy
from datetime import datetime, timezone
import json

import asyncpg

from .models import CalculationRuleError


def unavailable():
    return CalculationRuleError("CALCULATION_RULE_STORAGE_UNAVAILABLE", 503)


class UnavailableCalculationRuleRepository:
    async def state(self, *args):
        raise unavailable()

    history = save = publish = region_objects = tou_areas = state


class InMemoryCalculationRuleRepository:
    """Explicit test storage only; never selected by the runtime factory."""
    def __init__(self):
        self.rows, self.published, self.lock = {}, {}, asyncio.Lock()

    async def state(self, country, key):
        return deepcopy(self.rows.get((country, key)))

    async def history(self, country, key):
        return deepcopy(self.published.get((country, key), [])[::-1])

    async def region_objects(self, seats):
        return dict(seats)

    async def tou_areas(self):
        return []

    def _expect(self, country, key, expected):
        row = self.rows.get((country, key))
        if (row["revision"] if row else 0) != expected:
            raise CalculationRuleError("CALCULATION_RULE_REVISION_CONFLICT")
        return row

    async def save(self, country, key, draft, expected, actor):
        async with self.lock:
            row = self._expect(country, key, expected) or {
                "revision": 0, "draft": None, "published": None, "publishedRevision": 0, "publishedAt": None}
            self.rows[country, key] = {**row, "revision": expected + 1, "draft": deepcopy(draft)}
            return await self.state(country, key)

    async def publish(self, country, key, expected, note, actor):
        async with self.lock:
            row = self._expect(country, key, expected)
            if row is None or row["draft"] is None:
                raise CalculationRuleError("CALCULATION_RULE_DRAFT_MISSING")
            at = datetime.now(timezone.utc).isoformat()
            number = row["publishedRevision"] + 1
            self.published.setdefault((country, key), []).append({
                "publishedRevision": number, "content": deepcopy(row["draft"]), "note": note,
                "publishedBy": actor, "publishedAt": at})
            self.rows[country, key] = {"revision": expected + 1, "draft": None, "published": deepcopy(row["draft"]),
                                       "publishedRevision": number, "publishedAt": at}
            return await self.state(country, key)


class PostgresCalculationRuleRepository:
    def __init__(self, database_url):
        self.database_url = database_url

    async def _run(self, action):
        connection = None
        try:
            connection = await pooled_connect(self.database_url, timeout=5, command_timeout=10)
            return await action(connection)
        except (asyncpg.PostgresError, OSError, TimeoutError):
            raise unavailable() from None
        finally:
            if connection is not None:
                await connection.close()

    @staticmethod
    async def _state(connection, country, key, lock=False):
        row = await connection.fetchrow(
            "SELECT s.revision,s.draft,s.published_revision,r.content,r.published_at "
            "FROM public.calculation_rule_state s LEFT JOIN public.calculation_rule_release r "
            "ON (r.country_code,r.rule_key,r.published_revision)=(s.country_code,s.rule_key,s.published_revision) "
            "WHERE s.country_code=$1 AND s.rule_key=$2" + (" FOR UPDATE OF s" if lock else ""), country, key)
        if row is None:
            return None
        return {"revision": row["revision"], "draft": json.loads(row["draft"]) if row["draft"] else None,
                "published": json.loads(row["content"]) if row["content"] else None,
                "publishedRevision": row["published_revision"],
                "publishedAt": row["published_at"].isoformat() if row["published_at"] else None}

    async def state(self, country, key):
        return await self._run(lambda connection: self._state(connection, country, key))

    async def history(self, country, key):
        async def read(connection):
            rows = await connection.fetch(
                "SELECT published_revision,content,note,published_by,published_at FROM public.calculation_rule_release "
                "WHERE country_code=$1 AND rule_key=$2 ORDER BY published_revision DESC LIMIT 200", country, key)
            return [{"publishedRevision": row["published_revision"], "content": json.loads(row["content"]),
                     "note": row["note"], "publishedBy": str(row["published_by"]) if row["published_by"] else None,
                     "publishedAt": row["published_at"].isoformat()} for row in rows]
        return await self._run(read)

    async def region_objects(self, seats):
        """Region codes to identities; a county that has left its city or province is dropped."""
        async def read(connection):
            rows = await connection.fetch("""WITH region AS (
                 SELECT DISTINCT ON (r.object_id) r.object_id,a.region_code,p.object_id AS parent
                 FROM public.admin_region a JOIN public.catalog_release r USING(release_id)
                 LEFT JOIN public.catalog_release p ON p.release_id=a.parent_region_release_id
                 WHERE r.status='PUBLISHED' AND a.active ORDER BY r.object_id,r.version DESC)
                SELECT area.object_id AS area,county.object_id AS county
                FROM unnest($1::text[],$2::text[]) pair(area_code,county_code)
                JOIN region area ON area.region_code=pair.area_code
                JOIN region county ON county.region_code=pair.county_code
                LEFT JOIN region city ON city.object_id=county.parent
                WHERE area.object_id IN (county.parent,city.parent)""", list(seats), list(seats.values()))
            return {str(row["area"]): str(row["county"]) for row in rows}
        return await self._run(read)

    async def tou_areas(self):
        """Price areas without periods of their own, and the provincial area whose periods they use."""
        async def read(connection):
            rows = await connection.fetch("""WITH area AS (
                 SELECT DISTINCT ON (r.object_id) r.object_id,a.display_name FROM public.price_area a
                 JOIN public.catalog_release r USING(release_id) WHERE r.status='PUBLISHED' ORDER BY r.object_id,r.version DESC)
                SELECT target.display_name AS name,source.display_name AS source FROM public.tou_effective_area_source s
                JOIN area target ON target.object_id=s.target_price_area_object_id
                JOIN area source ON source.object_id=s.source_price_area_object_id ORDER BY 2,1""")
            return [{"name": row["name"], "source": row["source"]} for row in rows]
        return await self._run(read)

    async def save(self, country, key, draft, expected, actor):
        async def write(connection):
            body = None if draft is None else json.dumps(draft, ensure_ascii=False)
            if expected == 0:
                changed = await connection.fetchval(
                    "INSERT INTO public.calculation_rule_state(country_code,rule_key,revision,draft,updated_by) "
                    "VALUES($1,$2,1,$3::jsonb,$4::uuid) ON CONFLICT DO NOTHING RETURNING revision",
                    country, key, body, actor)
            else:
                changed = await connection.fetchval(
                    "UPDATE public.calculation_rule_state SET draft=$3::jsonb,revision=revision+1,"
                    "updated_by=$4::uuid,updated_at=now() WHERE country_code=$1 AND rule_key=$2 AND revision=$5 "
                    "RETURNING revision", country, key, body, actor, expected)
            if changed is None:
                raise CalculationRuleError("CALCULATION_RULE_REVISION_CONFLICT")
            return await self._state(connection, country, key)
        return await self._run(write)

    async def publish(self, country, key, expected, note, actor):
        async def write(connection):
            async with connection.transaction():
                row = await self._state(connection, country, key, lock=True)
                if (row["revision"] if row else 0) != expected:
                    raise CalculationRuleError("CALCULATION_RULE_REVISION_CONFLICT")
                if row is None or row["draft"] is None:
                    raise CalculationRuleError("CALCULATION_RULE_DRAFT_MISSING")
                number = (row["publishedRevision"] or 0) + 1
                await connection.execute(
                    "INSERT INTO public.calculation_rule_release"
                    "(country_code,rule_key,published_revision,content,note,published_by) "
                    "VALUES($1,$2,$3,$4::jsonb,$5,$6::uuid)", country, key, number,
                    json.dumps(row["draft"], ensure_ascii=False), note, actor)
                await connection.execute(
                    "UPDATE public.calculation_rule_state SET draft=NULL,published_revision=$3,revision=revision+1,"
                    "updated_by=$4::uuid,updated_at=now() WHERE country_code=$1 AND rule_key=$2",
                    country, key, number, actor)
                return await self._state(connection, country, key)
        return await self._run(write)
