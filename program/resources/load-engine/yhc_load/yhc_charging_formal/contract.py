"""Closed charging transport: explicit inputs, no inferred operating defaults."""
from datetime import datetime, timedelta
from fractions import Fraction as F
from functools import lru_cache
from hashlib import sha256
import json
import re
if __package__ == 'yhc_charging_formal':
    from yhc_pv_formal.contract import identity, display
else:
    from ..yhc_pv_formal.contract import identity, display

METHOD = 'CHARGING_FORMAL_FIRST_YEAR_V1'

def fail(code='INPUT_INVALID'):
    raise ValueError('FORMAL_CHARGING_' + code)

def obj(value, fields):
    if type(value) is not dict or set(value) != set(fields.split()): fail()
    return value

@lru_cache(maxsize=65536)
def _number(value, positive, ratio, signed):
    if not re.fullmatch(r'-?(?:0|[1-9][0-9]{0,29})(?:\.[0-9]{1,24})?', value): fail('NUMBER_INVALID')
    n=F(value)
    if (not signed and n<0) or positive and n<=0 or ratio and n>1: fail('NUMBER_INVALID')
    return n

def number(value, positive=False, ratio=False, signed=False):
    if type(value) is not str: fail('NUMBER_INVALID')
    return _number(value, positive, ratio, signed)

def vector(value, size, **kwargs):
    if type(value) is not list or len(value)!=size: fail('SERIES_INVALID')
    return tuple(number(v, **kwargs) for v in value)

def prepare(v):
    obj(v,'contractVersion requestId context period timestamps equipment demand strategy baseLoadKwh importLimitKw auxiliary prices sources overrides')
    c=obj(v['context'],'scope countryCode projectType sessionId')
    if (v['contractVersion']!='1.0.0' or not identity(v['requestId']) or not identity(c['sessionId'])
            or c['scope']!='TOOL' or c['countryCode'] not in ('CN','VN')
            or c['projectType'] not in ('RESIDENTIAL','COMMERCIAL_INDUSTRIAL','UTILITY_SCALE')): fail()
    p=obj(v['period'],'start endExclusive')
    try:
        start=datetime.strptime(p['start'],'%Y-%m-%d'); end=datetime.strptime(p['endExclusive'],'%Y-%m-%d')
        if start.day!=1 or end!=start.replace(year=start.year+1): fail('PERIOD_INVALID')
    except (ValueError,TypeError): fail('PERIOD_INVALID')
    axis=[]; stamp=start
    while stamp<end:
        if (stamp.month,stamp.day)!=(2,29): axis.append(stamp.isoformat())
        stamp+=timedelta(hours=1)
    if v['timestamps']!=axis or len(axis)!=8760: fail('PERIOD_INVALID')
    if v['strategy'] not in ('IMMEDIATE','LOW_PRICE_FIRST','PEAK_SHAVING'): fail('STRATEGY_INVALID')
    demand=obj(v['demand'],'dailySessions energyPerSessionKwh weekdayDemandWeights weekendDemandWeights weekdayAvailability weekendAvailability')
    sessions=vector(demand['dailySessions'],365); energy=vector(demand['energyPerSessionKwh'],365)
    curves={key:vector(demand[key],24,ratio=True) for key in ('weekdayDemandWeights','weekendDemandWeights','weekdayAvailability','weekendAvailability')}
    if any(sum(curves[key])!=1 for key in ('weekdayDemandWeights','weekendDemandWeights')): fail('WEIGHTS_INVALID')
    if type(v['equipment']) is not list or len(v['equipment'])>100: fail('EQUIPMENT_INVALID')
    nominal=F(0); effective=F(0); battery=F(0); ids=set()
    for group in v['equipment']:
        e=obj(group,'kind productId configurationVersion count ratedPowerKw powerSide equivalentEfficiency effectivePowerRatio availability')
        if (e['kind'] not in ('SUPER','FAST','SLOW') or e['powerSide'] not in ('GRID','BATTERY')
                or any(type(e[key]) is not str or not e[key].strip() for key in ('productId','configurationVersion'))
                or type(e['count']) is not int or not 0<=e['count']<=9007199254740991): fail('EQUIPMENT_INVALID')
        key=(e['productId'],e['configurationVersion'])
        if key in ids: fail('DUPLICATE_EQUIPMENT')
        ids.add(key)
        eta=number(e['equivalentEfficiency'],positive=True,ratio=True)
        rated=number(e['ratedPowerKw'],positive=True)
        if e['powerSide']=='BATTERY': rated/=eta
        power=rated*e['count']; nominal+=power
        power*=number(e['effectivePowerRatio'],ratio=True)*number(e['availability'],ratio=True)
        effective+=power; battery+=power*eta
    aux=obj(v['auxiliary'],'enabled powerKw')
    if type(aux['enabled']) is not bool: fail('AUXILIARY_INVALID')
    auxpower=number(aux['powerKw']) if aux['enabled'] else F(0)
    if not aux['enabled'] and aux['powerKw'] is not None: number(aux['powerKw'])
    limit=number(v['importLimitKw'])
    rawload=v['baseLoadKwh']
    if type(rawload) is not list or len(rawload)!=8760: fail('LOAD_INVALID')
    missing=[i for i,n in enumerate(rawload) if n is None]
    load=tuple(F(0) if n is None else number(n,signed=True) for n in rawload)
    prices=v['prices']
    if prices is not None:
        if type(prices) is not list or len(prices)!=8760: fail('PRICE_INVALID')
        prices=tuple(None if n is None else number(n,signed=True) for n in prices)
    if v['strategy']=='LOW_PRICE_FIRST' and (prices is None or any(n is None for n in prices)): fail('PRICE_REQUIRED')
    if type(v['sources']) is not dict or type(v['overrides']) is not dict: fail('SOURCE_INVALID')
    try: digest=sha256(json.dumps(v,ensure_ascii=False,sort_keys=True,separators=(',',':'),allow_nan=False).encode()).hexdigest()
    except (ValueError,TypeError): fail()
    return dict(axis=axis,requests=tuple(a*b for a,b in zip(sessions,energy)),curves=curves,nominal=nominal,
        effective=effective,efficiency=battery/effective if effective else None,aux=auxpower,limit=limit,
        load=load,missing=missing,prices=prices,digest=digest)
