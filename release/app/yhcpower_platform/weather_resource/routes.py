"""Weather HTTP formatting and permissions; business selection stays in the workflow."""
from __future__ import annotations
from typing import Annotated,Literal
from uuid import UUID
import asyncpg
from fastapi import APIRouter,HTTPException,Query,Request,Response
from ..catalog_access import CatalogAccessGate,WEATHER_FEATURE_CODE
from ..published_answer import PublishedAnswers
from .models import FIELDS

Country=Annotated[str,Query(pattern=r"^[A-Z]{2}$")]
Month=Annotated[str,Query(pattern=r"^[0-9]{4}-(0[1-9]|1[0-2])$")]
Version=Annotated[str,Query(pattern=r"^[0-9a-f]{64}$")]


def create_weather_router(service,*,access_gate:CatalogAccessGate):
    router=APIRouter(prefix="/api/v2/catalog/weather-resources")
    answers=PublishedAnswers(service,"publication_revisions",size=16)
    async def authorize(request,country,scope_type,owner_oem_id):
        if scope_type!="GLOBAL" or owner_oem_id is not None:raise HTTPException(403,detail="DENIED_OWNER")
        await access_gate.require(request,WEATHER_FEATURE_CODE,"READ",country)

    @router.get("/options")
    async def options(request:Request,countryCode:Country,relationBusinessMonth:Month,scopeType:str="GLOBAL",ownerOemId:UUID|None=None,
                      view:Literal["admin"]|None=None,regionScope:Literal["PROVINCES"]|None=None,provinceObjectId:UUID|None=None):
        await authorize(request,countryCode,scopeType,ownerOemId)
        await access_gate.require(request,"GEO_GRID","READ",countryCode)
        if (regionScope is not None or provinceObjectId is not None) and (view != "admin" or (regionScope is not None and provinceObjectId is not None)):
            raise HTTPException(422,detail="WEATHER_REGION_SCOPE_INVALID")
        try:
            if view == "admin":
                return await service.admin_options(countryCode, relationBusinessMonth, provinces_only=regionScope is not None,
                    province_object_id=None if provinceObjectId is None else str(provinceObjectId))
            return await service.options(countryCode,relationBusinessMonth)
        except (RuntimeError,OSError,asyncpg.PostgresError):raise HTTPException(503,detail="WEATHER_RESOURCE_UNAVAILABLE") from None

    @router.get("/navigation")
    async def navigation(request:Request,countryCode:Country,relationBusinessMonth:Month,provinceObjectId:UUID,
                         priceAreaObjectId:UUID|None=None,scopeType:str="GLOBAL",ownerOemId:UUID|None=None):
        await authorize(request,countryCode,scopeType,ownerOemId)
        await access_gate.require(request,"GEO_GRID","READ",countryCode)
        try:return await service.navigation(countryCode,relationBusinessMonth,str(provinceObjectId),str(priceAreaObjectId) if priceAreaObjectId else None)
        except (RuntimeError,OSError,asyncpg.PostgresError):raise HTTPException(503,detail="WEATHER_RESOURCE_UNAVAILABLE") from None

    @router.get("/distribution")
    async def distribution(request:Request,countryCode:Country,relationBusinessMonth:Month,
                           year:Annotated[int,Query(ge=1900,le=2200)],scopeType:str="GLOBAL",ownerOemId:UUID|None=None,
                           view:Literal["navigation"]|None=None):
        await authorize(request,countryCode,scopeType,ownerOemId)
        await access_gate.require(request,"GEO_GRID","READ",countryCode)
        try:return await answers.respond(request,(countryCode,relationBusinessMonth,year,view),
            lambda:service.distribution(countryCode,relationBusinessMonth,year,navigation_only=view is not None))
        except (RuntimeError,OSError,ValueError,asyncpg.PostgresError):raise HTTPException(503,detail="WEATHER_RESOURCE_UNAVAILABLE") from None

    @router.get("/head")
    async def head(request:Request,countryCode:Country,relationBusinessMonth:Month,
                   year:Annotated[int,Query(ge=1900,le=2200)],scopeType:str="GLOBAL",ownerOemId:UUID|None=None):
        await authorize(request,countryCode,scopeType,ownerOemId)
        await access_gate.require(request,"GEO_GRID","READ",countryCode)
        try:return await service.head(countryCode,relationBusinessMonth,year)
        except (RuntimeError,OSError,ValueError,asyncpg.PostgresError):raise HTTPException(503,detail="WEATHER_RESOURCE_UNAVAILABLE") from None

    @router.get("/metadata")
    async def metadata(request:Request,countryCode:Country,regionObjectId:UUID,resourceVersion:Version,
                       year:Annotated[int,Query(ge=1900,le=2200)],scopeType:str="GLOBAL",ownerOemId:UUID|None=None):
        await authorize(request,countryCode,scopeType,ownerOemId)
        try:return await service.metadata(countryCode,str(regionObjectId),year,resourceVersion)
        except (RuntimeError,OSError,ValueError,asyncpg.PostgresError):raise HTTPException(503,detail="WEATHER_RESOURCE_UNAVAILABLE") from None

    @router.get("/annual")
    async def annual(request:Request,countryCode:Country,regionObjectId:UUID,resourceVersion:Version,
                     year:Annotated[int,Query(ge=1900,le=2200)],scopeType:str="GLOBAL",ownerOemId:UUID|None=None):
        await authorize(request,countryCode,scopeType,ownerOemId)
        try:
            digest,data=await service.annual(countryCode,str(regionObjectId),year,resourceVersion)
            return Response(content=data,media_type="application/gzip",headers={"ETag":'"'+digest+'"',"Cache-Control":"private, no-store"})
        except (RuntimeError,OSError,ValueError,asyncpg.PostgresError):raise HTTPException(503,detail="WEATHER_RESOURCE_UNAVAILABLE") from None

    @router.get("/series")
    async def series(request:Request,countryCode:Country,regionObjectId:UUID,resourceVersion:Version,
                     year:Annotated[int,Query(ge=1900,le=2200)],month:Annotated[int,Query(ge=1,le=12)],
                     field:Literal["ghi_w_m2","dhi_w_m2","dni_w_m2","temp_c","wind_10m_m_s","rh_pct","pressure_kpa"],
                     scopeType:str="GLOBAL",ownerOemId:UUID|None=None):
        await authorize(request,countryCode,scopeType,ownerOemId)
        try:return await service.series(countryCode,str(regionObjectId),year,month,field,resourceVersion)
        except (RuntimeError,OSError,ValueError,asyncpg.PostgresError):raise HTTPException(503,detail="WEATHER_RESOURCE_UNAVAILABLE") from None
    return router
