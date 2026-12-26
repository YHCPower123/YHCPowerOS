"""Linear projection from first-year wind, with the existing PV statistics."""
from fractions import Fraction as F
if __package__=='yhc_wind_formal':
    from yhc_pv_formal.core import summarize_execution12
else:
    from ..yhc_pv_formal.core import summarize_execution12
def project(request,generation,missing,capacity,load,degradation,confidence):
    years=request['lifecycle']['operatingYears']
    factors=tuple(max(F(0),1-(year-1)*degradation) for year in range(1,years+1))
    return summarize_execution12(timestamps=request['timestamps'],generation=generation,
        missing_indexes=missing,classification=request['classification'],
        confidence_classification=request['confidenceClassification'],load=load,
        capacity=capacity,years=years,annual_degradation=degradation,confidence=confidence,
        execution_version='1.5.0',year_factors=factors)

