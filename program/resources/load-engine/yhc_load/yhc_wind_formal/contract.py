"""Closed local wind transport; no database, defaults or server calculation."""
from datetime import datetime,timedelta
from fractions import Fraction as F
from functools import lru_cache
from hashlib import sha256
import json
import re
from math import isfinite
if __package__=='yhc_wind_formal':
    from yhc_pv_formal.contract import identity,display
    from yhc_storage_formal.core import classification_counts
else:
    from ..yhc_pv_formal.contract import identity,display
    from ..yhc_storage_formal.core import classification_counts
METHOD='WIND_FORMAL_FIRST_YEAR_V1'
def fail(code='INPUT_INVALID'):
    raise ValueError('WIND_FORMAL_'+code)
def obj(value,fields):
    if type(value) is not dict or set(value)!=set(fields.split()):fail()
    return value
@lru_cache(maxsize=65536)
def _number(value,positive,ratio,signed):
    if not re.fullmatch(r'-?(?:0|[1-9]\d{0,23})(?:\.\d{1,24})?',value):fail('NUMBER_INVALID')
    result=F(value)
    if (not signed and result<0) or positive and result<=0 or ratio and result>1:fail('NUMBER_INVALID')
    return result
def number(value,positive=False,ratio=False,signed=False):
    if type(value) is not str:fail('NUMBER_INVALID')
    return _number(value,positive,ratio,signed)
@lru_cache(maxsize=65536)
def _observation(value):
    return F(str(value))
def prepare(v):
    obj(v,'contractVersion requestId context period timestamps capacityKw wind equipment lifecycle loadKwh classification confidenceClassification sources')
    c=obj(v['context'],'scope countryCode projectType sessionId')
    if (v['contractVersion']!='1.0.0' or not identity(v['requestId']) or not identity(c['sessionId'])
            or c['scope']!='TOOL' or c['countryCode'] not in ('CN','VN')
            or c['projectType'] not in ('RESIDENTIAL','COMMERCIAL_INDUSTRIAL','UTILITY_SCALE')):fail()
    p=obj(v['period'],'start endExclusive')
    try:
        start=datetime.strptime(p['start'],'%Y-%m-%d');end=datetime.strptime(p['endExclusive'],'%Y-%m-%d')
        if start.day!=1 or end!=start.replace(year=start.year+1):fail('PERIOD_INVALID')
    except (ValueError,TypeError):fail('PERIOD_INVALID')
    axis=[];stamp=start
    while stamp<end:
        if (stamp.month,stamp.day)!=(2,29):axis.append(stamp.isoformat())
        stamp+=timedelta(hours=1)
    if v['timestamps']!=axis or len(axis)!=8760:fail('PERIOD_INVALID')
    capacity=number(v['capacityKw'],positive=True)
    w=obj(v['wind'],'values missingFlags')
    if (type(w['values']) is not list or type(w['missingFlags']) is not list
            or len(w['values'])!=8760 or len(w['missingFlags'])!=8760
            or any(type(f) is not bool for f in w['missingFlags'])):fail('WIND_INVALID')
    winds=[];missing=[];negative=[]
    for i,(value,flag) in enumerate(zip(w['values'],w['missingFlags'])):
        if value is not None and (type(value) not in (int,float) or not isfinite(value)):fail('WIND_INVALID')
        if value is None or flag:missing.append(i);winds.append(F(0))
        else:
            if value<0:negative.append(i)
            winds.append(_observation(value))
    e=obj(v['equipment'],'ratedPowerKw hubHeightM regionalCoefficient influenceFactor generationUtilizationRatio curve')
    curve=obj(e['curve'],'cutInMS ratedMS cutOutMS points')
    if type(curve['points']) is not list:fail('CURVE_INVALID')
    for point in curve['points']:obj(point,'windSpeedMS powerKw')
    life=obj(v['lifecycle'],'operatingYears annualDegradationRatio confidenceRatio')
    if type(life['operatingYears']) is not int or not 1<=life['operatingYears']<=9999-end.year:fail('LIFECYCLE_INVALID')
    degradation=number(life['annualDegradationRatio'],ratio=True)
    if degradation>=1:fail('LIFECYCLE_INVALID')
    confidence=number(life['confidenceRatio'],ratio=True)
    loads=v['loadKwh']
    if loads is not None:
        if type(loads) is not list or len(loads)!=8760:fail('LOAD_INVALID')
        loads=[None if item is None else number(item) for item in loads]
    if type(v['sources']) is not dict:fail('SOURCE_INVALID')
    try:
        classification_counts(v['classification'],c['countryCode'])
        classification_counts(v['confidenceClassification'],c['countryCode'],history=True,period_start=p['start'],timestamps=axis)
    except ValueError:fail('CLASSIFICATION_INVALID')
    try:digest=sha256(json.dumps(v,ensure_ascii=False,sort_keys=True,separators=(',',':'),allow_nan=False).encode()).hexdigest()
    except (ValueError,TypeError):fail()
    return capacity,tuple(winds),missing,negative,loads,degradation,confidence,digest

