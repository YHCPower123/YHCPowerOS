"""Read-only preparation for missing parent tilts from verified government-seat sources.

This does not publish, write a database, create a GEO identity or alter weather
observations. A maintenance adapter must retain all returned source bytes and
use the normal administrator gate plus optimistic publication revision checks.
"""
from __future__ import annotations
from dataclasses import dataclass
from datetime import timedelta
from hashlib import sha256
import json
import math
import re
from types import SimpleNamespace
from urllib.parse import urlsplit,parse_qs

from .importer import PARAMS
from .models import UNITS
from .reference_tilt import reference_tilt,METHOD
from .time_axis import year_hours,verify_power_response_point
from .irradiance_correction import seal_metadata

SEAT_METHOD='VERIFIED_GOVERNMENT_SEAT_COORDINATES_V1'
SOURCE_KIND='GOVERNMENT_SEAT_POINT'

def canonical(value):
    return json.dumps(value,sort_keys=True,separators=(',',':'),ensure_ascii=False,allow_nan=False).encode()

def fail():
    raise ValueError('Government-seat reference source is missing, changed or incompatible')

def checked_json(body,digest):
    if not isinstance(body,bytes) or len(body)>8*1024*1024 or not isinstance(digest,str) or not re.fullmatch('[a-f0-9]{64}',digest) or sha256(body).hexdigest()!=digest:
        fail()
    def pairs(items):
        result={}
        for key,value in items:
            if key in result:fail()
            result[key]=value
        return result
    return json.loads(body,object_pairs_hook=pairs,parse_constant=lambda _:fail())

@dataclass(frozen=True)
class PreparedGovernmentSeatTilt:
    metadata:dict
    files:dict[str,bytes]
    status:str='PREPARED_NOT_PUBLISHED'

def prepare_government_seat_tilt(*,parent,expected_parent_version,registry_body,expected_registry_sha256,raw_response,receipt):
    # A stale preparer may not overwrite either a new city source or a real zero.
    if parent.get('countryCode')!='CN' or parent.get('level') not in ('CITY','PROVINCE') or parent.get('year')!=2024 or parent.get('resourceVersion')!=expected_parent_version:
        fail()
    if seal_metadata(parent)['resourceVersion']!=expected_parent_version:
        fail()
    old=parent.get('pvReferenceTilt')
    if old is not None and old.get('status') not in ('MISSING_COORDINATES','MISSING_RADIATION','REFERENCE_YEAR_UNAVAILABLE','REFERENCE_AXIS_UNAVAILABLE'):
        fail()
    registry=checked_json(registry_body,expected_registry_sha256)
    if registry.get('schemaVersion')!=1 or registry.get('methodVersion')!=SEAT_METHOD:
        fail()
    bindings=[r for r in registry.get('records',[]) if (r.get('countryCode'),r.get('regionObjectId'),r.get('regionLevel'))==(parent.get('countryCode'),parent.get('regionObjectId'),parent.get('level'))]
    if len(bindings)!=1:
        fail()
    binding=bindings[0];point=binding.get('coordinates')
    if binding.get('methodVersion')!=SEAT_METHOD or binding.get('coordinateSystem')!='WGS84' or binding.get('regionName')!=parent.get('displayName') or not binding.get('recordId') or not binding.get('seatName') or not binding.get('sources'):
        fail()
    if not isinstance(point,list) or len(point)!=2 or any(type(v) not in (int,float) or not math.isfinite(v) for v in point) or not -90<=point[0]<=90 or not -180<=point[1]<=180:
        fail()
    body=checked_json(raw_response,receipt.get('responseSha256'))
    parts=urlsplit(receipt.get('request',''));query=parse_qs(parts.query,strict_parsing=True)
    if set(query)!={'parameters','community','latitude','longitude','start','end','format','time-standard'}:fail()
    if parts.scheme!='https' or parts.netloc!='power.larc.nasa.gov' or parts.path!='/api/temporal/hourly/point' or parts.fragment or any(len(v)!=1 for v in query.values()):
        fail()
    try:
        if (float(query['latitude'][0]),float(query['longitude'][0]))!=tuple(point):fail()
        expected={'community':['RE'],'format':['JSON'],'time-standard':['UTC'],'start':['20231231'],'end':['20241231']}
        if any(query.get(k)!=v for k,v in expected.items()) or len(query['parameters'][0].split(','))!=7 or set(query['parameters'][0].split(','))!=set(PARAMS.values()):fail()
    except (KeyError,TypeError,ValueError):fail()
    verify_power_response_point(body,request_latitude=point[0],request_longitude=point[1])
    header=body.get('header',{})
    if header.get('time_standard')!='UTC' or header.get('start')!='20231231' or header.get('end')!='20241231':
        fail()
    unit_values=('Wh/m^2','Wh/m^2','Wh/m^2','C','m/s','%','kPa')
    if any(body.get('parameters',{}).get(k,{}).get('units')!=u for k,u in zip(PARAMS.values(),unit_values)):
        fail()
    source=body.get('properties',{}).get('parameter',{})
    if set(source)!=set(PARAMS.values()):fail()
    hours=year_hours(2024);values={}
    for field,parameter in PARAMS.items():
        vector=[]
        for hour in hours:
            key=(hour-timedelta(hours=8)).strftime('%Y%m%d%H')
            if key not in source[parameter]:fail()
            value=source[parameter][key]
            if type(value) not in (int,float) or not math.isfinite(value) or value==header.get('fill_value'):fail()
            vector.append(value)
        values[field]=vector
    # An explicit UTC axis supplies the previous-day boundary observations.
    # Hourly Wh/m² / 1h = interval mean W/m²; no interpolation or scaling.
    normalized={'schemaVersion':1,'kind':'GOVERNMENT_SEAT_REFERENCE_INPUT','countryCode':parent['countryCode'],'parentRegionObjectId':parent['regionObjectId'],
        'seatName':binding['seatName'],'coordinates':point,'registryRecord':binding,'registrySha256':expected_registry_sha256,
        'year':2024,'timeStandard':'BJT','hourLabelConvention':'START_0_23','normalizationRule':'NASA_EXPLICIT_UTC_TO_BJT_COMPLETE_WINDOW_V1',
        'rawResponseSha256':receipt['responseSha256'],'request':receipt['request'],'units':dict(UNITS),'values':values}
    normalized_body=canonical(normalized);digest=sha256(normalized_body).hexdigest()
    tilt=reference_tilt(SimpleNamespace(year=2024,hours=hours,values=values),coordinates=point,artifact_sha256=digest)
    if tilt.get('status')!='AVAILABLE' or tilt.get('methodVersion')!=METHOD or tilt.get('referenceYear')!=2024 or tilt.get('sourceArtifactSha256')!=digest:
        fail()
    if not isinstance(tilt.get('tiltDeg'),str) or not re.fullmatch(r'\d+[.]\d{2}',tilt['tiltDeg']) or not 0<=float(tilt['tiltDeg'])<=90:
        fail()
    provenance={'schemaVersion':1,'kind':SOURCE_KIND,'seatName':binding['seatName'],'parentRegionObjectId':parent['regionObjectId'],
        'registryRecordId':binding['recordId'],'registrySha256':expected_registry_sha256,'registryRecordSha256':sha256(canonical(binding)).hexdigest(),
        'coordinates':point,'coordinateSystem':'WGS84','pointScope':binding.get('pointScope'),'inputArtifactSha256':digest,
        'rawResponseSha256':receipt['responseSha256'],'sourceYear':2024,'timeStandard':'BJT','hourCount':len(hours),
        'normalizationRule':normalized['normalizationRule'],'solarSourceSha256':tilt.get('solarSourceSha256')}
    metadata=seal_metadata({**parent,'pvReferenceTilt':tilt,'pvReferenceTiltSource':provenance})
    # City sequence evidence is deliberately untouched; reference source proofs
    # are independent and may not be appended to its aggregate proofHashes.
    return PreparedGovernmentSeatTilt(metadata,{digest:normalized_body,receipt['responseSha256']:raw_response,expected_registry_sha256:registry_body})
