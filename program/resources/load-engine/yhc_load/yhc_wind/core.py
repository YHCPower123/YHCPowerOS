"""Published-curve interpolation and complete one-turbine hourly generation.

Selection, resource alignment, defaults and identities belong to Workflow.
No curve fitting, extra losses, catalog queries or implicit inputs here.
"""
from bisect import bisect_right
from dataclasses import dataclass
from fractions import Fraction as F
from functools import lru_cache
from math import isfinite


@dataclass(frozen=True)
class WindCurve:
    rated_power_kw: F
    cut_in_m_s: F
    rated_m_s: F
    cut_out_m_s: F
    points: tuple[tuple[F,F],...]

    def __post_init__(self):
        values=(self.rated_power_kw,self.cut_in_m_s,self.rated_m_s,self.cut_out_m_s)
        if (any(type(v) is not F for v in values) or self.rated_power_kw<=0
                or not 0<=self.cut_in_m_s<self.rated_m_s<self.cut_out_m_s
                or type(self.points) is not tuple or not 2<=len(self.points)<=10000):
            raise ValueError('WIND_CURVE_INVALID')
        last=None
        for point in self.points:
            if type(point) is not tuple or len(point)!=2 or any(type(v) is not F for v in point):
                raise ValueError('WIND_CURVE_INVALID')
            speed,power=point
            if (speed<0 or last is not None and speed<=last or not 0<=power<=self.rated_power_kw
                    or speed>=self.cut_out_m_s and power!=0):
                raise ValueError('WIND_CURVE_INVALID')
            last=speed
        valid=tuple(p for p in self.points if p[0]<self.cut_out_m_s)
        if (not valid or valid[0][0]>self.cut_in_m_s
                or (self.rated_m_s,self.rated_power_kw) not in valid
                or valid[-1][1]!=self.rated_power_kw):
            raise ValueError('WIND_CURVE_INVALID')


def _interpolate(curve,valid,speeds,speed):
    if speed<curve.cut_in_m_s or speed>=curve.cut_out_m_s:return F(0)
    index=bisect_right(speeds,speed)-1
    # Cutout's zero is a state boundary, never a downward interpolation ramp.
    if index==len(valid)-1:return valid[-1][1]
    left,right=valid[index],valid[index+1]
    return left[1]+(right[1]-left[1])*(speed-left[0])/(right[0]-left[0])


def power_at_speed(curve,speed):
    if type(curve) is not WindCurve or type(speed) is not F:raise ValueError('WIND_INPUT_INVALID')
    valid=tuple(p for p in curve.points if p[0]<curve.cut_out_m_s)
    return _interpolate(curve,valid,tuple(p[0] for p in valid),speed)


@lru_cache(maxsize=4)
def calculate_single_turbine(*,wind_10m_m_s,curve,hub_height_m,
        regional_coefficient,influence_factor,generation_utilization_ratio):
    if (type(curve) is not WindCurve or type(wind_10m_m_s) is not tuple
            or len(wind_10m_m_s)!=8760 or any(type(v) is not F for v in wind_10m_m_s)
            or type(hub_height_m) is not F or hub_height_m<=0
            or type(regional_coefficient) is not F or regional_coefficient<0
            or type(generation_utilization_ratio) is not F or not 0<generation_utilization_ratio<=1
            or hub_height_m>10 and (type(influence_factor) is not F or influence_factor<=0)
            or hub_height_m<=10 and influence_factor is not None):
        raise ValueError('WIND_INPUT_INVALID')
    multiplier=F(1)
    if hub_height_m>10:
        try:
            value=float(hub_height_m/10)**float(regional_coefficient*influence_factor)
            if not isfinite(value) or value<=0:raise ValueError()
            multiplier=F(str(value))
        except (ValueError,OverflowError,TypeError):
            raise ValueError('WIND_INPUT_INVALID') from None
    valid=tuple(p for p in curve.points if p[0]<curve.cut_out_m_s)
    speeds=tuple(p[0] for p in valid)
    # Observations have few distinct speeds; each distinct one is solved once.
    solved={v:_interpolate(curve,valid,speeds,max(v,F(0))*multiplier)*generation_utilization_ratio
        for v in set(wind_10m_m_s)}
    return tuple(solved[v] for v in wind_10m_m_s)
