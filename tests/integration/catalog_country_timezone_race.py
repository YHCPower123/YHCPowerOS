"""Exercise the real PostgreSQL country-zone versus first TOU publication race."""

from __future__ import annotations

import asyncio
import os
from datetime import datetime
from uuid import UUID, uuid4

import asyncpg


async def main() -> None:
    dsn = os.environ["CATALOG_TEST_DSN"]
    actor = UUID(os.environ["ACTOR_ID"])
    setup = await asyncpg.connect(dsn)
    try:
        root_object = await setup.fetchval("""
            SELECT release.object_id FROM public.catalog_release release
            JOIN public.admin_region region USING(release_id)
            WHERE region.region_code='ZZ' AND region.region_level='COUNTRY'
              AND release.status='PUBLISHED' ORDER BY release.version DESC LIMIT 1
        """)
        assert root_object is not None
        area_object, area_release = uuid4(), uuid4()
        tou_object, tou_release = uuid4(), uuid4()
        zone_release = uuid4()
        for object_id, category in ((area_object, "PRICE_AREA"), (tou_object, "TOU_PLAN")):
            await setup.execute("""INSERT INTO public.catalog_object
                (object_id,category_code,scope_type,created_at,created_by)
                VALUES ($1,$2,'GLOBAL',now(),$3)""", object_id, category, actor)
        for release_id, object_id, version, start, schema in (
            (area_release, area_object, 1, "2025-01-01T00:00:00Z", "1.0.0"),
            (tou_release, tou_object, 1, "2026-06-01T00:00:00Z", "3.0.0"),
            (zone_release, root_object, 2, "2026-07-01T00:00:00Z", "2.0.0"),
        ):
            await setup.execute("""INSERT INTO public.catalog_release
                (release_id,object_id,version,status,valid_from,created_at,created_by,schema_version)
                VALUES ($1,$2,$3,'DRAFT',$4::timestamptz,now(),$5,$6)""",
                release_id, object_id, version, datetime.fromisoformat(start.replace("Z", "+00:00")), actor, schema)
            await setup.execute("""INSERT INTO public.catalog_release_source
                (source_id,release_id,source_type_code,locator)
                VALUES ($1,$2,'SYNTHETIC_SOURCE','synthetic://zone-race')""", uuid4(), release_id)
        await setup.execute("""INSERT INTO public.price_area
            (release_id,price_area_code,display_name) VALUES ($1,'ZZ_RACE','Race area')""", area_release)
        await setup.execute("""UPDATE public.catalog_release SET status='PUBLISHED',
            published_at=now(),published_by=$2 WHERE release_id=$1""", area_release, actor)
        await setup.execute("""INSERT INTO public.catalog_price_area_country
            (price_area_object_id,country_code) VALUES ($1,'ZZ')""", area_object)
        await setup.execute("""INSERT INTO public.tou_plan_v3
            (release_id,price_area_object_id,price_area_release_id,display_name,
             applicable_cities,applicable_user_categories,applicable_user_types)
            VALUES ($1,$2,$3,'ZZ race TOU',ARRAY[]::text[],ARRAY[]::text[],ARRAY[]::text[])""",
            tou_release, area_object, area_release)
        await setup.execute("""INSERT INTO public.tou_period_v3
            (release_id,month,day_type_code,start_minute,end_minute,tier_code,period_order)
            VALUES ($1,6,'ALL_DAYS',0,1440,'FLAT',1)""", tou_release)
        await setup.execute("""INSERT INTO public.admin_region
            (release_id,region_code,display_name,region_level,parent_region_release_id,active,time_zone)
            VALUES ($1,'ZZ','Synthetic country','COUNTRY',NULL,true,'Asia/Ho_Chi_Minh')""", zone_release)
    finally:
        await setup.close()

    changer = await asyncpg.connect(dsn)
    publisher = await asyncpg.connect(dsn)
    try:
        async with changer.transaction():
            await changer.execute("""UPDATE public.catalog_release SET status='PUBLISHED',
                published_at=now(),published_by=$2 WHERE release_id=$1""", zone_release, actor)
            publication = asyncio.create_task(publisher.execute("""UPDATE public.catalog_release
                SET status='PUBLISHED',published_at=now(),published_by=$2 WHERE release_id=$1""",
                tou_release, actor))
            await asyncio.sleep(0.2)
        try:
            await asyncio.wait_for(publication, timeout=5)
        except Exception as error:
            assert "TOU_MONTH_START_REQUIRED" in str(error), str(error)
        else:
            raise AssertionError("TOU published using the stale country time zone")
        assert await changer.fetchval("""SELECT status FROM public.catalog_release
            WHERE release_id=$1""", tou_release) == "DRAFT"
        assert await changer.fetchval("""SELECT default_time_zone FROM public.catalog_country_time_zone
            WHERE country_code='ZZ'""") == "Asia/Ho_Chi_Minh"
    finally:
        await changer.close()
        await publisher.close()


asyncio.run(main())
