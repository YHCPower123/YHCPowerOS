"""Reference hours and correction coefficients for provinces, cities and counties.

The reference value comes from years of real projects and is typed by people; the
coefficient is that value divided by the hours the weather gives. A region without its
own value uses the coefficient of the nearest region above it, and always keeps its own
weather hours. Publishing one region never replaces a more specific value below it.
"""
import asyncio
from copy import deepcopy
from decimal import Decimal,localcontext,ROUND_HALF_UP
import re
from uuid import UUID
from .irradiance_correction import positive,decimal_text,reference_statistics,validate_correction,seal_metadata,sample_statistics,prepare_city_reference_copy
from .resource_hours import computable,resource_baseline,source_artifact,source_row

class ReferenceHoursError(Exception):
 def __init__(self,code,status=422):self.code,self.status=code,status;super().__init__(code)

def correction_chain(row):
 value=row.get('pvIrradianceCorrection');seen=set()
 while isinstance(value,dict) and id(value) not in seen:
  seen.add(id(value));yield value
  if value.get('methodVersion')!='PV_IRRADIANCE_MANUAL_V1':break
  value=value.get('previousCorrection')

def reference_facts(row):
 managed=row.get('pvGenerationReference')
 if managed is not None:
  validate_reference(managed)
  if managed['status']=='REMOVED':
   baseline=next((v.get('baseline') for v in correction_chain(row) if isinstance(v.get('baseline'),dict)),{})
   return dict(referenceHours=None,resourceHours=baseline.get('generationHours'),correctionRatio=None,sourceNote='',sourceKind='REMOVED',originalReferenceHours=None)
  return dict(referenceHours=managed['hours'],resourceHours=managed['resourceHours'],correctionRatio=managed['correctionRatio'],sourceNote=managed['sourceNote'],sourceKind=managed['sourceKind'],originalReferenceHours=managed['hours'])
 chain=list(correction_chain(row));baseline=next((v['baseline'] for v in chain if isinstance(v.get('baseline'),dict)),None)
 resource=baseline.get('generationHours') if baseline else None
 if resource is not None:
  try:positive(resource)
  except ValueError:resource=None
 current=chain[0] if chain else {};reference=next((v['reference'] for v in chain if isinstance(v.get('reference'),dict)),None)
 original=reference.get('hours') if reference else next((v.get('medianHours') for v in chain if v.get('medianHours')),None)
 ratio=current.get('ratio') if current.get('status')=='AVAILABLE' else None
 hours=original;kind='EXISTING_REFERENCE';note='；'.join(s.get('title','')+' '+s.get('locator','') for s in (reference or {}).get('sourceRefs',[]))
 if current.get('methodVersion')=='PV_IRRADIANCE_MANUAL_V1' and resource and ratio:
  # A reconstruction of the already adopted coefficient, explicitly labelled;
  # never pass the old superseded source hours off as its manual target.
  with localcontext() as c:
   c.prec=50;hours=decimal_text((positive(resource)*positive(ratio)).quantize(Decimal('0.000000000001'),rounding=ROUND_HALF_UP))
  kind='RECONSTRUCTED_FROM_COEFFICIENT';note=current.get('manual',{}).get('reason','')
 return dict(referenceHours=hours,resourceHours=resource,correctionRatio=ratio,sourceNote=note,sourceKind=kind,originalReferenceHours=original)

def ratio_for(hours,resource):
 with localcontext() as c:
  c.prec=50;return decimal_text((positive(hours)/positive(resource)).quantize(Decimal('0.000000000001'),rounding=ROUND_HALF_UP))

def validate_reference(v):
 if not isinstance(v,dict) or v.get('status') not in ('PUBLISHED','REMOVED'):raise ValueError('WEATHER_REFERENCE_INVALID')
 if str(UUID(v.get('regionId','')))!=v['regionId']:raise ValueError('WEATHER_REFERENCE_REGION_INVALID')
 if v['status']=='REMOVED':
  if set(v)!={'status','regionId'}:raise ValueError('WEATHER_REFERENCE_INVALID')
  return v
 if set(v)!={'status','regionId','regionName','hours','resourceHours','correctionRatio','sourceNote','sourceKind'}:raise ValueError('WEATHER_REFERENCE_INVALID')
 if not isinstance(v['sourceNote'],str) or not v['sourceNote'].strip() or len(v['sourceNote'])>2000 or not isinstance(v['regionName'],str) or not v['regionName'].strip():raise ValueError('WEATHER_REFERENCE_SOURCE_REQUIRED')
 if v['sourceKind'] not in ('USER_SPECIFIED_REFERENCE','EXISTING_REFERENCE','RECONSTRUCTED_FROM_COEFFICIENT'):raise ValueError('WEATHER_REFERENCE_SOURCE_INVALID')
 if positive(v['hours'])>8760 or positive(v['resourceHours'])>8760 or ratio_for(v['hours'],v['resourceHours'])!=v['correctionRatio']:raise ValueError('WEATHER_REFERENCE_STATISTICS_INVALID')
 return v

def validate_edit(value):
 if not isinstance(value,dict) or set(value)!={'hours','sourceNote'}:raise ReferenceHoursError('WEATHER_REFERENCE_INPUT_INVALID')
 try:
  if positive(value['hours'])>8760 or not re.fullmatch(r'(?:0|[1-9][0-9]*)(?:\.[0-9]{1,12})?',value['hours']):raise ValueError()
 except (ValueError,TypeError):raise ReferenceHoursError('WEATHER_REFERENCE_HOURS_INVALID') from None
 if not isinstance(value['sourceNote'],str) or not value['sourceNote'].strip() or len(value['sourceNote'])>2000:raise ReferenceHoursError('WEATHER_REFERENCE_SOURCE_REQUIRED')
 return deepcopy(value)

def own_baseline(row):
 """Weather hours that belong to this row's own weather, never those of the region it inherits from."""
 found=[row.get('pvResourceBaseline'),*(v.get('baseline') for v in correction_chain(row))]
 return next((deepcopy(v) for v in found if isinstance(v,dict) and v.get('sourceArtifactSha256') and v['sourceArtifactSha256']==source_artifact(row)),None)

def origin(row):
 """The region whose reference value this row uses."""
 managed=row.get('pvGenerationReference')
 if managed is not None:return managed['regionId'] if managed['status']=='PUBLISHED' else None
 used=next((v['reference'].get('regionId') for v in correction_chain(row) if isinstance(v.get('reference'),dict)),None)
 # A coefficient measured on power stations of the region is its own value too.
 return used or (row['regionObjectId'] if (row.get('pvIrradianceCorrection') or {}).get('status')=='AVAILABLE' else None)

def with_reference(row,managed,correction):
 own=own_baseline(row);new=deepcopy(row)
 for name,part in (('pvGenerationReference',managed),('pvIrradianceCorrection',correction),('pvResourceBaseline',own)):
  if part is None:new.pop(name,None)
  else:new[name]=deepcopy(part)
 return seal_metadata(new)

def shared_parts(row,source):
 """What a row takes over from the region above it. Measured samples become a reference that names their city."""
 managed,correction=source.get('pvGenerationReference'),source.get('pvIrradianceCorrection')
 if managed is None and correction and not any(isinstance(v.get('reference'),dict) for v in correction_chain(source)):
  bare={**row,'pvIrradianceCorrection':dict(reference=dict(resourceClass=resource_class(row)))}
  correction=prepare_city_reference_copy(bare,source)['pvIrradianceCorrection']
 return managed,correction

def share_coefficients(rows,parents):
 """Rows without a value of their own, with the coefficient of the nearest region above that has one.

 Earlier data shared the reference hours instead, which gave every city its own coefficient.
 """
 def above(identity):
  chain=[];key=parents.get(identity)
  while key and key not in chain:chain.append(key);key=parents.get(key)
  return chain
 kept={key for key,row in rows.items() if origin(row) and origin(row) not in above(key)}
 changed=[]
 for identity,row in rows.items():
  source=next((rows[key] for key in above(identity) if key in kept),None)
  if identity in kept or source is None:continue
  ratio=lambda value:(value.get('pvIrradianceCorrection') or {}).get('ratio')
  if origin(row)!=origin(source) or ratio(row)!=ratio(source):changed.append(with_reference(row,*shared_parts(row,source)))
 return changed

def resource_class(row):
 summary=row['summary']['ghi_w_m2'];yearly=(summary['mean'] or 0)*summary['expectedHours']/1000
 return 1+sum(yearly<limit for limit in (1750,1400,1050))

LEVELS={'PROVINCE':'PROVINCE','CITY':'CITY','COUNTY':'COUNTY','DISTRICT':'COUNTY'}

async def _no_seats(_country):return {}

class WeatherReferenceHoursService:
 def __init__(self,weather,geo,artifact_store=None,seats=None):
  from .reference_hours_repository import ReferenceHoursRepository
  self.repo=ReferenceHoursRepository(weather);self.geo=geo;self.artifact_store=artifact_store;self.seats=seats or _no_seats
 async def regions(self,country,year,month):
  if not re.fullmatch('[A-Z]{2}',country) or type(year) is not int or not 1900<=year<=2200 or not re.fullmatch(r'[0-9]{4}-(?:0[1-9]|1[0-2])',month):raise ReferenceHoursError('WEATHER_REFERENCE_INPUT_INVALID')
  geo_revision=await self.geo.current_publication_revision()
  geo=await self.geo.list_published_geo_options(country,month+'-01T00:00:00Z',business_month=month,include_current_bindings=True)
  if geo.get('countryCode')!=country or geo.get('status')!='RESOLVED':raise ReferenceHoursError('WEATHER_REFERENCE_GEO_UNAVAILABLE',409)
  if geo_revision!=await self.geo.current_publication_revision():raise ReferenceHoursError('WEATHER_REFERENCE_REVISION_CHANGED',409)
  return {r['regionObjectId']:r for r in geo['regions'] if r['level'] in LEVELS},geo_revision
 @staticmethod
 def above(regions,identity):
  """The region itself, then the regions that contain it."""
  chain=[]
  while identity in regions and identity not in chain:
   chain.append(identity);identity=regions[identity].get('parentRegionObjectId')
  return chain
 @classmethod
 def below(cls,regions,identity):return [key for key in regions if identity in cls.above(regions,key)]
 @staticmethod
 def item(region,rows,draft,regions,seats):
  identity=region['regionObjectId'];row=rows.get(identity);inherited=None
  facts=reference_facts(row) if row else dict(referenceHours=None,resourceHours=None,correctionRatio=None,sourceNote='',sourceKind='MISSING',originalReferenceHours=None)
  if row:
   source=source_row(rows,identity,seats);baseline=own_baseline(source) or (own_baseline(row) if source is row else None)
   used=origin(row)
   # An own value keeps showing the hours its coefficient was made from.
   if baseline:facts['resourceHours']=baseline['generationHours']
   elif used!=identity:facts['resourceHours']=None
   if used and used!=identity:
    above=regions.get(used)
    inherited=dict(regionObjectId=used,displayName=above['displayName'],level=LEVELS[above['level']]) if above else None
  return dict(regionObjectId=identity,parentRegionObjectId=region.get('parentRegionObjectId'),level=LEVELS[region['level']],displayName=region['displayName'],
   resourceVersion=row['resourceVersion'] if row else None,**facts,inheritedFrom=inherited,draftRevision=draft.get('revision',0),draft=deepcopy(draft.get('payload')))
 async def list(self,country,year,month,province=None,*,include_drafts=True):
  regions,geo_revision=await self.regions(country,year,month);seats=await self.seats(country)
  if province is None:shown=[key for key,r in regions.items() if r['level']=='PROVINCE']
  elif province in regions and regions[province]['level']=='PROVINCE':shown=self.below(regions,province)
  else:raise ReferenceHoursError('WEATHER_REFERENCE_REGION_INVALID')
  revision,rows,drafts=await self.repo.read(country,year,{*shown,*(seats[key] for key in shown if key in seats)},include_drafts=include_drafts)
  if geo_revision!=await self.geo.current_publication_revision():raise ReferenceHoursError('WEATHER_REFERENCE_REVISION_CHANGED',409)
  return dict(countryCode=country,sourceYear=year,relationBusinessMonth=month,revision=revision,items=[self.item(regions[key],rows,drafts.get(key,{}),regions,seats) for key in shown])
 async def baseline(self,country,year,region,seats):
  """Known weather hours, or the same calculation over the stored year."""
  _,rows,_=await self.repo.read(country,year,{region,*([seats[region]] if region in seats else [])},include_drafts=False)
  if region not in rows:raise ReferenceHoursError('WEATHER_REFERENCE_RESOURCE_MISSING',409)
  row=source_row(rows,region,seats);known=own_baseline(row)
  if known:return known
  if self.artifact_store is None or not computable(row):raise ReferenceHoursError('WEATHER_REFERENCE_BASELINE_MISSING',409)
  try:return await asyncio.to_thread(lambda:resource_baseline(row,self.artifact_store.read(row['artifactSha256'])))
  # A server without the solar model shows what is stored; it cannot set a value for a new place.
  except ModuleNotFoundError:raise ReferenceHoursError('WEATHER_REFERENCE_BASELINE_MISSING',409) from None
 async def resource_hours(self,country,year,month,region):
  regions,_=await self.regions(country,year,month)
  if region not in regions:raise ReferenceHoursError('WEATHER_REFERENCE_REGION_INVALID')
  found=await self.baseline(country,year,region,await self.seats(country))
  return dict(countryCode=country,sourceYear=year,relationBusinessMonth=month,regionObjectId=region,resourceHours=found['generationHours'])
 async def change(self,action,country,year,month,region,revision,draft_revision,value,actor):
  if type(revision) is not int or revision<0 or type(draft_revision) is not int or draft_revision<0:raise ReferenceHoursError('WEATHER_REFERENCE_INPUT_INVALID')
  regions,geo_revision=await self.regions(country,year,month);seats=await self.seats(country)
  if region not in regions:raise ReferenceHoursError('WEATHER_REFERENCE_REGION_INVALID')
  target=regions[region];level=LEVELS[target['level']];inside=set(self.below(regions,region));parent=target.get('parentRegionObjectId')
  if action=='save':value=validate_edit(value)
  elif action=='delete' and value is not True:raise ReferenceHoursError('WEATHER_REFERENCE_DELETE_CONFIRM_REQUIRED')
  baseline=await self.baseline(country,year,region,seats) if action!='delete' else None
  def transform(rows,draft):
   root=rows.get(region)
   if root is None:raise ReferenceHoursError('WEATHER_REFERENCE_RESOURCE_MISSING',409)
   if baseline and baseline['sourceArtifactSha256']!=source_artifact(source_row(rows,region,seats)):raise ReferenceHoursError('WEATHER_REFERENCE_REVISION_CHANGED',409)
   if action=='save':return [],dict(**value,resourceVersion=root['resourceVersion'])
   if action=='publish':
    edit=draft.get('payload')
    if not edit:raise ReferenceHoursError('WEATHER_REFERENCE_DRAFT_REQUIRED',409)
    if edit['resourceVersion']!=root['resourceVersion']:raise ReferenceHoursError('WEATHER_REFERENCE_REVISION_CHANGED',409)
    reference=dict(level=level,regionId=region,regionName=target['displayName'],hours=edit['hours'],year=year,resourceClass=resource_class(root) if level=='CITY' else None,
     upliftRatio='0',targetHours=edit['hours'],sourceRefs=[dict(title='平台参考小时维护',locator=edit['sourceNote'])])
    correction=dict(methodVersion='PV_IRRADIANCE_PUBLIC_REFERENCE_V1',baseline=deepcopy(baseline),reference=reference,notes=[edit['sourceNote']],**reference_statistics(reference,baseline_hours=baseline['generationHours']))
    validate_correction(correction)
    managed=dict(status='PUBLISHED',regionId=region,regionName=target['displayName'],hours=edit['hours'],resourceHours=baseline['generationHours'],correctionRatio=correction['ratio'],sourceNote=edit['sourceNote'],sourceKind='USER_SPECIFIED_REFERENCE')
    # A value of a city or county below this region stays.
    receives=lambda identity,row:origin(row) not in inside-{region}
   else:
    above=rows.get(parent) if level!='PROVINCE' else None
    if above is not None and origin(above) and origin(above) not in inside:
     managed,correction=shared_parts(root,above)
    else:
     known=next((v['baseline'] for v in correction_chain(root) if isinstance(v.get('baseline'),dict)),None);managed=dict(status='REMOVED',regionId=region)
     correction=dict(methodVersion='PV_IRRADIANCE_EMPIRICAL_V1',baseline=deepcopy(known),notes=['参考值已撤下'],**sample_statistics([],baseline_hours=known['generationHours'])) if known else None
    receives=lambda identity,row:origin(row)==region
   changed=[]
   for identity,row in rows.items():
    if identity not in inside or identity!=region and not receives(identity,row):continue
    changed.append(with_reference(row,managed,correction))
   return changed,None
  ids=[*inside,*([parent] if parent in regions else [])]
  new_revision,rows,draft=await self.repo.mutate(country,year,region,ids,revision,draft_revision,actor,transform,geo_revision)
  return dict(countryCode=country,sourceYear=year,relationBusinessMonth=month,revision=new_revision,item=self.item(target,rows,draft,regions,seats))
 async def save(self,country,year,month,region,revision,draft_revision,value,actor):return await self.change('save',country,year,month,region,revision,draft_revision,value,actor)
 async def publish(self,country,year,month,region,revision,draft_revision,actor):return await self.change('publish',country,year,month,region,revision,draft_revision,None,actor)
 async def delete(self,country,year,month,region,revision,draft_revision,confirmed,actor):return await self.change('delete',country,year,month,region,revision,draft_revision,confirmed,actor)
