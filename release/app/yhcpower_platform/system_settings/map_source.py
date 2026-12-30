"""The base map of the big screen and the energy map: 天地图, with the key that this site's owner entered in 系统配置.

The programs load the map pictures from 天地图 themselves, so the key is one for browsers and no secret. A map of China
may only be shown together with its approval number (审图号), so there is no map without one.
"""
from datetime import datetime, timedelta, timezone
import os
from typing import Mapping

from fastapi import APIRouter, Response

from ..database import connect

BEIJING = timezone(timedelta(hours=8))
PATH = "/api/v2/system/map-source"


def map_source(environment: Mapping[str, str] = os.environ) -> dict | None:
    key, approval = environment.get("YHCPOWER_MAP_KEY"), environment.get("YHCPOWER_MAP_APPROVAL")
    return {"provider": "tianditu", "key": key, "approval": approval} if key and approval else None


def _refusal_key(now: datetime | None = None) -> str:
    """One for each day in Beijing, when 天地图 begins to count anew."""
    return f"map-refused:{(now or datetime.now(BEIJING)).astimezone(BEIJING).date()}"


async def refused_today(connection, now: datetime | None = None) -> bool:
    return bool(await connection.fetchval("SELECT true FROM public.admin_notice_event WHERE event_key=$1", _refusal_key(now)))


def create_map_source_router(environment: Mapping[str, str] = os.environ, database_url: str | None = None) -> APIRouter:
    router = APIRouter()
    noted = ""

    @router.get(PATH)
    async def read(response: Response):
        response.headers["Cache-Control"] = "no-store"
        return {"source": map_source(environment)}

    @router.post(PATH + "/refused")
    async def refused(response: Response):
        """A program was turned down by 天地图. Anybody may say so, so it leads to no more than one notice a day."""
        nonlocal noted
        response.headers["Cache-Control"] = "no-store"
        key = _refusal_key()
        if database_url is None or map_source(environment) is None:
            return {"noted": False}
        if noted != key:
            connection = await connect(database_url, timeout=5, command_timeout=10)
            try:
                await connection.execute("INSERT INTO public.admin_notice_event(event_key) VALUES($1) ON CONFLICT DO NOTHING", key)
            finally:
                await connection.close()
            noted = key
        return {"noted": True}

    return router
