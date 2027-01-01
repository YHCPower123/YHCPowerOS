from .contract import import_limits
"""Two-stage BUSINESS_L1 bus coordinator; no monetary settlement or optimizer.

Preparation ports own equipment/strategies. This coordinator owns the one
shared meter and actual supply allocation. The result of this internal first
year step is not a fabricated response from any standalone model contract.
"""
from fractions import Fraction as F
from .contract import prepare,METHOD
from .adapters import (renewable_capability,charging_capability,charging_delivery_plan,
    diesel_capability,storage_capability,storage_configuration,storage_plan)
from .energy import take_renewables
from .source_ledger import SourceLedger
if __package__ == 'yhc_coupled_formal':
    from yhc_storage_formal.core import LIMITS,text
else:
    from ..yhc_storage_formal.core import LIMITS,text

HOURS=8760
HOUR_KEYS=('baseLoadKwh','servedBaseKwh','unservedBaseKwh','chargingRequestedKwh',
    'chargingDeliveredKwh','chargingUnmetKwh','gridImportKwh','gridExportKwh',
    'storageChargeKwh','storageDischargeKwh','dieselGenerationKwh','dumpedKwh')


def _prepared_renewables(pool,demand,policy):
    # prepare/capability validation already proved nonnegative quantities.
    if not demand or not any(pool.values()):return {'WIND':F(0),'PV':F(0)}
    if not pool['WIND'] or not pool['PV']:
        source='WIND' if pool['WIND'] else 'PV';q=min(demand,pool[source]);pool[source]-=q
        return {'WIND':q if source=='WIND' else F(0),'PV':q if source=='PV' else F(0)}
    return take_renewables(pool,demand,policy,LIMITS)


def prepare_compiled_assets(raw,*,saved_first_pv=None,_owner=None):
    """Explicit source preparation seam. No dispatch or global function patch."""
    if __package__ == 'yhc_coupled_formal':
        from yhc_storage.numeric import preparation_claim_scope
    else:
        from ..yhc_storage.numeric import preparation_claim_scope
    identity=[]
    with preparation_claim_scope():
        assets=_coordinate_first_year(raw,prepare_only=True,saved_first_pv=saved_first_pv,identity_sink=identity,owner=_owner)
    assets['identityPreimage']=identity[0];return assets


def coordinate_first_year(raw,*,_capabilities=None,_cancelled=None,_storage_execute=None,_bus_execute=None,_prepared_generation=None,_storage_qualify=None,_bus_bounds=None):
    return _coordinate_first_year(raw,prepare_only=False,capabilities=_capabilities,cancelled=_cancelled,storage_execute=_storage_execute,bus_execute=_bus_execute,prepared_generation=_prepared_generation,storage_qualify=_storage_qualify,bus_bounds=_bus_bounds)


def prepare_generic_run(raw,prepared_generation,capabilities,compiled_run,cancelled,*,fixed_charging_plan=None):
    """Same professional preparation and demand plan, then a typed numeric port."""
    return _coordinate_first_year(raw,prepare_only=False,capabilities=capabilities,cancelled=cancelled,prepared_generation=prepared_generation,compiled_run=compiled_run,fixed_charging_plan=fixed_charging_plan)


def _coordinate_first_year(raw,*,prepare_only,saved_first_pv=None,identity_sink=None,owner=None,capabilities=None,cancelled=None,storage_execute=None,bus_execute=None,prepared_generation=None,storage_qualify=None,bus_bounds=None,compiled_run=None,fixed_charging_plan=None):
    """Prepare needs and supplies, then allocate one continuous hourly bus."""
    if prepared_generation is not None:
        from .resident_validation import _GenericPreparedGeneration
        if type(prepared_generation)is not _GenericPreparedGeneration:raise ValueError('COUPLED_RESIDENT_OWNER_INVALID')
        p=prepared_generation.take(raw)
    else:p=prepare(raw,_identity_sink=identity_sink,_owner=owner) if identity_sink is not None else prepare(raw)
    policy=p['parameters']['sourceAllocation'];models={};zero=[F(0)]*HOURS
    for row in p['models']:
        code,value=row['modelCode'],row['input']
        if saved_first_pv is not None and (not prepare_only or 'statisticalBasis' not in p):raise ValueError('COUPLED_SAVED_FIRST_SCOPE_INVALID')
        if code=='PV' and saved_first_pv is not None:
            from .adapters import saved_pv_capability
            models[code]=saved_pv_capability(value,p['climateOverride'],saved_first_pv)
        else:
            def create():
                return (renewable_capability(code,value,p['climateOverride'],first_year_only='statisticalBasis' in p,**({'_owner':owner} if owner is not None and prepare_only and code=='PV' else {})) if code in ('WIND','PV') else
                    charging_capability(value) if code=='CHARGING' else diesel_capability(value) if code=='DIESEL' else storage_capability(value))
            models[code]=capabilities(code,value,p['climateOverride'],'statisticalBasis' in p,create) if capabilities is not None else create()
        if cancelled is not None and cancelled():raise ValueError('FORMAL_CANCELLED')
        if code in ('WIND','PV'):models[code]['consumptionMode']=row['consumptionMode']
    wind=models.get('WIND',{}).get('availableKwh',zero);pv=models.get('PV',{}).get('availableKwh',zero)
    onsite_wind=wind if models.get('WIND',{}).get('consumptionMode') in ('ONSITE','ONSITE_CURTAIL') else zero
    onsite_pv=pv if models.get('PV',{}).get('consumptionMode') in ('ONSITE','ONSITE_CURTAIL') else zero
    diesel=models.get('DIESEL');storage=models.get('STORAGE');charging=models.get('CHARGING')
    if storage and p.get('renewableStoragePrices'):storage['renewablePrices']=p['renewableStoragePrices']
    outage=diesel['outageMask'] if diesel else [False]*HOURS
    adopted_imports=import_limits(p)
    imports=[F(0) if outage[h] else adopted_imports[h] for h in range(HOURS)]
    exports=[F(0) if outage[h] else p['limits']['gridExportLimitKw'] for h in range(HOURS)]
    auxiliary=charging['prepared']['aux'] if charging else F(0)
    charging_efficiency=charging['prepared']['efficiency'] if charging else None
    device_input=zero;planned_delivered=zero;requested=zero;planned_unmet=[F(0)]*365
    if charging:
        plan=fixed_charging_plan(charging,imports,p['load'],raw['chargingIncludedInBaseLoad'])if fixed_charging_plan is not None else None
        if plan is None:
            additional=zero
            if storage:
                resource=storage['resources'][0]
                additional=[resource[2]*storage['cableFactor']]*HOURS
            if diesel:
                additional=[additional[h]+diesel['step']['unit']*diesel['step']['count'] if (outage[h] or diesel['strategy']=='PEAK_SHAVING') else additional[h] for h in range(HOURS)]
            capacity=[max(F(0),imports[h]+onsite_wind[h]+onsite_pv[h]+additional[h]-auxiliary-(F(0) if raw['chargingIncludedInBaseLoad'] else p['load'][h])) for h in range(HOURS)]
            plan=charging_delivery_plan(charging,capacity)
        device_input=plan['deviceInputKwh'];planned_delivered=plan['deliveredKwh'];planned_unmet=plan['dailyUnmetKwh']
        requested=list(planned_delivered)
        # Flexible charging has a daily demand pool, not an invented hourly
        # arrival profile. End-of-day unmet tasks are reporting, not bus energy.
        for day,unmet in enumerate(planned_unmet):requested[day*24+23]+=unmet
        charging['deliveryPlan']=plan
    charging_bus=[device_input[h]+auxiliary for h in range(HOURS)] if charging else zero
    base=list(p['load'])
    if raw['chargingIncludedInBaseLoad'] and charging:
        if any(charging_bus[h]>base[h] for h in range(HOURS)):raise ValueError('COUPLED_CHARGING_BASE_INCLUSION_INCONSISTENT')
        base=[q-charging_bus[h] for h,q in enumerate(base)]
    critical=[base[h]*diesel['criticalRatio'] if diesel and diesel['strategy']=='EMERGENCY_BACKUP' and outage[h] else F(0) for h in range(HOURS)]
    bus_input=dict(bus=dict(base=base,wind=wind,pv=pv,imports=imports,exports=exports,onsite=[models.get(code,{}).get('consumptionMode') in ('ONSITE','ONSITE_CURTAIL') for code in ('WIND','PV')],exportAllowed=[models.get(code,{}).get('consumptionMode')!='ONSITE_CURTAIL' for code in ('WIND','PV')],allocation=policy),critical=critical,charging=charging_bus,planned=planned_delivered,requested=requested,chargingEfficiency=charging_efficiency or F(0),auxiliary=auxiliary,storage=None,
        diesel=None if diesel is None else dict(strategy=diesel['strategy'],initialOnlineUnits=diesel['initialOnlineUnits'],peakLimit=diesel['peakLimit'],unit=diesel['step']['unit'],minimum=diesel['step']['minimum'],count=diesel['step']['count'],**{k:diesel['step']['values'][k]for k in ('reserveRatio','fuelInterceptLPerHourPerOnlineUnit','fuelSlopeLPerKwh','startupFuelLPerStart')}))
    if compiled_run is not None:return compiled_run(p,models,bus_input)
    # Stage A reserves common load and the charging plan before storage charge.
    # It provides explicit shared bounds; no second independent grid allowance.
    residual=[];surplus_w=[];surplus_p=[];headroom=[]
    fixed_owned=(prepare_only and owner is not None and set(models) in ({'PV','STORAGE'},{'WIND','STORAGE'},{'STORAGE'},{'PV'},{'WIND'}) and
        p['context']['countryCode']=='CN' and p['context']['projectType']=='COMMERCIAL_INDUSTRIAL' and
        (set(models)=={'STORAGE'} or models['PV' if 'PV' in models else 'WIND']['consumptionMode'] in ('ONSITE','ONSITE_CURTAIL')) and (storage is None or storage['operationMode']=='LOAD'))
    if fixed_owned:
        from .adapters import storage_fixed_constraints
        # The already-qualified source bus is transmitted once. The native
        # owner derives bounds/candidates there, never placeholder facts.
        config=storage_fixed_constraints(storage,storage['resources'][0],policy) if storage else None
        return dict(prepared=p,models=models,configuration=config)
    elif storage is not None and bus_bounds is not None:
        bounds=bus_bounds(dict(base=[base[h]+charging_bus[h]for h in range(HOURS)],wind=wind,pv=pv,imports=imports,exports=exports,onsite=[models.get(code,{}).get('consumptionMode') in ('ONSITE','ONSITE_CURTAIL')for code in ('WIND','PV')],allocation=policy))
        residual=bounds['residual'];surplus_w=bounds['surplusWind'];surplus_p=bounds['surplusPv'];headroom=bounds['headroom']
    else:
        for h in (range(HOURS) if storage else ()):
            pool={'WIND':onsite_wind[h],'PV':onsite_pv[h]}
            a=_prepared_renewables(pool,base[h],policy)
            b=_prepared_renewables(pool,charging_bus[h],policy)
            need=base[h]+charging_bus[h]-sum(a.values(),F(0))-sum(b.values(),F(0))
            residual.append(need);surplus_w.append(pool['WIND']);surplus_p.append(pool['PV'])
            headroom.append(max(F(0),imports[h]-need))
    storage_result=None
    if storage:
        space=[(residual[h]+exports[h] if storage['operationMode']=='GRID' else max(F(0),residual[h]-storage['reserve'])) for h in range(HOURS)]
        config=storage_configuration(storage,storage['resources'][0],surplus_w,surplus_p,space,headroom,policy,{kind:models[kind]['sourceIdentity'] for kind in ('WIND','PV') if kind in models},preparation_only=prepare_only or storage_qualify is not None)
        if prepare_only:return dict(prepared=p,models=models,configuration=config)
        storage_result=storage_qualify(storage,config,None,None) if storage_qualify is not None else storage_plan(storage,config,_execute=storage_execute);storage['configuration']=config;storage['dispatch']=storage_result
    ledger=SourceLedger();hourly={k:[] for k in HOUR_KEYS};diesel_rows=[]
    previous=diesel['initialOnlineUnits'] if diesel else 0
    initial_delivery={}
    if storage_result:
        for event in storage_result['sourceChain'].events:
            if event['source']=='INITIAL_STORAGE' and event['kind']=='DISCHARGE':initial_delivery[event['hour']]=initial_delivery.get(event['hour'],F(0))+event['deliveredKwh']
    if bus_execute is not None:
        result=bus_execute(dict(bus_input,storage=None if storage_result is None else dict(discharge=[r['loadDischargeKwh']for r in storage_result['hours']],charge=[r['chargeKwh']for r in storage_result['hours']],grid=[r['gridChargeKwh']for r in storage_result['hours']],wind=[r['chargeBySource'].get('WIND',F(0))for r in storage_result['hours']],pv=[r['chargeBySource'].get('PV',F(0))for r in storage_result['hours']],initial=[initial_delivery.get(h,F(0))for h in range(HOURS)])))
        ledger=SourceLedger._from_numeric_columns(result['sourceFlows']);hourly=result['hourly']
        if diesel:diesel['dispatch']=result['dieselRows']
        return dict(prepared=p,hourly=hourly,sourceLedger=ledger,models=models,missingIndexes=p['missingIndexes'],valuation=raw['valuation'])
    for h in range(HOURS):
        if cancelled is not None and h%24==0 and cancelled():raise ValueError('FORMAL_CANCELLED')
        if diesel is not None and len(models)==1:
            # Same diesel step and meter priority; absent sources have no work.
            if __package__ == 'yhc_coupled_formal':
                from yhc_diesel_formal.core import diesel_hour_step
            else:
                from ..yhc_diesel_formal.core import diesel_hour_step
            q=(critical[h] if outage[h] else F(0)) if diesel['strategy']=='EMERGENCY_BACKUP' else max(F(0),base[h]-diesel['peakLimit'])
            row=diesel_hour_step(diesel['step'],q,previous)
            previous=row['onlineUnits'];diesel_rows.append(row)
            generation=row['generationKwh'];served_diesel=min(base[h],generation)
            dumped=generation-served_diesel
            imported=min(imports[h],base[h]-served_diesel)
            served_base=served_diesel+imported
            ledger.add(h,'DIESEL','BASE_LOAD',served_diesel)
            ledger.add(h,'DIESEL','CURTAILMENT',dumped)
            ledger.add(h,'GRID','BASE_LOAD',imported)
            ledger.assert_hour(h,{'DIESEL':generation,'GRID':imported},imports[h],exports[h])
            values=(base[h],served_base,base[h]-served_base,F(0),F(0),F(0),imported,F(0),F(0),F(0),generation,dumped)
            for key,value in zip(HOUR_KEYS,values):hourly[key].append(value)
            continue
        if charging is not None and len(models)==1:
            # The existing single-source bus, with absent-source zero work
            # removed. Demand planning and both full validators stay shared.
            served_base=min(imports[h],base[h])
            served_charging=min(imports[h]-served_base,charging_bus[h])
            imported=served_base+served_charging
            ledger.add(h,'GRID','BASE_LOAD',served_base)
            ledger.add(h,'GRID','CHARGING',served_charging)
            delivered=min(planned_delivered[h],max(F(0),served_charging-auxiliary)*charging_efficiency) if charging_efficiency is not None else F(0)
            ledger.assert_hour(h,{'GRID':imported},imports[h],exports[h])
            values=(base[h],served_base,base[h]-served_base,requested[h],delivered,requested[h]-delivered,imported,F(0),F(0),F(0),F(0),F(0))
            for key,value in zip(HOUR_KEYS,values):hourly[key].append(value)
            continue
        pool={'WIND':onsite_wind[h],'PV':onsite_pv[h]};needs=[critical[h],base[h]-critical[h],charging_bus[h]]
        sinks=('BASE_LOAD','BASE_LOAD','CHARGING');served=[F(0)]*3
        def provide(source,amount):
            left=amount
            for index,sink in enumerate(sinks):
                q=min(left,needs[index]);ledger.add(h,source,sink,q);needs[index]-=q;served[index]+=q;left-=q
            return left
        for index,sink in enumerate(sinks):
            used=_prepared_renewables(pool,needs[index],policy)
            for source,q in used.items():ledger.add(h,source,sink,q)
            q=sum(used.values(),F(0));needs[index]-=q;served[index]+=q
        storage_discharge=storage_charge=storage_grid=F(0);storage_extra=F(0)
        if storage_result:
            row=storage_result['hours'][h];storage_discharge=row['loadDischargeKwh'];storage_charge=row['chargeKwh'];storage_grid=row['gridChargeKwh']
            initial_q=initial_delivery.get(h,F(0))
            initial_extra=provide('INITIAL_STORAGE',initial_q)
            storage_extra=provide('STORAGE',storage_discharge-initial_q)
            if initial_extra:
                # Preserve its explicit source when independent storage sells
                # a declared initial inventory; it is never repeated next year.
                ledger.add(h,'INITIAL_STORAGE','GRID',initial_extra)
            for source,q in row['chargeBySource'].items():
                if source!='GRID':
                    if q>pool[source]:raise ValueError('COUPLED_STORAGE_BOUNDARY_INVALID')
                    pool[source]-=q;ledger.add(h,source,'STORAGE',q)
        generation=dumped=F(0)
        if diesel:
            if __package__ == 'yhc_coupled_formal':
                from yhc_diesel_formal.core import diesel_hour_step
            else:
                from ..yhc_diesel_formal.core import diesel_hour_step
            q=needs[0] if diesel['strategy']=='EMERGENCY_BACKUP' and outage[h] else max(F(0),sum(needs,F(0))-diesel['peakLimit']) if diesel['strategy']=='PEAK_SHAVING' else F(0)
            row=diesel_hour_step(diesel['step'],q,previous);previous=row['onlineUnits'];diesel_rows.append(row)
            generation=row['generationKwh'];dumped=provide('DIESEL',generation)
            ledger.add(h,'DIESEL','CURTAILMENT',dumped)
        grid=imports[h]
        for index,sink in enumerate(sinks):
            q=min(grid,needs[index]);ledger.add(h,'GRID',sink,q);needs[index]-=q;served[index]+=q;grid-=q
        if storage_grid>grid:raise ValueError('COUPLED_SHARED_GRID_LIMIT_INVALID')
        ledger.add(h,'GRID','STORAGE',storage_grid);grid-=storage_grid
        imported=imports[h]-grid
        full_wind=wind[h]-onsite_wind[h];full_pv=pv[h]-onsite_pv[h]
        if imported and exports[h] and full_wind+full_pv:
            raise ValueError('COUPLED_FULL_EXPORT_METER_CONFLICT')
        pool['WIND']+=full_wind;pool['PV']+=full_pv
        # Export only on the non-importing side of this one meter. Unused
        # generation is exposed as curtailment, never a second sale at a meter.
        export_space=F(0) if imported else max(F(0),exports[h]-ledger.hour(h,sink='GRID'))
        q=min(storage_extra,export_space);ledger.add(h,'STORAGE','GRID',q);export_space-=q
        if storage_extra!=q:raise ValueError('COUPLED_STORAGE_EXPORT_BOUNDARY_INVALID')
        export_pool={source:(F(0) if models.get(source,{}).get('consumptionMode')=='ONSITE_CURTAIL' else q) for source,q in pool.items()}
        sell=_prepared_renewables(export_pool,export_space,policy)
        for source,q in sell.items():pool[source]-=q
        for source,q in sell.items():ledger.add(h,source,'GRID',q)
        for source,q in pool.items():ledger.add(h,source,'CURTAILMENT',q);dumped+=q
        delivered=F(0)
        if charging_efficiency is not None:delivered=min(planned_delivered[h],max(F(0),served[2]-auxiliary)*charging_efficiency)
        unmet=requested[h]-delivered
        available={'WIND':wind[h],'PV':pv[h],'GRID':imported,'DIESEL':generation,'STORAGE':storage_discharge-initial_delivery.get(h,F(0)),'INITIAL_STORAGE':initial_delivery.get(h,F(0))}
        ledger.assert_hour(h,available,imports[h],exports[h])
        values=(base[h],served[0]+served[1],needs[0]+needs[1],requested[h],delivered,unmet,imported,ledger.hour(h,sink='GRID'),storage_charge,storage_discharge,generation,dumped)
        for key,value in zip(HOUR_KEYS,values):hourly[key].append(value)
    if diesel:diesel['dispatch']=diesel_rows
    return dict(prepared=p,hourly=hourly,sourceLedger=ledger,models=models,missingIndexes=p['missingIndexes'],valuation=raw['valuation'])


def exact(value):return dict(numerator=str(value.numerator),denominator=str(value.denominator))


def calculate_coupled(raw,*,_capabilities=None,_cancelled=None,_storage_execute=None,_bus_execute=None,_prepared_generation=None,_storage_qualify=None,_bus_bounds=None):
    """The one public coupled operation; all years share this actual first run."""
    from .lifecycle import project_lifetime
    from .contract import validate_result
    first=coordinate_first_year(raw,_capabilities=_capabilities,_cancelled=_cancelled,_storage_execute=_storage_execute,_bus_execute=_bus_execute,_prepared_generation=_prepared_generation,_storage_qualify=_storage_qualify,_bus_bounds=_bus_bounds);p=first['prepared'];n=p['parameters']['operatingYears'];ledger=first['sourceLedger']
    texts={}
    def display(q):
        key=(q.numerator,q.denominator);old=texts.get(key)
        if old is not None:return old
        value=text(q,4)
        if len(texts)<32768:texts[key]=value
        return value
    statistical=raw['contractVersion'] in ('1.2.0','1.3.0','1.4.0','1.5.0')
    if statistical:
        from .lifecycle import first_year_statistics,project_statistical_lifetime,statistical_band_public,statistical_basis_public
        from .contract import STATISTICAL_METHOD,ANNUAL_STATISTICAL_METHOD
        projected=project_statistical_lifetime(first_year_statistics(first,p['statisticalBasis']['classification'],billing_classification=p['statisticalBasis'].get('billingClassification'),separate_billing='billingClassification' in p['statisticalBasis']),n)
    else:projected=project_lifetime(first,n,compact=True)
    out_years=[]
    def flow_rows(flows,values):
        return [dict(source=s,sink=t,energyKwhExact=exact(q),purchaseValueCnyExact=exact(values[(s,t)]) if values[(s,t)] is not None else None) for (s,t),q in sorted(flows.items())]
    storage_keys='startSoh endSoh energyFactor cycles cumulativeCycles initialInventoryDischargeKwh'.split()
    for year in projected['years']:
        months=[]
        for month in year['months']:
            totals={key:exact(value) for key,value in (month['totals'] if statistical else month).items() if type(value) is F}
            months.append(dict(month=month['month'],totals=totals,generationKwh={s:exact(q) for s,q in month['generationKwh'].items()},flows=flow_rows(month['flows'],month['purchaseValuesCny']),**(dict(bands=[statistical_band_public(b) for b in month['bands']],**(dict(billingDeliveredKwhByBand={key:exact(q) for key,q in month['billingDeliveredKwhByBand'].items()}) if 'billingDeliveredKwhByBand' in month else {})) if statistical else {})))
        s=year['storage'];storage=(dict(**{key+'Exact':exact(s[key]) for key in storage_keys},replacedAtStart=s['replacedAtStart'],replacementNextYear=s['replacementNextYear'],**({} if statistical else dict(sourceLimited=s['sourceLimited']))) if s else None)
        out_years.append(dict(year=year['year'],months=months,storage=storage,**(dict(basis=year['basis']) if statistical else {})))
    model_rows=[];zero=[F(0)]*HOURS
    for row in p['models']:
        code=row['modelCode'];cap=first['models'][code];body=row['input']
        if code in ('WIND','PV'):capacity=F(body['capacityKw'] if code=='WIND' else body['installedCapacityKw'])
        elif code=='STORAGE':capacity=cap['installedDischargeKw']
        elif code=='DIESEL':capacity=cap['step']['unit']*cap['step']['count']
        else:capacity=cap['prepared']['effective']
        output=(cap['availableKwh'] if code in ('WIND','PV') else first['hourly']['storageDischargeKwh' if code=='STORAGE' else 'dieselGenerationKwh' if code=='DIESEL' else 'chargingDeliveredKwh'])
        incoming=(first['hourly']['storageChargeKwh'] if code=='STORAGE' else [ledger.hour(i,sink='CHARGING') for i in range(HOURS)] if code=='CHARGING' else zero)
        sources=(code,'INITIAL_STORAGE') if code=='STORAGE' else (code,)
        supplied=[sum((ledger.hour(i,source=s,sink=t) for s in sources for t in ('BASE_LOAD','CHARGING')),F(0)) for i in range(HOURS)]
        annual=[]
        for year in projected['years']:
            totals={k:F(0) for k in ('outputKwh','inputKwh','toSiteLoadKwh')}
            for month in year['months']:
                flows=month['flows'];totals['toSiteLoadKwh']+=sum((q for (s,t),q in flows.items() if s in sources and t in ('BASE_LOAD','CHARGING')),F(0))
                totals['outputKwh']+=(month['generationKwh'][code] if code in ('WIND','PV','DIESEL') else (month['totals'] if statistical else month).get('storageDischargeKwh',F(0)) if code=='STORAGE' else (month['totals'] if statistical else month).get('chargingDeliveredKwh',F(0)))
                totals['inputKwh']+=sum((q for (s,t),q in flows.items() if t==('STORAGE' if code=='STORAGE' else 'CHARGING')),F(0)) if code in ('STORAGE','CHARGING') else F(0)
            annual.append(dict(year=year['year'],**{k:display(q) for k,q in totals.items()}))
        model_rows.append(dict(modelCode=code,physical=dict(capacityKw=display(capacity),capacityKwh=display(cap['capacity']) if code=='STORAGE' else None,missingIndexes=list(cap.get('missingIndexes',()))),
            actual=dict(outputKwh=[display(q) for q in output],inputKwh=[display(q) for q in incoming],toSiteLoadKwh=[display(q) for q in supplied]),annualSummary=annual))
    warnings=[]
    if p['missingIndexes']:warnings.append('BASE_LOAD_DATA_INCOMPLETE')
    if any(m['physical']['missingIndexes'] for m in model_rows):warnings.append('WEATHER_DATA_INCOMPLETE')
    if any(first['hourly']['unservedBaseKwh']):warnings.append('UNSERVED_BASE_LOAD')
    if any(first['hourly']['chargingUnmetKwh']):warnings.append('UNSERVED_CHARGING_DEMAND')
    if not statistical and any(y['storage'] and y['storage']['sourceLimited'] for y in out_years):warnings.append('STORAGE_ANNUAL_SOURCE_LIMITED')
    if any(f['purchaseValueCnyExact'] is None for y in out_years for m in y['months'] for f in m['flows']):warnings.append('VALUATION_PRICE_INCOMPLETE')
    result=dict(contractVersion=raw['contractVersion'] if statistical else '1.0.0',methodVersion=STATISTICAL_METHOD if statistical else METHOD,requestId=raw['requestId'],context=p['context'],runId=raw['requestId'],inputSha256=p['inputSha256'],
        period=raw['period'],timestamps=p['axis'],hourly={k:[display(q) for q in v] for k,v in first['hourly'].items()},sourceFlows=ledger.export(),
        models=model_rows,projection=dict(operatingYears=n,years=out_years),missingIndexes=p['missingIndexes'],warnings=warnings)
    if statistical:
        result['numericPolicy']=dict(raw['numericPolicy']);result['numericRemainders']=[]
        result['projection'].update(methodVersion=ANNUAL_STATISTICAL_METHOD,firstYearStatistics=statistical_basis_public(projected['firstYearStatistics']))
    if _cancelled is not None and _cancelled():raise ValueError('FORMAL_CANCELLED')
    return validate_result(result,raw,prepared=p)
