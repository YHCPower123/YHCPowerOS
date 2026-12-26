"""Pure formal-PV calculations. No catalog selection or inferred defaults."""
from decimal import Decimal
from fractions import Fraction
from functools import lru_cache
import re

METHOD = 'PV_FORMAL_FIRST_YEAR_V1'


def verify_reference_loss_audit(exact, declared):
    """Check percent-four HALF_UP audit without substituting it for physics.

    One million ratio units are exactly 100 * 10,000 percent units; this
    fixed conversion does not grant arbitrary six-place business precision.
    """
    if (type(exact) is not Fraction or not 0 <= exact < 1 or type(declared) is not str
            or re.fullmatch(r'0(?:\.[0-9]{1,6})?',declared) is None):
        raise ValueError('PV_FORMAL_REFERENCE_LOSS_AUDIT_INVALID')
    scaled=exact*1_000_000
    whole,remainder=divmod(scaled.numerator,scaled.denominator)
    rounded=Fraction(whole+(2*remainder>=scaled.denominator),1_000_000)
    if Fraction(declared)!=rounded:
        raise ValueError('PV_FORMAL_REFERENCE_LOSS_AUDIT_INVALID')
    return exact


def correct_efficiency(*, user_baseline, baseline_dc, baseline_ac, current_dc, current_ac, included_segments):
    """Replace declared reference line losses; never compound a previous result.

    Values are exact fractions assembled by the fixed input boundary. This
    function intentionally does not assume anything about the separate LID
    inclusion decision or apply inverter conversion efficiency a second time.
    """
    if (type(user_baseline) is not Fraction or not 0 < user_baseline <= 1
            or type(included_segments) is not tuple
            or any(type(value) is not str or value not in ('DC', 'AC') for value in included_segments)
            or len(set(included_segments)) != len(included_segments)):
        raise ValueError('PV_FORMAL_EFFICIENCY_INVALID')
    result = user_baseline
    for segment, baseline, current in (('DC', baseline_dc, current_dc), ('AC', baseline_ac, current_ac)):
        if segment not in included_segments:
            continue
        if baseline is None or current is None:
            raise ValueError('PV_FORMAL_LINE_BASELINE_REQUIRED')
        if type(baseline) is not Fraction or type(current) is not Fraction or not 0 <= baseline < 1 or not 0 <= current < 1:
            raise ValueError('PV_FORMAL_LINE_RATIO_INVALID')
        result *= (1-current)/(1-baseline)
    if not 0 < result <= 1:
        raise ValueError('PV_FORMAL_EFFICIENCY_INVALID')
    return result


def summarize_projection(*,timestamps,generation,missing_indexes,classification,capacity,years,annual_degradation,confidence,
                         execution_version='1.1.0',confidence_classification=None,load=None):
    """One first-year basis; exact monthly quantities and scalar lifetime projection.

    Confidence is the user-approved monthly high-band energy share, NOT a
    statistical quantile or a load-window statistic. Missing is never true zero.
    """
    from .contract import display,fail
    if (type(years) is not int or years < 1 or capacity <= 0
            or not 0 <= annual_degradation < 1 or not 0 <= confidence <= 1
            or len(timestamps)!=len(generation)):fail('PROJECTION_INVALID')
    periods=list(dict.fromkeys(stamp[:7] for stamp in timestamps))
    if len(periods)!=12:fail('PROJECTION_INVALID')
    if execution_version in ('1.2.0','1.3.0','1.4.0','1.5.0'):
        return summarize_execution12(timestamps=timestamps,generation=generation,missing_indexes=missing_indexes,
            classification=classification,confidence_classification=confidence_classification,load=load,
            capacity=capacity,years=years,annual_degradation=annual_degradation,confidence=confidence,execution_version=execution_version)
    minutes=classification.get('minuteCounts') if type(classification) is dict else None
    mode=classification.get('mode') if type(classification) is dict else None
    if mode not in ('TOU','SPOT',None) or minutes is not None and len(minutes)!=len(generation):fail('CLASSIFICATION_INVALID')
    missing=set(missing_indexes)
    groups={month:dict(total=Fraction(0),bands=[Fraction(0)]*5,complete=True) for month in periods}
    for index,(stamp,energy) in enumerate(zip(timestamps,generation)):
        if not isinstance(energy,Fraction) or energy<0:fail('PROJECTION_INVALID')
        row=groups[stamp[:7]];row['total']+=energy
        shares=minutes[index] if minutes is not None else [0]*5
        if (type(shares) not in (list,tuple) or len(shares)!=5
                or any(type(value) is not int or not 0<=value<=60 for value in shares)
                or sum(shares)>60):fail('CLASSIFICATION_INVALID')
        if sum(shares)!=60 or index in missing:row['complete']=False
        for band,count in enumerate(shares):row['bands'][band]+=energy*Fraction(count,60)
    monthly=[];ratios=[]
    for period,row in groups.items():
        ratio=(Fraction(0) if row['total']==0 else sum(row['bands'][:2])/row['total']*confidence) if row['complete'] else None
        ratios.append(ratio)
        monthly.append(dict(period=period,generationKwh=display(row['total'],2),
            bandGenerationKwh=[display(v,2) for v in row['bands']] if row['complete'] else [None]*5,
            confidencePercent=display(ratio*100,4) if ratio is not None else None,complete=row['complete']))
    annual_confidence=sum(ratios,Fraction(0))/12 if all(value is not None for value in ratios) else None
    total=sum(generation,Fraction(0));operating=Fraction(0);outputs=[];factor=Fraction(1)
    for year in range(1,years+1):
        amount=total*factor;operating+=amount
        months=[dict(period=month,generationKwh=display(row['total']*factor,2),
            bandGenerationKwh=[display(value*factor,2) for value in row['bands']] if row['complete'] else [None]*5) for month,row in groups.items()]
        outputs.append(dict(year=year,generationKwh=display(amount,2),monthly=months,
            monthlyRoundingDifferenceKwh=display(Fraction(display(amount,2))-sum((Fraction(row['generationKwh']) for row in months),Fraction(0)),2)))
        factor*=1-annual_degradation
    return dict(classificationMode=mode,operatingYears=years,monthly=monthly,years=outputs,
        operatingGenerationKwh=display(operating,2),averageAnnualGenerationKwh=display(operating/years,2),
        averageAnnualGenerationHours=display(operating/years/capacity,4),
        annualConfidencePercent=display(annual_confidence*100,4) if annual_confidence is not None else None,
        peakCapacityKw=display(capacity*annual_confidence,4) if annual_confidence is not None else None)


def summarize_execution12(*,timestamps,generation,missing_indexes,classification,confidence_classification,load,
                          capacity,years,annual_degradation,confidence,execution_version='1.2.0',year_factors=None):
    """Unrounded first-year physics; independent band5 confidence and hourly min.

    The transport validates provenance. This pure aggregation never fetches a
    price or writes a calculated zero back as an original observation. Radiation
    gaps are already zeroed by the hourly producer and retain their quality
    indexes; they do not invalidate a whole month's derived statistics. Missing
    load and price classifications remain independently unavailable.
    """
    from .contract import display,fail
    execution13=execution_version in ('1.3.0','1.4.0','1.5.0')
    if load is None:load=[None]*len(generation)
    if len(load)!=len(generation):fail('LOAD_INVALID')
    if any(v is not None and (type(v) is not Fraction or v<0) for v in load):fail('LOAD_INVALID')
    mode=classification.get('mode') if type(classification) is dict else None
    display_minutes=classification.get('minuteCounts') if type(classification) is dict else None
    spot_minutes=confidence_classification.get('minuteCounts') if type(confidence_classification) is dict else None
    if mode not in ('TOU','SPOT',None) or confidence_classification is not None and confidence_classification.get('mode')!='SPOT':fail('CLASSIFICATION_INVALID')
    for minutes in (display_minutes,spot_minutes):
        if minutes is not None and len(minutes)!=len(generation):fail('CLASSIFICATION_INVALID')
    groups={};spot_weights=[]
    for index,(stamp,energy) in enumerate(zip(timestamps,generation)):
        if type(energy) is not Fraction or energy<0:fail('PROJECTION_INVALID')
        row=groups.setdefault(stamp[:7],dict(total=Fraction(0),bands=[Fraction(0)]*5,band5=Fraction(0),
            complete=True,confidenceComplete=True,loadComplete=True,indexes=[]))
        row['total']+=energy;row['indexes'].append(index)
        if load[index] is None:row['loadComplete']=False
        for minutes,key in ((display_minutes,'complete'),(spot_minutes,'confidenceComplete')):
            shares=minutes[index] if minutes is not None else [0]*5
            if (type(shares) not in (list,tuple) or len(shares)!=5
                    or any(type(v) is not int or not 0<=v<=60 for v in shares) or sum(shares)>60):fail('CLASSIFICATION_INVALID')
            if sum(shares)!=60:row[key]=False
            if key=='complete':
                for band,count in enumerate(shares):row['bands'][band]+=energy*Fraction(count,60)
            else:
                weight=Fraction(shares[0],60);spot_weights.append(weight)
                row['band5']+=energy*weight
    ratios=[(Fraction(0) if row['total']==0 else row['band5']/row['total']*confidence)
        if row['confidenceComplete'] else None for row in groups.values()]
    annual_confidence=sum(ratios,Fraction(0))/12 if all(v is not None for v in ratios) else None
    annual_confidence_display=display(annual_confidence*100,4) if annual_confidence is not None else None
    # Exact, request-local sums only. With non-negative degradation the factor
    # decreases from 1 to final_factor: these two groups cannot cross the load.
    if year_factors is not None:
        if (len(year_factors)!=years or year_factors[0]!=1
                or any(not 0<=v<=1 for v in year_factors)
                or any(a<b for a,b in zip(year_factors,year_factors[1:]))):fail('PROJECTION_INVALID')
    final_factor=year_factors[-1] if year_factors is not None else (1-annual_degradation)**(years-1)
    for row in groups.values():
        row.update(generationLimited=Fraction(0),loadLimited=Fraction(0),
            generationLimitedHigh=Fraction(0),loadLimitedHigh=Fraction(0),
            crossingIndexes=[],consumptionComplete=True)
        for index in row['indexes']:
            energy=generation[index];demand=load[index]
            if energy==0:continue
            if demand is None:
                row['consumptionComplete']=False
                break
            if demand>=energy:
                row['generationLimited']+=energy
                row['generationLimitedHigh']+=energy*spot_weights[index]
            elif demand<=energy*final_factor:
                row['loadLimited']+=demand
                row['loadLimitedHigh']+=demand*spot_weights[index]
            else:row['crossingIndexes'].append(index)
    def consumption_and_confidence(row,factor):
        # Only crossing hours need a yearly min; summation is distributive for
        # exact Fractions and no hourly rounding is introduced.
        if not row['consumptionComplete']:return None,None
        confidence_complete=execution13 and row['confidenceComplete'] and row['loadComplete']
        amount=row['generationLimited']*factor+row['loadLimited']
        high=row['generationLimitedHigh']*factor+row['loadLimitedHigh'] if confidence_complete else Fraction(0)
        for index in row['crossingIndexes']:
            energy=generation[index]*factor;demand=load[index]
            consumed=min(energy,demand);amount+=consumed
            if confidence_complete and spot_weights[index]:
                high+=consumed*spot_weights[index]
        ratio=(Fraction(0) if row['total']*factor==0 else high/(row['total']*factor)*confidence) if confidence_complete else None
        return amount,ratio
    def consumption_fields(consumed,total):
        return dict(selfConsumedKwh=display(consumed,2) if consumed is not None else None,
            selfConsumptionPercent=display(consumed/total*100,4) if consumed is not None and total>0 else None)
    def annual(ratios):
        return display(sum(ratios,Fraction(0))/12*100,4) if all(v is not None for v in ratios) else None
    monthly=[];first_year_consumption={}
    for (period,row),ratio in zip(groups.items(),ratios):
        consumed,consumption_ratio=consumption_and_confidence(row,Fraction(1))
        first_year_consumption[period]=(consumed,consumption_ratio)
        if execution13:ratio=consumption_ratio
        monthly.append(dict(period=period,generationKwh=display(row['total'],2),
            bandGenerationKwh=[display(v,2) for v in row['bands']] if row['complete'] else [None]*5,
            confidencePercent=display(ratio*100,4) if ratio is not None else None,
            complete=row['complete'],confidenceComplete=ratio is not None if execution13 else row['confidenceComplete'],**consumption_fields(consumed,row['total'])))
    total=sum(generation,Fraction(0));operating=Fraction(0);outputs=[];factor=Fraction(1)
    for year in range(1,years+1):
        if year_factors is not None:factor=year_factors[year-1]
        amount=total*factor;operating+=amount;months=[];consumptions=[];year_ratios=[]
        for period,row in groups.items():
            consumed,consumption_ratio=first_year_consumption[period] if year==1 else consumption_and_confidence(row,factor)
            consumptions.append(consumed)
            fields={};shown_period=period
            if execution13:
                ratio=consumption_ratio;year_ratios.append(ratio)
                fields=dict(confidencePercent=display(ratio*100,4) if ratio is not None else None,confidenceComplete=ratio is not None)
                shown_period=f'{int(period[:4])+year-1:04}{period[4:]}'
            months.append(dict(period=shown_period,generationKwh=display(row['total']*factor,2),
                bandGenerationKwh=[display(v*factor,2) for v in row['bands']] if row['complete'] else [None]*5,
                **consumption_fields(consumed,row['total']*factor),**fields))
        consumed_total=sum(consumptions,Fraction(0)) if all(v is not None for v in consumptions) else None
        outputs.append(dict(year=year,generationKwh=display(amount,2),monthly=months,
            monthlyRoundingDifferenceKwh=display(Fraction(display(amount,2))-sum((Fraction(row['generationKwh']) for row in months),Fraction(0)),2),
            annualConfidencePercent=annual(year_ratios) if execution13 else annual_confidence_display,**consumption_fields(consumed_total,amount)))
        factor*=1-annual_degradation
    return dict(classificationMode=mode,operatingYears=years,monthly=monthly,years=outputs,
        operatingGenerationKwh=display(operating,2),averageAnnualGenerationKwh=display(operating/years,2),
        averageAnnualGenerationHours=display(operating/years/capacity,4),firstYearGenerationHours=display(total/capacity,4),annualConfidencePercent=outputs[0]['annualConfidencePercent'] if execution13 else annual_confidence_display,
        peakCapacityKw=display(capacity*annual_confidence,4) if annual_confidence is not None else None)


@lru_cache(maxsize=8)
def _corrected_radiation(values,factor):
    """One radiation year times its adopted correction; panel edits read the same year again."""
    return tuple(None if v is None else float(Fraction(str(v))*factor) for v in values)


def _prepare_formal_pv_generation(request,prepared):
    """Single reference-line correction, then 8760 POA/efficiency/clipping.

    Reuses only the established pure solar geometry. No old hourly I²R,
    inverter conversion multiplier or separate first-year LID deduction.
    """
    # Existing source/distribution namespace mapping, as in the WIND closure;
    # exact same professional bytes, not a fallback algorithm or extra solver.
    if __package__=='yhc_pv_formal':
        from yhc_cable.core import calculate_cable_loss
        from yhc_pv.solar import calculate_poa_series
    else:
        from ..yhc_cable.core import calculate_cable_loss
        from ..yhc_pv.solar import calculate_poa_series
    from .contract import prepare,decimal,display,fail
    p,timestamps,capacity,clipping=prepared
    overrides=request['overrides'];line_results={};ratios={}
    for segment,prefix,length in (('DC','baselineDc','dcLengthM'),('AC','baselineAc','acLengthM')):
        if segment not in p['includedCableSegments']:continue
        profile=request['cableProfiles'][segment]
        if (type(profile) is not dict or profile.get('releaseId')!=p[prefix+'ProfileReleaseId']
                or profile.get('countryCode')!=request['context']['countryCode']):fail('LINE_BASELINE_REQUIRED')
        baseline=calculate_cable_loss(dict(contractVersion='1.0.0',profile=profile,overrides={}))
        if (baseline['parameters']['currentKind']!=segment
                or any(t not in profile['configuration']['projectTypes'] for t in request['defaults']['configuration']['projectTypes'])):fail('LINE_BASELINE_REQUIRED')
        current=calculate_cable_loss(dict(contractVersion='1.0.0',profile=profile,overrides={'oneWayLengthM':overrides[length]} if length in overrides else {}))
        exact=[]
        for result in (baseline,current):
            value=result['lossRatioExact']
            if value is None:fail('LINE_RATIO_INVALID')
            exact.append(Fraction(int(value['numerator']),int(value['denominator'])))
        verify_reference_loss_audit(exact[0],p[prefix+'LossRatio'])
        ratios[segment]=exact;line_results[segment]=dict(baseline=baseline,current=current)
    baseline=decimal(overrides.get('baselineEfficiencyRatio',p['baselineEfficiencyRatio']),positive=True,ratio=True)
    execution12=request['contractVersion'] in ('1.2.0','1.3.0','1.4.0','1.5.0')
    lifetime=request['contractVersion'] in ('1.1.0','1.2.0','1.3.0','1.4.0','1.5.0');projection=request['projection'] if lifetime else None
    adjusted=baseline
    if lifetime:
        reference_lid=decimal(p['firstYearLidRatio'],ratio=True)
        current_lid=decimal(projection['firstYearLidRatio'] if projection['firstYearLidRatio'] is not None else p['firstYearLidRatio'],ratio=True)
        adjusted*= (1-current_lid)/(1-reference_lid)
    efficiency=correct_efficiency(user_baseline=adjusted,baseline_dc=ratios.get('DC',[None,None])[0],baseline_ac=ratios.get('AC',[None,None])[0],
        current_dc=ratios.get('DC',[None,None])[1],current_ac=ratios.get('AC',[None,None])[1],included_segments=tuple(p['includedCableSegments']))
    tilt=decimal(overrides.get('tiltDeg',p['tiltDeg']));south=decimal(overrides.get('azimuthDeg',p['azimuthDeg']),signed=True)
    if tilt>180 or abs(south)>180:fail('PARAMETER_INVALID')
    albedo=decimal(overrides.get('groundAlbedoRatio',p['groundAlbedoRatio']),ratio=True)
    r=request['radiation']
    correction=None
    if request['contractVersion']=='1.5.0':
        from .contract import irradiance_correction
        correction=irradiance_correction(r)
        factor=decimal(correction['ratio'],positive=True) if correction['ratio'] is not None else Fraction(1)
        # Copy only the derived input; keep raw arrays, None and source identity intact.
        # Exact identity bypass also preserves the previous floating path at 100%.
        if factor!=1:
            r={**r,**{field:list(_corrected_radiation(tuple(r[field]),factor)) for field in ('ghi','dni','dhi')}}
    solar=calculate_poa_series(timestamps=timestamps,ghi=tuple(r['ghi']),dni=tuple(r['dni']),dhi=tuple(r['dhi']),
        latitude_deg=r['latitudeDeg'],longitude_deg=r['longitudeDeg'],utc_offset_hours=r['utcOffsetHours'],tilt_deg=float(tilt),
        azimuth_deg=float((south+180)%360),albedo=float(albedo),unit=r['unit'])
    missing=[];negative=[];generation=[];reference=decimal(p['referenceIrradianceKwPerM2'],positive=True)
    yield_per_irradiance=capacity/reference*efficiency
    for i,hour in enumerate(solar.hours):
        if hour.has_negative_observation:negative.append(i)
        if hour.missing:missing.append(i);power=Fraction(0)
        else:
            # Decimal reads the same shortest spelling exactly, without a regular expression per hour.
            irradiance=Fraction(Decimal(str(hour.total_kwh_per_m2)))
            if irradiance<0:fail('GENERATION_INPUT_INVALID')
            power=irradiance*yield_per_irradiance
            if not execution12:power=min(power,clipping)
        generation.append(power)
    return dict(p=p,timestamps=timestamps,capacity=capacity,clipping=clipping,baseline=baseline,efficiency=efficiency,execution12=execution12,lifetime=lifetime,projection=projection,solar=solar,missing=missing,negative=negative,generation=generation,line_results=line_results,south=south,tilt=tilt,albedo=albedo,r=r,correction=correction)


def calculate_formal_pv(request):
    """Original complete professional output, from the same exact producer."""
    if __package__=='yhc_pv_formal':
        from yhc_pv.solar import calculate_poa_series
    else:
        from ..yhc_pv.solar import calculate_poa_series
    from .contract import prepare,decimal,display,fail
    state=_prepare_formal_pv_generation(request,prepare(request))
    p,timestamps,capacity,clipping,baseline,efficiency,execution12,lifetime,projection,solar,missing,negative,generation,line_results,south,tilt,albedo,r,correction=(state[k] for k in ('p', 'timestamps', 'capacity', 'clipping', 'baseline', 'efficiency', 'execution12', 'lifetime', 'projection', 'solar', 'missing', 'negative', 'generation', 'line_results', 'south', 'tilt', 'albedo', 'r', 'correction'))
    total=sum(generation,Fraction(0));shown=[display(v,2) for v in generation]
    annual=display(total,2)
    default=request['defaults']
    missing_load=[i for i,v in enumerate(request['loadKwh']) if v is None]
    issues=[dict(level='WARNING',code=code,count=len(indexes)) for code,indexes in (
        ('MISSING_RADIATION_ZEROED',missing),('MISSING_LOAD_FOR_CONSUMPTION' if execution12 else 'MISSING_LOAD_ZEROED',missing_load),('NEGATIVE_RADIATION_OBSERVATION',negative)) if indexes]
    result=dict(contractVersion=request['contractVersion'],methodVersion=METHOD,solarMethodVersion=solar.method_version,
        requestId=request['requestId'],context=dict(request['context']),period=dict(request['period']),timestamps=list(request['timestamps']),
        generationKwh=shown,annualGenerationKwh=annual,
        roundingDifferenceKwh=display(Fraction(annual)-sum((Fraction(v) for v in shown),Fraction(0)),2),
        baselineEfficiencyPercent=display(baseline*100,4),correctedEfficiencyPercent=display(efficiency*100,4),
        defaultReference={k:default[k] for k in ('objectId','releaseId','version','countryCode','presetKey','contentSha256')},
        productReferences={k:dict(v) for k,v in request['equipment'].items()},cableResults=line_results,
        quality=dict(missingRadiationIndexes=missing,missingLoadIndexes=missing_load,negativeRadiationIndexes=negative,issues=issues))
    if lifetime:
        result['projection']=summarize_projection(timestamps=request['timestamps'],generation=generation,missing_indexes=missing,
            classification=projection['classification'],capacity=capacity,years=projection['operatingYears'],
            annual_degradation=decimal(projection['annualDegradationRatio'] if projection['annualDegradationRatio'] is not None else p['annualDegradationRatio'],ratio=True),
            confidence=decimal(projection['confidenceRatio'] if projection['confidenceRatio'] is not None else p['confidenceRatio'],ratio=True),
            **(dict(execution_version=request['contractVersion'],confidence_classification=projection['confidenceClassification'],
                load=[decimal(v) if v is not None else None for v in request['loadKwh']]) if execution12 else {}))
        incomplete=sum(not row['complete'] for row in result['projection']['monthly'])
        if incomplete:issues.append(dict(level='WARNING',code='MONTHLY_CLASSIFICATION_INCOMPLETE',count=incomplete))
    if execution12:
        incomplete=sum(not row['confidenceComplete'] for row in result['projection']['monthly'])
        if incomplete:issues.append(dict(level='WARNING',code='MONTHLY_CONFIDENCE_INCOMPLETE',count=incomplete))
        geometry=projection['geometryReference'];north=(south+180)%360;ratio=None
        if geometry is not None and not missing:
            actual_total=sum((Fraction(str(h.total_kwh_per_m2)) for h in solar.hours),Fraction(0))
            reference_tilt=decimal(geometry['tiltDeg'])
            if reference_tilt==tilt:
                if actual_total>0:ratio=Fraction(1)
            else:
                reference_solar=calculate_poa_series(timestamps=timestamps,ghi=tuple(r['ghi']),dni=tuple(r['dni']),dhi=tuple(r['dhi']),
                    latitude_deg=r['latitudeDeg'],longitude_deg=r['longitudeDeg'],utc_offset_hours=r['utcOffsetHours'],tilt_deg=float(reference_tilt),
                    azimuth_deg=float(north),albedo=float(albedo),unit=r['unit'])
                if not any(h.missing for h in reference_solar.hours):
                    reference_total=sum((Fraction(str(h.total_kwh_per_m2)) for h in reference_solar.hours),Fraction(0))
                    if reference_total>0:ratio=actual_total/reference_total
        result['geometryComparison']=dict(actualTiltDeg=display(tilt,12),referenceTiltDeg=geometry['tiltDeg'] if geometry else None,
            actualAzimuthDeg=display(north,12),actualGroundAlbedoRatio=display(albedo,12),
            referenceYear=geometry['referenceYear'] if geometry else None,referenceAzimuthDeg=geometry['azimuthDeg'] if geometry else None,
            referenceGroundAlbedoRatio=geometry['groundAlbedoRatio'] if geometry else None,
            referenceConditionsMatched=bool(geometry and north==decimal(geometry['azimuthDeg'])%360 and albedo==decimal(geometry['groundAlbedoRatio'],ratio=True)),
            poaRatio=display(ratio,12) if ratio is not None else None,
            equivalentEfficiencyPercent=display(efficiency*ratio*100,4) if ratio is not None else None)
    if correction is not None:
        result['irradianceCorrection']=correction
        if correction['status']=='UNCALIBRATED':issues.append(dict(level='WARNING',code='IRRADIANCE_UNCALIBRATED',count=1))
    def rational(value):
        return None if value is None else dict(numerator=str(value.numerator),denominator=str(value.denominator))
    years=projection['operatingYears'] if lifetime else 1
    decay=decimal(projection['annualDegradationRatio'] if projection['annualDegradationRatio'] is not None else p['annualDegradationRatio'],ratio=True) if lifetime else Fraction(0)
    result['settlementBasis']=dict(contractVersion='1.0.0',
        generationKwhExact=[rational(v) for v in generation],
        loadKwhExact=[rational(decimal(v)) if v is not None else None for v in request['loadKwh']],
        yearFactors=[rational((1-decay)**year) for year in range(years)])
    return result
