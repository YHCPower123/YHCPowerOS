"""L1 aggregate dispatch, exact rational accounting, continuous fuel supply."""
from copy import deepcopy
from fractions import Fraction as F
from .contract import prepare, display, METHOD

def prepare_diesel_step(prepared,count):
    """Existing equipment limits, separate from the coordinator's requested load."""
    v=prepared['values'];rated=prepared['rated']
    return dict(values=v,count=count,
        unit=rated*v['maxOutputRatio']*v['capacityDerateFactor']*v['availabilityFactor'],
        minimum=rated*v['minStableLoadRatio']*v['capacityDerateFactor']*v['availabilityFactor'])

def diesel_hour_step(prepared,q,previous):
    """One original physical step; a zero request never starts a generator."""
    v=prepared['values'];unit=prepared['unit'];minimum=prepared['minimum'];count=prepared['count']
    needed=q*(1+v['reserveRatio'])/unit if q and unit else F(0)
    online=min(count,max(1,-(-needed.numerator//needed.denominator))) if needed else 0
    power=min(max(q,online*minimum),online*unit) if online else F(0)
    starts=max(online-previous,0);supplied=min(power,q)
    fuel=v['fuelInterceptLPerHourPerOnlineUnit']*online+v['fuelSlopeLPerKwh']*power+v['startupFuelLPerStart']*starts
    return dict(generationKwh=power,toLoadKwh=supplied,excessKwh=power-supplied,unservedKwh=q-supplied,requestedKwh=q,
        fuelLiters=fuel,runningHours=int(online>0),starts=starts,onlineUnits=online)

def calculate_formal_diesel(request):
    p=prepare(request);step=prepare_diesel_step(p,request['equipment']['count'])
    previous=request['parameters']['initialOnlineUnits']; rows=[]
    for q in p['requested']:
        row=diesel_hour_step(step,q,previous);previous=row['onlineUnits'];rows.append(row)
    keys=tuple(k for k in rows[0] if k!='onlineUnits')
    def encode(n): return n if type(n) is int else display(n,12)
    def summary(items): return {k:encode(sum((row[k] for row in items),0)) for k in keys}
    months={}
    for t,row in zip(p['axis'],rows): months.setdefault(t[:7],[]).append(row)
    return dict(contractVersion='1.0.0',methodVersion=METHOD,requestId=request['requestId'],context=deepcopy(request['context']),
        period=deepcopy(request['period']),inputSha256=p['digest'],timestamps=p['axis'],
        hourly={k:[encode(row[k]) for row in rows] for k in rows[0]},
        settlementBasis=dict(contractVersion='1.0.0',
            fuelLitersExact=[dict(numerator=str(row['fuelLiters'].numerator),denominator=str(row['fuelLiters'].denominator)) for row in rows],
            toLoadKwhExact=[dict(numerator=str(row['toLoadKwh'].numerator),denominator=str(row['toLoadKwh'].denominator)) for row in rows]),
        monthly=[dict(month=month,**summary(items)) for month,items in months.items()],annual=summary(rows),
        missingIndexes=p['missing'],warnings=['LOAD_MISSING_INTERNAL_ZERO'] if p['missing'] else [],sources=deepcopy(request['sources']))
