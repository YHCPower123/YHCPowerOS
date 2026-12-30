"""Read-only WIND Application assembly; professional formulas stay in Runtime."""
import asyncio
from calendar import monthrange
from copy import deepcopy
from decimal import Decimal
from math import isfinite

from .preview import _period_axis,_reference,_quantity,_text,_SCALE
from .service import SceneMethodsError
from .wind_parameters import WindParametersError,resolve_regional_parameter,resolve_product_profile


def invalid(code='WIND_PREVIEW_INPUT_INVALID'):raise SceneMethodsError(code,422)


async def verified_wind_location(catalog,country,location,month):
    if type(location) is not dict or set(location)!={'provinceObjectId','cityObjectId','countyObjectId'}:
        invalid('WIND_LOCATION_INVALID')
    if not location['provinceObjectId']:invalid('WIND_LOCATION_INVALID')
    options=await catalog.list_published_geo_options(country,month+'-01T00:00:00Z',business_month=month)
    if options.get('countryCode')!=country or options.get('status')!='RESOLVED':invalid('WIND_LOCATION_INVALID')
    country_ids=[r['regionObjectId'] for r in options.get('countries',[]) if r['countryCode']==country]
    if len(country_ids)!=1:invalid('WIND_LOCATION_INVALID')
    rows={}
    for row in options['regions']:
        id=row['regionObjectId']
        if id in rows:invalid('WIND_LOCATION_INVALID')
        rows[id]=row
    parent=country_ids[0];leaf=None
    for key,level in [('provinceObjectId','PROVINCE'),('cityObjectId','CITY'),('countyObjectId','COUNTY')]:
        id=location[key]
        if id is None:continue
        row=rows.get(id)
        if row is None or row['level']!=level or row['parentRegionObjectId']!=parent:invalid('WIND_LOCATION_INVALID')
        parent=id;leaf=row
    return leaf


async def read_scene_wind_resource(weather,country,reference,period,location):
    pinned=deepcopy(reference);_reference(country,pinned);hours=_period_axis(period)
    if pinned['regionObjectId']!=location['regionObjectId']:invalid('WIND_RESOURCE_INVALID')
    metadata=await weather.exact_metadata(country,pinned['regionObjectId'],2024,pinned['resourceVersion'])
    def same(row):
        return (type(row) is dict and row.get('countryCode')==country and row.get('regionObjectId')==pinned['regionObjectId']
            and row.get('year')==2024 and row.get('level')==location['level'] and row.get('resourceVersion')==pinned['resourceVersion']
            and row.get('normalizationRule') in ('LST_VERIFIED_TO_BJT_START_0_23_V1','LST_FIELD_VERIFIED_TO_BJT_START_0_23_V2'))
    if not same(metadata) or metadata.get('artifactSha256')!=pinned['artifactSha256']:invalid('WIND_RESOURCE_INVALID')
    field='wind_10m_m_s'
    pages=await asyncio.gather(*(weather.series(country,pinned['regionObjectId'],2024,m,field,pinned['resourceVersion']) for m in range(1,13)))
    months={}
    for month,row in enumerate(pages,1):
        n=monthrange(2024,month)[1]*24
        if (type(row) is not dict or row.get('year')!=2024 or row.get('month')!=month or row.get('field')!=field
                or row.get('unit')!='m/s' or row.get('artifactSha256')!=pinned['artifactSha256']
                or row.get('locationKey')!=pinned['regionObjectId'] or row.get('level')!=location['level']
                or row.get('timeStandard')!='BJT' or row.get('hourLabelConvention')!='START_0_23'
                or row.get('start')!=f'2024-{month:02}-01T00:00' or not same(row.get('resource'))):invalid('WIND_RESOURCE_INVALID')
        values,coverage=row.get('values'),row.get('coverage')
        if type(values) is not list or type(coverage) is not list or len(values)!=n or len(coverage)!=n:invalid('WIND_RESOURCE_INVALID')
        for value,cov in zip(values,coverage):
            if (value is not None and (type(value) not in (int,float) or not isfinite(value)) or type(cov) is not list or len(cov)!=4
                    or any(type(v) is not int or not 0<=v<=9007199254740991 for v in cov)
                    or cov[0]>cov[1] or cov[2]>cov[3] or (value is None)!=(cov[0]==0)):invalid('WIND_RESOURCE_INVALID')
        months[month]=(values,coverage)
    values=[months[t.month][0][(t.day-1)*24+t.hour] for t in hours]
    flags=[v is None for v in values]
    if all(flags):invalid('WIND_RESOURCE_REQUIRED')
    # Existing derive_8760 semantics only: source null is unchanged; the
    # computational zero always travels with aligned flags and coverage.
    return {'unit':'m/s','heightM':'10','values':[0 if v is None else v for v in values],
        'missingFlags':flags,'coverage':[deepcopy(months[t.month][1][(t.day-1)*24+t.hour]) for t in hours]}


async def read_scene_wind_equipment(products,parameters,country,selection,location,advanced):
    if (type(selection) is not dict or set(selection)!={'productId','configurationVersion','profileParameterId'}
            or any(type(selection[k]) is not str or not selection[k].strip() for k in ('productId','configurationVersion'))
            or type(advanced) is not dict or set(advanced)!={'generationUtilizationRatio'}):invalid()
    utilization=_quantity(advanced['generationUtilizationRatio'],True)
    if utilization>_SCALE:invalid()
    product,records=await asyncio.gather(products.current(selection['productId']),parameters.records(country))
    facts=product.get('draft',{}).get('parameters',{})
    if (product.get('productId')!=selection['productId'] or product.get('configurationVersion')!=selection['configurationVersion']
            or product.get('status')!='PUBLISHED' or product.get('ownership')!='PLATFORM'
            or product.get('draft',{}).get('category')!='WIND' or facts.get('kind')!='WIND'):invalid('WIND_PRODUCT_REFERENCE_INVALID')
    regional=resolve_regional_parameter(records,country,location)
    profile=resolve_product_profile(records,country,selection['productId'],selection['profileParameterId'])
    curves=[r for r in records if r['countryCode']==country and r['status']=='PUBLISHED'
        and r['configuration']['kind']=='CURVE' and r['configuration']['productId']==selection['productId']]
    if len(curves)!=1:invalid('WIND_POWER_CURVE_REQUIRED')
    curve=curves[0]['configuration'];height=profile['configuration']
    for row in (curve,height):
        if (row['productConfigurationVersion']!=selection['configurationVersion']
                or row['productConfigurationCode']!=product['draft'].get('model')):invalid('WIND_PRODUCT_REFERENCE_INVALID')
    for key,fact in [('ratedPowerKw','ratedPowerKw'),('cutInMS','cutInSpeedMps'),('ratedMS','ratedSpeedMps'),('cutOutMS','cutOutSpeedMps')]:
        if type(facts.get(fact)) is not str or Decimal(curve[key])!=Decimal(facts[fact]):invalid('WIND_PRODUCT_REFERENCE_INVALID')
    return {'ratedPowerKw':curve['ratedPowerKw'],'hubHeightM':height['hubHeightM'],
        'regionalCoefficient':regional['configuration']['calculationCoefficient'],
        'influenceFactor':height['influenceFactor'] if Decimal(height['hubHeightM'])>10 else None,
        'generationUtilizationRatio':_text(utilization),'curve':{key:deepcopy(curve[key]) for key in ('cutInMS','ratedMS','cutOutMS','points')}}


async def preview_scene_wind(weather,products,methods,parameters,catalog,professional,country,scene_id,inputs):
    value=deepcopy(inputs)
    if type(value) is not dict or set(value)!={'period','loadPreview','selection','location','weather','advanced','transformer'}:invalid()
    period=value['period'];axis=[t.isoformat(timespec='seconds') for t in _period_axis(period)]
    reference=await methods.reference(scene_id)
    if reference.get('modelCode')!='WIND':invalid('SCENE_METHOD_MODEL_MISMATCH')
    load=value['loadPreview']
    if (type(load) is not dict or load.get('algorithmVersion')!='5.0.0' or type(load.get('hours')) is not list
            or len(load['hours'])!=8760 or any(type(r) is not list or len(r)!=6 or r[0]!=t for r,t in zip(load['hours'],axis))):invalid('SCENE_PREVIEW_TIME_AXIS_MISMATCH')
    loads=[_text(_quantity(r[1])) for r in load['hours']]
    transformer=value['transformer']
    if type(transformer) is not dict or set(transformer)!={'ratedCapacityKva','safetyRatio'}:invalid()
    limit=None
    if transformer['ratedCapacityKva'] is not None and transformer['safetyRatio'] is not None:
        capacity=_quantity(transformer['ratedCapacityKva'],True);safety=_quantity(transformer['safetyRatio'],True)
        if safety>_SCALE or capacity*safety%_SCALE:invalid()
        limit=_text(capacity*safety//_SCALE)
    elif transformer['ratedCapacityKva'] is not None or transformer['safetyRatio'] is not None:invalid()
    leaf=await verified_wind_location(catalog,country,value['location'],period['start'][:7])
    equipment,wind=await asyncio.gather(read_scene_wind_equipment(products,parameters,country,value['selection'],value['location'],value['advanced']),
        read_scene_wind_resource(weather,country,value['weather'],period,leaf))
    return await professional.wind({'schemaVersion':1,'operation':'WIND_SCENE_PREVIEW','period':period,
        'loadAlgorithmVersion':'5.0.0','timestamps':axis,'loadKwh':loads,'wind':wind,'equipment':equipment,'limits':{'transformerLimitKw':limit}})
