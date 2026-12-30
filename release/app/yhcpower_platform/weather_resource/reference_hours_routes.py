"""Scoped reference-hours reads and local maintenance."""
import asyncpg
from fastapi import APIRouter,Request,Query,HTTPException
from uuid import UUID
from ..catalog_access import WEATHER_FEATURE_CODE
from .reference_hours import ReferenceHoursError
def create_weather_reference_hours_router(service,access_gate,*,published_only=False):
 router=APIRouter(prefix='/api/v2/admin/weather-reference-hours')
 country=Query(...,alias='countryCode',pattern='^[A-Z]{2}$');year=Query(...,ge=1900,le=2200);month=Query(...,alias='relationBusinessMonth',pattern=r'^[0-9]{4}-(0[1-9]|1[0-2])$')
 async def auth(request,c,operation='MAINTAIN',allowed=()):
  pairs=list(request.query_params.multi_items())
  if len(set(k for k,v in pairs))!=len(pairs) or any(k not in ('countryCode','year','relationBusinessMonth',*allowed) for k,v in pairs):raise HTTPException(422,'WEATHER_REFERENCE_INPUT_INVALID')
  context=await access_gate.require(request,WEATHER_FEATURE_CODE,operation,c)
  await access_gate.require_platform_administrator(request);await access_gate.require(request,'GEO_GRID','READ',c)
  return context['subject']['user']['userId']
 async def call(action,*args,**kwargs):
  try:return await action(*args,**kwargs)
  except ReferenceHoursError as e:raise HTTPException(e.status,e.code) from None
  except (RuntimeError,OSError,asyncpg.PostgresError):raise HTTPException(503,'WEATHER_REFERENCE_UNAVAILABLE') from None
  except (ValueError,TypeError,KeyError):raise HTTPException(422,'WEATHER_REFERENCE_INPUT_INVALID') from None
 def body(v,extra=()):
  if set(v)!={'expectedRevision','expectedDraftRevision',*extra}:raise HTTPException(422,'WEATHER_REFERENCE_INPUT_INVALID')
 @router.get('')
 async def listing(request:Request,countryCode:str=country,year:int=year,relationBusinessMonth:str=month,provinceObjectId:UUID|None=None):
  await auth(request,countryCode,'READ' if published_only else 'MAINTAIN',('provinceObjectId',))
  return await call(service.list,countryCode,year,relationBusinessMonth,str(provinceObjectId) if provinceObjectId else None,include_drafts=not published_only)
 @router.get('/{region}/resource-hours')
 async def resource_hours(request:Request,region:UUID,countryCode:str=country,year:int=year,relationBusinessMonth:str=month):
  await auth(request,countryCode,'READ' if published_only else 'MAINTAIN')
  return await call(service.resource_hours,countryCode,year,relationBusinessMonth,str(region))
 @router.put('/{region}')
 async def save(request:Request,region:UUID,value:dict,countryCode:str=country,year:int=year,relationBusinessMonth:str=month):
  actor=await auth(request,countryCode);body(value,('configuration',));return await call(service.save,countryCode,year,relationBusinessMonth,str(region),value['expectedRevision'],value['expectedDraftRevision'],value['configuration'],actor)
 @router.post('/{region}/publish')
 async def publish(request:Request,region:UUID,value:dict,countryCode:str=country,year:int=year,relationBusinessMonth:str=month):
  actor=await auth(request,countryCode);body(value);return await call(service.publish,countryCode,year,relationBusinessMonth,str(region),value['expectedRevision'],value['expectedDraftRevision'],actor)
 @router.delete('/{region}')
 async def delete(request:Request,region:UUID,value:dict,countryCode:str=country,year:int=year,relationBusinessMonth:str=month):
  actor=await auth(request,countryCode);body(value,('confirmed',));return await call(service.delete,countryCode,year,relationBusinessMonth,str(region),value['expectedRevision'],value['expectedDraftRevision'],value['confirmed'],actor)
 return router
