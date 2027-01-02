"""NOAA approximate solar geometry and explicit isotropic hourly POA.

Engineering version, not an existing published professional rule or SPA.
NOAA: https://gml.noaa.gov/grad/solcalc/solareqns.PDF
Diffuse: pvlib official irradiance.isotropic/get_ground_diffuse equations.
The catalog's BJT START_0_23 radiation is interval-mean W/m2 (numerically
hourly Wh/m2). Keep its labels/observations unchanged; sample geometry at
the interval midpoint, not a second LST offset or an instantaneous flux.
Signed observations and missing values remain visible to the caller. No
GHI/DNI/DHI conservation adjustment, location/default inference or DB access.
"""
from calendar import isleap
from dataclasses import dataclass
from datetime import datetime, timedelta
from functools import lru_cache
from math import acos, atan2, cos, degrees, isfinite, pi, radians, sin

METHOD_VERSION = 'NOAA_ISOTROPIC_HOURLY_MIDPOINT_V1'


@dataclass(frozen=True)
class SolarPosition:
    zenith_deg: float
    elevation_deg: float
    azimuth_deg: float
    fractional_year_rad: float
    east: float
    north: float
    up: float


@dataclass(frozen=True)
class PoaHour:
    sample_time: datetime
    observations: tuple[float | None, float | None, float | None]
    direct_kwh_per_m2: float | None
    sky_kwh_per_m2: float | None
    ground_kwh_per_m2: float | None
    total_kwh_per_m2: float | None
    missing: bool
    has_negative_observation: bool


@dataclass(frozen=True)
class PoaSeries:
    method_version: str
    timestamps: tuple[datetime,...]
    hours: tuple[PoaHour,...]


def _number(value, low=None, high=None, *, exclusive_high=False):
    if type(value) not in (int,float) or not isfinite(value):
        raise ValueError('PV_SOLAR_EXPLICIT_INPUT_INVALID')
    if (low is not None and value < low) or (high is not None and
            (value >= high if exclusive_high else value > high)):
        raise ValueError('PV_SOLAR_EXPLICIT_INPUT_INVALID')
    return float(value)


def solar_position(local_time, *, latitude_deg, longitude_deg, utc_offset_hours):
    if type(local_time) is not datetime or local_time.tzinfo is not None:
        raise ValueError('PV_SOLAR_LOCAL_TIME_REQUIRED')
    lat=radians(_number(latitude_deg,-90,90))
    lon=_number(longitude_deg,-180,180)
    offset=_number(utc_offset_hours,-12,14)
    hour=local_time.hour+local_time.minute/60+local_time.second/3600+local_time.microsecond/3_600_000_000
    gamma=2*pi/(366 if isleap(local_time.year) else 365)*(local_time.timetuple().tm_yday-1+(hour-12)/24)
    equation=229.18*(.000075+.001868*cos(gamma)-.032077*sin(gamma)-.014615*cos(2*gamma)-.040849*sin(2*gamma))
    decl=.006918-.399912*cos(gamma)+.070257*sin(gamma)-.006758*cos(2*gamma)+.000907*sin(2*gamma)-.002697*cos(3*gamma)+.00148*sin(3*gamma)
    angle=radians((hour*60+equation+4*lon-60*offset)/4-180)
    east=-cos(decl)*sin(angle)
    north=cos(lat)*sin(decl)-sin(lat)*cos(decl)*cos(angle)
    up=sin(lat)*sin(decl)+cos(lat)*cos(decl)*cos(angle)
    # Clip only a cosine's floating point roundoff, never observed radiation.
    zenith=degrees(acos(max(-1.,min(1.,up))))
    azimuth=degrees(atan2(east,north))%360
    return SolarPosition(zenith,90-zenith,azimuth,gamma,east,north,up)


def transpose_hour(hour_start, *, latitude_deg, longitude_deg, utc_offset_hours,
        tilt_deg, azimuth_deg, albedo, ghi, dni, dhi, unit, position=None):
    if type(hour_start) is not datetime or hour_start.tzinfo is not None or hour_start.minute or hour_start.second or hour_start.microsecond:
        raise ValueError('PV_SOLAR_INTEGRAL_LOCAL_HOUR_REQUIRED')
    tilt=radians(_number(tilt_deg,0,180))
    azimuth=radians(_number(azimuth_deg,0,360,exclusive_high=True))
    reflection=_number(albedo,0,1)
    if unit not in ('W/m2','Wh/m2'):
        raise ValueError('PV_SOLAR_HOURLY_RADIATION_UNIT_INVALID')
    observations=(ghi,dni,dhi)
    for value in observations:
        if value is not None:
            _number(value)
    sample=hour_start+timedelta(minutes=30)
    if position is None:position=solar_position(sample,latitude_deg=latitude_deg,
        longitude_deg=longitude_deg,utc_offset_hours=utc_offset_hours)
    negative=any(v is not None and v<0 for v in observations)
    if any(v is None for v in observations):
        return PoaHour(sample,observations,None,None,None,None,True,negative)
    incidence=position.east*sin(tilt)*sin(azimuth)+position.north*sin(tilt)*cos(azimuth)+position.up*cos(tilt)
    direct=dni*max(0.,incidence)/1000 if position.up>0 else 0.
    sky=dhi*(1+cos(tilt))/2000
    ground=ghi*reflection*(1-cos(tilt))/2000
    total=direct+sky+ground
    if not all(isfinite(v) for v in (direct,sky,ground,total)):
        raise ValueError('PV_SOLAR_RESULT_NONFINITE')
    return PoaHour(sample,observations,direct,sky,ground,total,False,negative)


@lru_cache(maxsize=4)
def _sun_year(timestamps,latitude_deg,longitude_deg,utc_offset_hours):
    """The sun's path at one site; a panel angle or efficiency edit does not move it."""
    return tuple(solar_position(hour+timedelta(minutes=30),latitude_deg=latitude_deg,
        longitude_deg=longitude_deg,utc_offset_hours=utc_offset_hours) for hour in timestamps)


@lru_cache(maxsize=4)
def calculate_poa_series(*,timestamps,ghi,dni,dhi,latitude_deg,longitude_deg,
        utc_offset_hours,tilt_deg,azimuth_deg,albedo,unit):
    """Exactly twelve rolling months, with Feb29 omitted, not positional weather.

    Missing/signed radiation remains in the returned per-hour observations and
    flags; this function does not manufacture admissible generation inputs.
    """
    if type(timestamps) is not tuple or len(timestamps)!=8760:
        raise ValueError('PV_SOLAR_TIME_AXIS_INVALID')
    start=timestamps[0]
    if type(start) is not datetime or start.tzinfo is not None or start.day!=1 or start.hour or start.minute or start.second or start.microsecond or start.year>=9999:
        raise ValueError('PV_SOLAR_TIME_AXIS_INVALID')
    end=datetime(start.year+1,start.month,1)
    expected=[];hour=start
    while hour<end:
        if (hour.month,hour.day)!=(2,29):expected.append(hour)
        hour+=timedelta(hours=1)
    if timestamps!=tuple(expected):
        raise ValueError('PV_SOLAR_TIME_AXIS_INVALID')
    if any(type(vector) is not tuple or len(vector)!=8760 for vector in (ghi,dni,dhi)):
        raise ValueError('PV_SOLAR_HOURLY_RADIATION_INVALID')
    hours=tuple(transpose_hour(hour,latitude_deg=latitude_deg,longitude_deg=longitude_deg,
        utc_offset_hours=utc_offset_hours,tilt_deg=tilt_deg,azimuth_deg=azimuth_deg,
        albedo=albedo,ghi=g,dni=n,dhi=d,unit=unit,position=sun) for hour,g,n,d,sun in zip(timestamps,ghi,dni,dhi,
            _sun_year(timestamps,latitude_deg,longitude_deg,utc_offset_hours)))
    return PoaSeries(METHOD_VERSION,timestamps,hours)
