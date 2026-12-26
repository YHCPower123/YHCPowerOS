"""Pure ports into the existing professional models.

Capabilities are not final coupled flows. Renewable generation is taken from
the original exact settlement basis, never from rounded charts or independent
self-consumption. The coordinator alone assigns shared supply and bus flows.
"""
from fractions import Fraction as F
from copy import deepcopy
if __package__ == 'yhc_coupled_formal':
    from yhc_storage.numeric import checked
else:
    from ..yhc_storage.numeric import checked
if __package__ == 'yhc_coupled_formal':
    from yhc_storage_formal.core import LIMITS
else:
    from ..yhc_storage_formal.core import LIMITS


def renewable_capability(model,request,climate_override=None,*,first_year_only=False,_owner=None):
    from .contract import digest
    source_request=request;owned_prepared=None
    if _owner is not None:
        from .resident_validation import _OwnedResidentInput
        if type(_owner)is not _OwnedResidentInput:raise ValueError('COUPLED_RESIDENT_OWNER_INVALID')
        if model=='PV':owned_prepared=_owner._claim_pv_prepared(source_request)
    if climate_override:
        request=dict(request);series=climate_override['series']
        if model=='WIND' and 'wind_speed_m_s' in series:
            values=series['wind_speed_m_s']
            request['wind']={'values':[0 if v is None else float(v) for v in values],'missingFlags':[v is None for v in values]}
        if model=='PV' and 'ghi_w_m2' in series:
            request['radiation']=dict(request['radiation'],ghi=[None if v is None else float(v) for v in series['ghi_w_m2']])
    if model=='WIND':
        if __package__ == 'yhc_coupled_formal':
            from yhc_wind_formal.core import calculate_formal_wind as calculate
        else:
            from ..yhc_wind_formal.core import calculate_formal_wind as calculate
    elif model=='PV':
        if __package__ == 'yhc_coupled_formal':
            from yhc_pv_formal.core import calculate_formal_pv as calculate
        else:
            from ..yhc_pv_formal.core import calculate_formal_pv as calculate
    else:raise ValueError('COUPLED_SOURCE_ROLE_INVALID')
    execution=request
    if first_year_only:
        # The coupling statistical method needs only the professional first
        # year. Do not calculate/discard a second standalone lifetime here.
        execution=dict(request)
        key='lifecycle' if model=='WIND' else 'projection'
        if type(execution.get(key))is dict:execution[key]=dict(execution[key],operatingYears=1)
    private_generation=None
    if model=='WIND' and first_year_only:
        if __package__=='yhc_coupled_formal':
            from yhc_wind_formal.core import _prepare_formal_wind_generation
        else:
            from ..yhc_wind_formal.core import _prepare_formal_wind_generation
        private_generation=_prepare_formal_wind_generation(execution);physical=None
    elif model=='PV' and first_year_only:
        if __package__=='yhc_coupled_formal':
            from yhc_pv_formal.core import _prepare_formal_pv_generation
            from yhc_pv_formal.contract import prepare as prepare_pv
        else:
            from ..yhc_pv_formal.core import _prepare_formal_pv_generation
            from ..yhc_pv_formal.contract import prepare as prepare_pv
        # Same validated professional producer as calculate_formal_pv; coupled
        # statistics need its exact generation, not discarded standalone tables.
        prepared=owned_prepared if not climate_override and owned_prepared is not None else prepare_pv(execution)
        private_generation=_prepare_formal_pv_generation(execution,prepared);physical=None
    else:physical=calculate(execution)
    def exact(value):
        if type(value) is not dict or set(value)!={'numerator','denominator'}:raise ValueError('COUPLED_CAPABILITY_INVALID')
        n=F(int(value['numerator']),int(value['denominator']))
        if n<0:raise ValueError('COUPLED_CAPABILITY_INVALID')
        checked(n,LIMITS)
        return n
    if private_generation is None:
        basis=physical['settlementBasis']
        available=tuple(exact(value) for value in basis['generationKwhExact'])
        factors=tuple(exact(value) for value in basis['yearFactors'])
        missing=physical['missingIndexes'] if model=='WIND' else physical['quality']['missingRadiationIndexes']
    else:
        available=tuple(private_generation['generation']);factors=(F(1),);missing=private_generation['missing']
        for value in available:
            if type(value)is not F or value<0:raise ValueError('COUPLED_CAPABILITY_INVALID')
            checked(value,LIMITS)
    if len(available)!=8760 or not factors or factors[0]!=1:raise ValueError('COUPLED_CAPABILITY_INVALID')
    if model=='WIND':
        if __package__ == 'yhc_coupled_formal':
            from yhc_wind_formal.contract import number
        else:
            from ..yhc_wind_formal.contract import number
        decay=number(request['lifecycle']['annualDegradationRatio'],ratio=True)
    elif request['contractVersion']!='1.0.0':
        if __package__ == 'yhc_coupled_formal':
            from yhc_pv_formal.contract import decimal
        else:
            from ..yhc_pv_formal.contract import decimal
        chosen=request['projection']['annualDegradationRatio']
        decay=decimal(chosen if chosen is not None else request['defaults']['configuration']['parameters']['annualDegradationRatio'],ratio=True)
    else:decay=None
    source_identity=digest(dict(publishedInput=source_request,sessionClimateOverride=climate_override)) if climate_override else digest(request)
    return dict(modelCode=model,physical=physical,sourceIdentity=source_identity,availableKwh=available,yearFactors=factors,annualDegradation=decay,missingIndexes=tuple(missing))


def charging_capability(request):
    if __package__ == 'yhc_coupled_formal':
        from yhc_charging_formal.contract import prepare
    else:
        from ..yhc_charging_formal.contract import prepare
    if __package__ == 'yhc_coupled_formal':
        from yhc_charging_formal.core import charging_day_plan
    else:
        from ..yhc_charging_formal.core import charging_day_plan
    prepared=prepare(request)
    return dict(modelCode='CHARGING',prepared=prepared,strategy=request['strategy'],
        days=tuple(charging_day_plan(prepared,request['strategy'],day) for day in range(365)))


def charging_delivery_plan(capability,supply_capacity_kw):
    """Apply the original demand strategy to explicit device-input capacity.

    Capacity is supplied by the owning coordinator after common-load and
    auxiliary reservations; it is not another independent grid allocation.
    No settlement price, source attribution or hidden zero price enters here.
    """
    if __package__ == 'yhc_coupled_formal':
        from yhc_charging_formal.core import charging_hour_step
    else:
        from ..yhc_charging_formal.core import charging_hour_step
    if type(supply_capacity_kw) not in (tuple,list) or len(supply_capacity_kw)!=8760:raise ValueError('COUPLED_CAPABILITY_INVALID')
    for value in supply_capacity_kw:
        if type(value) is not F or value<0:raise ValueError('COUPLED_CAPABILITY_INVALID')
        checked(value,LIMITS)
    p=capability['prepared'];strategy=capability['strategy']
    delivered=[F(0)]*8760;incoming=[F(0)]*8760;loss=[F(0)]*8760;unmet=[]
    for day,plan in enumerate(capability['days']):
        remaining=plan['total']
        for hour in plan['hours']:
            index=day*24+hour
            needed=plan['total']*plan['weights'][hour] if strategy=='IMMEDIATE' else remaining
            capacity=min(p['effective']*plan['availability'][hour],supply_capacity_kw[index])
            amount,energy,waste=charging_hour_step(needed,remaining,capacity,p['efficiency'])
            delivered[index]=amount;incoming[index]=energy;loss[index]=waste;remaining-=amount
        unmet.append(remaining)
    return dict(deliveredKwh=tuple(delivered),deviceInputKwh=tuple(incoming),deviceLossKwh=tuple(loss),
        dailyRequestedKwh=p['requests'],dailyUnmetKwh=tuple(unmet))


def diesel_capability(request):
    if __package__ == 'yhc_coupled_formal':
        from yhc_diesel_formal.contract import prepare
    else:
        from ..yhc_diesel_formal.contract import prepare
    if __package__ == 'yhc_coupled_formal':
        from yhc_diesel_formal.core import prepare_diesel_step
    else:
        from ..yhc_diesel_formal.core import prepare_diesel_step
    prepared=prepare(request)
    return dict(modelCode='DIESEL',strategy=request['strategy'],requestedKwh=tuple(prepared['requested']),
        initialOnlineUnits=request['parameters']['initialOnlineUnits'],step=prepare_diesel_step(prepared,request['equipment']['count']),
        criticalRatio=F(request['criticalLoadRatio']) if request['criticalLoadRatio'] is not None else None,
        peakLimit=F(request['peakShavingLimitKw']) if request['peakShavingLimitKw'] is not None else None,
        outageMask=tuple(any(r['start']<=t<r['endExclusive'] for r in request['outages']) for t in prepared['axis']))


def storage_capability(request):
    """Parse the original storage/cable/lifetime inputs without independent dispatch."""
    if __package__ == 'yhc_coupled_formal':
        from yhc_storage_formal.core import obj,number,derived,classification_counts
    else:
        from ..yhc_storage_formal.core import obj,number,derived,classification_counts
    if __package__ == 'yhc_coupled_formal':
        from yhc_storage.contract import parse_product,parse_formal_physics,parse_opportunity
    else:
        from ..yhc_storage.contract import parse_product,parse_formal_physics,parse_opportunity
    if __package__ == 'yhc_coupled_formal':
        from yhc_storage.numeric import business_energy_claim
    else:
        from ..yhc_storage.numeric import business_energy_claim
    if __package__ == 'yhc_coupled_formal':
        from yhc_cable.core import calculate_cable_loss
    else:
        from ..yhc_cable.core import calculate_cable_loss
    if __package__ == 'yhc_coupled_formal':
        from yhc_storage_formal.lifecycle import project_lifecycle
    else:
        from ..yhc_storage_formal.lifecycle import project_lifecycle
    from .contract import identity,context
    extra=' operationMode resourceReservations' if request.get('contractVersion') in ('1.1.0','1.2.0') else ''
    if request.get('contractVersion')=='1.2.0':extra+=' chargingStrategy'
    obj(request,'contractVersion requestId context input capacityKwh cable lifecycle classification confidenceClassification'+extra)
    if request.get('contractVersion')=='1.2.0' and request['chargingStrategy'] not in ('RENEWABLE_FIRST','ARBITRAGE_FIRST','VPP_FIRST'):raise ValueError('COUPLED_STORAGE_STRATEGY_INVALID')
    if request['contractVersion'] not in ('1.0.0','1.1.0','1.2.0') or not identity(request['requestId']):raise ValueError('COUPLED_STORAGE_INVALID')
    c=context(request['context']);i=obj(request['input'],'schemaVersion operation loadAlgorithmVersion period timestamps loadKwh gridChargeHeadroomKwh product physics minimumSpread dischargeLoadReserveKw regionalPriceInput')
    if i['schemaVersion']!=1 or type(i['schemaVersion']) is not int or i['operation']!='STORAGE_WINDOW_BUDGET_ESTIMATE' or i['loadAlgorithmVersion']!='5.0.0':raise ValueError('COUPLED_STORAGE_INVALID')
    p=obj(i['physics'],'minSoc maxSoc initialSoc soh chargeEfficiency dischargeEfficiency')
    physics=parse_formal_physics(dict(parameterSnapshotId=request['requestId'],**{k:v for k,v in p.items() if k!='initialSoc'},auxiliaryBatteryLossKwh=['0']*8760),p['initialSoc'],LIMITS)
    product=parse_product(i['product'],LIMITS);capacity=business_energy_claim(request['capacityKwh'],LIMITS).internal
    if capacity<=0 or min(product.rated_charge_power_kw.internal,product.rated_discharge_power_kw.internal)<=0:raise ValueError('COUPLED_STORAGE_INVALID')
    prices=obj(i['regionalPriceInput'],'kind sourceIdentity priceCnyPerKwh')
    if prices['kind'] not in ('TARIFF','SPOT') or type(prices['sourceIdentity']) is not str or not prices['sourceIdentity'].strip():raise ValueError('COUPLED_STORAGE_INVALID')
    reserve=number(i['dischargeLoadReserveKw']);spread=number(i['minimumSpread'])
    if reserve<0 or spread<0:raise ValueError('COUPLED_STORAGE_INVALID')
    facts=parse_opportunity(dict(countryCode=c['countryCode'],period=i['period'],timestamps=i['timestamps'],hourIndices=list(range(8760)),
        upstreamFingerprint=prices['sourceIdentity'],moduleOrder='STORAGE_BEFORE_RENEWABLES',dispatchObjective='TOU_ARBITRAGE_FIRST',sourceAllocation='WIND_FIRST',
        loadKwh=i['loadKwh'],gridChargeHeadroomKwh=i['gridChargeHeadroomKwh'],loadDeliveredSpaceKwh=i['loadKwh'],avoidedPurchasePriceCnyPerKwh=prices['priceCnyPerKwh'],
        sources=[dict(sourceType='GRID',sourceSnapshotId=prices['sourceIdentity'],ownerId=request['requestId'],pathType='GRID_TOU_ARBITRAGE',availableAcKwh=i['gridChargeHeadroomKwh'],priceCnyPerKwh=prices['priceCnyPerKwh'])]),LIMITS)
    cable=obj(request['cable'],'contractVersion profile overrides');profile=cable['profile'];body=profile.get('configuration',{}) if type(profile) is dict else {}
    if type(profile) is not dict or profile.get('countryCode')!=c['countryCode'] or c['projectType'] not in body.get('projectTypes',[]) or body.get('parameters',{}).get('currentKind')!='AC':raise ValueError('COUPLED_STORAGE_INVALID')
    loss=calculate_cable_loss(cable)['lossRatioExact']
    if loss is None:raise ValueError('COUPLED_STORAGE_INVALID')
    loss=F(int(loss['numerator']),int(loss['denominator']))
    if not 0<=loss<1:raise ValueError('COUPLED_STORAGE_INVALID')
    factor=1-loss
    from dataclasses import replace
    physics=replace(physics,charge_efficiency=derived(physics.charge_efficiency.internal*factor),discharge_efficiency=derived(physics.discharge_efficiency.internal*factor))
    life=obj(request['lifecycle'],'operatingYears cycleLife cyclesPerPercent replacementMode sohThreshold confidenceRatio');n=life['operatingYears']
    if type(n) is not int or not 1<=n<=9999-int(i['period']['endExclusive'][:4]) or not 0<=number(life['confidenceRatio'])<=1:raise ValueError('COUPLED_STORAGE_INVALID')
    project_lifecycle(first_year_cycles=F(0),repeatable_cycles=F(0),initial_soh=number(p['soh']),operating_years=n,cycles_per_percent=number(life['cyclesPerPercent']),cycle_life=number(life['cycleLife']),replacement_mode=life['replacementMode'],soh_threshold=number(life['sohThreshold']))
    bands=classification_counts(request['classification'],c['countryCode'])
    high=classification_counts(request['confidenceClassification'],c['countryCode'],history=True,period_start=i['period']['start'],timestamps=i['timestamps'])
    mode=request.get('operationMode','LOAD');parsed=[];kinds=set();rows=request.get('resourceReservations',[])
    if mode not in ('LOAD','GRID') or extra and ((mode=='GRID')!=(c['projectType']=='UTILITY_SCALE')) or type(rows) is not list or len(rows)>3:raise ValueError('COUPLED_STORAGE_INVALID')
    if mode=='GRID' and any(row.internal for row in facts.load_kwh):raise ValueError('COUPLED_STORAGE_INVALID')
    for row in rows:
        obj(row,'kind energyKwh powerKw fromYear toYearExclusive');a,b=row['fromYear'],row['toYearExclusive'];e,power=number(row['energyKwh']),number(row['powerKw'])
        if row['kind'] not in ('LEASE','PEAK','FREQUENCY') or row['kind'] in kinds or min(e,power)<0 or type(a) is not int or type(b) is not int or not 1<=a<b<=n+1:raise ValueError('COUPLED_STORAGE_INVALID')
        kinds.add(row['kind']);parsed.append((e,power,a,b))
    charge,discharge,resources=storage_capacity_resources(capacity,product,parsed,n)
    return dict(modelCode='STORAGE',chargingStrategy=request.get('chargingStrategy'),facts=facts,product=product,physics=physics,cableFactor=factor,capacity=capacity,resources=resources,resourceReservations=tuple(parsed),installedChargeKw=charge,installedDischargeKw=discharge,maxYears=9999-int(i['period']['endExclusive'][:4]),minimumSpread=spread,reserve=reserve,operationMode=mode,residential=c['projectType']=='RESIDENTIAL',lifecycle=dict(life),classification=bands,confidenceClassification=high)

def storage_capacity_resources(capacity,product,reservations,years):
    """Same capacity-dependent derivation for fresh and privately owned sources."""
    if capacity<=0 or min(product.rated_charge_power_kw.internal,product.rated_discharge_power_kw.internal)<=0:raise ValueError('COUPLED_STORAGE_INVALID')
    charge=product.rated_charge_power_kw.internal*capacity/product.rated_energy_kwh.internal
    discharge=product.rated_discharge_power_kw.internal*capacity/product.rated_energy_kwh.internal
    resources=[]
    for year in range(1,years+1):
        e=sum((r[0] for r in reservations if r[2]<=year<r[3]),F(0));power=sum((r[1] for r in reservations if r[2]<=year<r[3]),F(0))
        if e>capacity or power>min(charge,discharge):raise ValueError('COUPLED_STORAGE_INVALID')
        resources.append((capacity-e,charge-power,discharge-power))
    return charge,discharge,tuple(resources)


def storage_fixed_constraints(capability,resource,allocation):
    """Private prepared device constraints; the native bus owns hourly bounds."""
    from dataclasses import replace
    if __package__ == 'yhc_coupled_formal':
        from yhc_storage_formal.core import derived
    else:
        from ..yhc_storage_formal.core import derived
    if resource not in capability['resources'] or allocation not in ('WIND_FIRST','PV_FIRST','BALANCED'):raise ValueError('COUPLED_STORAGE_INVALID')
    energy,charge,discharge=resource;factor=capability['cableFactor']
    product=replace(capability['product'],rated_energy_kwh=derived(energy or F(1)),rated_charge_power_kw=derived(charge/factor),rated_discharge_power_kw=derived(discharge*factor))
    return dict(capacity=energy,product=product,preparedFacts=capability['facts'],physics=capability['physics'],resource=resource,
        storagePlanVersion='REGIONAL_BUS_D1_V2',allocation='BALANCED_50_50_TRANSFER' if allocation=='BALANCED' else allocation)


def storage_configuration(capability,resource,wind,pv,delivered_space,grid_headroom,allocation,source_identities=None,*,preparation_only=False):
    from dataclasses import replace
    if __package__ == 'yhc_coupled_formal':
        from yhc_storage_formal.core import derived
    else:
        from ..yhc_storage_formal.core import derived
    if __package__ == 'yhc_coupled_formal':
        from yhc_storage.opportunity import build_opportunity
    else:
        from ..yhc_storage.opportunity import build_opportunity
    if __package__ == 'yhc_coupled_formal':
        from yhc_storage.contract import SourceSeries
    else:
        from ..yhc_storage.contract import SourceSeries
    if resource not in capability['resources'] or allocation not in ('WIND_FIRST','PV_FIRST','BALANCED'):raise ValueError('COUPLED_STORAGE_INVALID')
    claims={}
    def vector(values):
        if type(values) not in (tuple,list) or len(values)!=8760 or any(type(v) is not F or v<0 for v in values):raise ValueError('COUPLED_STORAGE_INVALID')
        for v in values:checked(v,LIMITS)
        if not preparation_only:return tuple(derived(v) for v in values)
        # Claims are immutable and only their exact numeric value is derived.
        # Retain every element's type/range check; avoid repeated string and
        # wrapper construction for equal values within this preparation only.
        result=[]
        for v in values:
            key=(v.numerator,v.denominator)
            if key not in claims:claims[key]=derived(v)
            result.append(claims[key])
        return tuple(result)
    w,p,space,head=map(vector,(wind,pv,delivered_space,grid_headroom));facts=capability['facts'];grid=facts.sources[0]
    # V3 uses the project's explicit renewable acquisition cost; legacy stays pinned.
    sources=[replace(grid,available_ac_kwh=head)]
    for kind,values in (('WIND',w),('PV',p)):
        if any(v.internal for v in values):
            ref=source_identities.get(kind) if type(source_identities) is dict else None
            if type(ref) is not str or not ref.strip():raise ValueError('COUPLED_SOURCE_IDENTITY_REQUIRED')
            cost=capability.get('renewablePrices',{}).get(kind)
            source_prices=grid.price_cny_per_kwh if cost is None else (derived(cost),)*8760
            sources.append(SourceSeries(kind,ref,grid.owner_id,'RENEWABLE_ABSORPTION_DRIVEN',values,source_prices))
    facts=replace(facts,module_order='RENEWABLES_BEFORE_STORAGE',dispatch_objective='RENEWABLE_ABSORPTION_FIRST',source_allocation='BALANCED_50_50_TRANSFER' if allocation=='BALANCED' else allocation,sources=tuple(sources),grid_charge_headroom_kwh=head,load_delivered_space_kwh=space)
    energy,charge,discharge=resource;factor=capability['cableFactor'];product=replace(capability['product'],rated_energy_kwh=derived(energy or F(1)),rated_charge_power_kw=derived(charge/factor),rated_discharge_power_kw=derived(discharge*factor))
    if type(preparation_only)is not bool:raise ValueError('COUPLED_PREPARATION_SCOPE_INVALID')
    # The compiled fixed chain consumes checked facts, not a graph identity.
    # Keep the original graph/hash path for every ordinary replay consumer.
    return dict(capacity=energy,product=product,**({'preparedFacts':facts} if preparation_only else {'graph':build_opportunity(facts,LIMITS)}),physics=capability['physics'],resource=resource)


def storage_grid_requests(capability,configuration):
    if __package__ == 'yhc_coupled_formal':
        from yhc_storage.opportunity import regional_price_windows
    else:
        from ..yhc_storage.opportunity import regional_price_windows
    if __package__ == 'yhc_coupled_formal':
        from yhc_storage.numeric import candidate_power
    else:
        from ..yhc_storage.numeric import candidate_power
    if __package__ == 'yhc_coupled_formal':
        from yhc_storage.contract import DerivedCandidateAction
    else:
        from ..yhc_storage.contract import DerivedCandidateAction
    idle=DerivedCandidateAction((),F(0));out=[idle]*8760
    if capability['residential'] or not configuration['capacity'] or not min(configuration['resource'][1:]):return tuple(out)
    powers=candidate_power(configuration['capacity'],configuration['product'],LIMITS,derived_capacity=True)
    prices=tuple(v.internal for v in (configuration.get('preparedFacts') or configuration['graph']).avoided_purchase_price_cny_per_kwh)
    for window in regional_price_windows(prices,capability['minimumSpread'],LIMITS):
        for h in range(window.charge_start,window.charge_end_exclusive):out[h]=DerivedCandidateAction((('GRID',powers.charge_kw),),F(0))
        for h in range(window.discharge_start,window.discharge_end_exclusive):out[h]=DerivedCandidateAction((),powers.discharge_kw/configuration['physics'].discharge_efficiency.internal)
    return tuple(out)


def execute_storage_requests(capability,configuration,primary,secondary=None,*,_step_cache=None):
    """One exact original hourly state, extended only with real source FIFO facts.

    Caller must supply qualified proposals. This port neither invents a dispatch
    price nor treats the source chain's reference prices as financial costs.
    """
    if __package__ == 'yhc_coupled_formal':
        from yhc_storage.contract import DerivedCandidateAction
    else:
        from ..yhc_storage.contract import DerivedCandidateAction
    if __package__ == 'yhc_coupled_formal':
        from yhc_storage.numeric import initial_inventory,candidate_power
    else:
        from ..yhc_storage.numeric import initial_inventory,candidate_power
    if __package__ == 'yhc_coupled_formal':
        from yhc_storage.dispatch import _execute_priority_hour
    else:
        from ..yhc_storage.dispatch import _execute_priority_hour
    from .source_ledger import StorageSourceChain
    idle=DerivedCandidateAction((),F(0));secondary=secondary if secondary is not None else (idle,)*8760
    if capability.get('chargingStrategy')in('ARBITRAGE_FIRST','VPP_FIRST'):primary,secondary=secondary,primary
    if any(type(v) is not tuple or len(v)!=8760 or any(type(r) is not DerivedCandidateAction for r in v) for v in (primary,secondary)):raise ValueError('COUPLED_STORAGE_INVALID')
    capacity=configuration['capacity'];physics=configuration['physics'];graph=configuration['graph'];product=configuration['product']
    if capacity:
        initial=initial_inventory(capacity,physics,LIMITS,derived_capacity=True);powers=candidate_power(capacity,product,LIMITS,derived_capacity=True)
        usable=initial.usable_battery_kwh;floor=initial.absolute_battery_kwh-usable
    else:initial=None;usable=floor=F(0)
    chain=StorageSourceChain(usable,physics.charge_efficiency.internal,physics.discharge_efficiency.internal);hours=[]
    if __package__ == 'yhc_coupled_formal':
        from yhc_storage.dispatch import PricePriority
    else:
        from ..yhc_storage.dispatch import PricePriority
    priority=None
    if initial:
        priority=configuration.get('_pricePriority')
        if priority is None:
            priority=PricePriority(tuple(q.internal for q in graph.avoided_purchase_price_cny_per_kwh),
                tuple(q.internal for q in graph.load_delivered_space_kwh),powers.discharge_kw,
                physics.charge_efficiency.internal,physics.discharge_efficiency.internal,capability['minimumSpread'],
                tuple(q.internal for q in physics.auxiliary_battery_loss_kwh),
                renewable=tuple(sum((s.available_ac_kwh[h].internal for s in graph.sources if s.source_type in('PV','WIND')),F(0)) for h in range(8760)),
                charge_power=powers.charge_kw,capacity=initial.usable_capacity_kwh,
                renewable_first=capability.get('chargingStrategy')not in('ARBITRAGE_FIRST','VPP_FIRST'),
                renewable_prices=capability.get('renewablePrices'),policy='PRICE_PRIORITY_V3' if capability.get('renewablePrices') else 'PRICE_PRIORITY_V2',
                renewable_available={kind:tuple(q.internal for q in next(s for s in graph.sources if s.source_type==kind).available_ac_kwh) if any(s.source_type==kind for s in graph.sources) else (F(0),)*8760 for kind in capability['renewablePrices']} if capability.get('renewablePrices') else None)
            configuration['_pricePriority']=priority
    for h in range(8760):
        before=usable
        if initial:
            # This cache belongs to one storage_plan, whose physics, graph and
            # equipment are fixed. Reuse only the identical hour inventory and
            # proposal pair; source FIFO accounting below always runs afresh.
            auxiliary=physics.auxiliary_battery_loss_kwh[h].internal
            bound=priority.discharge_limit(h,usable-auxiliary,
                ((v['source'],v['chargeHour'],v['balance']) for v in chain.lots[chain.head:]),auxiliary)
            state=(usable,primary[h],secondary[h],bound,priority.grid[h],priority.renewable[h])
            cached=_step_cache[h] if _step_cache is not None else None
            if cached is not None and cached[0]==state:action,usable=cached[1]
            else:
                action,usable=_execute_priority_hour(physics,graph,initial.usable_capacity_kwh,powers,usable,h,primary[h],secondary[h],LIMITS,price_priority=priority,discharge_bound=bound)
                if _step_cache is not None:_step_cache[h]=(state,(action,usable))
        else:action=idle
        auxiliary=physics.auxiliary_battery_loss_kwh[h].internal
        chain.consume(h,auxiliary,'AUXILIARY_LOSS');charges=dict(action.source_ac_charge_kwh);chain.charge(h,charges)
        charge=sum(charges.values(),F(0));stored=charge*physics.charge_efficiency.internal;discharged=action.battery_discharge_kwh
        chain.consume(h,discharged,'DISCHARGE')
        if chain.inventory!=usable or usable!=before+stored-discharged-auxiliary:raise ValueError('COUPLED_STORAGE_BALANCE_INVALID')
        hours.append(dict(gridChargeKwh=charges.get('GRID',F(0)),chargeBySource=charges,chargeKwh=charge,storedKwh=stored,batteryDischargeKwh=discharged,loadDischargeKwh=discharged*physics.discharge_efficiency.internal,auxiliaryKwh=auxiliary,batteryKwh=floor+usable))
    return dict(hours=hours,initialBatteryKwh=initial.absolute_battery_kwh if initial else F(0),finalBatteryKwh=floor+usable,sourceChain=chain,repeatableDischargeByHour=chain.repeatable_discharge,repeatableChargeBySource=chain.repeatable_charge)


def storage_plan(capability,configuration,*,_execute=None,_qualify=None):
    """Existing proposal windows with V2 intraday value reservation and source FIFO.

    The future-price envelope rejects impossible proposals, not a successful
    physical witness. Admission still checks each actual chronological FIFO
    path. Value reservation suppresses small-dip cycling; no SOC reset or terminal balancing.
    """
    if __package__ == 'yhc_coupled_formal':
        from yhc_storage.dispatch import _daily_renewable_requests,path_value_eligible
    else:
        from ..yhc_storage.dispatch import _daily_renewable_requests,path_value_eligible
    if __package__ == 'yhc_coupled_formal':
        from yhc_storage.contract import DerivedCandidateAction
    else:
        from ..yhc_storage.contract import DerivedCandidateAction
    graph=configuration['graph'];physics=configuration['physics'];idle=DerivedCandidateAction((),F(0))
    grid=storage_grid_requests(capability,configuration)
    sources={s.source_type:s for s in graph.sources}
    execute=execute_storage_requests if _execute is None else _execute
    if not any(s!='GRID' for s in sources):return execute(capability,configuration,grid)
    prices=tuple(v.internal for v in graph.avoided_purchase_price_cny_per_kwh)
    future=[None]*8760;best=None
    for h in range(8759,-1,-1):
        if (h+1)%24==0:best=None
        future[h]=best
        if graph.load_delivered_space_kwh[h].internal>0:best=prices[h] if best is None else max(best,prices[h])
    requests=[]
    for h,row in enumerate(_daily_renewable_requests(physics,graph,LIMITS)):
        charges=tuple((kind,value) for kind,value in row.source_ac_charge_kwh if future[h] is not None and path_value_eligible(kind,sources[kind].price_cny_per_kwh[h].internal,future[h],physics.charge_efficiency.internal,physics.discharge_efficiency.internal,None,LIMITS))
        # Same original surplus/deficit proposal. Rejected surplus does not
        # manufacture a load deficit or add a new discharge request.
        requests.append(DerivedCandidateAction(charges,row.battery_discharge_kwh) if charges or row.battery_discharge_kwh else idle)
    # Qualify the actual source FIFO with the SAME original all-path price rule.
    # Remove a rejected proposal at its original source/hour, never an event in
    # an accepted result, and replay the complete continuous state. This finite
    # shrinking proposal set is not a solver or a changed numeric iteration cap.
    if _qualify is not None:return _qualify(capability,configuration,tuple(requests),grid)
    step_cache=[None]*8760
    for _ in range(1+sum(len(row.source_ac_charge_kwh) for row in requests)):
        result=execute(capability,configuration,tuple(requests),grid,_step_cache=step_cache)
        events={}
        for e in result['sourceChain'].events:
            if e['source'] in ('WIND','PV') and e['kind']=='DISCHARGE':events.setdefault((e['chargeHour'],e['source']),[]).append(e)
        rejected=set()
        for lot in result['sourceChain'].lots:
            if lot['source'] not in ('WIND','PV'):continue
            h,kind=lot['chargeHour'],lot['source'];actual=events.get((h,kind),[])
            if not actual or any(not path_value_eligible(kind,sources[kind].price_cny_per_kwh[h].internal,prices[e['hour']],physics.charge_efficiency.internal,physics.discharge_efficiency.internal,None,LIMITS) for e in actual):
                rejected.add((h,kind))
        if not rejected:return result
        for hour,kind in rejected:
            charges=dict(requests[hour].source_ac_charge_kwh)
            if kind not in charges:raise ValueError('COUPLED_STORAGE_BALANCE_INVALID')
            charges.pop(kind)
            # Rejected surplus never manufactures a load deficit.
            requests[hour]=DerivedCandidateAction(tuple(sorted(charges.items())),requests[hour].battery_discharge_kwh)
    raise ValueError('COUPLED_STORAGE_PATH_QUALIFICATION_INCOMPLETE')

def saved_pv_capability(request,climate_override,reference):
    """Exact professional first supply from a Native-owned verified archive.

    No frontend flag or rounded model output is admissible here. The Native
    boundary has already matched source inputs, project, window and revision.
    """
    from .contract import digest
    from yhc_pv_formal.contract import decimal
    if type(reference)is not dict or set(reference)!={'installedCapacityKw','result'}:raise ValueError('COUPLED_SAVED_FIRST_INVALID')
    original=decimal(reference['installedCapacityKw'],positive=True,places=4);current=decimal(request['installedCapacityKw'],positive=True,places=4)
    result=reference['result'];available=[F(0)]*8760
    flows=result.get('sourceFlows');rows=result.get('models')
    if type(flows)is not list or type(rows)is not list:raise ValueError('COUPLED_SAVED_FIRST_INVALID')
    for row in flows:
        if row.get('source')!='PV':continue
        values=row.get('energyKwhExact')
        if type(values)is not list or len(values)!=8760:raise ValueError('COUPLED_SAVED_FIRST_INVALID')
        for h,q in enumerate(values):
            if type(q)is not dict or set(q)!={'numerator','denominator'}:raise ValueError('COUPLED_SAVED_FIRST_INVALID')
            value=F(int(q['numerator']),int(q['denominator']))
            if value<0:raise ValueError('COUPLED_SAVED_FIRST_INVALID')
            available[h]+=value
    model=next((r for r in rows if r.get('modelCode')=='PV'),None)
    if model is None:raise ValueError('COUPLED_SAVED_FIRST_INVALID')
    available=tuple(q*current/original for q in available)
    for q in available:checked(q,LIMITS)
    chosen=request['projection']['annualDegradationRatio']
    decay=decimal(chosen if chosen is not None else request['defaults']['configuration']['parameters']['annualDegradationRatio'],ratio=True)
    source_identity=digest(dict(publishedInput=request,sessionClimateOverride=climate_override)) if climate_override else digest(request)
    return dict(modelCode='PV',physical=None,sourceIdentity=source_identity,availableKwh=available,yearFactors=(F(1),),annualDegradation=decay,missingIndexes=tuple(model['physical']['missingIndexes']))
