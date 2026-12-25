"""Weather-owned draft storage and atomic publication into current metadata."""
from ..database import connect as pooled_connect
from copy import deepcopy
import json
from uuid import UUID
import asyncpg
from .repository import InMemoryWeatherRepository,PostgresWeatherRepository,validate_batch
from .reference_hours import ReferenceHoursError
def decoded(v):return json.loads(v) if isinstance(v,str) else v
# The draft column kept the name province_object_id; it holds the object of any region.
class ReferenceHoursRepository:
 def __init__(self,weather):self.weather=weather
 async def read(self,country,year,ids,*,include_drafts=True):
  w=self.weather
  if isinstance(w,InMemoryWeatherRepository):
   async with w._lock:
    rows={k[1]:deepcopy(r) for k,r in w._rows.items() if k[0]==country and k[2]==year and k[1] in ids}
    drafts={k[1]:deepcopy(d) for k,d in getattr(w,'_reference_drafts',{}).items() if k[0]==country and k[2]==year} if include_drafts else {}
    return w._revision,rows,drafts
  if not isinstance(w,PostgresWeatherRepository):raise ReferenceHoursError('WEATHER_REFERENCE_UNAVAILABLE',503)
  conn=await pooled_connect(w.database_url)
  try:
   async with conn.transaction(isolation='repeatable_read',readonly=True):
    revision=await conn.fetchval('SELECT revision FROM public.weather_resource_revision WHERE singleton=true')
    rows=await conn.fetch("SELECT region_object_id,metadata FROM public.weather_resource_current WHERE country_code=$1 AND source_year=$2 AND region_object_id=ANY($3::uuid[])",country,year,[UUID(v) for v in ids])
    drafts=await conn.fetch('SELECT province_object_id,revision,payload FROM public.weather_reference_hours_draft WHERE country_code=$1 AND source_year=$2',country,year) if include_drafts else []
    return revision,{str(r['region_object_id']):decoded(r['metadata']) for r in rows},{str(r['province_object_id']):dict(revision=r['revision'],payload=decoded(r['payload'])) for r in drafts}
  finally:await conn.close()
 async def mutate(self,country,year,region,ids,expected,expected_draft,actor,transform,geo_revision):
  UUID(actor);w=self.weather;key=(country,region,year)
  def check(revision,draft):
   if revision!=expected or draft.get('revision',0)!=expected_draft:raise ReferenceHoursError('WEATHER_REFERENCE_REVISION_CHANGED',409)
  if isinstance(w,InMemoryWeatherRepository):
   async with w._lock:
    if geo_revision!=w._catalog_revision:raise ReferenceHoursError('WEATHER_REFERENCE_REVISION_CHANGED',409)
    drafts=getattr(w,'_reference_drafts',{});draft=drafts.get(key,{});check(w._revision,draft)
    rows={k[1]:deepcopy(r) for k,r in w._rows.items() if k[0]==country and k[2]==year and k[1] in ids}
    changed,payload=transform(rows,deepcopy(draft))
    if changed:changed=validate_batch(changed,country_code=country,year=year,actor_id=actor)
    new=dict(revision=expected_draft+1,payload=payload)
    if changed:
     w._rows.update({(country,r['regionObjectId'],year):r for r in changed});w._revision+=1;rows.update({r['regionObjectId']:r for r in changed})
    drafts[key]=deepcopy(new);w._reference_drafts=drafts;return w._revision,deepcopy(rows),new
  if not isinstance(w,PostgresWeatherRepository):raise ReferenceHoursError('WEATHER_REFERENCE_UNAVAILABLE',503)
  conn=await pooled_connect(w.database_url)
  try:
   async with conn.transaction():
    # Same lock order as weather publication: GEO then weather, draft and rows.
    from ..catalog_runtime.publication_revision import lock_expected_publication_revision
    await lock_expected_publication_revision(conn,geo_revision)
    revision=await conn.fetchval('SELECT revision FROM public.weather_resource_revision WHERE singleton=true FOR UPDATE')
    raw=await conn.fetchrow('SELECT revision,payload FROM public.weather_reference_hours_draft WHERE country_code=$1 AND province_object_id=$2 AND source_year=$3 FOR UPDATE',country,UUID(region),year)
    draft=dict(revision=raw['revision'],payload=decoded(raw['payload'])) if raw else {};check(revision,draft)
    records=await conn.fetch('SELECT region_object_id,metadata FROM public.weather_resource_current WHERE country_code=$1 AND source_year=$2 AND region_object_id=ANY($3::uuid[]) FOR UPDATE',country,year,[UUID(v) for v in ids])
    rows={str(r['region_object_id']):decoded(r['metadata']) for r in records}
    changed,payload=transform(rows,draft)
    if changed:
     changed=validate_batch(changed,country_code=country,year=year,actor_id=actor)
     await conn.executemany('UPDATE public.weather_resource_current SET metadata=$1::jsonb,resource_version=$2,updated_by=$3,updated_at=clock_timestamp() WHERE country_code=$4 AND region_object_id=$5 AND source_year=$6',[(json.dumps(r,ensure_ascii=False),r['resourceVersion'],UUID(actor),country,UUID(r['regionObjectId']),year) for r in changed])
     revision=await conn.fetchval('UPDATE public.weather_resource_revision SET revision=revision+1 WHERE singleton=true RETURNING revision');rows.update({r['regionObjectId']:r for r in changed})
    new=dict(revision=expected_draft+1,payload=payload)
    await conn.execute('INSERT INTO public.weather_reference_hours_draft(country_code,province_object_id,source_year,revision,payload,updated_by) VALUES($1,$2,$3,$4,$5::jsonb,$6) ON CONFLICT(country_code,province_object_id,source_year) DO UPDATE SET revision=EXCLUDED.revision,payload=EXCLUDED.payload,updated_by=EXCLUDED.updated_by,updated_at=clock_timestamp()',country,UUID(region),year,new['revision'],json.dumps(payload,ensure_ascii=False) if payload else None,UUID(actor))
    return revision,rows,new
  finally:await conn.close()
