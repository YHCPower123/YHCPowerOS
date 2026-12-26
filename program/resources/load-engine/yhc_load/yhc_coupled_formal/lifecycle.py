from .contract import import_limits
"""Annual preparation budgets, using the current original model recurrence.

Budgets are not admitted annual coupled flows. The annual source guard must
still constrain actual quantities; never sell a representative trajectory or
its natural end inventory as another year's actual supplied energy.
"""
from fractions import Fraction as F
from bisect import bisect_left
if __package__ == 'yhc_coupled_formal':
    from yhc_storage_formal.core import number
else:
    from ..yhc_storage_formal.core import number
if __package__ == 'yhc_coupled_formal':
    from yhc_storage_formal.lifecycle import project_lifecycle
else:
    from ..yhc_storage_formal.lifecycle import project_lifecycle
from . import adapters
from .energy import take_renewables
if __package__ == 'yhc_coupled_formal':
    from yhc_storage_formal.core import LIMITS
    from yhc_storage.dispatch import path_value_eligible
    from yhc_storage.numeric import candidate_power
else:
    from ..yhc_storage_formal.core import LIMITS
    from ..yhc_storage.dispatch import path_value_eligible
    from ..yhc_storage.numeric import candidate_power

SOURCES=('WIND','PV','GRID')
ZERO=F(0)


def _take_renewables(pool,demand,policy):
    # All inputs here have already passed the shared first-year/source guards.
    # A zero request or empty pool cannot allocate energy. Retain both keys and
    # the original allocator for every nonzero allocation, without float math.
    if not demand or not any(pool.values()):return dict(WIND=ZERO,PV=ZERO)
    if not pool['WIND'] or not pool['PV']:
        source='WIND' if pool['WIND'] else 'PV';q=min(demand,pool[source]);pool[source]-=q
        return dict(WIND=q if source=='WIND' else ZERO,PV=q if source=='PV' else ZERO)
    return take_renewables(pool,demand,policy,LIMITS)


def renewable_year_factor(capability,year):
    if type(year) is not int or year<1:raise ValueError('COUPLED_PERIOD_INVALID')
    if year==1:return F(1)
    decay=capability['annualDegradation']
    if type(decay) is not F or not 0<=decay<1:raise ValueError('COUPLED_ANNUAL_SOURCE_REQUIRED')
    if capability['modelCode']=='WIND':return max(F(0),1-(year-1)*decay)
    if capability['modelCode']=='PV':return (1-decay)**(year-1)
    raise ValueError('COUPLED_SOURCE_ROLE_INVALID')


def prepare_projection_atoms(first):
    """Lossless histogram of identical adopted first-year business states.

    Grouped hours retain their indexes and exact values. Never average unlike
    generation/load states: an average could make nighttime demand appear
    supplied by daytime generation. This contains no future hourly SOC run.
    """
    models=first['models'];p=first['prepared'];h=first['hourly'];ledger=first['sourceLedger'];zero=(F(0),)*8760
    wind=models.get('WIND',{}).get('availableKwh',zero);pv=models.get('PV',{}).get('availableKwh',zero)
    diesel=models.get('DIESEL');storage=models.get('STORAGE')
    prices=storage['configuration']['graph'].avoided_purchase_price_cny_per_kwh if storage else None
    missing_base=set(p['missingIndexes']);missing_wind=set(models.get('WIND',{}).get('missingIndexes',()));missing_pv=set(models.get('PV',{}).get('missingIndexes',()))
    grouped={};imports=import_limits(p)
    names=('windKwh','pvKwh','baseLoadKwh','chargingInputKwh','chargingDeliveredKwh','chargingRequestedKwh','chargingUnmetKwh','dieselBaseKwh','dieselChargingKwh','dieselCurtailedKwh','dieselGenerationKwh','dieselFuelLiters','importLimitKw','exportLimitKw','storageReferencePrice','baseLoadMissing','windMissing','pvMissing')
    for index,stamp in enumerate(p['axis']):
        outage=diesel['outageMask'][index] if diesel else False
        fuel=diesel['dispatch'][index]['fuelLiters'] if diesel else F(0)
        values=(wind[index],pv[index],h['baseLoadKwh'][index],ledger.hour(index,sink='CHARGING'),h['chargingDeliveredKwh'][index],h['chargingRequestedKwh'][index],h['chargingUnmetKwh'][index],
            ledger.hour(index,source='DIESEL',sink='BASE_LOAD'),ledger.hour(index,source='DIESEL',sink='CHARGING'),ledger.hour(index,source='DIESEL',sink='CURTAILMENT'),h['dieselGenerationKwh'][index],fuel,
            F(0) if outage else imports[index],F(0) if outage else p['limits']['gridExportLimitKw'],prices[index].internal if prices else None,index in missing_base,index in missing_wind,index in missing_pv)
        key=(stamp[:7],*values)
        if key not in grouped:grouped[key]=dict(month=stamp[:7],count=0,indexes=[],**dict(zip(names,values)))
        atom=grouped[key];atom['count']+=1;atom['indexes'].append(index)
    return list(grouped.values())


def storage_resource_at_year(capability,year):
    if type(year) is not int or not 1<=year<=capability['maxYears']:raise ValueError('COUPLED_PERIOD_INVALID')
    rows=capability['resourceReservations']
    energy=sum((r[0] for r in rows if r[2]<=year<r[3]),F(0))
    power=sum((r[1] for r in rows if r[2]<=year<r[3]),F(0))
    result=(capability['capacity']-energy,capability['installedChargeKw']-power,capability['installedDischargeKw']-power)
    if min(result)<0:raise ValueError('COUPLED_STORAGE_INVALID')
    return result


def _configuration_budget(cap,resource,result,configuration):
    chain=result['sourceChain'];eta=cap['physics'].discharge_efficiency.internal
    first_cycles=sum((h['batteryDischargeKwh'] for h in result['hours']),F(0))/resource[0] if resource[0] else F(0)
    repeat_cycles=sum(result['repeatableDischargeByHour'],F(0))/resource[0] if resource[0] else F(0)
    paths=[]
    for e in chain.events:
        if e['kind']=='DISCHARGE' and e['chargeHour']>=0:
            paths.append(dict(source=e['source'],chargeIndex=e['chargeHour'],dischargeIndex=e['hour'],sourceAcKwh=e['batteryKwh']/chain.eta_c,deliveredKwh=e['deliveredKwh']))
    first_charge={s:sum((h['chargeBySource'].get(s,F(0)) for h in result['hours']),F(0)) for s in SOURCES}
    repeat_charge={s:sum(result['repeatableChargeBySource'][s],F(0)) for s in SOURCES}
    repeat_delivered=sum(result['repeatableDischargeByHour'],F(0))*eta
    if sum(repeat_charge.values(),F(0))*chain.eta_c*eta!=repeat_delivered:raise ValueError('COUPLED_STORAGE_BALANCE_INVALID')
    grid_plan=adapters.storage_grid_requests(cap,configuration)
    grid_hours={h:dict(row.source_ac_charge_kwh).get('GRID',F(0)) for h,row in enumerate(grid_plan) if row.source_ac_charge_kwh}
    powers=candidate_power(configuration['capacity'],configuration['product'],LIMITS,derived_capacity=True) if configuration['capacity'] else None
    return dict(resource=resource,firstCycles=first_cycles,repeatCycles=repeat_cycles,gridChargePlan=grid_hours,
        chargePowerKw=powers.charge_kw if powers else F(0),dischargePowerKw=powers.discharge_kw if powers else F(0),
        firstChargeBySourceKwh=first_charge,repeatChargeBySourceKwh=repeat_charge,
        firstDischargeKwh=sum((h['loadDischargeKwh'] for h in result['hours']),F(0)),repeatDischargeKwh=repeat_delivered,
        initialInventoryDischargeKwh=sum((e['deliveredKwh'] for e in chain.events if e['source']=='INITIAL_STORAGE' and e['kind']=='DISCHARGE'),F(0)),repeatablePaths=paths)


def storage_lifetime_budgets(first,years):
    cap=first['models'].get('STORAGE')
    if cap is None:raise ValueError('COUPLED_STORAGE_INVALID')
    if type(years) is not int or not 1<=years<=cap['maxYears']:raise ValueError('COUPLED_PERIOD_INVALID')
    # Keep representative configurations only in this workspace's memory.
    # They are not platform data or persisted numerical caches.
    cache=cap.setdefault('projectionBudgets',{})
    first_resource=cap['configuration']['resource']
    if first_resource not in cache:cache[first_resource]=_configuration_budget(cap,first_resource,cap['dispatch'],cap['configuration'])
    resources=[storage_resource_at_year(cap,y) for y in range(1,years+1)]
    unique=list(dict.fromkeys(resources));original=cap['configuration'];graph=original['graph'];sources={s.source_type:s for s in graph.sources}
    z=(F(0),)*8760
    wind=tuple(v.internal for v in sources['WIND'].available_ac_kwh) if 'WIND' in sources else z
    pv=tuple(v.internal for v in sources['PV'].available_ac_kwh) if 'PV' in sources else z
    space=tuple(v.internal for v in graph.load_delivered_space_kwh);headroom=tuple(v.internal for v in graph.grid_charge_headroom_kwh)
    ids={k:v.source_snapshot_id for k,v in sources.items() if k in ('WIND','PV')}
    for resource in unique:
        if resource in cache:continue
        # Intervals were already validated against the installed equipment.
        # A later unreserved state can be outside the original tool horizon.
        from copy import copy
        c=copy(cap);c['resources']=tuple(dict.fromkeys((*cap['resources'],resource)))
        config=adapters.storage_configuration(c,resource,wind,pv,space,headroom,first['prepared']['parameters']['sourceAllocation'],ids)
        cache[resource]=_configuration_budget(c,resource,adapters.storage_plan(c,config),config)
    configurations=[cache[r] for r in unique];selected=[unique.index(r) for r in resources];life=cap['lifecycle']
    first_base=configurations[selected[0]]
    projected=project_lifecycle(first_year_cycles=first_base['firstCycles'],repeatable_cycles=first_base['repeatCycles'],initial_soh=cap['physics'].soh.internal,
        operating_years=years,cycles_per_percent=number(life['cyclesPerPercent']),cycle_life=number(life['cycleLife']),replacement_mode=life['replacementMode'],soh_threshold=number(life['sohThreshold']),
        annual_cycle_bases=[(configurations[i]['firstCycles'],configurations[i]['repeatCycles']) for i in selected])
    rows=[]
    for row,i in zip(projected,selected):
        data=configurations[i];later=row['year']>1;factor=row['energyFactor'] if later else F(1)
        charge=data['repeatChargeBySourceKwh'] if later else data['firstChargeBySourceKwh']
        rows.append(dict(row,configurationId=i,chargeBySourceKwh={s:q*factor for s,q in charge.items()},
            dischargeKwh=(data['repeatDischargeKwh'] if later else data['firstDischargeKwh'])*factor,
            initialInventoryDischargeKwh=F(0) if later else data['initialInventoryDischargeKwh']))
    return dict(configurations=configurations,years=rows)


def annual_source_states(first,year,atoms,lazy=False):
    """Priority/direct use of identical first-year states, not an hourly rerun.

    Charging demand actually delivered in Y1 and the entered diesel strategy's
    Y1 quantities remain fixed. No extra diesel strategy or future price query.
    """
    models=first['models'];cap=models.get('STORAGE');policy=first['prepared']['parameters']['sourceAllocation']
    factors={s:renewable_year_factor(models[s],year) if s in models else F(0) for s in ('WIND','PV')}
    def state(atom):
        available={s:atom[s.lower()+'Kwh']*factors[s] if atom[s.lower()+'Kwh'] and factors[s] else ZERO for s in ('WIND','PV')}
        pool={s:available[s] if models.get(s,{}).get('consumptionMode') in ('ONSITE','ONSITE_CURTAIL') else F(0) for s in ('WIND','PV')}
        direct_base=_take_renewables(pool,atom['baseLoadKwh'],policy)
        direct_charging=_take_renewables(pool,atom['chargingInputKwh'],policy)
        base=atom['baseLoadKwh']-sum(direct_base.values(),F(0))-atom['dieselBaseKwh']
        charging=atom['chargingInputKwh']-sum(direct_charging.values(),F(0))-atom['dieselChargingKwh']
        if min(base,charging)<0:raise ValueError('COUPLED_ANNUAL_FIXED_SUPPLY_CONFLICT')
        deficit=base+charging
        space=(deficit+atom['exportLimitKw'] if cap and cap['operationMode']=='GRID' else max(F(0),deficit-(cap['reserve'] if cap else F(0))))
        return dict(available=available,surplus=pool,directBase=direct_base,directCharging=direct_charging,
            baseNeed=base,chargingNeed=charging,dischargeSpace=space,gridChargeHeadroom=max(F(0),atom['importLimitKw']-deficit))
    if not lazy:return [state(atom) for atom in atoms]
    class States:
        def __init__(self):self.cache={}
        def __len__(self):return len(atoms)
        def __getitem__(self,index):
            if index not in self.cache:self.cache[index]=state(atoms[index])
            return self.cache[index]
    return States()


def _admit_storage_paths(first,data,factor,states,index_to_atom):
    """Admit complete first-year FIFO batches only; never invent a new path.

    Every retained charge/discharge pair shrinks together, so charge efficiency,
    inventory causality and one-time loss are retained without replaying SOC.
    Source mixes use the original policy; within a charge batch every discharge
    retains the same proportional source mix. GRID substitution additionally
    requires that original grid plan and all retained destinations qualify.
    """
    cap=first['models']['STORAGE'];eta_c=cap['physics'].charge_efficiency.internal;eta_d=cap['physics'].discharge_efficiency.internal
    eta=eta_c*eta_d;policy=first['prepared']['parameters']['sourceAllocation'];prices=cap['facts'].avoided_purchase_price_cny_per_kwh
    batches={}
    eligible=cap.setdefault('projectionEligibility',{})
    def allowed(source,c,d,spread=None):
        key=(source,c,d)
        if key not in eligible:eligible[key]=path_value_eligible(source,prices[c].internal,prices[d].internal,eta_c,eta_d,spread,LIMITS)
        return eligible[key]
    for path in data['repeatablePaths']:
        pair=batches.setdefault(path['chargeIndex'],{})
        pair[path['dischargeIndex']]=pair.get(path['dischargeIndex'],F(0))+path['sourceAcKwh']*factor
    used={};paths=[];charge_totals={s:F(0) for s in SOURCES}
    for charge_index,destinations in sorted(batches.items()):
        desired={}
        for discharge_index,q in sorted(destinations.items()):
            state=states[index_to_atom[discharge_index]]
            remaining=min(state['dischargeSpace'],data['dischargePowerKw'])-used.get(discharge_index,F(0))
            desired[discharge_index]=min(q,max(F(0),remaining)/eta)
        wanted=sum(desired.values(),F(0))
        if not wanted:continue
        power_factor=min(F(1),data['chargePowerKw']/wanted)
        desired={h:q*power_factor for h,q in desired.items() if q}
        wanted=sum(desired.values(),F(0));source_state=states[index_to_atom[charge_index]]
        pool=dict(source_state['surplus'])
        for source in ('WIND','PV'):
            if pool[source] and any(not allowed(source,charge_index,h) for h in desired):pool[source]=F(0)
        selected=_take_renewables(pool,wanted,policy)
        grid_allowed=(charge_index in data['gridChargePlan'] and all(allowed('GRID',charge_index,h,cap['minimumSpread']) for h in desired))
        selected['GRID']=min(wanted-sum(selected.values(),F(0)),source_state['gridChargeHeadroom'],data['gridChargePlan'].get(charge_index,F(0))) if grid_allowed else F(0)
        admitted=sum(selected.values(),F(0))
        if not admitted:continue
        for source,q in selected.items():charge_totals[source]+=q
        for discharge_index,target in desired.items():
            delivered=admitted*target/wanted*eta
            before=used.get(discharge_index,F(0));state=states[index_to_atom[discharge_index]]
            base=min(delivered,max(F(0),state['baseNeed']-before))
            charging=min(delivered-base,max(F(0),state['chargingNeed']-max(F(0),before-state['baseNeed'])))
            exported=delivered-base-charging
            if exported and cap['operationMode']!='GRID':raise ValueError('COUPLED_ANNUAL_STORAGE_BOUNDARY_INVALID')
            used[discharge_index]=before+delivered
            for source,q in selected.items():
                if not q:continue
                fraction=q/admitted
                paths.append(dict(source=source,chargeIndex=charge_index,dischargeIndex=discharge_index,
                    sourceAcKwh=q*target/wanted,deliveredKwh=delivered*fraction,
                    deliveries=dict(BASE_LOAD=base*fraction,CHARGING=charging*fraction,GRID=exported*fraction)))
    discharge=sum((p['deliveredKwh'] for p in paths),F(0))
    if sum(charge_totals.values(),F(0))*eta!=discharge:raise ValueError('COUPLED_STORAGE_BALANCE_INVALID')
    return dict(paths=paths,chargeBySourceKwh=charge_totals,dischargeKwh=discharge)


def _linear_grid_batch(first,data,atoms,index_to_atom):
    """Prove all homogeneous grid paths legal over the full possible SOH range.

    This is a sufficient proof only; a failed proof falls back to the original
    admission. It does not relax prices, headroom, power or actual load space.
    """
    cap=first['models']['STORAGE']
    if cap['operationMode']!='LOAD' or set(first['models'])!={'STORAGE'}:return False
    factor=1/cap['physics'].soh.internal;charges={};discharges={}
    prices=cap['facts'].avoided_purchase_price_cny_per_kwh
    for path in data['repeatablePaths']:
        if path['source']!='GRID':return False
        c=path['chargeIndex'];d=path['dischargeIndex']
        charges[c]=charges.get(c,ZERO)+path['sourceAcKwh']
        discharges[d]=discharges.get(d,ZERO)+path['deliveredKwh']
        if not path_value_eligible('GRID',prices[c].internal,prices[d].internal,cap['physics'].charge_efficiency.internal,cap['physics'].discharge_efficiency.internal,cap['minimumSpread'],LIMITS):return False
    for index,q in charges.items():
        atom=atoms[index_to_atom[index]]
        if q*factor>min(data['chargePowerKw'],data['gridChargePlan'].get(index,ZERO),max(ZERO,atom['importLimitKw']-atom['baseLoadKwh'])):return False
    for index,q in discharges.items():
        atom=atoms[index_to_atom[index]]
        # When the grid is already saturated, discharge first serves unmet
        # load, not a reduction of imported energy. Keep the general correction.
        if atom['baseLoadKwh']>atom['importLimitKw']:return False
        if q*factor>min(data['dischargePowerKw'],max(ZERO,atom['baseLoadKwh']-cap['reserve'])):return False
    return True


def project_storage_lifetime(first,years,*,_states_by_year=None,_lazy_states=False,_compact_actions=False):
    """Source-admitted annual actions, then the original SOH/replacement law.

    Preserve the original cycle/YEAR_END_SOH normalization. Candidate cycle and
    energy budgets come from the existing recurrence. Source admission applies
    the same exact utilization share to both, then the admitted cycles enter
    that recurrence. Do not re-expand actions after the smaller SOH loss: this
    is the approved sequential admission, not a feedback optimizer or N SOC runs.
    """
    budgets=storage_lifetime_budgets(first,years);cap=first['models']['STORAGE'];life=cap['lifecycle']
    if 'projectionAtoms' not in first:first['projectionAtoms']=prepare_projection_atoms(first)
    atoms=first['projectionAtoms'];index_to_atom={i:a for a,atom in enumerate(atoms) for i in atom['indexes']}
    linear={id(data):_linear_grid_batch(first,data,atoms,index_to_atom) for data in budgets['configurations']} if _compact_actions else {}
    start=cap['physics'].soh.internal;cumulative=F(0);replace=False;rows=[]
    def step(soh,cycles):
        return project_lifecycle(first_year_cycles=cycles,initial_soh=soh,operating_years=1,cycles_per_percent=number(life['cyclesPerPercent']),
            cycle_life=number(life['cycleLife']),replacement_mode=life['replacementMode'],soh_threshold=number(life['sohThreshold']))[0]
    for original in budgets['years']:
        year=original['year'];data=budgets['configurations'][original['configurationId']];replaced=replace
        if replaced:start,cumulative=F(1),F(0)
        if year==1:
            actual=dict(paths=data['repeatablePaths'],chargeBySourceKwh=data['firstChargeBySourceKwh'],dischargeKwh=data['firstDischargeKwh'])
            cycles=data['firstCycles'];factor=F(1);limited=False
        else:
            budget_cycles=data['repeatCycles']*start
            # An exhausted battery has zero actions until the entered policy
            # replaces it; never pass a zero initial SOH to the old parser.
            factor=step(start,budget_cycles)['endSoh']/cap['physics'].soh.internal if start else F(0)
            if linear.get(id(data)):
                actual=dict(paths=[],chargeBySourceKwh={s:q*factor for s,q in data['repeatChargeBySourceKwh'].items()},dischargeKwh=data['repeatDischargeKwh']*factor,_linearGrid=data)
            else:
                states=annual_source_states(first,year,atoms,True) if _lazy_states else annual_source_states(first,year,atoms)
                if _states_by_year is not None:_states_by_year[year]=states
                actual=_admit_storage_paths(first,data,factor,states,index_to_atom)
            candidate=data['repeatDischargeKwh']*factor
            share=actual['dischargeKwh']/candidate if candidate else F(0)
            if not 0<=share<=1:raise ValueError('COUPLED_ANNUAL_STORAGE_BOUNDARY_INVALID')
            cycles=budget_cycles*share;limited=share<1 and candidate>0
        end=step(start,cycles)['endSoh'] if start else F(0);cumulative+=cycles
        reached=end<=number(life['sohThreshold']) if life['replacementMode']=='SOH_THRESHOLD' else cumulative>=number(life['cycleLife'])
        rows.append(dict(year=year,configurationId=original['configurationId'],startSoh=start,endSoh=end,energyFactor=factor,cycles=cycles,
            cumulativeCycles=cumulative,replacedAtStart=replaced,replacementNextYear=reached,sourceLimited=limited,
            initialInventoryDischargeKwh=data['initialInventoryDischargeKwh'] if year==1 else F(0),**actual))
        start=end;replace=reached and year<years
    return dict(configurations=budgets['configurations'],years=rows)


def _annual_bus_flows(first,atom,state,charges=None,deliveries=None,*,enforce=True):
    charges=charges or {};deliveries=deliveries or {};flows={}
    def add(s,t,q):
        if q<0:raise ValueError('COUPLED_ANNUAL_ENERGY_BALANCE_INVALID')
        if q:flows[(s,t)]=flows.get((s,t),F(0))+q
    for source in ('WIND','PV'):
        add(source,'BASE_LOAD',state['directBase'][source]);add(source,'CHARGING',state['directCharging'][source])
    add('DIESEL','BASE_LOAD',atom['dieselBaseKwh']);add('DIESEL','CHARGING',atom['dieselChargingKwh']);add('DIESEL','CURTAILMENT',atom['dieselCurtailedKwh'])
    for source,q in charges.items():add(source,'STORAGE',q)
    for sink,q in deliveries.items():add('STORAGE',sink,q)
    base=state['baseNeed']-deliveries.get('BASE_LOAD',F(0));charging=state['chargingNeed']-deliveries.get('CHARGING',F(0))
    if min(base,charging)<0:raise ValueError('COUPLED_ANNUAL_STORAGE_BOUNDARY_INVALID')
    room=atom['importLimitKw']-charges.get('GRID',F(0))
    if room<0:raise ValueError('COUPLED_ANNUAL_SHARED_LIMIT_INVALID')
    q=min(room,base);add('GRID','BASE_LOAD',q);base-=q;room-=q
    q=min(room,charging);add('GRID','CHARGING',q);charging-=q
    imported=sum((q for (s,t),q in flows.items() if s=='GRID'),F(0));storage_export=deliveries.get('GRID',F(0))
    if imported and storage_export:raise ValueError('COUPLED_ANNUAL_METER_DIRECTION_INVALID')
    full={s:state['available'][s] if first['models'].get(s,{}).get('consumptionMode')=='FULL_EXPORT' else F(0) for s in ('WIND','PV')}
    if enforce and imported and atom['exportLimitKw'] and sum(full.values(),F(0)):raise ValueError('COUPLED_FULL_EXPORT_METER_CONFLICT')
    pool={s:state['surplus'][s]+full[s]-charges.get(s,F(0)) for s in ('WIND','PV')}
    if min(pool.values())<0:raise ValueError('COUPLED_ANNUAL_SOURCE_LIMIT_INVALID')
    export_space=F(0) if imported else atom['exportLimitKw']-storage_export
    if export_space<0:raise ValueError('COUPLED_ANNUAL_SHARED_LIMIT_INVALID')
    sold=_take_renewables(pool,export_space,first['prepared']['parameters']['sourceAllocation'])
    for source,q in sold.items():add(source,'GRID',q)
    for source,q in pool.items():add(source,'CURTAILMENT',q)
    exported=sum((q for (s,t),q in flows.items() if t=='GRID'),F(0))
    if imported>atom['importLimitKw'] or exported>atom['exportLimitKw'] or imported and exported:raise ValueError('COUPLED_ANNUAL_SHARED_LIMIT_INVALID')
    available={**state['available'],'DIESEL':atom['dieselGenerationKwh'],'GRID':imported,'STORAGE':sum(deliveries.values(),F(0))}
    for source,quantity in available.items():
        if sum((q for (s,t),q in flows.items() if s==source),F(0))!=quantity:raise ValueError('COUPLED_ANNUAL_ENERGY_BALANCE_INVALID')
    metrics=dict(baseLoadKwh=atom['baseLoadKwh'],servedBaseKwh=atom['baseLoadKwh']-base,unservedBaseKwh=base,chargingRequestedKwh=atom['chargingRequestedKwh'],chargingUnmetKwh=atom['chargingUnmetKwh'],
        chargingDeliveredKwh=atom['chargingDeliveredKwh'],gridImportKwh=imported,gridExportKwh=exported,
        storageChargeKwh=sum(charges.values(),F(0)),storageDischargeKwh=sum(deliveries.values(),F(0)),dieselGenerationKwh=atom['dieselGenerationKwh'],
        dumpedKwh=sum((q for (s,t),q in flows.items() if t=='CURTAILMENT'),F(0)),dieselFuelLiters=atom['dieselFuelLiters'])
    if enforce and charging:raise ValueError('COUPLED_ANNUAL_FIXED_CHARGING_SUPPLY_CONFLICT')
    return dict(flows=flows,metrics=metrics)


def _add_month(month,flows,metrics,generation,coefficient=F(1)):
    for key,q in flows.items():
        value=month['flows'].get(key,F(0))+q*coefficient
        if value:month['flows'][key]=value
        else:month['flows'].pop(key,None)
    for key,q in metrics.items():month[key]=month.get(key,F(0))+q*coefficient
    for source,q in generation.items():month['generationKwh'][source]+=q*coefficient


class _PositiveTotals:
    """Exact prefix sums of max(a+b*f,0), including adopted-price weights.

    Every hour keeps its own breakpoint; unlike an average this preserves all
    load/generation crossings. Only the algebraic sums are shared across years.
    """
    def __init__(self,rows):
        self.constant=[ZERO]*6;groups=({}, {})
        for a,b,count,price,missing in rows:
            if max(a,a+b)<=0:continue # all adopted year factors lie in [0,1]
            terms=[a*count,b*count,a*price,b*price,a*missing,b*missing]
            if not b:
                if a>0:self.constant=[x+y for x,y in zip(self.constant,terms)]
                continue
            target=groups[0 if b>0 else 1];key=-a/b
            old=target.get(key)
            target[key]=terms if old is None else [x+y for x,y in zip(old,terms)]
        self.groups=[]
        for group in groups:
            keys=sorted(group);prefix=[[ZERO]*6]
            for key in keys:prefix.append([x+y for x,y in zip(prefix[-1],group[key])])
            self.groups.append((keys,prefix))

    def at(self,factor):
        terms=list(self.constant)
        for sign,(keys,prefix) in enumerate(self.groups):
            index=bisect_left(keys,factor)
            values=prefix[index] if sign==0 else [x-y for x,y in zip(prefix[-1],prefix[index])]
            terms=[x+y for x,y in zip(terms,values)]
        return tuple(terms[i]+terms[i+1]*factor for i in (0,2,4))


def _simple_month_basis(first,atoms,price_weights):
    """Specialize algebra, not business rules, for one onsite supply and load.

    Other model combinations retain the general shared bus. Storage actions
    still come from the original FIFO/source-admission/annual SOH recurrence.
    """
    models=first['models'];renewables=[s for s in ('WIND','PV') if s in models]
    if 'CHARGING' in models or 'DIESEL' in models or len(renewables)>1:return None
    if any(models[s]['consumptionMode']!='ONSITE' for s in renewables):return None
    source=renewables[0] if renewables else None;groups={}
    for atom,(price,missing) in zip(atoms,price_weights):
        row=groups.setdefault(atom['month'],[])
        row.append((atom,price,missing))
    basis={}
    for month,rows in groups.items():
        def curve(kind):
            data=[]
            for atom,price,missing in rows:
                load=atom['baseLoadKwh'];g=atom[source.lower()+'Kwh'] if source else ZERO
                a,b=((load,-g) if kind=='need' else (load-atom['importLimitKw'],-g) if kind=='unserved'
                     else (-load,g) if kind=='surplus' else (-load-atom['exportLimitKw'],g))
                data.append((a,b,atom['count'],price,missing))
            return _PositiveTotals(data)
        def total(key):
            return tuple(sum((atom[key]*weight for atom,p,m in rows for weight in [(atom['count'],p,m)[i]]),ZERO) for i in range(3))
        basis[month]=dict(load=total('baseLoadKwh'),generation=total(source.lower()+'Kwh') if source else (ZERO,)*3,
            **{kind:curve(kind) for kind in ('need','unserved','surplus','curtail')})
    return source,basis


def _simple_month_rows(first,year,simple):
    source,basis=simple;factor=renewable_year_factor(first['models'][source],year) if source else ZERO
    result={}
    for month,data in basis.items():
        need=data['need'].at(factor);unserved=data['unserved'].at(factor)
        surplus=data['surplus'].at(factor);curtail=data['curtail'].at(factor)
        subtract=lambda a,b:tuple(x-y for x,y in zip(a,b))
        direct=subtract(data['load'],need);grid=subtract(need,unserved);export=subtract(surplus,curtail)
        flows={};weights={}
        for key,values in [((source,'BASE_LOAD'),direct),(('GRID','BASE_LOAD'),grid),((source,'GRID'),export),((source,'CURTAILMENT'),curtail)]:
            if values[0]:flows[key]=values[0];weights[key]=[values[1],values[2]]
        metrics={key:ZERO for key in ('baseLoadKwh','servedBaseKwh','unservedBaseKwh','chargingRequestedKwh','chargingDeliveredKwh','chargingUnmetKwh',
            'gridImportKwh','gridExportKwh','storageChargeKwh','storageDischargeKwh','dieselGenerationKwh','dumpedKwh','dieselFuelLiters')}
        metrics.update(baseLoadKwh=data['load'][0],servedBaseKwh=data['load'][0]-unserved[0],unservedBaseKwh=unserved[0],gridImportKwh=grid[0],gridExportKwh=export[0],dumpedKwh=curtail[0])
        generation={s:ZERO for s in ('WIND','PV','DIESEL')}
        if source:generation[source]=data['generation'][0]*factor
        result[month]=dict(month=f'{int(month[:4])+year-1:04d}'+month[4:],flows=flows,generationKwh=generation,_priceWeights=weights,**metrics)
    return result


def _simple_storage_delta(first,atom,state,charges,deliveries,source):
    charges=charges or {};deliveries=deliveries or {}
    cg=charges.get('GRID',ZERO);cr=charges.get(source,ZERO);d=deliveries.get('BASE_LOAD',ZERO);de=deliveries.get('GRID',ZERO)
    if any(q<0 for q in (*charges.values(),*deliveries.values())):raise ValueError('COUPLED_ANNUAL_ENERGY_BALANCE_INVALID')
    if any(q and s not in ('GRID',source) for s,q in charges.items()):raise ValueError('COUPLED_ANNUAL_SOURCE_LIMIT_INVALID')
    if deliveries.get('CHARGING',ZERO) or d>state['baseNeed']:raise ValueError('COUPLED_ANNUAL_STORAGE_BOUNDARY_INVALID')
    if cg>atom['importLimitKw']:raise ValueError('COUPLED_ANNUAL_SHARED_LIMIT_INVALID')
    surplus=state['surplus'].get(source,ZERO)
    if cr>surplus:raise ValueError('COUPLED_ANNUAL_SOURCE_LIMIT_INVALID')
    before=min(atom['importLimitKw'],state['baseNeed']);grid=min(atom['importLimitKw']-cg,state['baseNeed']-d);imported=grid+cg
    if imported and de:raise ValueError('COUPLED_ANNUAL_METER_DIRECTION_INVALID')
    if de>atom['exportLimitKw']:raise ValueError('COUPLED_ANNUAL_SHARED_LIMIT_INVALID')
    old_export=ZERO if before else min(atom['exportLimitKw'],surplus)
    export=ZERO if imported else min(atom['exportLimitKw']-de,surplus-cr)
    delta={('GRID','BASE_LOAD'):grid-before,('GRID','STORAGE'):cg,('STORAGE','BASE_LOAD'):d,('STORAGE','GRID'):de}
    if source:delta.update({(source,'STORAGE'):cr,(source,'GRID'):export-old_export,(source,'CURTAILMENT'):old_export-cr-export})
    served=grid-before+d
    metrics=dict(servedBaseKwh=served,unservedBaseKwh=-served,gridImportKwh=imported-before,gridExportKwh=export+de-old_export,
        storageChargeKwh=cg+cr,storageDischargeKwh=d+de,dumpedKwh=old_export-cr-export)
    return {k:q for k,q in delta.items() if q},metrics


def _grid_month_actions(data,axis,prices):
    months={}
    for path in data['repeatablePaths']:
        for index,key,q in ((path['chargeIndex'],('GRID','STORAGE'),path['sourceAcKwh']),
                            (path['dischargeIndex'],('GRID','BASE_LOAD'),-path['deliveredKwh']),
                            (path['dischargeIndex'],('STORAGE','BASE_LOAD'),path['deliveredKwh'])):
            row=months.setdefault(axis[index][:7],{}).setdefault(key,[ZERO,ZERO,ZERO])
            row[0]+=q
            if prices[index] is None:row[2]+=q
            else:row[1]+=q*prices[index]
    return months


def project_lifetime(first,years,*,compact=False):
    """One shared first-year basis; monthly/atom/action summaries thereafter.

    Baseline atom flows plus sparse first-year-index adjustments are a lossless
    settlement basis for any adopted first-year price vector. No N annual axes,
    N hourly SOC series, weather runs or new dispatch plans are materialized.
    """
    if type(years) is not int or not 1<=years<=9999-int(first['prepared']['axis'][-1][:4]):raise ValueError('COUPLED_PERIOD_INVALID')
    if 'projectionAtoms' not in first:first['projectionAtoms']=prepare_projection_atoms(first)
    atoms=first['projectionAtoms'];index_to_atom={i:a for a,atom in enumerate(atoms) for i in atom['indexes']}
    from .contract import valuation_price
    valuation=first.get('valuation');prices=[valuation_price(v) for v in valuation['priceCnyPerKwh']] if valuation else [None]*8760
    price_weights=[(sum((prices[i] for i in atom['indexes'] if prices[i] is not None),F(0)),sum(prices[i] is None for i in atom['indexes'])) for atom in atoms]
    simple=_simple_month_basis(first,atoms,price_weights) if compact else None
    states_by_year={}
    cap=first['models'].get('STORAGE');storage=project_storage_lifetime(first,years,_states_by_year=states_by_year,_lazy_states=simple is not None,_compact_actions=simple is not None)['years'] if cap else [None]*years
    grid_summaries={}
    month_names=list(dict.fromkeys(t[:7] for t in first['prepared']['axis']));rows=[]
    def weighted(month,flows,known_price,missing_count):
        for key,q in flows.items():
            row=month.setdefault('_priceWeights',{}).setdefault(key,[F(0),F(0)])
            row[0]+=q*known_price;row[1]+=q*missing_count
    def finish(months):
        for month in months.values():
            weights=month.pop('_priceWeights',{})
            if any(row[1]<0 for row in weights.values()):raise ValueError('COUPLED_ANNUAL_PRICE_BALANCE_INVALID')
            month['purchaseValuesCny']={key:(weights[key][0] if weights[key][1]==0 else None) for key in month['flows']}
        return list(months.values())
    def month_map(year):
        return {m:dict(month=f'{int(m[:4])+year-1:04d}'+m[4:],flows={},generationKwh={s:F(0) for s in ('WIND','PV','DIESEL')}) for m in month_names}
    months=month_map(1)
    for atom in atoms:
        m=months[atom['month']]
        generation=dict(WIND=atom['windKwh'],PV=atom['pvKwh'],DIESEL=atom['dieselGenerationKwh'])
        _add_month(m,{},dict(dieselFuelLiters=atom['dieselFuelLiters']),generation,F(atom['count']))
    # Read the already-proved first-year ledger once; this is not a new run.
    for (source,sink),values in first['sourceLedger']._flows.items():
        for index,q in enumerate(values):
            if q:
                m=months[first['prepared']['axis'][index][:7]];m['flows'][(source,sink)]=m['flows'].get((source,sink),F(0))+q
                weighted(m,{(source,sink):q},prices[index] or F(0),int(prices[index] is None))
    for key,values in first['hourly'].items():
        for index,q in enumerate(values):
            m=months[first['prepared']['axis'][index][:7]];m[key]=m.get(key,F(0))+q
    rows.append(dict(year=1,months=finish(months),storage=storage[0],directAtoms=[],adjustments=[]))
    for year in range(2,years+1):
        srow=storage[year-1];charges={};deliveries={}
        linear=srow.get('_linearGrid') if srow else None
        states=None if linear is not None else states_by_year.pop(year) if year in states_by_year else annual_source_states(first,year,atoms,True) if simple else annual_source_states(first,year,atoms)
        if srow:
            for path in srow['paths']:
                c=charges.setdefault(path['chargeIndex'],{});c[path['source']]=c.get(path['source'],F(0))+path['sourceAcKwh']
                d=deliveries.setdefault(path['dischargeIndex'],{})
                for sink,q in path['deliveries'].items():d[sink]=d.get(sink,F(0))+q
        touched=set(charges)|set(deliveries);months=_simple_month_rows(first,year,simple) if simple else month_map(year);direct=[]
        if linear is not None:
            key=id(linear)
            if key not in grid_summaries:grid_summaries[key]=_grid_month_actions(linear,first['prepared']['axis'],prices)
            factor=srow['energyFactor']
            for month,actions in grid_summaries[key].items():
                flows={k:v[0]*factor for k,v in actions.items()}
                charge=flows.get(('GRID','STORAGE'),ZERO);discharge=flows.get(('STORAGE','BASE_LOAD'),ZERO)
                _add_month(months[month],flows,dict(storageChargeKwh=charge,storageDischargeKwh=discharge,gridImportKwh=charge-discharge),{})
                for pair,values in actions.items():
                    row=months[month].setdefault('_priceWeights',{}).setdefault(pair,[ZERO,ZERO])
                    row[0]+=values[1]*factor;row[1]+=values[2]*factor
        for atom_id,(atom,state) in (() if simple else enumerate(zip(atoms,states))):
            unchanged=any(i not in touched for i in atom['indexes'])
            base=_annual_bus_flows(first,atom,state,enforce=unchanged)
            generation={**state['available'],'DIESEL':atom['dieselGenerationKwh']}
            _add_month(months[atom['month']],base['flows'],base['metrics'],generation,F(atom['count']))
            weighted(months[atom['month']],base['flows'],*price_weights[atom_id])
            direct.append(dict(atomIndex=atom_id,**base))
        adjustments=[]
        for index in sorted(touched):
            atom_id=index_to_atom[index];atom=atoms[atom_id];state=states[atom_id]
            if simple:
                delta,metrics=_simple_storage_delta(first,atom,state,charges.get(index),deliveries.get(index),simple[0])
                _add_month(months[atom['month']],delta,metrics,{})
                weighted(months[atom['month']],delta,prices[index] or ZERO,int(prices[index] is None))
                continue
            base=direct[atom_id]
            actual=_annual_bus_flows(first,atom,state,charges.get(index),deliveries.get(index))
            delta={k:actual['flows'].get(k,F(0))-base['flows'].get(k,F(0)) for k in set(actual['flows'])|set(base['flows'])}
            metrics={k:q-base['metrics'][k] for k,q in actual['metrics'].items()}
            _add_month(months[atom['month']],delta,metrics,{})
            weighted(months[atom['month']],delta,prices[index] or F(0),int(prices[index] is None))
            adjustments.append(dict(index=index,flows={k:q for k,q in delta.items() if q},metrics={k:q for k,q in metrics.items() if q}))
        for m in months.values():
            if any(q<0 for q in m['flows'].values()) or any(q<0 for k,q in m.items() if type(q) is F):raise ValueError('COUPLED_ANNUAL_ENERGY_BALANCE_INVALID')
        rows.append(dict(year=year,months=finish(months),storage=srow,directAtoms=[] if compact else direct,adjustments=[] if compact else adjustments))
    return dict(atoms=atoms,years=rows)


STATISTICAL_METHOD='FIRST_YEAR_BAND_STATISTICS_V1'


def _statistical_round(value,places=12):
    # Internal guard precision follows native finite::Finite::quantize. The
    # standalone storage display formatter only accepts 0..4 decimal places.
    if __package__=='yhc_coupled_formal':
        from yhc_storage.numeric import checked
    else:
        from ..yhc_storage.numeric import checked
    checked(value,LIMITS)
    scale=10**places;units,remainder=divmod(abs(value.numerator)*scale,value.denominator)
    if 2*remainder>=value.denominator:units+=1
    return F(-units if value<0 else units,scale)


def statistical_storage_years(*,first_cycles,first_charge_kwh,first_discharge_kwh,initial_soh,
        operating_years,cycles_per_percent,cycle_life,replacement_mode,soh_threshold,guard_places=12,first_replacement_year=None):
    """V1.2 small statistical recurrence, not an annual physical simulation.

    Both future energy and cycles share the PREVIOUS ending SOH. The original
    first-year quantities remain fixed; replacement begins the following year.
    No source routing, hourly data, dispatch or physical admission occurs here.
    """
    values=(first_cycles,first_charge_kwh,first_discharge_kwh,initial_soh,cycles_per_percent,cycle_life,soh_threshold)
    if (any(type(v)is not F for v in values) or min(first_cycles,first_charge_kwh,first_discharge_kwh)<0
            or not 0<initial_soh<=1 or cycles_per_percent<=0 or cycle_life<=0 or not 0<soh_threshold<=1
            or type(operating_years)is not int or not 1<=operating_years<=100
            or type(guard_places)is not int or guard_places not in (12,16)
            or replacement_mode not in ('SOH_THRESHOLD','CUMULATIVE_EFC')):
        raise ValueError('COUPLED_STATISTICAL_LIFECYCLE_INVALID')
    if first_replacement_year is not None and (type(first_replacement_year)is not int or not 2<=first_replacement_year<=operating_years):
        raise ValueError('COUPLED_STATISTICAL_REPLACEMENT_YEAR_INVALID')
    # Validate scalar numeric bounds once. No annual physics qualification.
    if __package__=='yhc_coupled_formal':
        from yhc_storage.numeric import checked
    else:
        from ..yhc_storage.numeric import checked
    for value in values:checked(value,LIMITS)
    rounded=lambda value:_statistical_round(value,guard_places)
    first_working_cycles=rounded(first_cycles)
    start=initial_soh;cumulative=F(0);replace=False;rows=[];denominator=cycles_per_percent*100
    for year in range(1,operating_years+1):
        replaced=(year==first_replacement_year or year>first_replacement_year and replace) if first_replacement_year is not None else replace
        if replaced:start,cumulative=F(1),F(0)
        factor=F(1) if year==1 else start
        cycles=first_working_cycles if year==1 else rounded(first_working_cycles*factor)
        charge=first_charge_kwh if year==1 else rounded(first_charge_kwh*factor)
        discharge=first_discharge_kwh if year==1 else rounded(first_discharge_kwh*factor)
        end=max(F(0),rounded(start-rounded(cycles/denominator)))
        cumulative=rounded(cumulative+cycles)
        reached=end<=soh_threshold if replacement_mode=='SOH_THRESHOLD' else cumulative>=cycle_life
        rows.append(dict(year=year,startSoh=start,endSoh=end,energyFactor=factor,cycles=cycles,cumulativeCycles=cumulative,
            chargeKwh=charge,dischargeKwh=discharge,replacedAtStart=replaced,replacementNextYear=reached))
        start=end;replace=reached and year<operating_years
        if first_replacement_year is not None and year<first_replacement_year:rows[-1]['replacementNextYear']=year+1==first_replacement_year
    return rows


STATISTICAL_BANDS=('SHARP_PEAK','PEAK','FLAT','VALLEY','DEEP_VALLEY')


def first_year_statistics(first,classification,*,billing_classification=None,separate_billing=False):
    """Read one qualified actual year into small month/band sufficient data.

    This is a statistics pass, not another dispatch. Incomplete classification
    remains explicitly UNCLASSIFIED; residential normal prices get one own bin.
    No hourly member indexes or future source paths are retained in this basis.
    """
    from .core import HOUR_KEYS
    from .contract import valuation_price
    if __package__=='yhc_coupled_formal':
        from yhc_storage_formal.core import classification_counts
    else:
        from ..yhc_storage_formal.core import classification_counts
    p=first['prepared'];axis=p['axis'];models=first['models'];hourly=first['hourly']
    counts=classification_counts(classification,p['context']['countryCode'])
    mode=classification['mode'] if classification is not None else ('RESIDENTIAL' if p['context']['projectType']=='RESIDENTIAL' else 'UNCLASSIFIED')
    labels=(*STATISTICAL_BANDS,*(['UNCLASSIFIED'] if any(sum(row)<60 for row in counts) else [])) if counts is not None else (mode,)
    if separate_billing:
        billing_counts=classification_counts(billing_classification,p['context']['countryCode'])
        billing_mode=billing_classification['mode'] if billing_classification else 'UNCLASSIFIED'
        billing_labels=(*STATISTICAL_BANDS,*(['UNCLASSIFIED'] if any(sum(row)<60 for row in billing_counts) else [])) if billing_counts is not None else (billing_mode,)
    prices=[valuation_price(value) for value in first['valuation']['priceCnyPerKwh']] if first.get('valuation') else [None]*8760
    names=list(dict.fromkeys(stamp[:7] for stamp in axis));months={}
    for month in names:
        months[month]=dict(month=month,bands=[dict(band=label,hours=F(0),totals={key:F(0) for key in (*HOUR_KEYS,'dieselFuelLiters')},
            generationKwh={code:F(0) for code in ('WIND','PV','DIESEL')},flows={},purchaseValuesCny={},storageCycles=F(0),
            _priceSum=F(0),_missingPrice=False,_unknownFlows=set()) for label in labels])
    if separate_billing:
        for month in months.values():month['billingDeliveredKwhByBand']={label:F(0) for label in billing_labels}
    cap=models.get('STORAGE');diesel=models.get('DIESEL');storage_capacity=cap['resources'][0][0] if cap else F(0)
    vectors={code:models[code]['availableKwh'] for code in ('WIND','PV') if code in models}
    flows=list(first['sourceLedger']._flows.items())
    for hour,stamp in enumerate(axis):
        row=counts[hour] if counts is not None else [60]
        if counts is not None and len(labels)>5:row=[*row,60-sum(row)]
        if separate_billing:
            billing_row=billing_counts[hour] if billing_counts is not None else [60]
            if billing_counts is not None and len(billing_labels)>5:billing_row=[*billing_row,60-sum(billing_row)]
            for label,minutes in zip(billing_labels,billing_row):months[stamp[:7]]['billingDeliveredKwhByBand'][label]+=hourly['chargingDeliveredKwh'][hour]*F(minutes,60)
        generation={code:(values[hour] if code in vectors else F(0)) for code,values in ((code,vectors.get(code)) for code in ('WIND','PV'))}
        generation['DIESEL']=hourly['dieselGenerationKwh'][hour]
        fuel=diesel['dispatch'][hour]['fuelLiters'] if diesel else F(0)
        cycles=cap['dispatch']['hours'][hour]['batteryDischargeKwh']/storage_capacity if storage_capacity else F(0)
        nonzero_flows=[(key,values[hour]) for key,values in flows if values[hour]]
        for index,minutes in enumerate(row):
            if not minutes:continue
            weight=F(minutes,60);band=months[stamp[:7]]['bands'][index];band['hours']+=weight
            if prices[hour] is None:band['_missingPrice']=True
            else:band['_priceSum']+=prices[hour]*weight
            for key in HOUR_KEYS:
                if hourly[key][hour]:band['totals'][key]+=hourly[key][hour]*weight
            if fuel:band['totals']['dieselFuelLiters']+=fuel*weight
            if cycles:band['storageCycles']+=cycles*weight
            for code,value in generation.items():
                if value:band['generationKwh'][code]+=value*weight
            for pair,value in nonzero_flows:
                q=value*weight;band['flows'][pair]=band['flows'].get(pair,F(0))+q
                if prices[hour] is None:band['_unknownFlows'].add(pair)
                else:band['purchaseValuesCny'][pair]=band['purchaseValuesCny'].get(pair,F(0))+q*prices[hour]
    for month in months.values():
        for band in month['bands']:
            missing=band.pop('_missingPrice');price_sum=band.pop('_priceSum');unknown=band.pop('_unknownFlows')
            band['referencePriceCnyPerKwh']=None if missing else (price_sum/band['hours'] if band['hours'] else F(0))
            band['purchaseValuesCny']={key:(None if key in unknown else band['purchaseValuesCny'].get(key,F(0))) for key in band['flows']}
    storage=None
    if cap:
        dispatch=cap['dispatch'];life=cap['lifecycle'];sums=lambda values:sum(values,F(0))
        storage=dict(initialSoh=cap['physics'].soh.internal,firstCycles=sums(band['storageCycles'] for month in months.values() for band in month['bands']),
            firstChargeKwh=sums(hourly['storageChargeKwh']),firstDischargeKwh=sums(hourly['storageDischargeKwh']),
            initialInventoryDischargeKwh=first['sourceLedger'].total(source='INITIAL_STORAGE'),
            repeatChargeBySourceKwh={code:sums(values) for code,values in dispatch['repeatableChargeBySource'].items()},
            repeatDischargeKwh=sums(dispatch['repeatableDischargeByHour'])*cap['physics'].discharge_efficiency.internal,
            cyclesPerPercent=F(life['cyclesPerPercent']),cycleLife=F(life['cycleLife']),sohThreshold=F(life['sohThreshold']),replacementMode=life['replacementMode'])
        if p.get('statisticalBasis',{}).get('storageFirstReplacementYear') is not None:storage['firstReplacementYear']=p['statisticalBasis']['storageFirstReplacementYear']
    return dict(**(dict(billingClassification=dict(mode=billing_mode,sourceReferences=billing_classification['sourceReferences'] if billing_classification else [])) if separate_billing else {}),methodVersion=STATISTICAL_METHOD,classification=dict(mode=mode,sourceReferences=classification['sourceReferences'] if classification else []),
        sourceAllocation=p['parameters']['sourceAllocation'],valuationSourceIdentity=first['valuation']['sourceIdentity'] if first.get('valuation') else None,
        models={code:dict(annualDegradation=cap['annualDegradation'],consumptionMode=cap['consumptionMode']) for code,cap in models.items() if code in ('WIND','PV')},
        modelCodes=sorted(models),months=list(months.values()),storage=storage)



def _statistical_month(name,bands):
    from .core import HOUR_KEYS
    totals={key:F(0) for key in (*HOUR_KEYS,'dieselFuelLiters')};generation={s:F(0) for s in ('WIND','PV','DIESEL')};flows={};values={}
    for band in bands:
        for key,q in band['totals'].items():totals[key]+=q
        for key,q in band['generationKwh'].items():generation[key]+=q
        for pair,q in band['flows'].items():
            flows[pair]=flows.get(pair,F(0))+q;v=band['purchaseValuesCny'].get(pair)
            values[pair]=None if v is None or pair in values and values[pair] is None else values.get(pair,F(0))+v
    return dict(month=name,totals=totals,generationKwh=generation,flows=flows,purchaseValuesCny=values,bands=bands)


def _statistical_later_band(band,models,factors,storage_factor,source_allocation,guard_places):
    # Small accounting allocation of aggregated quantities, NOT a feasible
    # future dispatch. No power, SOC, source-admission or meter-direction gate.
    from .core import HOUR_KEYS
    rounded=lambda q:_statistical_round(q,guard_places)
    flows={};t=band['totals'];source_flows=band['flows']
    def add(source,sink,q):
        if q:flows[(source,sink)]=flows.get((source,sink),F(0))+q
    for (source,sink),q in source_flows.items():
        if source=='DIESEL':add(source,sink,q)
        elif source=='STORAGE':add(source,sink,rounded(q*storage_factor))
        # INITIAL_STORAGE is actual first-year inventory, never repeated.
    generation={source:rounded(band['generationKwh'][source]*factors.get(source,F(1))) for source in ('WIND','PV','DIESEL')}
    pool={source:(generation[source] if models.get(source,{}).get('consumptionMode') in ('ONSITE','ONSITE_CURTAIL') else F(0)) for source in ('WIND','PV')}
    # Preserve first-year charge sources BEFORE merging other hours' loads in
    # this band. Their existing surplus (charge/export/curtailment) alone is
    # degraded; a non-solar load must not consume a solar-hour charge quota.
    charge=rounded(t['storageChargeKwh']*storage_factor);remaining_charge=charge
    for source in ('WIND','PV'):
        target=rounded(source_flows.get((source,'STORAGE'),F(0))*storage_factor)
        surplus=sum((source_flows.get((source,sink),F(0)) for sink in ('STORAGE','GRID','CURTAILMENT')),F(0))
        available=min(pool[source],rounded(surplus*factors.get(source,F(1))))
        used=min(target,available,remaining_charge)
        add(source,'STORAGE',used);pool[source]-=used;remaining_charge-=used
    # Original grid charge scales with SOH; only a real renewable supply
    # deficit adds grid energy, valued at this adopted first-year band price.
    add('GRID','STORAGE',remaining_charge)
    def fixed(sink):return sum((q for (s,t),q in flows.items() if t==sink),F(0))
    charging_input=sum((q for (s,t),q in source_flows.items() if t=='CHARGING'),F(0))
    # Bound direct supply by its first-year source AND destination. Aggregated
    # same-band loads at other hours cannot consume original exports/curtailment.
    # Storage/diesel are retained first; replacement may reduce the direct quota.
    for sink,load in [('BASE_LOAD',t['baseLoadKwh']),('CHARGING',charging_input)]:
        remaining=max(F(0),load-fixed(sink))
        direct={source:min(pool[source],rounded(source_flows.get((source,sink),F(0))*factors.get(source,F(1)))) for source in ('WIND','PV')}
        used=_take_renewables(direct,remaining,source_allocation)
        for source,q in used.items():add(source,sink,q);pool[source]-=q
        add('GRID',sink,remaining-sum(used.values(),F(0)))
    for source in ('WIND','PV'):
        full=generation[source] if models.get(source,{}).get('consumptionMode')=='FULL_EXPORT' else F(0)
        add(source,'CURTAILMENT' if models.get(source,{}).get('consumptionMode')=='ONSITE_CURTAIL' else 'GRID',pool[source]+full)
    total=lambda source=None,sink=None:sum((q for (s,t),q in flows.items() if (source is None or source==s) and (sink is None or sink==t)),F(0))
    totals={key:F(0) for key in (*HOUR_KEYS,'dieselFuelLiters')}
    totals.update(baseLoadKwh=t['baseLoadKwh'],servedBaseKwh=total(sink='BASE_LOAD'),
        chargingRequestedKwh=t['chargingRequestedKwh'],chargingDeliveredKwh=t['chargingDeliveredKwh'],chargingUnmetKwh=t['chargingUnmetKwh'],
        gridImportKwh=total(source='GRID'),gridExportKwh=total(sink='GRID'),storageChargeKwh=charge,storageDischargeKwh=total(source='STORAGE'),
        dieselGenerationKwh=generation['DIESEL'],dieselFuelLiters=t['dieselFuelLiters'],dumpedKwh=total(sink='CURTAILMENT'))
    totals['unservedBaseKwh']=max(F(0),totals['baseLoadKwh']-totals['servedBaseKwh'])
    price=band['referencePriceCnyPerKwh'];values={pair:(None if price is None else rounded(q*price)) for pair,q in flows.items()}
    return dict(band=band['band'],hours=band['hours'],referencePriceCnyPerKwh=price,totals=totals,generationKwh=generation,flows=flows,
        purchaseValuesCny=values,storageCycles=rounded(band['storageCycles']*storage_factor))


def project_statistical_lifetime(basis,years,*,guard_places=12):
    """One first-year sufficient basis -> fixed-size monthly/band year tables.

    Year 1 preserves the exact actual ledger. Future rows are explicitly
    statistical assumptions and have NO physical admission/certificate state.
    """
    from copy import deepcopy
    if (type(basis)is not dict or basis.get('methodVersion')!=STATISTICAL_METHOD or type(years)is not int or not 1<=years<=100
            or guard_places not in (12,16) or len(basis.get('months',[]))!=12):
        raise ValueError('COUPLED_STATISTICAL_BASIS_INVALID')
    cap=basis['storage'];storage=None
    if cap:
        storage=statistical_storage_years(first_cycles=cap['firstCycles'],first_charge_kwh=cap['firstChargeKwh'],first_discharge_kwh=cap['firstDischargeKwh'],
            initial_soh=cap['initialSoh'],operating_years=years,cycles_per_percent=cap['cyclesPerPercent'],cycle_life=cap['cycleLife'],
            replacement_mode=cap['replacementMode'],soh_threshold=cap['sohThreshold'],guard_places=guard_places,first_replacement_year=cap.get('firstReplacementYear'))
    rows=[];factors={source:F(1) for source in basis['models']}
    for year in range(1,years+1):
        if year>1:
            for source,model in basis['models'].items():
                decay=model['annualDegradation']
                if type(decay)is not F or not 0<=decay<1:raise ValueError('COUPLED_STATISTICAL_DEGRADATION_REQUIRED')
                factors[source]=_statistical_round(max(F(0),1-(year-1)*decay) if source=='WIND' else factors[source]*(1-decay),guard_places)
        s=deepcopy(storage[year-1]) if storage else None;factor=s['energyFactor'] if s else F(0);months=[]
        if s:s['initialInventoryDischargeKwh']=cap['initialInventoryDischargeKwh'] if year==1 else F(0)
        for month in basis['months']:
            name=f"{int(month['month'][:4])+year-1:04d}"+month['month'][4:]
            bands=deepcopy(month['bands']) if year==1 else [_statistical_later_band(band,basis['models'],factors,factor,basis['sourceAllocation'],guard_places) for band in month['bands']]
            row=_statistical_month(name,bands)
            # Customer charge/service quantities follow the existing fixed delivered-demand recurrence.
            # They never split or change the primary price-band lifecycle allocation.
            if 'billingClassification' in basis:row['billingDeliveredKwhByBand']=deepcopy(month['billingDeliveredKwhByBand'])
            months.append(row)
        rows.append(dict(year=year,basis='FIRST_YEAR_ACTUAL' if year==1 else 'FIRST_YEAR_BAND_STATISTICS',months=months,storage=s))
    return dict(methodVersion=STATISTICAL_METHOD,firstYearStatistics=basis,years=rows)



def statistical_band_public(band):
    from .core import exact
    flows=[dict(source=s,sink=t,energyKwhExact=exact(q),purchaseValueCnyExact=None if band['purchaseValuesCny'][s,t] is None else exact(band['purchaseValuesCny'][s,t])) for (s,t),q in sorted(band['flows'].items())]
    return dict(band=band['band'],hoursExact=exact(band['hours']),totals={key:exact(q) for key,q in band['totals'].items()},
        generationKwh={key:exact(q) for key,q in band['generationKwh'].items()},flows=flows,storageCyclesExact=exact(band['storageCycles']),
        referencePriceCnyPerKwhExact=None if band['referencePriceCnyPerKwh'] is None else exact(band['referencePriceCnyPerKwh']))


def statistical_basis_public(basis):
    from .core import exact
    def public(v):
        if type(v)is F:return exact(v)
        if type(v)is dict:return {key:public(value) for key,value in v.items()}
        if type(v)is list:return [public(value) for value in v]
        return v
    return dict(**(dict(billingClassification=public(basis['billingClassification'])) if 'billingClassification' in basis else {}),methodVersion=basis['methodVersion'],classification=public(basis['classification']),sourceAllocation=basis['sourceAllocation'],
        valuationSourceIdentity=basis['valuationSourceIdentity'],models=public(basis['models']),modelCodes=list(basis['modelCodes']),
        months=[dict(month=month['month'],bands=[statistical_band_public(band) for band in month['bands']],**(dict(billingDeliveredKwhByBand=public(month['billingDeliveredKwhByBand'])) if 'billingDeliveredKwhByBand' in month else {})) for month in basis['months']],storage=public(basis['storage']))
