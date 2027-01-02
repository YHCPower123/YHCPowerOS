"""Local grid/load storage operation. Prices select windows, never a money ledger."""
from dataclasses import replace
from fractions import Fraction as F
from hashlib import sha256
from itertools import chain
import json
import re

if __package__ == 'yhc_storage_formal':
    from yhc_storage.contract import NumericContract, strict_object, parse_product, parse_formal_physics, parse_opportunity, DecimalClaim
    from yhc_storage.numeric import decimal_claim, business_energy_claim, round_half_up
    from yhc_storage.opportunity import build_opportunity
    from yhc_storage.dispatch import dispatch_daily_physical
    from yhc_cable.core import calculate_cable_loss
    from yhc_pv_formal.contract import identity, project_price_source
else:
    from ..yhc_storage.contract import NumericContract, strict_object, parse_product, parse_formal_physics, parse_opportunity, DecimalClaim
    from ..yhc_storage.numeric import decimal_claim, business_energy_claim, round_half_up
    from ..yhc_storage.opportunity import build_opportunity
    from ..yhc_storage.dispatch import dispatch_daily_physical
    from ..yhc_cable.core import calculate_cable_loss
    from ..yhc_pv_formal.contract import identity, project_price_source
from .lifecycle import project_lifecycle

METHOD = 'STORAGE_FORMAL_FIRST_YEAR_V1'
# Bounded exact arithmetic, not a candidate search or a solver budget.
LIMITS = NumericContract('STORAGE_FORMAL_NUMERIC_V1', 1, 4, 12, 24, 4096, 1, 1, 8760, 1)


def fail(code='INPUT_INVALID'):
    raise ValueError('STORAGE_FORMAL_' + code)


def obj(value, keys):
    return strict_object(value, tuple(keys.split()), 'STORAGE_FORMAL_INPUT_INVALID')


def number(value):
    return decimal_claim(value, LIMITS).internal


def text(value, places=2):
    return round_half_up(value, places, LIMITS)


def derived(value):
    # Computed exact circuit factors must not be re-parsed/rounded as user input.
    return DecimalClaim(str(value), value, value, str(value))


def classification_counts(value, country, *, history=False, period_start=None, timestamps=None):
    if value is None:
        return None
    if history:
        project_source=type(value) is dict and 'sourceInput' in value
        obj(value, 'mode countryCode nodeId regionObjectId sourceStartMonth sourceEndMonth mappingRule sourceMonths minuteCounts'+(' sourceInput' if project_source else ''))
        if project_source and (not project_price_source(value['sourceInput'],country) or value['sourceInput']['importId']!=value['nodeId']):fail('CLASSIFICATION_INVALID')
        if (value['mode'] != 'SPOT' or value['countryCode'] != country
                or not all(identity(value[k]) for k in ('nodeId', 'regionObjectId'))
                or value['mappingRule'] != 'REFERENCE_MONTH_DAY_HOUR_DROP_FEB29_V1'):
            fail('CLASSIFICATION_INVALID')
        def month_index(ym):
            if type(ym) is not str or not re.fullmatch(r'[1-9]\d{3}-(0[1-9]|1[0-2])', ym):
                fail('CLASSIFICATION_INVALID')
            return int(ym[:4])*12+int(ym[5:])-1
        first, last = month_index(value['sourceStartMonth']), month_index(value['sourceEndMonth'])
        if last-first != 11 or last >= month_index(period_start[:7])-1:
            fail('CLASSIFICATION_INVALID')
        sources=value['sourceMonths']
        if type(sources) is not list or len(sources)!=12:
            fail('CLASSIFICATION_INVALID')
        absent=set()
        for i, source in enumerate(sources):
            obj(source, 'sourceMonth releaseId')
            if month_index(source['sourceMonth'])!=first+i or source['releaseId'] is not None and not identity(source['releaseId']):
                fail('CLASSIFICATION_INVALID')
            if project_source and source['releaseId'] is not None:fail('CLASSIFICATION_INVALID')
            if not project_source and source['releaseId'] is None:
                absent.add(source['sourceMonth'][5:])
    else:
        obj(value, 'mode minuteCounts sourceReferences')
        if value['mode'] not in ('TOU','SPOT') or type(value['sourceReferences']) is not list or not value['sourceReferences']:
            fail('CLASSIFICATION_INVALID')
        for source in value['sourceReferences']:
            if type(source) is dict and 'sourceKind' in source:
                if value['mode']!='SPOT' or len(value['sourceReferences'])!=1 or not project_price_source(source,country):fail('CLASSIFICATION_INVALID')
                continue
            obj(source, 'countryCode releaseId')
            if source['countryCode']!=country or not identity(source['releaseId']):
                fail('CLASSIFICATION_INVALID')
    rows=value['minuteCounts']
    if type(rows) is not list or len(rows)!=8760 or set(map(type,rows))!={list}:
        fail('CLASSIFICATION_INVALID')
    # A year has few distinct minute rows. Every element's type is checked
    # first, so each distinct row then needs only one value check.
    distinct=set(map(tuple,rows)) if set(map(type,chain.from_iterable(rows)))=={int} else None
    if distinct is None or any(len(row)!=5 or any(not 0<=n<=60 for n in row) or sum(row)>60 for row in distinct):
        fail('CLASSIFICATION_INVALID')
    if history and any(sum(row) not in (0,60) or sum(n!=0 for n in row)>1 for row in distinct):
        fail('CLASSIFICATION_INVALID')
    if history and any(stamp[5:7] in absent and any(row) for stamp,row in zip(timestamps,rows)):
        fail('CLASSIFICATION_INVALID')
    return rows


def calculate_formal_storage(raw, *, _resource=None, _grid=False, _details=False, _resident_normal=False):
    if type(raw) is dict and raw.get('contractVersion') in ('1.1.0','1.2.0'):
        return calculate_storage_v11(raw)
    v=obj(raw, 'contractVersion requestId context input capacityKwh cable lifecycle classification confidenceClassification')
    context=obj(v['context'], 'scope countryCode projectType sessionId')
    if (v['contractVersion']!='1.0.0' or not identity(v['requestId']) or context['scope']!='TOOL'
            or not identity(context['sessionId']) or context['countryCode'] not in ('CN','VN')
            or context['projectType'] not in ('RESIDENTIAL','COMMERCIAL_INDUSTRIAL','UTILITY_SCALE')):
        fail()
    i=obj(v['input'], 'schemaVersion operation loadAlgorithmVersion period timestamps loadKwh gridChargeHeadroomKwh product physics minimumSpread dischargeLoadReserveKw regionalPriceInput')
    if type(i['schemaVersion']) is not int or i['schemaVersion']!=1 or i['operation']!='STORAGE_WINDOW_BUDGET_ESTIMATE' or i['loadAlgorithmVersion']!='5.0.0':
        fail()
    p=obj(i['physics'], 'minSoc maxSoc initialSoc soh chargeEfficiency dischargeEfficiency')
    physics=parse_formal_physics(dict(parameterSnapshotId=v['requestId'], **{k:x for k,x in p.items() if k!='initialSoc'},
        auxiliaryBatteryLossKwh=['0']*8760), p['initialSoc'], LIMITS)
    product=parse_product(i['product'], LIMITS)
    capacity=business_energy_claim(v['capacityKwh'], LIMITS).internal
    if capacity<=0 or product.rated_charge_power_kw.internal<=0 or product.rated_discharge_power_kw.internal<=0:
        fail('CAPACITY_INVALID')
    prices=obj(i['regionalPriceInput'], 'kind sourceIdentity priceCnyPerKwh')
    if prices['kind'] not in ('TARIFF','SPOT') or type(prices['sourceIdentity']) is not str or not prices['sourceIdentity'].strip():
        fail('PRICE_REQUIRED')
    reserve=number(i['dischargeLoadReserveKw'])
    if reserve<0:
        fail()
    if type(i['loadKwh']) is not list or len(i['loadKwh'])!=8760:
        fail('LOAD_REQUIRED')
    # Fractional physical load-space is derived, not a new rounded input.
    opportunity=parse_opportunity(dict(countryCode=context['countryCode'], period=i['period'], timestamps=i['timestamps'],
        hourIndices=list(range(8760)), upstreamFingerprint=prices['sourceIdentity'], moduleOrder='STORAGE_BEFORE_RENEWABLES',
        dispatchObjective='TOU_ARBITRAGE_FIRST', sourceAllocation='BALANCED_50_50_TRANSFER',
        loadKwh=i['loadKwh'], gridChargeHeadroomKwh=i['gridChargeHeadroomKwh'], loadDeliveredSpaceKwh=i['loadKwh'],
        avoidedPurchasePriceCnyPerKwh=prices['priceCnyPerKwh'], sources=[dict(sourceType='GRID',
            sourceSnapshotId=prices['sourceIdentity'],ownerId=v['requestId'],pathType='GRID_TOU_ARBITRAGE',
            availableAcKwh=i['gridChargeHeadroomKwh'],priceCnyPerKwh=prices['priceCnyPerKwh'])]),LIMITS)
    opportunity=replace(opportunity,load_delivered_space_kwh=tuple(
        derived(max(F(0),row.internal-reserve)) for row in opportunity.load_kwh))
    cable=obj(v['cable'],'contractVersion profile overrides')
    profile=cable['profile']
    body=profile.get('configuration',{}) if type(profile) is dict else {}
    if (type(profile) is not dict or profile.get('countryCode')!=context['countryCode'] or context['projectType'] not in body.get('projectTypes',[])
            or body.get('parameters',{}).get('currentKind')!='AC'):
        fail('CABLE_REFERENCE_INVALID')
    # Existing reference-condition loss, not a new hourly cable model. Keep the
    # published current/power basis and the user's explicit length unchanged.
    result=calculate_cable_loss(cable)
    ratio=result['lossRatioExact']
    if ratio is None:
        fail('CABLE_LOSS_INVALID')
    loss=F(int(ratio['numerator']),int(ratio['denominator']))
    if not 0<=loss<1:
        fail('CABLE_LOSS_INVALID')
    losses=[loss,loss]
    fc,fd=1-losses[0],1-losses[1]
    original_eta_d=physics.discharge_efficiency.internal
    physics=replace(physics,charge_efficiency=derived(physics.charge_efficiency.internal*fc),
        discharge_efficiency=derived(original_eta_d*fd))
    adjusted=replace(product,rated_charge_power_kw=derived(product.rated_charge_power_kw.internal/fc),
        rated_discharge_power_kw=derived(product.rated_discharge_power_kw.internal*fd))
    if _resource is not None:
        capacity,charge_power,discharge_power=_resource
        adjusted=replace(adjusted,rated_energy_kwh=derived(capacity or F(1)),
            rated_charge_power_kw=derived(charge_power/fc),rated_discharge_power_kw=derived(discharge_power*fd))
    graph=build_opportunity(opportunity,LIMITS)
    if _resource is not None and (not capacity or not charge_power or not discharge_power):
        physical=dict(hours=[dict(gridChargeKwh=F(0),loadDischargeKwh=F(0),batteryDischargeKwh=F(0)) for _ in range(8760)],
            initialBatteryKwh=F(0),finalBatteryKwh=F(0),repeatableChargeByHour=[F(0)]*8760,repeatableDischargeByHour=[F(0)]*8760)
    else:
        physical=dispatch_daily_physical(adjusted,physics,graph,capacity,number(i['minimumSpread']),LIMITS,
            **({'allow_price_arbitrage':False} if _resident_normal else {}),
            **({'grid_export_limit_kw':discharge_power*fd} if _grid else {}))
    life=obj(v['lifecycle'],'operatingYears cycleLife cyclesPerPercent replacementMode sohThreshold confidenceRatio')
    confidence=number(life['confidenceRatio'])
    if not 0<=confidence<=1 or type(life['operatingYears']) is not int or not 1<=life['operatingYears']<=9999-int(i['period']['endExclusive'][:4]):
        fail('LIFECYCLE_INVALID')
    first_cycles=sum((h['batteryDischargeKwh'] for h in physical['hours']),F(0))/capacity if capacity else F(0)
    repeat_cycles=sum(physical['repeatableDischargeByHour'],F(0))/capacity if capacity else F(0)
    years=project_lifecycle(first_year_cycles=first_cycles,repeatable_cycles=repeat_cycles,initial_soh=number(p['soh']),
        operating_years=life['operatingYears'],cycles_per_percent=number(life['cyclesPerPercent']),cycle_life=number(life['cycleLife']),
        replacement_mode=life['replacementMode'],soh_threshold=number(life['sohThreshold']))
    bands=classification_counts(v['classification'],context['countryCode'])
    high=classification_counts(v['confidenceClassification'],context['countryCode'],history=True,period_start=i['period']['start'],timestamps=i['timestamps'])
    monthly={month:dict(charge=F(0),discharge=F(0),battery=F(0),repeatCharge=F(0),repeatBattery=F(0),
        highest=F(0),repeatHighest=F(0),complete=True,bandsComplete=True,chargeBands=[F(0)]*5,dischargeBands=[F(0)]*5,
        repeatChargeBands=[F(0)]*5,repeatDischargeBands=[F(0)]*5) for month in dict.fromkeys(s[:7] for s in i['timestamps'])}
    for h,(stamp,row) in enumerate(zip(i['timestamps'],physical['hours'])):
        m=monthly[stamp[:7]];rc=physical['repeatableChargeByHour'][h];rb=physical['repeatableDischargeByHour'][h]
        m['charge']+=row['gridChargeKwh'];m['discharge']+=row['loadDischargeKwh'];m['battery']+=row['batteryDischargeKwh']
        m['repeatCharge']+=rc;m['repeatBattery']+=rb
        repeat_discharge=rb*physics.discharge_efficiency.internal if bands is not None or (high is not None and high[h][0]) else F(0)
        if high is None or sum(high[h])!=60:
            m['complete']=False
        elif high[h][0]:
            # Historical classification validation permits only one full-hour band.
            m['highest']+=row['loadDischargeKwh'];m['repeatHighest']+=repeat_discharge
        if bands is None or sum(bands[h])!=60:
            m['bandsComplete']=False
        if bands is not None:
            for b,minutes in enumerate(bands[h]):
                if not minutes:
                    continue
                for key,amount in (('chargeBands',row['gridChargeKwh']),('dischargeBands',row['loadDischargeKwh']),
                                   ('repeatChargeBands',rc),('repeatDischargeBands',repeat_discharge)):
                    if amount:
                        m[key][b]+=amount*minutes
    # Exact rational distributivity: sum(amount * minutes / 60) equals
    # sum(amount * minutes) / 60. No rounding before the existing output boundary.
    if bands is not None:
        for m in monthly.values():
            for key in ('chargeBands','dischargeBands','repeatChargeBands','repeatDischargeBands'):
                m[key]=[amount/60 for amount in m[key]]
    annual=[]
    for y in years:
        factor=y['energyFactor'];later=y['year']>1;months=[];ratios=[];charge_total=discharge_total=F(0)
        for month,m in monthly.items():
            charge=(m['repeatCharge']*factor if later else m['charge'])
            discharge=(m['repeatBattery']*physics.discharge_efficiency.internal*factor if later else m['discharge'])
            highest=m['repeatHighest']*factor if later else m['highest']
            ratio=None if not m['complete'] else F(0) if not discharge else highest/discharge*confidence
            ratios.append(ratio);charge_total+=charge;discharge_total+=discharge
            cb=[x*factor for x in m['repeatChargeBands']] if later else m['chargeBands']
            db=[x*factor for x in m['repeatDischargeBands']] if later else m['dischargeBands']
            months.append(dict(month=str(int(month[:4])+y['year']-1)+month[4:],chargeKwh=text(charge),dischargeKwh=text(discharge),
                confidenceRatio=None if ratio is None else text(ratio,4),
                chargeByBandKwh=None if not m['bandsComplete'] else [text(x) for x in cb],
                dischargeByBandKwh=None if not m['bandsComplete'] else [text(x) for x in db]))
        ratio=None if any(r is None for r in ratios) else sum(ratios,F(0))/12
        annual.append(dict(year=y['year'],chargeKwh=text(charge_total),dischargeKwh=text(discharge_total),
            cycles=text(y['cycles'],4),dailyCycles=text(y['cycles']/365,4),startSoh=text(y['startSoh'],4),endSoh=text(y['endSoh'],4),
            cumulativeCycles=text(y['cumulativeCycles'],4),replacedAtStart=y['replacedAtStart'],replacementNextYear=y['replacementNextYear'],
            confidenceRatio=None if ratio is None else text(ratio,4),peakCapabilityKw=None if ratio is None else text(product.rated_discharge_power_kw.internal*capacity/product.rated_energy_kwh.internal*ratio),months=months))
    digest=sha256(json.dumps(v,sort_keys=True,ensure_ascii=False,separators=(',',':'),allow_nan=False).encode()).hexdigest()
    # Export the already-dispatched rational quantities; do not replay dispatch
    # or prices. Later years use the existing repeatable trajectory and factors.
    rational=lambda x:dict(numerator=str(x.numerator),denominator=str(x.denominator))
    adjustments=[]
    for index,row in enumerate(physical['hours']):
        charge_delta=physical['repeatableChargeByHour'][index]-row['gridChargeKwh']
        discharge_delta=physical['repeatableDischargeByHour'][index]*physics.discharge_efficiency.internal-row['loadDischargeKwh']
        if charge_delta or discharge_delta:
            adjustments.append(dict(index=index,gridChargeDelta=rational(charge_delta),loadDischargeDelta=rational(discharge_delta)))
    settlement_basis=dict(contractVersion='1.0.0',timestamps=list(i['timestamps']),
        gridChargeKwhExact=[rational(h['gridChargeKwh']) for h in physical['hours']],
        loadDischargeKwhExact=[rational(h['loadDischargeKwh']) for h in physical['hours']],
        repeatableAdjustments=adjustments,yearFactors=[rational(y['energyFactor']) for y in years])
    output=dict(contractVersion='1.0.0',methodVersion=METHOD,requestId=v['requestId'],context=dict(context),inputSha256=digest,
        settlementBasis=settlement_basis,
        period=dict(i['period']),capacityKwh=text(capacity),chargeCableLossRatio=text(losses[0],4),dischargeCableLossRatio=text(losses[1],4),
        initialBatteryKwh=text(physical['initialBatteryKwh']),finalBatteryKwh=text(physical['finalBatteryKwh']),
        batteryDifferenceKwh=text(physical['finalBatteryKwh']-physical['initialBatteryKwh']),annual=annual,
        replacementYears=[y['year'] for y in years if y['replacedAtStart']],
        warnings=([] if high is not None and all(m['complete'] for m in monthly.values()) else ['REALTIME_CLASSIFICATION_INCOMPLETE'])
                 +([] if bands is not None and all(m['bandsComplete'] for m in monthly.values()) else ['BAND_CLASSIFICATION_INCOMPLETE']))
    return (output,monthly,physics.discharge_efficiency.internal,first_cycles,repeat_cycles) if _details else output


def calculate_storage_v11(raw):
    """One Run, representative resource configurations, one continuous lifetime.

    Reserved resources are not simulated. No service dispatch or service energy
    is invented. Exact first/repeatable hourly paths remain the settlement basis.
    """
    from copy import deepcopy
    obj(raw,'contractVersion requestId context input capacityKwh cable lifecycle classification confidenceClassification operationMode resourceReservations'+(' chargingStrategy' if raw.get('contractVersion')=='1.2.0' else ''))
    if raw.get('contractVersion')=='1.2.0' and raw['chargingStrategy'] not in ('RENEWABLE_FIRST','ARBITRAGE_FIRST','VPP_FIRST'):fail('STRATEGY_INVALID')
    if raw['operationMode'] not in ('LOAD','GRID') or (raw['operationMode']=='GRID') != (raw['context'].get('projectType')=='UTILITY_SCALE'):fail('RESOURCE_INVALID')
    if raw['operationMode']=='GRID' and (type(raw['input'].get('loadKwh')) is not list or any(number(q)!=0 for q in raw['input']['loadKwh'])):fail('RESOURCE_INVALID')
    n=raw['lifecycle'].get('operatingYears');reservations=raw['resourceReservations']
    if type(n) is not int or not 1<=n<=9999-int(raw['input']['period']['endExclusive'][:4]) or type(reservations) is not list or len(reservations)>3:fail('RESOURCE_INVALID')
    installed=number(raw['capacityKwh']);p=parse_product(raw['input']['product'],LIMITS)
    if installed<=0:fail('CAPACITY_INVALID')
    total_charge=p.rated_charge_power_kw.internal*installed/p.rated_energy_kwh.internal
    total_discharge=p.rated_discharge_power_kw.internal*installed/p.rated_energy_kwh.internal
    parsed=[];kinds=set()
    for row in reservations:
        obj(row,'kind energyKwh powerKw fromYear toYearExclusive')
        if row['kind'] not in ('LEASE','PEAK','FREQUENCY') or row['kind'] in kinds:fail('RESOURCE_INVALID')
        kinds.add(row['kind']);e,power=number(row['energyKwh']),number(row['powerKw'])
        a,b=row['fromYear'],row['toYearExclusive']
        if e<0 or power<0 or type(a) is not int or type(b) is not int or not 1<=a<b<=n+1:fail('RESOURCE_INVALID')
        parsed.append((e,power,a,b))
    resources=[]
    for year in range(1,n+1):
        e=sum((r[0] for r in parsed if r[2]<=year<r[3]),F(0));power=sum((r[1] for r in parsed if r[2]<=year<r[3]),F(0))
        if e>installed or power>min(total_charge,total_discharge):fail('RESOURCE_INVALID')
        resources.append((installed-e,total_charge-power,total_discharge-power))
    unique=list(dict.fromkeys(resources));runs=[]
    for resource in unique:
        v=deepcopy(raw);v.pop('operationMode');v.pop('resourceReservations');v.pop('chargingStrategy',None);v['contractVersion']='1.0.0';v['lifecycle']['operatingYears']=1
        runs.append(calculate_formal_storage(v,_resource=resource,_grid=raw['operationMode']=='GRID',_details=True,
            _resident_normal=raw['context']['projectType']=='RESIDENTIAL'))
    ids=[unique.index(r) for r in resources];life=raw['lifecycle'];initial=number(raw['input']['physics']['soh'])
    years=project_lifecycle(first_year_cycles=runs[ids[0]][3],repeatable_cycles=runs[ids[0]][4],initial_soh=initial,
        operating_years=n,cycles_per_percent=number(life['cyclesPerPercent']),cycle_life=number(life['cycleLife']),
        replacement_mode=life['replacementMode'],soh_threshold=number(life['sohThreshold']),
        annual_cycle_bases=[(runs[i][3],runs[i][4]) for i in ids])
    confidence=number(life['confidenceRatio']);annual=[]
    for y,index in zip(years,ids):
        _,monthly,eta_d,_,_=runs[index];later=y['year']>1;factor=y['energyFactor'];months=[];ratios=[]
        for month,m in monthly.items():
            charge=m['repeatCharge']*factor if later else m['charge'];discharge=m['repeatBattery']*eta_d*factor if later else m['discharge']
            highest=m['repeatHighest']*factor if later else m['highest'];ratio=None if not m['complete'] else F(0) if not discharge else highest/discharge*confidence
            ratios.append(ratio)
            cb=[x*factor for x in m['repeatChargeBands']] if later else m['chargeBands'];db=[x*factor for x in m['repeatDischargeBands']] if later else m['dischargeBands']
            months.append(dict(month=str(int(month[:4])+y['year']-1)+month[4:],chargeKwh=text(charge),dischargeKwh=text(discharge),confidenceRatio=None if ratio is None else text(ratio,4),
                chargeByBandKwh=[text(x) for x in cb] if m['bandsComplete'] else None,dischargeByBandKwh=[text(x) for x in db] if m['bandsComplete'] else None))
        charge=sum(((m['repeatCharge']*factor if later else m['charge']) for m in monthly.values()),F(0))
        discharge=sum(((m['repeatBattery']*eta_d*factor if later else m['discharge']) for m in monthly.values()),F(0))
        ratio=None if any(r is None for r in ratios) else sum(ratios,F(0))/12
        annual.append(dict(year=y['year'],chargeKwh=text(charge),dischargeKwh=text(discharge),cycles=text(y['cycles'],4),dailyCycles=text(y['cycles']/365,4),
            startSoh=text(y['startSoh'],4),endSoh=text(y['endSoh'],4),cumulativeCycles=text(y['cumulativeCycles'],4),replacedAtStart=y['replacedAtStart'],replacementNextYear=y['replacementNextYear'],
            confidenceRatio=None if ratio is None else text(ratio,4),peakCapabilityKw=None if ratio is None else text(resources[y['year']-1][2]*ratio),months=months))
    rational=lambda x:dict(numerator=str(x.numerator),denominator=str(x.denominator))
    output=deepcopy(runs[ids[0]][0]);output.update(contractVersion=raw['contractVersion'],operationMode=raw['operationMode'],resourceReservations=deepcopy(reservations),capacityKwh=text(installed),annual=annual,
        replacementYears=[y['year'] for y in years if y['replacedAtStart']],resourceSummary=[dict(energyKwh=text(e),chargePowerKw=text(c),dischargePowerKw=text(d)) for e,c,d in unique],
        inputSha256=sha256(json.dumps(raw,sort_keys=True,ensure_ascii=False,separators=(',',':'),allow_nan=False).encode()).hexdigest())
    if raw.get('contractVersion')=='1.2.0':output['chargingStrategy']=raw['chargingStrategy']
    configurations=[]
    for result,*_ in runs:
        basis=result['settlementBasis'];configurations.append({k:basis[k] for k in ('gridChargeKwhExact','loadDischargeKwhExact','repeatableAdjustments')})
    output['settlementBasis']=dict(contractVersion='1.1.0',timestamps=raw['input']['timestamps'],configurations=configurations,
        yearConfigurationIds=ids,yearFactors=[rational(y['energyFactor']) for y in years],originalLoadKwh=raw['input']['loadKwh'])
    output['warnings']=list(dict.fromkeys(w for result,*_ in runs for w in result['warnings']))
    return output
