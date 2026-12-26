"""Internal explicit-input preview boundary, not a formal Run or catalog API."""
from datetime import datetime,timedelta
from fractions import Fraction as F
from math import isfinite
import re

from .core import WindCurve,calculate_single_turbine
from .tiers import calculate_wind_tiers


def _object(value,keys,code='WIND_PREVIEW_INPUT_INVALID'):
    if type(value) is not dict or set(value)!=set(keys):raise ValueError(code)
    return value


def _decimal(value):
    if type(value) is not str or not re.fullmatch(r'(0|[1-9][0-9]{0,29})(\.[0-9]{1,24})?',value):
        raise ValueError('WIND_PREVIEW_INPUT_INVALID')
    return F(value)


def _text(value):
    """12-place output projection only; comparisons use exact pre-projection F."""
    if value is None:return None
    scale=10**12
    whole,remainder=divmod(value.numerator*scale,value.denominator)
    whole+=2*remainder>=value.denominator
    integer,decimals=divmod(whole,scale)
    return str(integer) if not decimals else f'{integer}.{decimals:012d}'.rstrip('0')


def calculate_preview(request):
    value=_object(request,('schemaVersion','operation','period','loadAlgorithmVersion','timestamps',
        'loadKwh','wind','equipment','limits'))
    if (type(value['schemaVersion']) is not int or value['schemaVersion']!=1
            or value['operation']!='WIND_SCENE_PREVIEW' or value['loadAlgorithmVersion']!='5.0.0'):
        raise ValueError('WIND_PREVIEW_INPUT_INVALID')
    period=_object(value['period'],('start','endExclusive'))
    try:
        start,end=(datetime.strptime(period[k],'%Y-%m-%d') for k in ('start','endExclusive'))
        if (start.day!=1 or start.year>=9999 or end!=datetime(start.year+1,start.month,1)
                or period['start']!=start.strftime('%Y-%m-%d')
                or period['endExclusive']!=end.strftime('%Y-%m-%d')):raise ValueError()
    except (ValueError,TypeError):raise ValueError('WIND_PREVIEW_PERIOD_INVALID') from None
    expected=[]
    stamp=start
    while stamp<end:
        if (stamp.month,stamp.day)!=(2,29):expected.append(stamp.isoformat(timespec='seconds'))
        stamp+=timedelta(hours=1)
    if type(value['timestamps']) is not list or value['timestamps']!=expected:
        raise ValueError('WIND_PREVIEW_TIME_AXIS_INVALID')
    if type(value['loadKwh']) is not list or len(value['loadKwh'])!=8760:
        raise ValueError('WIND_PREVIEW_LOAD_INVALID')
    load=tuple(_decimal(v) for v in value['loadKwh'])
    wind=_object(value['wind'],('unit','heightM','values','missingFlags','coverage'))
    if (wind['unit']!='m/s' or wind['heightM']!='10' or type(wind['values']) is not list
            or len(wind['values'])!=8760
            or any(type(v) not in (float,int) or not isfinite(v) for v in wind['values'])):
        raise ValueError('WIND_PREVIEW_RESOURCE_INVALID')
    flags,coverage=wind['missingFlags'],wind['coverage']
    if (type(flags) is not list or len(flags)!=8760 or any(type(v) is not bool for v in flags)
            or all(flags) or type(coverage) is not list or len(coverage)!=8760):raise ValueError('WIND_PREVIEW_RESOURCE_INVALID')
    for number,missing,cov in zip(wind['values'],flags,coverage):
        if (type(cov) is not list or len(cov)!=4 or any(type(n) is not int or not 0<=n<=9007199254740991 for n in cov)
                or cov[0]>cov[1] or cov[2]>cov[3] or missing!=(cov[0]==0) or missing and number!=0):
            raise ValueError('WIND_PREVIEW_RESOURCE_INVALID')
    equipment=_object(value['equipment'],('ratedPowerKw','hubHeightM','regionalCoefficient',
        'influenceFactor','generationUtilizationRatio','curve'))
    curve=_object(equipment['curve'],('cutInMS','ratedMS','cutOutMS','points'))
    if type(curve['points']) is not list or len(curve['points'])>10000:raise ValueError('WIND_CURVE_INVALID')
    points=[]
    for point in curve['points']:
        _object(point,('windSpeedMS','powerKw'),'WIND_CURVE_INVALID')
        points.append((_decimal(point['windSpeedMS']),_decimal(point['powerKw'])))
    rated=_decimal(equipment['ratedPowerKw'])
    power_curve=WindCurve(rated,_decimal(curve['cutInMS']),_decimal(curve['ratedMS']),
        _decimal(curve['cutOutMS']),tuple(points))
    single=calculate_single_turbine(wind_10m_m_s=tuple(F(str(v)) for v in wind['values']),
        curve=power_curve,hub_height_m=_decimal(equipment['hubHeightM']),
        regional_coefficient=_decimal(equipment['regionalCoefficient']),
        influence_factor=None if equipment['influenceFactor'] is None else _decimal(equipment['influenceFactor']),
        generation_utilization_ratio=_decimal(equipment['generationUtilizationRatio']))
    limits=_object(value['limits'],('transformerLimitKw',))
    rows=calculate_wind_tiers(load_kwh=load,single_turbine_kwh=single,rated_power_kw=rated,
        transformer_limit_kw=None if limits['transformerLimitKw'] is None else _decimal(limits['transformerLimitKw']))
    tiers=[]
    for row in rows:
        tiers.append(dict(kind=row.kind,status=row.status,consumptionTarget=_text(row.consumption_target),
            capacityKw=_text(row.capacity_kw),equivalentTurbineCount=_text(row.equivalent_turbine_count),
            actualConsumptionRatio=_text(row.actual_consumption_ratio),integerCandidates=[
                dict(turbineCount=c.turbine_count,capacityKw=_text(c.capacity_kw),
                    actualConsumptionRatio=_text(c.actual_consumption_ratio),meetsTarget=c.meets_target,
                    withinTransformer=c.within_transformer) for c in row.integer_candidates]))
    return dict(schemaVersion=1,operation='WIND_SCENE_PREVIEW',methodVersion='WIND_CURVE_HEIGHT_V1',
        tierMethodVersion='WIND_CONTINUOUS_CONSUMPTION_TIERS_V1',period=dict(period),
        loadAlgorithmVersion=value['loadAlgorithmVersion'],timestamps=list(expected),
        singleTurbineKwh=[_text(v) for v in single],missingFlags=list(flags),coverage=[list(c) for c in coverage],tiers=tiers)
