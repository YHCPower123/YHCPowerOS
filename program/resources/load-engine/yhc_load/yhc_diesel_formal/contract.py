"""Approved continuous-supply TOOL contract; all operating inputs explicit."""
from datetime import datetime, timedelta
from fractions import Fraction as F
from hashlib import sha256
import json
import re
if __package__=='yhc_diesel_formal':
    from yhc_pv_formal.contract import identity, display
else:
    from ..yhc_pv_formal.contract import identity, display

METHOD='DIESEL_FORMAL_FIRST_YEAR_V1'
def fail(code='INPUT_INVALID'): raise ValueError('FORMAL_DIESEL_'+code)
def obj(value,fields):
    if type(value) is not dict or set(value)!=set(fields.split()): fail()
    return value
def number(value,positive=False,ratio=False):
    if type(value) is not str or not re.fullmatch(r'(?:0|[1-9][0-9]{0,29})(?:\.[0-9]{1,24})?',value): fail('NUMBER_INVALID')
    n=F(value)
    if positive and n<=0 or ratio and n>1: fail('NUMBER_INVALID')
    return n
def prepare(v):
    obj(v,'contractVersion requestId context period timestamps equipment strategy fuelSupplyMode loadKwh outages noOutage criticalLoadRatio peakShavingLimitKw parameters sources overrides')
    c=obj(v['context'],'scope countryCode projectType sessionId')
    if (v['contractVersion']!='1.0.0' or not identity(v['requestId']) or not identity(c['sessionId']) or c['scope']!='TOOL'
        or c['countryCode'] not in ('CN','VN') or c['projectType'] not in ('RESIDENTIAL','COMMERCIAL_INDUSTRIAL','UTILITY_SCALE')): fail()
    period=obj(v['period'],'start endExclusive')
    try:
        begin=datetime.strptime(period['start'],'%Y-%m-%d'); end=datetime.strptime(period['endExclusive'],'%Y-%m-%d')
        if begin.day!=1 or end!=begin.replace(year=begin.year+1): fail('PERIOD_INVALID')
    except (ValueError,TypeError): fail('PERIOD_INVALID')
    axis=[]; t=begin
    while t<end:
        if (t.month,t.day)!=(2,29): axis.append(t.isoformat())
        t+=timedelta(hours=1)
    if len(axis)!=8760 or v['timestamps']!=axis: fail('PERIOD_INVALID')
    if v['fuelSupplyMode']!='CONTINUOUS' or v['strategy'] not in ('EMERGENCY_BACKUP','PEAK_SHAVING'): fail('STRATEGY_INVALID')
    e=obj(v['equipment'],'productId configurationVersion count ratedPowerKw powerBasis')
    if (any(type(e[k]) is not str or not e[k].strip() for k in ('productId','configurationVersion'))
        or e['powerBasis'] not in ('PRP','COP','ESP','EXPLICIT') or type(e['count']) is not int or not 1<=e['count']<=9007199254740991): fail('EQUIPMENT_INVALID')
    rated=number(e['ratedPowerKw'],positive=True)
    p=obj(v['parameters'],'minStableLoadRatio maxOutputRatio capacityDerateFactor availabilityFactor reserveRatio initialOnlineUnits fuelSlopeLPerKwh fuelInterceptLPerHourPerOnlineUnit startupFuelLPerStart')
    values={k:number(p[k],ratio=True,positive=k in ('minStableLoadRatio','maxOutputRatio')) for k in ('minStableLoadRatio','maxOutputRatio','capacityDerateFactor','availabilityFactor','reserveRatio')}
    if values['minStableLoadRatio']>values['maxOutputRatio']: fail('RANGE_INVALID')
    if type(p['initialOnlineUnits']) is not int or not 0<=p['initialOnlineUnits']<=e['count']: fail('EQUIPMENT_INVALID')
    for k in ('fuelSlopeLPerKwh','fuelInterceptLPerHourPerOnlineUnit','startupFuelLPerStart'): values[k]=number(p[k],positive=k=='fuelSlopeLPerKwh')
    if type(v['loadKwh']) is not list or len(v['loadKwh'])!=8760: fail('LOAD_INVALID')
    missing=[i for i,n in enumerate(v['loadKwh']) if n is None]
    load=[F(0) if n is None else number(n) for n in v['loadKwh']]
    if type(v['noOutage']) is not bool or type(v['outages']) is not list: fail('OUTAGE_INVALID')
    intervals=[]
    for interval in v['outages']:
        obj(interval,'start endExclusive')
        try:
            a=datetime.fromisoformat(interval['start']); b=datetime.fromisoformat(interval['endExclusive'])
            if (a.tzinfo or b.tzinfo or a.minute or a.second or a.microsecond or b.minute or b.second or b.microsecond
                or not begin<=a<b<=end): fail('OUTAGE_INVALID')
        except (ValueError,TypeError): fail('OUTAGE_INVALID')
        intervals.append((a.isoformat(),b.isoformat()))
    if v['noOutage'] and intervals: fail('OUTAGE_INVALID')
    if v['strategy']=='EMERGENCY_BACKUP':
        if not intervals and not v['noOutage']: fail('OUTAGE_REQUIRED')
        ratio=number(v['criticalLoadRatio'],ratio=True)
        requested=[n*ratio if any(a<=t<b for a,b in intervals) else F(0) for t,n in zip(axis,load)]
    else:
        limit=number(v['peakShavingLimitKw']); requested=[max(n-limit,F(0)) for n in load]
    for k in ('criticalLoadRatio','peakShavingLimitKw'):
        if v[k] is not None: number(v[k],ratio=k=='criticalLoadRatio')
    if type(v['sources']) is not dict or type(v['overrides']) is not dict: fail('SOURCE_INVALID')
    try: digest=sha256(json.dumps(v,ensure_ascii=False,sort_keys=True,separators=(',',':'),allow_nan=False).encode()).hexdigest()
    except (ValueError,TypeError): fail()
    return dict(axis=axis,requested=requested,rated=rated,values=values,missing=missing,digest=digest)
