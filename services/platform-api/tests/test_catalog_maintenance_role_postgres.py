"""Catalog maintenance as the ordinary API role.

Needs a migrated local database with base data: YHCPOWER_CATALOG_TEST_DATABASE_URL (owner role).
Everything runs in a transaction that is rolled back.
"""
import asyncio
import os
from uuid import uuid4

import asyncpg
import pytest

from yhcpower_platform.catalog_runtime.repository import PostgresCatalogRepository

DATABASE = os.environ.get("YHCPOWER_CATALOG_TEST_DATABASE_URL")
pytestmark = pytest.mark.skipif(not DATABASE, reason="needs a local catalog database")
ACTOR = "00000000-0000-4000-8000-000000000001"


def as_runtime(scenario):
    async def run():
        connection = await asyncpg.connect(DATABASE)
        transaction = connection.transaction(isolation="read_committed")
        await transaction.start()
        try:
            await scenario(connection)
        finally:
            await transaction.rollback()
            await connection.close()
    asyncio.run(run())


@pytest.mark.parametrize("category", ["PROXY_TARIFF", "TOU_PLAN", "RETAIL_TOU_TARIFF"])
def test_a_published_version_can_only_be_replaced_while_its_successor_waits(category):
    async def scenario(connection):
        target = await connection.fetchrow("""SELECT release_id,object_id FROM catalog_release JOIN catalog_object USING(object_id)
            WHERE category_code=$1 AND status='PUBLISHED' ORDER BY published_at DESC, release_id LIMIT 1""", category)
        drafts = await connection.fetchval("""SELECT count(*) FROM catalog_release JOIN catalog_object USING(object_id)
            WHERE category_code=$1 AND status='DRAFT'""", category)
        await connection.execute("SET LOCAL ROLE yhcpower_runtime")
        replace = "SELECT public.catalog_replace_superseded_release($1,$2::uuid)"
        if not drafts:
            with pytest.raises(asyncpg.PostgresError, match="CATALOG_REPLACEMENT_DRAFT_REQUIRED"):
                async with connection.transaction():
                    await connection.fetchval(replace, target["release_id"], ACTOR)
            object_id = uuid4()
            await connection.execute("INSERT INTO catalog_object(object_id,category_code,scope_type,created_at,created_by) VALUES($1,$2,'GLOBAL',now(),$3::uuid)",
                                     object_id, category, ACTOR)
            await connection.execute("""INSERT INTO catalog_release(release_id,object_id,version,status,valid_from,created_at,created_by,schema_version)
                SELECT $1,$2,1,'DRAFT',valid_from,now(),created_by,schema_version FROM catalog_release WHERE release_id=$3""",
                uuid4(), object_id, target["release_id"])
        assert await connection.fetchval(replace, target["release_id"], ACTOR) is True
        assert await connection.fetchval("SELECT count(*) FROM catalog_release WHERE release_id=$1", target["release_id"]) == 0
        assert await connection.fetchval(replace, target["release_id"], ACTOR) is False
    as_runtime(scenario)


def test_the_api_role_still_cannot_delete_directly():
    async def scenario(connection):
        for name in ("catalog_delete_proxy_v22_exact", "catalog_delete_tou_current_exact", "catalog_delete_tou_v4_current_exact",
                     "catalog_delete_retail_tou_exact", "catalog_delete_geo_binding_exact"):
            assert not await connection.fetchval(
                "SELECT has_function_privilege('yhcpower_runtime',('public.'||$1||'(uuid,text,uuid)')::regprocedure,'execute')", name)
    as_runtime(scenario)


def test_maintenance_sees_months_that_have_no_time_of_use_prices():
    async def scenario(connection):
        rows = await connection.fetch("""SELECT p.billing_period, bool_or(EXISTS(SELECT 1 FROM proxy_tariff_rate_v3 r
              WHERE r.release_id=p.release_id AND r.energy_price IS NOT NULL)) priced
            FROM proxy_tariff_v3 p JOIN catalog_release c USING(release_id) JOIN catalog_price_area_country a USING(price_area_object_id)
            WHERE a.country_code='CN' AND c.status IN ('PUBLISHED','INACTIVE') GROUP BY 1""")
        repository = PostgresCatalogRepository(DATABASE)
        def months(snapshot): return {key[0] for key in snapshot.price_availability}
        everything = months(await repository.read_geo_snapshot(country_code="CN", include_price_availability=True, include_unpriced_months=True))
        usable = months(await repository.read_geo_snapshot(country_code="CN", include_price_availability=True))
        assert everything == {row["billing_period"] for row in rows}
        assert usable <= {row["billing_period"] for row in rows if row["priced"]}
    as_runtime(scenario)


@pytest.mark.parametrize("catalog_type,category", [("tou-plans", "TOU_PLAN"), ("storage-revenue-references", "STORAGE_REVENUE_REFERENCE")])
def test_the_api_role_can_stop_and_restore(catalog_type, category, monkeypatch):
    from yhcpower_platform.catalog_runtime import repository as module
    from yhcpower_platform.catalog_runtime.models import CatalogRuntimeError
    from yhcpower_platform.catalog_runtime.service import CatalogService

    async def scenario(connection):
        release_id = str(await connection.fetchval("""SELECT release_id FROM catalog_release JOIN catalog_object USING(object_id)
            JOIN catalog_release_business_month b USING(release_id) WHERE category_code=$1 AND status='PUBLISHED'
            AND b.stopped_from_month IS NULL ORDER BY release_id LIMIT 1""", category))

        class Same:
            def __getattr__(self, name): return getattr(connection, name)
            async def close(self): pass

        async def same(_url): return Same()
        monkeypatch.setattr(module, "pooled_connect", same)
        await connection.execute("SET LOCAL ROLE yhcpower_runtime")
        service = CatalogService(PostgresCatalogRepository("unused"))
        async def read(): return (await service.repository.get(release_id))[1]
        before = await read()
        start = before["release"].get("businessMonth") or before["data"]["effectiveFromMonth"]
        with pytest.raises(CatalogRuntimeError, match="within the published period"):
            await service.set_stopped_month(catalog_type, before, "1999-01", ACTOR)
        await service.set_stopped_month(catalog_type, before, start, ACTOR)
        assert (await read())["release"]["stoppedFromMonth"] == start
        with pytest.raises(CatalogRuntimeError):  # someone else stopped it in between
            await service.set_stopped_month(catalog_type, before, start, ACTOR)
        await service.set_stopped_month(catalog_type, await read(), None, ACTOR)
        assert await read() == before
    as_runtime(scenario)
