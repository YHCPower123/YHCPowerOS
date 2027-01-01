"""Approved L1 daily demand pool with exact rational energy accounting."""
from datetime import datetime
from fractions import Fraction as F
from copy import deepcopy
from .contract import prepare, display, METHOD

def charging_day_plan(prepared,strategy,day):
    """Existing demand and hour preference, without assigning any energy source."""
    begin=day*24;prefix='weekend' if datetime.fromisoformat(prepared['axis'][begin]).weekday()>=5 else 'weekday'
    hours=list(range(24))
    if strategy=='LOW_PRICE_FIRST':hours.sort(key=lambda h:(prepared['prices'][begin+h],h))
    elif strategy=='PEAK_SHAVING':hours.sort(key=lambda h:(prepared['load'][begin+h],h))
    return dict(total=prepared['requests'][day],hours=hours,
        weights=prepared['curves'][prefix+'DemandWeights'],availability=prepared['curves'][prefix+'Availability'])

def charging_hour_step(needed,remaining,supply_capacity_kw,efficiency):
    """Validated exact inputs; capacity is assigned by the owning coordinator."""
    amount=min(needed,supply_capacity_kw*efficiency if efficiency else F(0),remaining)
    incoming=amount/efficiency if efficiency else F(0)
    return amount,incoming,incoming-amount

def calculate_formal_charging(request):
    p=prepare(request); axis=p['axis']; eta=p['efficiency']; strategy=request['strategy']
    grid=[F(0)]*8760; delivered=[F(0)]*8760; loss=[F(0)]*8760
    site=[n+p['aux'] for n in p['load']]; limited=[False]*8760; daily=[]
    for day in range(365):
        begin=day*24;plan=charging_day_plan(p,strategy,day);w=plan['weights'];u=plan['availability']
        total=plan['total'];remaining=total
        for h in plan['hours']:
            i=begin+h; needed=total*w[h] if strategy=='IMMEDIATE' else remaining
            cap=min(p['effective']*u[h],max(p['limit']-p['load'][i]-p['aux'],F(0)))
            amount,incoming,loss_amount=charging_hour_step(needed,remaining,cap,eta)
            delivered[i]=amount;grid[i]=incoming
            loss[i]=loss_amount; site[i]+=grid[i]; remaining-=amount
            limited[i]=u[h]>0 and needed>amount
        daily.append(dict(date=axis[begin][:10],requestedKwh=total,deliveredKwh=total-remaining,unmetKwh=remaining))
    def summary(indices,days):
        requested=sum((daily[d]['requestedKwh'] for d in days),F(0)); output=sum((delivered[i] for i in indices),F(0))
        incoming=sum((grid[i] for i in indices),F(0))
        return dict(requestedKwh=requested,deliveredKwh=output,unmetKwh=requested-output,
            gridKwh=incoming,lossKwh=incoming-output,auxiliaryKwh=p['aux']*len(indices),
            peakSiteKw=max((site[i] for i in indices),default=F(0)),
            satisfactionRatio=output/requested if requested else None,
            utilizationRatio=incoming/(p['nominal']*len(indices)) if p['nominal'] else None,
            limitedHours=sum(limited[i] for i in indices),limitedKwh=requested-output)
    def encode(row): return {k:(None if v is None else v if type(v) is int else display(v,12)) for k,v in row.items()}
    monthly=[]
    for month in dict.fromkeys(t[:7] for t in axis):
        indices=[i for i,t in enumerate(axis) if t[:7]==month]; days=list(dict.fromkeys(i//24 for i in indices))
        monthly.append(dict(month=month,**encode(summary(indices,days))))
    warnings=[]
    if p['missing']: warnings.append('BASE_LOAD_MISSING_INTERNAL_ZERO')
    if not p['nominal']: warnings.append('NO_EQUIPMENT')
    return dict(contractVersion='1.0.0',methodVersion=METHOD,requestId=request['requestId'],context=deepcopy(request['context']),
        period=deepcopy(request['period']),inputSha256=p['digest'],timestamps=list(axis),
        hourly={key:[display(n,12) for n in values] for key,values in dict(gridKwh=grid,deliveredKwh=delivered,lossKwh=loss,siteLoadKw=site).items()},
        settlementBasis=dict(contractVersion='1.0.0',
            gridChargeKwhExact=[dict(numerator=str((v+p['aux']).numerator),denominator=str((v+p['aux']).denominator)) for v in grid],
            deliveredKwhExact=[dict(numerator=str(v.numerator),denominator=str(v.denominator)) for v in delivered]),
        daily=[dict(date=row['date'],**encode({k:v for k,v in row.items() if k!='date'})) for row in daily],
        monthly=monthly,annual=encode(summary(range(8760),range(365))),missingIndexes=p['missing'],warnings=warnings,sources=deepcopy(request['sources']))
