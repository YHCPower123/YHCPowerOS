"""Continuous six-tier WIND sizing; neighboring integer plans are not adopted."""
from dataclasses import dataclass
from fractions import Fraction as F

# Source and issued closed-namespace layouts share the unchanged pure helper.
if __package__=='yhc_wind':
    from yhc_pv.tiers import _continuous_consumption_capacities
else:
    from ..yhc_pv.tiers import _continuous_consumption_capacities


@dataclass(frozen=True)
class WindCandidate:
    turbine_count: int
    capacity_kw: F
    actual_consumption_ratio: F|None
    meets_target: bool|None
    within_transformer: bool|None


@dataclass(frozen=True)
class WindTier:
    kind: str
    status: str
    consumption_target: F|None
    capacity_kw: F|None
    equivalent_turbine_count: F|None
    actual_consumption_ratio: F|None
    integer_candidates: tuple[WindCandidate,...]


def calculate_wind_tiers(*,load_kwh,single_turbine_kwh,rated_power_kw,transformer_limit_kw):
    valid=lambda v:type(v) is F and v>=0
    if (type(rated_power_kw) is not F or rated_power_kw<=0
            or any(type(a) is not tuple or len(a)!=8760 or any(not valid(v) for v in a)
                   for a in (load_kwh,single_turbine_kwh))
            or transformer_limit_kw is not None and not valid(transformer_limit_kw)
            or any(v>rated_power_kw for v in single_turbine_kwh)):
        raise ValueError('WIND_TIER_INPUT_INVALID')
    zero=F(0)
    q=tuple(v/rated_power_kw for v in single_turbine_kwh)
    total=sum(q,zero)
    targets=tuple(F(p,100) for p in (90,80,70,60,50))
    capacities=_continuous_consumption_capacities(load_kwh,q,total,targets)
    active=tuple((load,unit) for load,unit in zip(load_kwh,q) if unit)
    ratios={}
    def ratio(capacity):
        if not capacity or not total:return None
        if capacity not in ratios:
            ratios[capacity]=sum((min(load,capacity*unit) for load,unit in active),zero)/(capacity*total)
        return ratios[capacity]
    def actual(kind,status,target,capacity):
        if capacity is None:return WindTier(kind,status,target,None,None,None,())
        count=capacity/rated_power_kw
        floor=count.numerator//count.denominator
        ceil=floor+(count.denominator!=1)
        candidates=[]
        for n in dict.fromkeys((floor,ceil)):
            installed=n*rated_power_kw
            consumption=ratio(installed)
            candidates.append(WindCandidate(n,installed,consumption,
                None if target is None else consumption is not None and consumption>=target,
                None if transformer_limit_kw is None else installed<=transformer_limit_kw))
        return WindTier(kind,status,target,capacity,count,ratio(capacity),tuple(candidates))
    rows=[]
    for target,capacity in zip(targets,capacities):
        kind='CONSUMPTION_'+str(int(target*100))
        if not total:rows.append(actual(kind,'GENERATION_RESOURCE_EMPTY',target,None))
        elif capacity is None or capacity==0:rows.append(actual(kind,'TARGET_NOT_REACHABLE',target,None))
        else:rows.append(actual(kind,'SUCCESS',target,capacity))
    rows.append(actual('TRANSFORMER','SUCCESS' if transformer_limit_kw is not None
        else 'TRANSFORMER_LIMIT_MISSING',None,transformer_limit_kw))
    return tuple(rows)
