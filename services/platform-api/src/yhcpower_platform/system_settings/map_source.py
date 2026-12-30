"""The base map of the big screen and the energy map: 天地图, with the key that this site's owner entered in 系统配置.

The programs load the map pictures from 天地图 themselves, so the key is one for browsers and no secret. A map of China
may only be shown together with its approval number (审图号), so there is no map without one.
"""
import os
from typing import Mapping

from fastapi import APIRouter, Response

PATH = "/api/v2/system/map-source"


def map_source(environment: Mapping[str, str] = os.environ) -> dict | None:
    key, approval = environment.get("YHCPOWER_MAP_KEY"), environment.get("YHCPOWER_MAP_APPROVAL")
    return {"provider": "tianditu", "key": key, "approval": approval} if key and approval else None


def create_map_source_router(environment: Mapping[str, str] = os.environ) -> APIRouter:
    router = APIRouter()

    @router.get(PATH)
    async def read(response: Response):
        response.headers["Cache-Control"] = "no-store"
        return {"source": map_source(environment)}

    return router
