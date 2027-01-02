"""One first-year curve evaluation, independent of six-tier capacity search."""
from .contract import prepare,number,display,METHOD
from .lifecycle import project
if __package__=='yhc_wind_formal':
    from yhc_wind.core import WindCurve,calculate_single_turbine
else:
    from ..yhc_wind.core import WindCurve,calculate_single_turbine
def _prepare_formal_wind_generation(request):
    capacity,winds,missing,negative,load,degradation,confidence,digest=prepare(request)
    e=request['equipment'];c=e['curve'];rated=number(e['ratedPowerKw'],positive=True)
    curve=WindCurve(rated,number(c['cutInMS']),number(c['ratedMS']),number(c['cutOutMS']),
        tuple((number(p['windSpeedMS']),number(p['powerKw'])) for p in c['points']))
    one=calculate_single_turbine(wind_10m_m_s=winds,curve=curve,
        hub_height_m=number(e['hubHeightM'],positive=True),regional_coefficient=number(e['regionalCoefficient']),
        influence_factor=None if e['influenceFactor'] is None else number(e['influenceFactor'],positive=True),
        generation_utilization_ratio=number(e['generationUtilizationRatio'],positive=True,ratio=True))
    generation=tuple(value*capacity/rated for value in one)
    return dict(generation=generation,missing=missing,negative=negative,capacity=capacity,
        load=load,degradation=degradation,confidence=confidence,digest=digest)

def calculate_formal_wind(request):
    first=_prepare_formal_wind_generation(request)
    generation,missing,negative,capacity,load,degradation,confidence,digest=(first[k] for k in
        ('generation','missing','negative','capacity','load','degradation','confidence','digest'))
    projection=project(request,generation,missing,capacity,load,degradation,confidence)
    warnings=[]
    if missing:warnings.append('MISSING_WIND_ZEROED')
    if negative:warnings.append('NEGATIVE_WIND_OBSERVATION')
    if any(not m['complete'] for m in projection['monthly']):warnings.append('MONTHLY_CLASSIFICATION_INCOMPLETE')
    if any(m['selfConsumedKwh'] is None for m in projection['monthly']):warnings.append('MISSING_LOAD_FOR_CONSUMPTION')
    if any(not m['confidenceComplete'] for m in projection['monthly']):warnings.append('MONTHLY_CONFIDENCE_INCOMPLETE')
    return dict(contractVersion='1.0.0',methodVersion=METHOD,requestId=request['requestId'],
        context=dict(request['context']),period=dict(request['period']),inputSha256=digest,
        timestamps=list(request['timestamps']),capacityKw=request['capacityKw'],
        hourlyGenerationKwh=[display(v,6) for v in generation],projection=projection,
        settlementBasis=dict(contractVersion='1.0.0',
            generationKwhExact=[dict(numerator=str(v.numerator),denominator=str(v.denominator)) for v in generation],
            loadKwhExact=[None if v is None else dict(numerator=str(v.numerator),denominator=str(v.denominator)) for v in (load if load is not None else [None]*len(generation))],
            yearFactors=[dict(numerator=str(v.numerator),denominator=str(v.denominator)) for v in
                (max(number('0'),1-y*degradation) for y in range(request['lifecycle']['operatingYears']))]),
        missingIndexes=missing,negativeIndexes=negative,warnings=warnings)

