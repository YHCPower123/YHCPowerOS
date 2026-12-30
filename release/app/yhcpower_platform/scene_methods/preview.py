"""Read-only scene Application assembly through owner services.

No catalog writes, model formulas, publication identity or missing-data fallback.
The professional entry consumes the assembled physical values, not repositories.
"""
import asyncio
from calendar import monthrange
from copy import deepcopy
from datetime import date, datetime, timedelta
from math import isfinite
import re
import json
from hashlib import sha256

from .service import SceneMethodsError
from pydantic import TypeAdapter, ValidationError
from ..product_catalog.models import Voltage

_SCALE=10**24
_PV_VOLTAGE=TypeAdapter(Voltage)


def _pv_voltage_quantity(value):
    # Only the new voltage fact/choice uses its existing product precision.
    # Decimal -> fixed spelling is exact; generic business quantities unchanged.
    try:
        number=_PV_VOLTAGE.validate_python(value)
    except ValidationError:
        _invalid('SCENE_PREVIEW_EQUIPMENT_REQUIRED')
    return _quantity(format(number,'f'),True)


def _quantity(value,positive=False):
    if type(value) is not str or len(value)>160 or re.fullmatch(r'\d+(?:\.\d{1,24})?',value) is None:
        _invalid('SCENE_PREVIEW_EQUIPMENT_REQUIRED')
    whole,_,fraction=value.partition('.')
    number=int(whole)*_SCALE+int(fraction.ljust(24,'0') or '0')
    if positive and number<=0:_invalid('SCENE_PREVIEW_EQUIPMENT_REQUIRED')
    return number


def _text(value):
    whole,fraction=divmod(value,_SCALE)
    suffix=str(fraction).zfill(24).rstrip('0')
    return str(whole)+('.'+suffix if suffix else '')


def _invalid(code='SCENE_PREVIEW_WEATHER_INVALID'):
    raise SceneMethodsError(code,422)


def _period_axis(period):
    if type(period) is not dict or set(period)!={'start','endExclusive'}:
        _invalid('SCENE_PREVIEW_PERIOD_INVALID')
    try:
        for value in period.values():
            if type(value) is not str or re.fullmatch(r'(?!0000)\d{4}-(0[1-9]|1[0-2])-01',value) is None:
                _invalid('SCENE_PREVIEW_PERIOD_INVALID')
        start=date.fromisoformat(period['start']);end=date.fromisoformat(period['endExclusive'])
        if (end.year-start.year)*12+end.month-start.month!=12:
            _invalid('SCENE_PREVIEW_PERIOD_INVALID')
        # Naive Gregorian arithmetic: business timestamps are already BJT.
        # Do not convert catalog selection or normalize the source a second time.
        current=datetime.combine(start,datetime.min.time());stop=datetime.combine(end,datetime.min.time())
        hours=[]
        while current<stop:
            if (current.month,current.day)!=(2,29):hours.append(current)
            current+=timedelta(hours=1)
        if len(hours)!=8760:_invalid('SCENE_PREVIEW_PERIOD_INVALID')
        return hours
    except (ValueError,OverflowError):
        _invalid('SCENE_PREVIEW_PERIOD_INVALID')


def future_scene_period(as_of_business_month):
    if type(as_of_business_month) is not str or re.fullmatch(r'(?!0000)\d{4}-(0[1-9]|1[0-2])',as_of_business_month) is None:
        _invalid('SCENE_PREVIEW_PERIOD_INVALID')
    year,month=map(int,as_of_business_month.split('-'))
    year,month=(year+1,1) if month==12 else (year,month+1)
    if year>=9999:_invalid('SCENE_PREVIEW_PERIOD_INVALID')
    return dict(start=f'{year:04}-{month:02}-01',endExclusive=f'{year+1:04}-{month:02}-01')


def map_scene_load_to_period(load,source_period,target_period):
    """Re-date the saved realization; never rerun LOAD or change its energies."""
    source=[stamp.isoformat(timespec='seconds') for stamp in _period_axis(source_period)]
    target=[stamp.isoformat(timespec='seconds') for stamp in _period_axis(target_period)]
    if (type(load) is not dict or load.get('algorithmVersion')!='5.0.0'
            or type(load.get('hours')) is not list or len(load['hours'])!=8760
            or any(type(row) is not list or len(row)!=6 or row[0]!=stamp for row,stamp in zip(load['hours'],source))):
        _invalid('SCENE_PREVIEW_TIME_AXIS_MISMATCH')
    rows={row[0][5:]:row for row in load['hours']}
    source_months={stamp[5:7]:stamp[:7] for stamp in source}
    target_months={stamp[5:7]:stamp[:7] for stamp in target}
    result=deepcopy(load)
    result['hours']=[[stamp,*deepcopy(rows[stamp[5:]][1:])] for stamp in target]
    for row in result['monthlyTargets']:
        month=row['period'][5:]
        if source_months.get(month)!=row['period']:_invalid('SCENE_PREVIEW_TIME_AXIS_MISMATCH')
        row['period']=target_months[month]
    return result


def scene_source_period(target, context=None):
    if context is None:
        return target
    if (type(context) is not dict or set(context) != {'asOfBusinessMonth','sourcePeriod'}
            or type(context['sourcePeriod']) is not dict
            or target != future_scene_period(context['asOfBusinessMonth'])
            or context['sourcePeriod'].get('endExclusive') != context['asOfBusinessMonth']+'-01'):
        _invalid('SCENE_PREVIEW_PERIOD_INVALID')
    _period_axis(context['sourcePeriod'])
    return context['sourcePeriod']


def map_scene_hourly_values(source_period, target_period, values):
    source = _period_axis(source_period)
    target = _period_axis(target_period)
    if len(values) != len(source):
        _invalid('SCENE_PREVIEW_TIME_AXIS_MISMATCH')
    lookup = {stamp.isoformat()[5:]: i for i,stamp in enumerate(source)}
    return [values[lookup[stamp.isoformat()[5:]]] for stamp in target]


def _reference(country,reference):
    if (type(country) is not str or re.fullmatch(r'[A-Z]{2}',country) is None
            or type(reference) is not dict
            or set(reference)!={'countryCode','regionObjectId','sourceYear','resourceVersion','artifactSha256'}
            or reference['countryCode']!=country or type(reference['sourceYear']) is not int
            or reference['sourceYear']!=2024 or type(reference['regionObjectId']) is not str
            or not reference['regionObjectId'].strip()):
        _invalid()
    for key in ('resourceVersion','artifactSha256'):
        if type(reference[key]) is not str or re.fullmatch(r'[a-f0-9]{64}',reference[key]) is None:
            _invalid()


def _location(metadata,reference):
    if (type(metadata) is not dict or metadata.get('countryCode')!=reference['countryCode']
            or metadata.get('regionObjectId')!=reference['regionObjectId']
            or metadata.get('year')!=reference['sourceYear'] or metadata.get('level')!='COUNTY'
            or metadata.get('resourceVersion')!=reference['resourceVersion']
            or metadata.get('normalizationRule') not in
                ('LST_VERIFIED_TO_BJT_START_0_23_V1','LST_FIELD_VERIFIED_TO_BJT_START_0_23_V2')):
        _invalid('SCENE_PREVIEW_SOLAR_METADATA_INVALID')
    coordinates=metadata.get('coordinates');source=metadata.get('coordinateSource')
    if (type(coordinates) is not list or len(coordinates)!=2
            or any(type(value) not in (int,float) or not isfinite(value) for value in coordinates)
            or not -90<=coordinates[0]<=90 or not -180<=coordinates[1]<=180
            or type(source) is not str or not source.strip()):
        _invalid('SCENE_PREVIEW_SOLAR_METADATA_INVALID')
    return {'latitudeDeg':coordinates[0],'longitudeDeg':coordinates[1],'coordinateSource':source}


async def read_scene_pv_radiation(weather,country,reference,period):
    """Pin exact county/version/hash, then read its three original monthly fields.

    The approved 2024 reference month/day/hour mapping drops Feb29 without
    redistribution. Missing observations stay null for the professional input;
    a valid zero is retained. No current/other-region/source fallback is allowed.
    """
    pinned,target=deepcopy(reference),deepcopy(period)
    _reference(country,pinned);hours=_period_axis(target)
    metadata=await weather.exact_metadata(country,pinned['regionObjectId'],2024,pinned['resourceVersion'])
    if metadata.get('artifactSha256')!=pinned['artifactSha256']:_invalid()
    location=_location(metadata,pinned)
    fields=('ghi_w_m2','dni_w_m2','dhi_w_m2')
    keys=[(field,month) for field in fields for month in range(1,13)]
    rows=await asyncio.gather(*(weather.series(country,pinned['regionObjectId'],2024,month,field,
        pinned['resourceVersion']) for field,month in keys))
    by_field={field:{} for field in fields}
    for (field,month),row in zip(keys,rows):
        expected=monthrange(2024,month)[1]*24
        if (type(row) is not dict or row.get('year')!=2024 or row.get('month')!=month
                or row.get('field')!=field or row.get('unit')!='W/m2'
                or row.get('artifactSha256')!=pinned['artifactSha256']
                or row.get('locationKey')!=pinned['regionObjectId'] or row.get('level')!='COUNTY'
                or row.get('timeStandard')!='BJT' or row.get('hourLabelConvention')!='START_0_23'
                or row.get('start')!=f'2024-{month:02}-01T00:00'):
            _invalid()
        if _location(row.get('resource'),pinned)!=location:_invalid('SCENE_PREVIEW_SOLAR_METADATA_INVALID')
        values,coverage=row.get('values'),row.get('coverage')
        if type(values) is not list or type(coverage) is not list or len(values)!=expected or len(coverage)!=expected:
            _invalid()
        for value,cov in zip(values,coverage):
            if value is not None and (type(value) not in (int,float) or not isfinite(value)):_invalid()
            if (type(cov) is not list or len(cov)!=4 or any(type(n) is not int or not 0<=n<=9007199254740991 for n in cov)
                    or cov[0]>cov[1] or cov[2]>cov[3] or (value is None)!=(cov[0]==0)):
                _invalid()
        by_field[field][month]=values
    mapped={field:[by_field[field][hour.month][(hour.day-1)*24+hour.hour] for hour in hours] for field in fields}
    return {'period':target,'timestamps':[hour.isoformat(timespec='seconds') for hour in hours],
        'reference':pinned,'location':location,'timeStandard':'BJT','utcOffsetHours':8,'unit':'W/m2',
        'ghi':mapped['ghi_w_m2'],'dni':mapped['dni_w_m2'],'dhi':mapped['dhi_w_m2']}


async def read_scene_pv_equipment(products,methods,country,scene_id,selection,advanced,area_coefficients=None,selected_voltage_ac_v=None):
    """Read exact owner-service selections, assemble the existing equivalent circuit.

    This is Application data assembly, not wiring design or a second model.
    No product/default writes; conversion efficiency is already in the published
    system ratio. Optional inverter maximum stays null for the professional rule.
    """
    chosen,inputs=deepcopy(selection),deepcopy(advanced)
    roles=('panel','inverter','dcCable','acCable')
    if (country not in {'CN','VN'} or type(scene_id) is not str or not scene_id.strip()
            or type(chosen) is not dict or set(chosen)!=set(roles)|{'methodConfigurationVersion'}
            or type(inputs) is not dict or set(inputs)!=
                {'tiltDeg','azimuthDeg','groundAlbedo','modulesPerString','dcLengthM','acLengthM','powerFactor'}):
        _invalid('SCENE_PREVIEW_EQUIPMENT_REQUIRED')
    def identity(value):
        if type(value) is not str or not value.strip() or value!=value.strip():
            _invalid('SCENE_PREVIEW_EQUIPMENT_REQUIRED')
        return value
    version=identity(chosen['methodConfigurationVersion'])
    for role in roles:
        item=chosen[role]
        if type(item) is not dict or set(item)!={'productId','configurationVersion'}:
            _invalid('SCENE_PREVIEW_EQUIPMENT_REQUIRED')
        identity(item['productId']);identity(item['configurationVersion'])
    reference=await methods.reference(scene_id)
    if reference.get('modelCode')!='PV':_invalid('SCENE_METHOD_MODEL_MISMATCH')
    published=await methods.current(country,scene_id)
    if (published is None or published.get('countryCode')!=country or published.get('sceneId')!=scene_id
            or published.get('configurationVersion')!=version):
        _invalid('SCENE_PREVIEW_GENERATION_REQUIRED')
    configuration=published.get('configuration',{})
    generation=configuration.get('pvGeneration')
    if type(generation) is not dict:_invalid('SCENE_PREVIEW_GENERATION_REQUIRED')
    area=next((r.get('parameters') for r in configuration.get('methods',[]) if r.get('methodId')=='PV_AREA'),None)
    # Explicit per-preview input; never edits or fabricates a published method.
    if area_coefficients is not None:
        if type(area_coefficients) is not dict or set(area_coefficients)!={'areaUtilizationRatio','projectionFactor'}:
            _invalid('SCENE_PREVIEW_AREA_METHOD_REQUIRED')
        area=deepcopy(area_coefficients)
    if type(area) is not dict:_invalid('SCENE_PREVIEW_AREA_METHOD_REQUIRED')
    if _quantity(area.get('areaUtilizationRatio'),True)>_SCALE:_invalid('SCENE_PREVIEW_INPUT_INVALID')
    _quantity(area.get('projectionFactor'),True)
    rows=await asyncio.gather(*(products.current(chosen[role]['productId']) for role in roles))
    for role,category,row in zip(roles,('PV_MODULE','PV_INVERTER','MATERIAL','MATERIAL'),rows):
        if (row.get('productId')!=chosen[role]['productId'] or row.get('configurationVersion')!=chosen[role]['configurationVersion']
                or row.get('status')!='PUBLISHED' or row.get('ownership')!='PLATFORM'
                or row.get('draft',{}).get('category')!=category
                or row.get('draft',{}).get('parameters',{}).get('kind')!=category):
            _invalid('SCENE_PRODUCT_NOT_CURRENT')
    panel,inverter,dc,ac=(row['draft'] for row in rows)
    if any(row.get('subcategory')!='CABLE' for row in (dc,ac)):_invalid('SCENE_PREVIEW_EQUIPMENT_REQUIRED')
    module,device=panel['parameters'],inverter['parameters']
    power=_quantity(module.get('ratedPowerWp'),True)
    length=_quantity(panel.get('dimensions',{}).get('lengthMm'),True)
    width=_quantity(panel.get('dimensions',{}).get('widthMm'),True)
    if power%1000 or length*width%(_SCALE*1000000):_invalid('SCENE_PREVIEW_INPUT_PRECISION')
    if device.get('phase') not in ('SINGLE','THREE'):_invalid('SCENE_PREVIEW_EQUIPMENT_REQUIRED')
    supported=device.get('voltageAcOptionsV') or ([device['voltageAcV']] if device.get('voltageAcV') is not None else [])
    supported=[_pv_voltage_quantity(v) for v in supported]
    chosen=selected_voltage_ac_v if selected_voltage_ac_v is not None else device.get('voltageAcDefaultV')
    if chosen is None and len(supported)==1:chosen=_text(supported[0])
    if chosen is None:_invalid('SCENE_PREVIEW_VOLTAGE_REQUIRED')
    voltage=_pv_voltage_quantity(chosen)
    if voltage not in supported:_invalid('SCENE_PREVIEW_VOLTAGE_UNSUPPORTED')
    count=inputs['modulesPerString']
    if type(count) is not str or re.fullmatch(r'\d{1,30}',count) is None or not 0<int(count)<=9007199254740991:
        _invalid('SCENE_PREVIEW_EQUIPMENT_REQUIRED')
    angles={key:_quantity(inputs[key]) for key in ('tiltDeg','azimuthDeg','groundAlbedo')}
    if angles['tiltDeg']>180*_SCALE or angles['azimuthDeg']>360*_SCALE or angles['groundAlbedo']>_SCALE:
        _invalid('SCENE_PREVIEW_INPUT_INVALID')
    pf=_quantity(inputs['powerFactor'],True)
    if pf>_SCALE:_invalid('SCENE_PREVIEW_INPUT_INVALID')
    dc_length=_quantity(inputs['dcLengthM']);ac_length=_quantity(inputs['acLengthM'])
    dc_r=_quantity(dc['parameters'].get('resistanceOhmPerKm'))
    ac_r=_quantity(ac['parameters'].get('resistanceOhmPerKm'))
    factor=2 if device['phase']=='SINGLE' else 1
    if ac_length*ac_r*factor%(_SCALE*1000):_invalid('SCENE_PREVIEW_INPUT_PRECISION')
    efficiency=_quantity(generation.get('systemEfficiencyRatio'),True)
    lid=_quantity(generation.get('firstYearLidRatio'))
    if efficiency>_SCALE or lid>_SCALE:_invalid('SCENE_PREVIEW_INPUT_INVALID')
    equipment={'modulePowerKw':_text(power//1000),'moduleAreaM2':_text(length*width//(_SCALE*1000000)),
        'moduleVmpV':_text(_quantity(module.get('vmpV'),True)),
        'inverter':{'ratedAcKw':_text(_quantity(device.get('ratedPowerKw'),True)),
            'maximumAcKw':None if device.get('maximumActivePowerKw') is None else
                _text(_quantity(device['maximumActivePowerKw'],True))},
        'dcEquivalent':{'modulesPerString':int(count),'oneWayLengthM':_text(dc_length),'resistanceOhmPerKm':_text(dc_r)},
        'acLine':{'configuration':'THREE_PHASE_BALANCED' if device['phase']=='THREE' else 'SINGLE_PHASE',
            'voltageV':_text(voltage),'powerFactor':_text(pf),
            'equivalentResistanceOhm':_text(ac_length*ac_r*factor//(_SCALE*1000))},
        **{key:_text(value) for key,value in angles.items()},'systemEfficiency':_text(efficiency),'firstYearLid':_text(lid),
        'dcAcRatio':_text(_quantity(generation.get('dcAcRatio'),True)),
        'areaUtilizationRatio':_text(_quantity(area.get('areaUtilizationRatio'),True)),
        'projectionFactor':_text(_quantity(area.get('projectionFactor'),True))}
    return {'equipment':equipment,'methods':deepcopy(published),'products':deepcopy(rows)}


async def read_scene_pv_tier_equipment(products,methods,country,scene_id,selection,geometry,area_coefficients=None,total_efficiency_ratio=None):
    """Tier-only owner reads; formal read_scene_pv_generation stays unchanged."""
    chosen,inputs=deepcopy(selection),deepcopy(geometry)
    if (country not in {'CN','VN'} or type(scene_id) is not str or not scene_id.strip()
            or type(chosen) is not dict or set(chosen)!={'panel','methodConfigurationVersion'}
            or type(inputs) is not dict or set(inputs)!={'tiltDeg','azimuthDeg','groundAlbedo'}):
        _invalid('SCENE_PREVIEW_EQUIPMENT_REQUIRED')
    panel_ref=chosen['panel']
    if (type(panel_ref) is not dict or set(panel_ref)!={'productId','configurationVersion'}
            or any(type(v) is not str or not v.strip() or v!=v.strip() for v in
                (*panel_ref.values(),chosen['methodConfigurationVersion']))):_invalid('SCENE_PREVIEW_EQUIPMENT_REQUIRED')
    reference=await methods.reference(scene_id)
    if reference.get('modelCode')!='PV':_invalid('SCENE_METHOD_MODEL_MISMATCH')
    published=await methods.current(country,scene_id)
    if (published is None or published.get('countryCode')!=country or published.get('sceneId')!=scene_id
            or published.get('configurationVersion')!=chosen['methodConfigurationVersion']):_invalid('SCENE_PREVIEW_TIER_METHOD_REQUIRED')
    configuration=published.get('configuration',{});tier=configuration.get('pvTier')
    if type(tier) is not dict or set(tier)!={'totalEfficiencyRatio'}:_invalid('SCENE_PREVIEW_TIER_METHOD_REQUIRED')
    published_efficiency=_quantity(tier['totalEfficiencyRatio'],True)
    if published_efficiency>_SCALE:_invalid('SCENE_PREVIEW_INPUT_INVALID')
    efficiency=published_efficiency if total_efficiency_ratio is None else _quantity(total_efficiency_ratio,True)
    if efficiency>_SCALE:_invalid('SCENE_PREVIEW_INPUT_INVALID')
    area=deepcopy(area_coefficients) if area_coefficients is not None else next(
        (r.get('parameters') for r in configuration.get('methods',[]) if r.get('methodId')=='PV_AREA'),None)
    if type(area) is not dict or set(area)!={'areaUtilizationRatio','projectionFactor'}:_invalid('SCENE_PREVIEW_AREA_METHOD_REQUIRED')
    utilization=_quantity(area['areaUtilizationRatio'],True);projection=_quantity(area['projectionFactor'],True)
    if utilization>_SCALE:_invalid('SCENE_PREVIEW_INPUT_INVALID')
    row=await products.current(panel_ref['productId'])
    if (row.get('productId')!=panel_ref['productId'] or row.get('configurationVersion')!=panel_ref['configurationVersion']
            or row.get('status')!='PUBLISHED' or row.get('ownership')!='PLATFORM'
            or row.get('draft',{}).get('category')!='PV_MODULE'
            or row.get('draft',{}).get('parameters',{}).get('kind')!='PV_MODULE'):_invalid('SCENE_PRODUCT_NOT_CURRENT')
    panel=row['draft'];power=_quantity(panel['parameters'].get('ratedPowerWp'),True)
    length=_quantity(panel.get('dimensions',{}).get('lengthMm'),True);width=_quantity(panel.get('dimensions',{}).get('widthMm'),True)
    if power%1000 or length*width%(_SCALE*1000000):_invalid('SCENE_PREVIEW_INPUT_PRECISION')
    angles={key:_quantity(inputs[key]) for key in ('tiltDeg','azimuthDeg','groundAlbedo')}
    if angles['tiltDeg']>180*_SCALE or angles['azimuthDeg']>360*_SCALE or angles['groundAlbedo']>_SCALE:_invalid('SCENE_PREVIEW_INPUT_INVALID')
    return {'equipment':{'modulePowerKw':_text(power//1000),'moduleAreaM2':_text(length*width//(_SCALE*1000000)),
        **{key:_text(v) for key,v in angles.items()},'areaUtilizationRatio':_text(utilization),
        'projectionFactor':_text(projection),'totalEfficiencyRatio':_text(efficiency)},
        'methods':deepcopy(published),'products':[deepcopy(row)]}


async def read_scene_storage_equipment(products,country,selection,physical):
    """Same explicit Storage input assembly as Desktop, through its owner.

    Manufacturer SOC and business/output/PCS/continuous power are not alternate
    simulation inputs. Required missing values remain missing, explicit0 stays0.
    No parameter recommendations, snapshot publication or source opportunity
    inference is performed by this adapter.
    """
    chosen,inputs=deepcopy(selection),deepcopy(physical)
    if (country not in ('CN','VN') or type(chosen) is not dict
            or set(chosen)!={'productId','configurationVersion'} or any(type(v) is not str or not v.strip() for v in chosen.values())
            or type(inputs) is not dict or set(inputs)!=
            {'parameterSnapshotId','minSocPercent','maxSocPercent','sohPercent','auxiliaryBatteryLossKwh'}):
        _invalid('SCENE_PREVIEW_STORAGE_INPUT_INVALID')
    snapshot=inputs['parameterSnapshotId']
    if type(snapshot) is not str or not snapshot.strip() or snapshot!=snapshot.strip():
        _invalid('SCENE_PREVIEW_STORAGE_INPUT_INVALID')
    auxiliary=inputs['auxiliaryBatteryLossKwh']
    if type(auxiliary) is not list or len(auxiliary)!=8760:_invalid('SCENE_PREVIEW_STORAGE_INPUT_INVALID')
    row=await products.current(chosen['productId'])
    if (row.get('productId')!=chosen['productId'] or row.get('configurationVersion')!=chosen['configurationVersion']
            or row.get('status')!='PUBLISHED' or row.get('ownership')!='PLATFORM'
            or row.get('draft',{}).get('category')!='STORAGE'
            or row.get('draft',{}).get('parameters',{}).get('kind')!='STORAGE'):
        _invalid('SCENE_PRODUCT_NOT_CURRENT')
    parameters=row['draft']['parameters']
    def percent(value,positive=False):
        n=_quantity(value,positive)
        if n>100*_SCALE or n%100:_invalid('SCENE_PREVIEW_STORAGE_INPUT_INVALID')
        return n//100
    minimum=percent(inputs['minSocPercent']);maximum=percent(inputs['maxSocPercent']);soh=percent(inputs['sohPercent'])
    if minimum>maximum:_invalid('SCENE_PREVIEW_STORAGE_INPUT_INVALID')
    return {'product':{'productId':row['productId'],'configurationVersion':row['configurationVersion'],
        'ratedEnergyKwh':_text(_quantity(parameters.get('ratedEnergyKwh'),True)),
        'ratedChargePowerKw':_text(_quantity(parameters.get('ratedChargePowerKw'))),
        'ratedDischargePowerKw':_text(_quantity(parameters.get('ratedDischargePowerKw')))},
        'physics':{'parameterSnapshotId':snapshot,'minSoc':_text(minimum),'maxSoc':_text(maximum),'soh':_text(soh),
            'chargeEfficiency':_text(percent(parameters.get('chargeEfficiencyPercent'),True)),
            'dischargeEfficiency':_text(percent(parameters.get('dischargeEfficiencyPercent'),True)),
            'auxiliaryBatteryLossKwh':[_text(_quantity(value)) for value in auxiliary]},'products':[deepcopy(row)]}


def assemble_scene_hourly_inputs(load,period,transformer):
    """Consume original LOAD5 hourly output and explicit transformer references.

    Integer fixed-decimal arithmetic matches the Desktop Application assembly;
    headroom is not fabricated source energy and does not alter the load output.
    """
    timestamps=[hour.isoformat(timespec='seconds') for hour in _period_axis(period)]
    if (type(load) is not dict or load.get('algorithmVersion')!='5.0.0'
            or type(load.get('hours')) is not list or len(load['hours'])!=8760
            or any(type(row) is not list or len(row)!=6 or row[0]!=stamp
                for row,stamp in zip(load['hours'],timestamps))):
        _invalid('SCENE_PREVIEW_TIME_AXIS_MISMATCH')
    if (type(transformer) is not dict or set(transformer)!=
            {'ratedCapacityKva','safetyRatio','importLimitKw','exportLimitKw','monthlyDemandLimitKw'}
            or transformer['ratedCapacityKva'] is None or transformer['safetyRatio'] is None):
        _invalid('SCENE_PREVIEW_TRANSFORMER_REQUIRED')
    rated=_quantity(transformer['ratedCapacityKva'],True);safety=_quantity(transformer['safetyRatio'],True)
    if safety>_SCALE:_invalid('SCENE_PREVIEW_INPUT_INVALID')
    if rated*safety%_SCALE:_invalid('SCENE_PREVIEW_INPUT_PRECISION')
    transformer_limit=rated*safety//_SCALE
    import_limit=transformer_limit if transformer['importLimitKw'] is None else _quantity(transformer['importLimitKw'])
    base=min(transformer_limit,import_limit)
    demand=transformer['monthlyDemandLimitKw'];months={stamp[:7] for stamp in timestamps}
    if type(demand) is not dict or any(month not in months for month in demand):_invalid('SCENE_PREVIEW_INPUT_INVALID')
    monthly={month:_quantity(value) for month,value in demand.items() if value is not None}
    loads=[_quantity(row[1]) for row in load['hours']]
    headroom=[_text(max(0,min(base,monthly.get(stamp[:7],base))-value)) for stamp,value in zip(timestamps,loads)]
    export=None if transformer['exportLimitKw'] is None else _text(min(transformer_limit,_quantity(transformer['exportLimitKw'])))
    return {'period':deepcopy(period),'loadAlgorithmVersion':load['algorithmVersion'],'timestamps':timestamps,
        'loadKwh':[_text(value) for value in loads],'gridChargeHeadroomKwh':headroom,'gridExportLimitKw':export}


def scene_tariff_hour_prices(country,period,months):
    """Existing minute-weighting math, without the old admission/identity path.

    Scaled integers preserve all source decimal places. Only a complete natural
    hour is divided by 60 and rounded HALF_UP at the single four-place exit.
    This is a read-only projection; original periods/prices stay unchanged.
    """
    if country!='CN':_invalid('SCENE_PREVIEW_TARIFF_COUNTRY_UNSUPPORTED')
    stamps=[hour.isoformat(timespec='seconds') for hour in _period_axis(period)]
    projected={};code='SCENE_PREVIEW_TARIFF_INPUT_INVALID'
    for month in dict.fromkeys(stamp[:7] for stamp in stamps):
        row=months.get(month);values=[None]*24;projected[month]=values
        if row is None:continue
        if row.get('currency')!='CNY' or row.get('energyUnit')!='CNY/kWh':_invalid(code)
        rates={}
        for rate in row['rates']:
            tier,value=rate['tierCode'],rate['energyPrice']
            if tier in rates:_invalid(code)
            if value is not None:
                if type(value) is not str:_invalid(code)
                negative=value.startswith('-');value=_quantity(value[1:] if negative else value)
                if negative:value=-value
            rates[tier]=value
        minutes=[None]*1440;seen=set()
        for interval in row['periods']:
            if interval['month']!=int(month[5:]):continue
            if interval['dayTypeCode']!='ALL_DAYS':_invalid('SCENE_PREVIEW_TARIFF_CALENDAR_UNSUPPORTED')
            start,end=interval['startMinute'],interval['endMinute']
            if type(start) is not int or type(end) is not int or not 0<=start<end<=1440:_invalid(code)
            for minute in range(start,end):
                if minute in seen:_invalid(code)
                seen.add(minute);minutes[minute]=rates.get(interval['tierCode'])
        for hour in range(24):
            slots=minutes[hour*60:(hour+1)*60]
            if any(value is None for value in slots):continue
            weighted=sum(slots);denominator=60*(_SCALE//10000)
            units,remainder=divmod(abs(weighted),denominator)
            if 2*remainder>=denominator:units+=1
            values[hour]=('-' if weighted<0 and units else '')+str(units//10000)+'.'+str(units%10000).zfill(4)
    return {'timestamps':stamps,'priceCnyPerKwh':[projected[stamp[:7]][int(stamp[11:13])] for stamp in stamps]}


async def read_scene_tariff_prices(catalog,country,period,selection,context=None):
    """Private scene read through the existing monthly GEO and catalog owners.

    Current domestic ALL_DAYS facts only. TOU effective segments are
    resolved by their owner; proxy prices never inherit a missing billing month.
    Exact release references protect against a catalog change during a preview.
    """
    source_period=scene_source_period(period,context)
    pinned=deepcopy(selection);stamps=[hour.isoformat(timespec='seconds') for hour in _period_axis(source_period)]
    months=list(dict.fromkeys(stamp[:7] for stamp in stamps));code='SCENE_PREVIEW_TARIFF_SELECTION_INVALID'
    required={'provinceObjectId','cityObjectId','countyObjectId','scopeType','ownerOemId','dimensions','releaseIds'}
    dimension_names={'userCategory':'user_category','userType':'user_type','voltageLevel':'voltage_level',
        'billingMode':'billing_mode','city':'city','gridZone':'grid_zone','capacityBand':'capacity_band',
        'priceComponent':'price_component','taxIncluded':'tax_included'}
    if country!='CN':_invalid('SCENE_PREVIEW_TARIFF_COUNTRY_UNSUPPORTED')
    if (type(pinned) is not dict or set(pinned)!=required
            or type(pinned['provinceObjectId']) is not str or not pinned['provinceObjectId'].strip()
            or any(value is not None and (type(value) is not str or not value.strip())
                for value in (pinned['cityObjectId'],pinned['countyObjectId']))
            or pinned['scopeType'] not in ('GLOBAL','OEM')
            or (pinned['scopeType']=='GLOBAL' and pinned['ownerOemId'] is not None)
            or (pinned['scopeType']=='OEM' and (type(pinned['ownerOemId']) is not str or not pinned['ownerOemId'].strip()))
            or type(pinned['dimensions']) is not dict or not set(pinned['dimensions'])<=set(dimension_names)
            or any(type(pinned['dimensions'].get(key)) is not str or not pinned['dimensions'][key].strip()
                for key in ('userCategory','userType','voltageLevel','billingMode'))
            or type(pinned['releaseIds']) is not dict or set(pinned['releaseIds'])!=set(months)):_invalid(code)
    dims={dimension_names[key]:value for key,value in pinned['dimensions'].items()}
    facts={};references={};scope={'scope_type':pinned['scopeType'],'owner_oem_id':pinned['ownerOemId']}
    fixed_tou=None
    if context is not None:
        as_of=context['asOfBusinessMonth']
        geo=await catalog.resolve_price_area_month(country_code=country,province_object_id=pinned['provinceObjectId'],
            city_object_id=pinned['cityObjectId'],county_object_id=pinned['countyObjectId'],grid_area_object_id=None,
            effective_at=as_of+'-01T00:00:00Z',business_month=as_of,catalog_type='tou-plans',**scope)
        if geo.get('status')!='RESOLVED' or not geo.get('priceAreaObjectId'):
            _invalid('SCENE_PREVIEW_STORAGE_PRICE_REQUIRED')
        fixed_tou=await catalog.select_price_area_effective('tou-plans',geo['priceAreaObjectId'],as_of,country_code=country,**scope)
        if (fixed_tou.get('status')!='RESOLVED' or not fixed_tou.get('record')
                or fixed_tou.get('simulationMonth')!=as_of or fixed_tou.get('priceAreaObjectId')!=geo['priceAreaObjectId']):
            _invalid('SCENE_PREVIEW_TARIFF_SELECTION_INVALID')
    for month in months:
        expected=pinned['releaseIds'][month]
        if (type(expected) is not dict or set(expected)!={'touReleaseId','tariffReleaseId'}
                or any(value is not None and (type(value) is not str or not value.strip()) for value in expected.values())):_invalid(code)
        geo=await catalog.resolve_price_area_month(country_code=country,province_object_id=pinned['provinceObjectId'],
            city_object_id=pinned['cityObjectId'],county_object_id=pinned['countyObjectId'],grid_area_object_id=None,
            effective_at=month+'-01T00:00:00Z',business_month=month,catalog_type='tou-plans',**scope)
        facts[month]=None
        refs={'touReleaseId':None,'tariffReleaseId':None};references[month]=refs
        if geo.get('status')!='RESOLVED':
            if geo.get('status') not in ('MISSING','STOPPED','UNRESOLVED','NO_EFFECTIVE_RELEASE') or refs!=expected:_invalid(code)
            continue
        area=geo['priceAreaObjectId']
        tou=fixed_tou if fixed_tou is not None else await catalog.select_price_area_effective('tou-plans',area,month,country_code=country,**scope)
        price=await catalog.select_price_area_effective('proxy-tariffs',area,month,country_code=country,**scope,**dims)
        for key,category,result in (('touReleaseId','TOU_PLAN',tou),('tariffReleaseId','PROXY_TARIFF',price)):
            item=result.get('record');status=result.get('status')
            if key!='touReleaseId' or fixed_tou is None:
                if result.get('simulationMonth')!=month or result.get('priceAreaObjectId')!=area:_invalid(code)
            if status not in ('RESOLVED','MISSING','STOPPED','UNRESOLVED'):_invalid(code)
            if item is not None:
                release=item['release'];refs[key]=release['releaseId']
                if release.get('status')!='PUBLISHED' or release.get('categoryCode')!=category or release.get('scopeType')!=scope['scope_type'] or release.get('ownerOemId')!=scope['owner_oem_id']:_invalid(code)
            if refs[key]!=expected[key] or (status=='RESOLVED' and item is None):_invalid(code)
        if tou['status']!='RESOLVED' or price['status']!='RESOLVED':continue
        data=price['record']['data']
        if data.get('billingPeriod')!=month or data.get('currency')!='CNY' or data.get('energyUnit')!='CNY/kWh':_invalid(code)
        facts[month]={'periods':deepcopy(tou['record']['data']['periods']),
            'currency':data['currency'],'energyUnit':data['energyUnit'],'rates':deepcopy(data['rates'])}
    projected=scene_tariff_hour_prices(country,source_period,facts)
    return {'timestamps':[hour.isoformat(timespec='seconds') for hour in _period_axis(period)],
            'priceCnyPerKwh':map_scene_hourly_values(source_period,period,projected['priceCnyPerKwh']) if context is not None else projected['priceCnyPerKwh'],
            'releaseIds':references}


async def read_scene_spot_prices(catalog,country,period,selection):
    """Read existing classified formal node/month hourly facts, without averages.

    Missing months/hours remain null. The caller selects country, node, actual
    region, scope and all exact releases; no draft/admin read or hidden choice.
    """
    pinned=deepcopy(selection);stamps=[hour.isoformat(timespec='seconds') for hour in _period_axis(period)]
    months=list(dict.fromkeys(stamp[:7] for stamp in stamps));code='SCENE_PREVIEW_SPOT_SELECTION_INVALID'
    if (country not in ('CN','VN') or type(pinned) is not dict or set(pinned)!=
            {'regionObjectId','nodeId','scopeType','ownerOemId','releaseIds'}
            or any(type(pinned[key]) is not str or not pinned[key].strip() for key in ('regionObjectId','nodeId'))
            or pinned['scopeType'] not in ('GLOBAL','OEM') or type(pinned['releaseIds']) is not dict
            or set(pinned['releaseIds'])!=set(months)
            or any(type(value) is not str or not value.strip() for value in pinned['releaseIds'].values())
            or (pinned['scopeType']=='GLOBAL' and pinned['ownerOemId'] is not None)
            or (pinned['scopeType']=='OEM' and (type(pinned['ownerOemId']) is not str or not pinned['ownerOemId'].strip()))):
        _invalid(code)
    rows=await asyncio.gather(*(catalog.select_spot_month(country_code=country,
        region_object_id=pinned['regionObjectId'],business_month=month,node_id=pinned['nodeId'],
        scope_type=pinned['scopeType'],owner_oem_id=pinned['ownerOemId']) for month in months))
    prices={}
    for month,row in zip(months,rows):
        if type(row) is not dict or row.get('businessMonth')!=month:_invalid(code)
        if row.get('status')=='MISSING' and row.get('record') is None:continue
        record=row.get('record')
        if row.get('status')!='RESOLVED' or type(record) is not dict:_invalid(code)
        release,data=record.get('release',{}),record.get('data',{})
        if (release.get('status')!='PUBLISHED' or release.get('releaseId')!=pinned['releaseIds'][month]
                or release.get('scopeType')!=pinned['scopeType'] or release.get('ownerOemId')!=pinned['ownerOemId']
                or data.get('countryCode')!=country or data.get('nodeId')!=pinned['nodeId']
                or data.get('billingPeriod')!=month or data.get('energyUnit')!='CNY/kWh'
                or type(data.get('hourly')) is not list):_invalid(code)
        for hour in data['hourly']:
            if (type(hour) is not dict or type(hour.get('timestamp')) is not str
                    or re.fullmatch(r'\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):00:00',hour['timestamp']) is None
                    or hour['timestamp'][:7]!=month or hour.get('durationMinutes')!=60
                    or hour['timestamp'] in prices):_invalid(code)
            value=hour.get('priceCnyPerKwh')
            if value is not None:
                if type(value) is not str:_invalid(code)
                negative=value.startswith('-');number=_quantity(value[1:] if negative else value)
                value=('-' if negative and number else '')+_text(number)
            prices[hour['timestamp']]=value
    return {'timestamps':stamps,'priceCnyPerKwh':[prices.get(stamp) for stamp in stamps],
        'releaseIds':deepcopy(pinned['releaseIds'])}


async def read_scene_pv_generation(weather,products,methods,professional,country,scene_id,
        hourly,selection,advanced,weather_reference,installed_capacity_kw):
    """Run the original first-year PV model on the caller's actual LOAD frame.

    This private Application seam supplies generation to Storage, not a sizing
    summary or a second load simulation. Owner data and explicit installed
    capacity are pinned; no price inference, catalog write or capacity default.
    """
    frame,chosen,physical,reference=deepcopy((hourly,selection,advanced,weather_reference))
    if type(frame) is not dict:_invalid('SCENE_PREVIEW_TIME_AXIS_MISMATCH')
    stamps=[hour.isoformat(timespec='seconds') for hour in _period_axis(frame.get('period'))]
    if (frame.get('loadAlgorithmVersion')!='5.0.0' or frame.get('timestamps')!=stamps
            or type(frame.get('loadKwh')) is not list or len(frame['loadKwh'])!=8760):
        _invalid('SCENE_PREVIEW_TIME_AXIS_MISMATCH')
    loads=[_text(_quantity(value)) for value in frame['loadKwh']]
    capacity=_quantity(installed_capacity_kw,True)
    equipment=await read_scene_pv_equipment(products,methods,country,scene_id,chosen,physical)
    quantum=_quantity(equipment['equipment']['modulePowerKw'],True)
    if capacity%quantum:_invalid('PV_GENERATION_CAPACITY_INVALID')
    radiation=await read_scene_pv_radiation(weather,country,reference,frame['period'])
    if radiation['timestamps']!=stamps:_invalid('SCENE_PREVIEW_TIME_AXIS_MISMATCH')
    request={'schemaVersion':1,'operation':'PV_FIRST_YEAR_GENERATION','period':deepcopy(frame['period']),
        'loadAlgorithmVersion':frame['loadAlgorithmVersion'],'timestamps':stamps,'loadKwh':loads,
        'installedCapacityKw':_text(capacity),
        'radiation':{key:deepcopy(radiation[key]) for key in ('timeStandard','utcOffsetHours','unit','ghi','dni','dhi')},
        'equipment':{**equipment['equipment'],'referenceIrradianceKwPerM2':'1'}}
    request['radiation'].update(latitudeDeg=radiation['location']['latitudeDeg'],longitudeDeg=radiation['location']['longitudeDeg'])
    return await professional.pv(request)


async def read_scene_storage_opportunity(catalog,weather,products,methods,professional,country,scene_id,hourly,selection):
    """Fixed GRID/PV source assembly from this LOAD and actual owner references.

    No client-derived energy arrays, WIND substitute, free renewable cost,
    second LOAD, catalogue write or default node/classification is accepted.
    Renewable-first means only actual PV surplus can enter Storage; its current
    delivered-load opportunity is the residual after actual PV consumption.
    """
    frame,choice=deepcopy((hourly,selection));code='SCENE_PREVIEW_STORAGE_SOURCE_REQUIRED'
    stamps=[hour.isoformat(timespec='seconds') for hour in _period_axis(frame.get('period'))]
    if (frame.get('loadAlgorithmVersion')!='5.0.0' or frame.get('timestamps')!=stamps
            or type(frame.get('loadKwh')) is not list or len(frame['loadKwh'])!=8760
            or type(frame.get('gridChargeHeadroomKwh')) is not list or len(frame['gridChargeHeadroomKwh'])!=8760):_invalid(code)
    loads=[_quantity(value) for value in frame['loadKwh']]
    headroom=[_text(_quantity(value)) for value in frame['gridChargeHeadroomKwh']]
    if (type(choice) is not dict or set(choice)!=
            {'countryCode','moduleOrder','dispatchObjective','sourceAllocation','prices','grid','pv'}
            or choice['countryCode']!=country or country not in ('CN','VN')
            or choice['moduleOrder'] not in ('RENEWABLES_BEFORE_STORAGE','STORAGE_BEFORE_RENEWABLES')
            or choice['dispatchObjective'] not in ('RENEWABLE_ABSORPTION_FIRST','TOU_ARBITRAGE_FIRST')
            or choice['sourceAllocation'] not in ('WIND_FIRST','PV_FIRST','BALANCED_50_50_TRANSFER')):_invalid(code)
    grid,pv,pricing=choice['grid'],choice['pv'],choice['prices']
    def identity(value):
        if type(value) is not str or not value.strip() or value!=value.strip():_invalid(code)
        return value
    if grid is None and pv is None:_invalid(code)
    if grid is not None:
        if type(grid) is not dict or set(grid)!={'ownerId'}:_invalid(code)
        identity(grid['ownerId'])
    if choice['moduleOrder']=='STORAGE_BEFORE_RENEWABLES' and (pv is not None or grid is None or choice['dispatchObjective']!='TOU_ARBITRAGE_FIRST'):_invalid(code)
    pv_cost=None
    if pv is not None:
        if type(pv) is not dict or set(pv)!={'sceneId','selection','advanced','weather','installedCapacityKw','ownerId','priceCnyPerKwh'}:_invalid(code)
        identity(pv['sceneId']);identity(pv['ownerId']);identity(pv['priceCnyPerKwh'])
        negative=pv['priceCnyPerKwh'].startswith('-');cost=_quantity(pv['priceCnyPerKwh'][1:] if negative else pv['priceCnyPerKwh'])
        pv_cost=('-' if negative and cost else '')+_text(cost)
    if type(pricing) is not dict or set(pricing)!={'kind','selection'}:_invalid(code)
    if pricing['kind']=='TARIFF':prices=await read_scene_tariff_prices(catalog,country,frame['period'],pricing['selection'])
    elif pricing['kind']=='SPOT':prices=await read_scene_spot_prices(catalog,country,frame['period'],pricing['selection'])
    else:_invalid(code)
    if prices['timestamps']!=stamps or any(value is None for value in prices['priceCnyPerKwh']):_invalid('SCENE_PREVIEW_STORAGE_PRICE_REQUIRED')
    generation=None;generated=[0]*8760
    if pv is not None:
        generation=await read_scene_pv_generation(weather,products,methods,professional,country,pv['sceneId'],frame,
            pv['selection'],pv['advanced'],pv['weather'],pv['installedCapacityKw'])
        if (type(generation) is not dict or set(generation)!=
                {'schemaVersion','operation','methodVersion','period','loadAlgorithmVersion','timestamps',
                 'installedCapacityKw','generationKwh','annualFirstYearGenerationKwh'}
                or generation['schemaVersion']!=1 or generation['operation']!='PV_FIRST_YEAR_GENERATION'
                or generation['methodVersion']!='NOAA_ISOTROPIC_HOURLY_MIDPOINT_V1'
                or generation['period']!=frame['period'] or generation['timestamps']!=stamps
                or generation['loadAlgorithmVersion']!=frame['loadAlgorithmVersion']
                or _quantity(generation['installedCapacityKw'])!=_quantity(pv['installedCapacityKw'])
                or type(generation['generationKwh']) is not list or len(generation['generationKwh'])!=8760):_invalid(code)
        generated=[_quantity(value) for value in generation['generationKwh']]
        _quantity(generation['annualFirstYearGenerationKwh'])
    fingerprint=sha256(json.dumps({'sceneId':scene_id,'hourly':frame,'selection':choice,
        'prices':prices,'generation':generation},sort_keys=True,separators=(',',':'),ensure_ascii=False).encode('utf-8')).hexdigest()
    sources=[]
    if grid is not None:sources.append({'countryCode':country,'sourceType':'GRID','ownerId':grid['ownerId'],
        'sourceSnapshotId':'GRID:'+fingerprint,'availableAcKwh':headroom,'priceCnyPerKwh':deepcopy(prices['priceCnyPerKwh'])})
    if pv is not None:sources.append({'countryCode':country,'sourceType':'PV','ownerId':pv['ownerId'],
        'sourceSnapshotId':'PV:'+fingerprint,'availableAcKwh':[_text(max(0,g-l)) for g,l in zip(generated,loads)],
        'priceCnyPerKwh':[pv_cost]*8760})
    return {'countryCode':country,'timestamps':stamps,'loadKwh':[_text(value) for value in loads],
        'upstreamFingerprint':fingerprint,'moduleOrder':choice['moduleOrder'],'dispatchObjective':choice['dispatchObjective'],
        'sourceAllocation':choice['sourceAllocation'],'loadDeliveredSpaceKwh':[_text(max(0,l-g)) for l,g in zip(loads,generated)],
        'avoidedPurchasePriceCnyPerKwh':deepcopy(prices['priceCnyPerKwh']),'sources':sources}


def scene_pv_limits_from_area(available_area,equipment):
    """Application candidate bounds from explicit facts; no Admin sizing formula.

    Exact integer flooring matches the approved area rule. STC remains the
    physical reference unit, not an inferred catalog/professional default.
    """
    area=_quantity(available_area)
    module_area=_quantity(equipment.get('moduleAreaM2'),True)
    utilization=_quantity(equipment.get('areaUtilizationRatio'),True)
    projection=_quantity(equipment.get('projectionFactor'),True)
    quantum=_quantity(equipment.get('modulePowerKw'),True)
    if utilization>_SCALE:_invalid('SCENE_PREVIEW_INPUT_INVALID')
    count=area*utilization//(module_area*projection)
    if count+3>9007199254740991:_invalid('SCENE_PREVIEW_INPUT_INVALID')
    return {'availableAreaM2':_text(area),'capacityQuantumKw':_text(quantum),
        'maximumCapacityKw':_text(quantum*count),'maxCandidateEvaluations':count+3}


async def preview_scene_pv(load_policy,weather,products,methods,professional,country,scene_id,inputs):
    """One read-only Application action through owners and a fixed PV consumer.

    Mutable UI inputs are pinned before awaits. No SAVE, catalog mutation, model
    publication, new LOAD algorithm or default finite capacity domain is present.
    The concrete bounded professional runtime remains a composition dependency.
    """
    pinned=deepcopy(inputs)
    required={'period','loadPreview','selection','advanced','weather','transformer','limits'}
    if (type(pinned) is not dict or not required<=set(pinned) or set(pinned)-required-{'areaCoefficients','totalEfficiencyRatio'}):
        _invalid('SCENE_PREVIEW_INPUT_INVALID')
    period=pinned['period'];_period_axis(period)
    # The mutable preview has one LOAD owner result, not a server-side cache or
    # a second generation triggered by downstream PV edits. The shared
    # assembler validates its algorithm, complete axis and actual energy.
    load=pinned['loadPreview']
    hourly=assemble_scene_hourly_inputs(load,period,pinned['transformer'])
    limits=pinned['limits']
    if type(limits) is not dict or set(limits)!={'availableAreaM2'}:
        _invalid('SCENE_PREVIEW_INPUT_INVALID')
    _quantity(limits['availableAreaM2'])
    equipment,radiation=await asyncio.gather(
        read_scene_pv_tier_equipment(products,methods,country,scene_id,pinned['selection'],pinned['advanced'],pinned.get('areaCoefficients'),pinned.get('totalEfficiencyRatio')),
        read_scene_pv_radiation(weather,country,pinned['weather'],period))
    # Feasibility only: the professional method proves its own complete
    # consumption domain from this load and radiation, never from roof area.
    physical_limits={'availableAreaM2':_text(_quantity(limits['availableAreaM2'])),
        'capacityQuantumKw':_text(_quantity(equipment['equipment']['modulePowerKw'],True))}
    if hourly['timestamps']!=radiation['timestamps']:_invalid('SCENE_PREVIEW_TIME_AXIS_MISMATCH')
    rated=_quantity(pinned['transformer']['ratedCapacityKva'],True)
    safety=_quantity(pinned['transformer']['safetyRatio'],True)
    request={'schemaVersion':1,'operation':'PV_SCENE_PREVIEW','period':deepcopy(period),
        'loadAlgorithmVersion':hourly['loadAlgorithmVersion'],'timestamps':hourly['timestamps'],'loadKwh':hourly['loadKwh'],
        'radiation':{key:deepcopy(radiation[key]) for key in ('timeStandard','utcOffsetHours','unit','ghi','dni','dhi')},
        'equipment':{**equipment['equipment'],'referenceIrradianceKwPerM2':'1'},
        'limits':{**physical_limits,'transformerLimitKw':_text(rated*safety//_SCALE)}}
    request['radiation'].update(latitudeDeg=radiation['location']['latitudeDeg'],longitudeDeg=radiation['location']['longitudeDeg'])
    return await professional.pv(request)


async def preview_scene_storage(load_policy,products,methods,professional,opportunity_builder,country,scene_id,inputs):
    """Owner reads and the fixed Storage entry, not an opportunity producer.

    Explicit upstream hourly facts/domain/protection are required. This action
    does not infer source surplus/prices, publish defaults, or write a project.
    The professional contract performs its existing exact numeric validation.
    """
    pinned=deepcopy(inputs)
    if (type(pinned) is not dict or set(pinned)!=
            {'period','loadRequest','selection','physical','transformer','opportunity','numeric','capacity','minimumSpread'}):
        _invalid('SCENE_PREVIEW_INPUT_INVALID')
    period=pinned['period'];_period_axis(period)
    load_request=pinned['loadRequest']
    if (type(load_request) is not dict or load_request.get('historyWindowStart')!=period['start']
            or load_request.get('historyWindowEndExclusive')!=period['endExclusive']):
        _invalid('SCENE_PREVIEW_TIME_AXIS_MISMATCH')
    opportunity=pinned['opportunity']
    # Reference selections feed the fixed production owner function. Legacy
    # array assembly remains only an Internal seam for its explicit TEST port;
    # the production producer rejects that shape instead of trusting its values.
    reference_keys={'countryCode','moduleOrder','dispatchObjective','sourceAllocation','prices','grid','pv'}
    frame_keys={'countryCode','timestamps','upstreamFingerprint','moduleOrder','dispatchObjective','sourceAllocation',
        'loadDeliveredSpaceKwh','avoidedPurchasePriceCnyPerKwh','sources'}
    if (type(opportunity) is not dict or set(opportunity) not in (reference_keys,frame_keys)
            or opportunity['countryCode']!=country):
        _invalid('SCENE_PREVIEW_INPUT_INVALID')
    reference=await methods.reference(scene_id)
    if reference.get('modelCode')!='STORAGE':_invalid('SCENE_METHOD_MODEL_MISMATCH')
    load,equipment=await asyncio.gather(load_policy.preview(country,load_request),
        read_scene_storage_equipment(products,country,pinned['selection'],pinned['physical']))
    hourly=assemble_scene_hourly_inputs(load,period,pinned['transformer'])
    # A fixed Application function receives this actual LOAD exactly once.
    # It must derive load-dependent space/surplus from it and pinned owner facts;
    # attaching this load to an older derived frame is not a valid producer.
    opportunity=await opportunity_builder(country,scene_id,deepcopy(hourly),deepcopy(opportunity))
    if (type(opportunity) is not dict or set(opportunity)!=
            {'countryCode','timestamps','loadKwh','upstreamFingerprint','moduleOrder','dispatchObjective','sourceAllocation',
             'loadDeliveredSpaceKwh','avoidedPurchasePriceCnyPerKwh','sources'}
            or opportunity['countryCode']!=country or opportunity['timestamps']!=hourly['timestamps']
            or type(opportunity['loadKwh']) is not list or len(opportunity['loadKwh'])!=8760
            or [_quantity(value) for value in opportunity['loadKwh']]!=[_quantity(value) for value in hourly['loadKwh']]):
        _invalid('SCENE_PREVIEW_INPUT_INVALID')
    sources=opportunity['sources']
    if type(sources) is not list or not 1<=len(sources)<=3:_invalid('SCENE_PREVIEW_INPUT_INVALID')
    projected=[]
    for source in sources:
        if (type(source) is not dict or set(source)!=
                {'countryCode','sourceType','sourceSnapshotId','ownerId','availableAcKwh','priceCnyPerKwh'}
                or source['countryCode']!=country or source['sourceType'] not in ('GRID','WIND','PV')):
            _invalid('SCENE_PREVIEW_INPUT_INVALID')
        projected.append({key:deepcopy(value) for key,value in source.items() if key!='countryCode'})
        projected[-1]['pathType']='GRID_TOU_ARBITRAGE' if source['sourceType']=='GRID' else 'RENEWABLE_ABSORPTION_DRIVEN'
    request={'schemaVersion':1,'operation':'STORAGE_SCENE_PREVIEW','loadAlgorithmVersion':hourly['loadAlgorithmVersion'],
        'numeric':pinned['numeric'],'product':equipment['product'],'physics':equipment['physics'],
        'capacityPolicy':pinned['capacity'],'minimumSpread':pinned['minimumSpread'],
        'opportunity':{**{key:deepcopy(value) for key,value in opportunity.items() if key!='sources'},
            'period':deepcopy(period),'hourIndices':list(range(8760)),
            'loadKwh':hourly['loadKwh'],'gridChargeHeadroomKwh':hourly['gridChargeHeadroomKwh'],'sources':projected}}
    return await professional.storage(request)


class ScenePreviewService:
    """Existing scene Application composition, not parameter maintenance.

    Owner services read their own current data; the professional adapter is a
    fixed dependency. Its production packaging/bounded execution is separate,
    never selected by an HTTP input or an implicit host import path.
    """
    def __init__(self,load_policy,weather,products,methods,professional,storage_opportunity_builder=None,*,catalog=None,wind_parameters=None):
        self.load_policy,self.weather=load_policy,weather
        self.products,self.methods,self.professional=products,methods,professional
        self.storage_opportunity_builder=storage_opportunity_builder
        self.catalog=catalog
        self.wind_parameters=wind_parameters

    async def preview(self,country,scene_id,model,inputs):
        if country not in ('CN','VN') or type(scene_id) is not str or not scene_id.strip() or type(inputs) is not dict:
            _invalid('SCENE_PREVIEW_INPUT_INVALID')
        if self.professional is None or model not in ('PV','STORAGE','WIND'):
            raise SceneMethodsError('SCENE_PREVIEW_RUNTIME_UNAVAILABLE',503)
        estimate=model=='STORAGE' and inputs.get('operation')=='STORAGE_WINDOW_BUDGET_ESTIMATE'
        if estimate and (self.catalog is None or not callable(getattr(self.professional,'storage_estimate',None))):
            raise SceneMethodsError('SCENE_PREVIEW_RUNTIME_UNAVAILABLE',503)
        if model=='STORAGE' and not estimate and self.storage_opportunity_builder is None:
            raise SceneMethodsError('SCENE_PREVIEW_RUNTIME_UNAVAILABLE',503)
        try:
            if model=='WIND':
                if self.catalog is None or self.wind_parameters is None or not callable(getattr(self.professional,'wind',None)):
                    raise SceneMethodsError('SCENE_PREVIEW_RUNTIME_UNAVAILABLE',503)
                from .wind_preview import preview_scene_wind
                from .wind_parameters import WindParametersError
                try:result=await preview_scene_wind(self.weather,self.products,self.methods,self.wind_parameters,self.catalog,
                    self.professional,country,scene_id,inputs)
                except WindParametersError as error:raise SceneMethodsError(error.code,error.status) from None
            elif model=='PV':
                result=await preview_scene_pv(self.load_policy,self.weather,self.products,self.methods,
                    self.professional,country,scene_id,inputs)
            elif estimate:
                from .storage_estimate import preview_scene_storage_estimate
                result=await preview_scene_storage_estimate(self.products,self.methods,self.professional,
                    self.catalog,country,scene_id,inputs)
            else:
                result=await preview_scene_storage(self.load_policy,self.products,self.methods,
                    self.professional,self.storage_opportunity_builder,country,scene_id,inputs)
        except SceneMethodsError:
            raise
        except ValueError:
            # Professional missing/invalid inputs do not become a successful
            # zero output or leak algorithm commands/paths into UI messages.
            _invalid('SCENE_PREVIEW_INPUT_INVALID')
        return {'countryCode':country,'sceneId':scene_id,'modelCode':model,'result':result}
