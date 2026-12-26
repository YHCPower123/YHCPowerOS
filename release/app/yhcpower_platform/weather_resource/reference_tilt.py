"""Publication-only reference angle. Never changes weather observations or PV rules."""
from datetime import timedelta
from decimal import Decimal,ROUND_HALF_UP
from math import atan2,cos,sin,pi,degrees,fsum,isfinite
import hashlib
from pathlib import Path

METHOD='SOUTH_CONTINUOUS_ISOTROPIC_REFERENCE_V1'

def reference_tilt(annual,*,coordinates,artifact_sha256):
    result={'status':'MISSING_COORDINATES','tiltDeg':None,'referenceYear':annual.year,
        'methodVersion':METHOD,'azimuthDeg':'180','albedo':'0.2','intervalDeg':['0','90'],
        'sourceArtifactSha256':artifact_sha256,'hourCount':len(annual.hours),'annualPoaKwhPerM2':None}
    if (not isinstance(coordinates,(list,tuple)) or len(coordinates)!=2
            or any(type(v) not in (int,float) or not isfinite(v) for v in coordinates)
            or not -90<=coordinates[0]<=90 or not -180<=coordinates[1]<=180):return result
    if annual.year!=2024:
        return {**result,'status':'REFERENCE_YEAR_UNAVAILABLE'}
    from .time_axis import year_hours
    if annual.hours!=year_hours(2024):
        return {**result,'status':'REFERENCE_AXIS_UNAVAILABLE'}
    vectors=[annual.values[f] for f in ('ghi_w_m2','dni_w_m2','dhi_w_m2')]
    if any(len(v)!=len(annual.hours) or any(x is None or type(x) not in (int,float) or not isfinite(x) for x in v) for v in vectors):
        return {**result,'status':'MISSING_RADIATION'}
    # Installed professional solar module is the sole geometry/POA authority.
    from yhc_load.yhc_pv import solar
    a=[];b=[];constants=[];breaks=[]
    for hour,g,n,d in zip(annual.hours,*vectors):
        pos=solar.solar_position(hour+timedelta(minutes=30),latitude_deg=coordinates[0],longitude_deg=coordinates[1],utc_offset_hours=8)
        constants.append((d+g*.2)/2000);a.append((d-g*.2)/2000)
        if pos.up>0:
            p=pos.east*sin(pi)+pos.north*cos(pi);q=pos.up
            direct_a=n*q/1000;direct_b=n*p/1000;a.append(direct_a);b.append(direct_b)
            if p<0:breaks.append((atan2(q,-p),direct_a,direct_b))
    A,B,C=fsum(a),fsum(b),fsum(constants)
    best_angle,best_value=0.,C+A
    def consider(angle):
        nonlocal best_angle,best_value
        value=C+A*cos(angle)+B*sin(angle)
        tolerance=1e-10*max(1.,abs(value),abs(best_value))
        if value>best_value+tolerance or abs(value-best_value)<=tolerance and angle<best_angle:
            best_angle,best_value=angle,value
    left=0.
    for right,remove_a,remove_b in [*sorted(breaks),(pi/2,0.,0.)]:
        consider(left);consider(right)
        stationary=atan2(B,A)
        for value in (stationary,stationary+pi,stationary+2*pi):
            if left<=value<=right:consider(value)
        A-=remove_a;B-=remove_b;left=right
    rounded=Decimal(str(degrees(best_angle))).quantize(Decimal('.01'),rounding=ROUND_HALF_UP)
    angle=float(rounded)
    # Re-evaluate the exported two-place angle with the unchanged original model.
    total=fsum(solar.transpose_hour(hour,latitude_deg=coordinates[0],longitude_deg=coordinates[1],utc_offset_hours=8,
        tilt_deg=angle,azimuth_deg=180,albedo=.2,ghi=g,dni=n,dhi=d,unit='W/m2').total_kwh_per_m2
        for hour,g,n,d in zip(annual.hours,*vectors))
    return {**result,'status':'AVAILABLE','tiltDeg':format(rounded,'f'),
        'annualPoaKwhPerM2':format(Decimal(str(total)),'f'),'solarMethodVersion':solar.METHOD_VERSION,
        'solarSourceSha256':hashlib.sha256(Path(solar.__file__).read_bytes()).hexdigest(),
        'quality':'WARNING' if any(x<0 for v in vectors for x in v) else 'INFO'}
