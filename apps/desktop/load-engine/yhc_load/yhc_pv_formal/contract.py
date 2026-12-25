"""Closed, explicit input boundary for the new local first-year PV operation.

No database, source lookup, product selection, clock or compatibility fallback.
This is an Internal calculation transport, not a replacement project format.
"""
from datetime import datetime
from fractions import Fraction
from functools import lru_cache
from hashlib import sha256
import json
from math import isfinite
import re
from uuid import UUID

CONTRACT='1.0.0'
METHOD='PV_FORMAL_FIRST_YEAR_V1'
PV_FIELDS=('baselineEfficiencyRatio','baselineDcProfileReleaseId','baselineAcProfileReleaseId',
    'baselineDcLossRatio','baselineAcLossRatio','includedCableSegments','installationType','tiltStrategy',
    'tiltDeg','azimuthDeg','groundAlbedoRatio','referenceIrradianceKwPerM2','dcAcRatio',
    'firstYearLidRatio','baselineIncludesFirstYearLid','inverterClippingRule')


def fail(code='INPUT_INVALID'):
    raise ValueError('PV_FORMAL_'+code)


def obj(value,names,code='INPUT_INVALID'):
    if type(value) is not dict or set(value)!=set(names):fail(code)
    return value


def project_price_source(value,country):
    """Project-owned file identity, never a fabricated platform release."""
    return (type(value) is dict and set(value)=={'countryCode','sourceKind','importId','sourceSha256'}
            and value['countryCode']==country and value['sourceKind']=='PROJECT_USER_SPOT'
            and identity(value['importId']) and type(value['sourceSha256']) is str
            and re.fullmatch('[a-f0-9]{64}',value['sourceSha256']) is not None)


def bound_parent_geometry(geometry, reference, radiation):
    """Verify the selected immutable metadata, not a county lookup or a new source type."""
    code='GEOMETRY_REFERENCE_INVALID';raw=geometry['metadataCanonicalJson']
    if type(raw) is not str or len(raw.encode('utf-8'))>256*1024 or sha256(raw.encode('utf-8')).hexdigest()!=reference['resourceVersion']:fail(code)
    def unique(pairs):
        value={}
        for key,item in pairs:
            if key in value:fail(code)
            value[key]=item
        return value
    def invalid(*_):fail(code)
    try:metadata=json.loads(raw,object_pairs_hook=unique,parse_constant=invalid)
    except (ValueError,TypeError,RecursionError):fail(code)
    if (type(metadata) is not dict or metadata.get('level') not in ('PROVINCE','CITY')
        or metadata.get('countryCode')!=reference['countryCode'] or metadata.get('regionObjectId')!=reference['regionObjectId']
        or type(metadata.get('year')) is not int or metadata['year']!=reference['sourceYear']
        or metadata.get('artifactSha256')!=reference['artifactSha256']):fail(code)
    coordinates=metadata.get('coordinates');tilt=metadata.get('pvReferenceTilt')
    if (type(coordinates) is not list or len(coordinates)!=2
        or any(type(v) not in (int,float) or not isfinite(v) for v in coordinates)
        or coordinates!=[radiation['latitudeDeg'],radiation['longitudeDeg']]
        or type(metadata.get('coordinateSource')) is not str or not metadata['coordinateSource'].strip()
        or type(tilt) is not dict or tilt.get('status')!='AVAILABLE'
        or type(tilt.get('referenceYear')) is not int):fail(code)
    for field,source in (('tiltDeg','tiltDeg'),('azimuthDeg','azimuthDeg'),('groundAlbedoRatio','albedo'),
                         ('referenceYear','referenceYear'),('sourceArtifactSha256','sourceArtifactSha256'),('methodVersion','methodVersion')):
        if geometry[field]!=tilt.get(source):fail(code)
    if (geometry['methodVersion']!='SOUTH_CONTINUOUS_ISOTROPIC_REFERENCE_V1'
        or type(geometry['sourceArtifactSha256']) is not str
        or re.fullmatch('[a-f0-9]{64}',geometry['sourceArtifactSha256']) is None):fail(code)


def text(value):
    return type(value) is str and bool(value.strip())


def identity(value):
    try:return type(value) is str and str(UUID(value))==value
    except (ValueError,TypeError,AttributeError):return False


@lru_cache(maxsize=65536)
def _decimal(value,positive,ratio,signed,places):
    # Parser bound for explicit source/derived values, not UI input precision.
    pattern=(r'-?' if signed else '')+r'(?:0|[1-9][0-9]{0,29})(?:\.[0-9]{1,'+str(places)+r'})?'
    if re.fullmatch(pattern,value) is None:fail('PARAMETER_INVALID')
    result=Fraction(value)
    if positive and result<=0 or not signed and result<0 or ratio and not 0<=result<=1:fail('PARAMETER_INVALID')
    return result


def decimal(value,*,positive=False,ratio=False,signed=False,places=12):
    if type(value) is not str:fail('PARAMETER_INVALID')
    return _decimal(value,positive,ratio,signed,places)


@lru_cache(maxsize=4)
def _parsed_timestamps(values):
    return tuple(datetime.strptime(t,'%Y-%m-%dT%H:%M:%S') for t in values)


def publication(record,context):
    names=('objectId','releaseId','version','countryCode','category','presetKey','status','configuration','contentSha256','updatedBy')
    if type(record) is not dict or not set(names)<=set(record) or set(record)-set(names)-{'publishedBy'}:fail('DEFAULTS_INVALID')
    if (any(not identity(record[k]) for k in ('objectId','releaseId','updatedBy'))
            or 'publishedBy' in record and not identity(record['publishedBy'])
            or type(record['version']) is not int or not 1<=record['version']<=9007199254740991
            or record['countryCode']!=context['countryCode'] or record['category']!='PV_FORMAL_DEFAULTS'
            or record['status'] not in ('PUBLISHED','INACTIVE') or not text(record['presetKey'])):fail('DEFAULTS_INVALID')
    body=obj(record['configuration'],('category','countryCode','presetKey','name','projectTypes','contractVersion','methodVersion','sourceRefs','parameters'),'DEFAULTS_INVALID')
    if (any(body[k]!=record[k] for k in ('category','countryCode','presetKey')) or not text(body['name'])
            or body['contractVersion'] not in ('1.0.0','1.1.0','1.2.0') or body['methodVersion']!=METHOD
            or type(body['projectTypes']) is not list or not body['projectTypes']
            or any(p not in ('RESIDENTIAL','COMMERCIAL_INDUSTRIAL','UTILITY_SCALE') for p in body['projectTypes'])
            or len(set(body['projectTypes']))!=len(body['projectTypes']) or context['projectType'] not in body['projectTypes']):fail('DEFAULTS_SCOPE_INVALID')
    if type(body['sourceRefs']) is not list or not body['sourceRefs']:fail('SOURCE_REQUIRED')
    for source in body['sourceRefs']:
        obj(source,('sourceId','sourceTypeCode','locator','version','sha256'),'SOURCE_INVALID')
        if (not identity(source['sourceId']) or type(source['sourceTypeCode']) is not str
                or re.fullmatch(r'[A-Z][A-Z0-9_]{1,63}',source['sourceTypeCode']) is None or not text(source['locator'])
                or source['version'] is not None and not text(source['version'])
                or source['sha256'] is not None and (type(source['sha256']) is not str or re.fullmatch('[a-f0-9]{64}',source['sha256']) is None)):fail('SOURCE_INVALID')
    try:actual=sha256(json.dumps(body,ensure_ascii=False,sort_keys=True,separators=(',',':'),allow_nan=False).encode()).hexdigest()
    except (TypeError,ValueError):fail('DEFAULTS_INVALID')
    if record['contentSha256']!=actual:fail('DIGEST_MISMATCH')
    lifetime=body['contractVersion'] in ('1.1.0','1.2.0')
    operating=body['contractVersion']=='1.2.0'
    p=obj(body['parameters'],PV_FIELDS+(('annualDegradationRatio','confidenceRatio') if lifetime else ())+(('operatingYears',) if operating else ()),'PARAMETER_INVALID')
    if operating and (type(p['operatingYears']) is not int or not 1<=p['operatingYears']<=9007199254740991):fail('PARAMETER_INVALID')
    if p['baselineIncludesFirstYearLid'] is not True or p['inverterClippingRule']!='PRODUCT_LIMIT':fail('LID_POLICY_MISMATCH')
    segments=p['includedCableSegments']
    if type(segments) is not list or any(s not in ('DC','AC') for s in segments) or len(set(segments))!=len(segments):fail('LINE_BASELINE_REQUIRED')
    if not text(p['installationType']) or p['tiltStrategy'] not in ('EXPLICIT','RESOURCE_REFERENCE'):fail('PARAMETER_INVALID')
    for prefix,segment in (('baselineDc','DC'),('baselineAc','AC')):
        release=p[prefix+'ProfileReleaseId'];loss=p[prefix+'LossRatio']
        if release is not None and not identity(release):fail('LINE_BASELINE_REQUIRED')
        if loss is not None and decimal(loss,ratio=True,places=6)>=1:fail('LINE_RATIO_INVALID')
        if segment in segments and (release is None or loss is None):fail('LINE_BASELINE_REQUIRED')
    decimal(p['baselineEfficiencyRatio'],positive=True,ratio=True)
    decimal(p['groundAlbedoRatio'],ratio=True)
    decimal(p['referenceIrradianceKwPerM2'],positive=True)
    if p['dcAcRatio'] is not None:decimal(p['dcAcRatio'],positive=True)
    if p['tiltDeg'] is None:
        if p['tiltStrategy']=='EXPLICIT':fail('PARAMETER_INVALID')
    elif decimal(p['tiltDeg'])>180:fail('PARAMETER_INVALID')
    if abs(decimal(p['azimuthDeg'],signed=True))>180:fail('PARAMETER_INVALID')
    if p['firstYearLidRatio'] is not None:decimal(p['firstYearLidRatio'],ratio=True)
    if lifetime:
        if decimal(p['firstYearLidRatio'],ratio=True)>=1 or decimal(p['annualDegradationRatio'],ratio=True)>=1:fail('PARAMETER_INVALID')
        decimal(p['confidenceRatio'],ratio=True)
    return p


def prepare(request):
    if type(request) is not dict:fail()
    execution15=request.get('contractVersion')=='1.5.0'
    execution14=request.get('contractVersion')=='1.4.0' or execution15
    execution13=request.get('contractVersion')=='1.3.0' or execution14
    execution12=request.get('contractVersion')=='1.2.0' or execution13
    lifetime=request.get('contractVersion')=='1.1.0' or execution12
    value=obj(request,('contractVersion','requestId','context','defaults','cableProfiles','overrides','period','timestamps','loadKwh','radiation','installedCapacityKw','equipment')+(('projection',) if lifetime else ()))
    raw_context=value['context']
    if type(raw_context) is not dict:fail()
    scope=raw_context.get('scope','PROJECT')
    if scope not in ('PROJECT','TOOL'):fail()
    context=obj(raw_context,('countryCode','projectType','sessionId','scope') if scope=='TOOL'
                else ('countryCode','projectId','projectType','sessionId')+ (('scope',) if 'scope' in raw_context else ()))
    if (value['contractVersion'] not in ('1.0.0','1.1.0','1.2.0','1.3.0','1.4.0','1.5.0') or not identity(value['requestId']) or scope=='PROJECT' and not identity(context['projectId'])
            or not text(context['sessionId']) or type(context['countryCode']) is not str
            or re.fullmatch('[A-Z]{2}',context['countryCode']) is None
            or context['projectType'] not in ('RESIDENTIAL','COMMERCIAL_INDUSTRIAL','UTILITY_SCALE')):fail()
    p=publication(value['defaults'],context)
    if value['defaults']['configuration']['contractVersion']!=('1.2.0' if execution13 else '1.1.0' if execution12 else value['contractVersion']):fail('DEFAULTS_INVALID')
    if type(value['cableProfiles']) is not dict or set(value['cableProfiles'])!=set(p['includedCableSegments']):fail('LINE_BASELINE_REQUIRED')
    overrides=value['overrides']
    if type(overrides) is not dict or set(overrides)-{'baselineEfficiencyRatio','dcLengthM','acLengthM','tiltDeg','azimuthDeg','groundAlbedoRatio'}:fail('OVERRIDE_INVALID')
    for k,v in overrides.items():
        if scope=='TOOL':
            decimal(v,positive=k=='baselineEfficiencyRatio',ratio=k in ('baselineEfficiencyRatio','groundAlbedoRatio'),signed=k=='azimuthDeg',places=6 if k in ('baselineEfficiencyRatio','groundAlbedoRatio') else 4)
        # The five project source fields are verified against the existing
        # Working Draft by Native before this pure professional entry. This
        # parser carries exact source values; manual UI input remains four
        # business-unit places and is not widened to this transport bound.
        decimal(v,positive=k=='baselineEfficiencyRatio',ratio=k in ('baselineEfficiencyRatio','groundAlbedoRatio'),signed=k=='azimuthDeg',places=6 if k=='baselineEfficiencyRatio' else 12)
    if p['tiltStrategy']=='RESOURCE_REFERENCE' and 'tiltDeg' not in overrides:fail('INSTALLATION_INPUT_REQUIRED')
    period=obj(value['period'],('start','endExclusive'),'PERIOD_INVALID')
    try:
        start,end=(datetime.strptime(period[k],'%Y-%m-%d') for k in ('start','endExclusive'))
        timestamps=_parsed_timestamps(tuple(value['timestamps']))
    except (ValueError,TypeError,KeyError):fail('PERIOD_INVALID')
    if (start.year>=9999 or start.day!=1 or end!=datetime(start.year+1,start.month,1)
            or period['start']!=start.strftime('%Y-%m-%d') or period['endExclusive']!=end.strftime('%Y-%m-%d')
            or type(value['timestamps']) is not list or len(timestamps)!=8760 or timestamps[0]!=start
            or any(t!=stamp.isoformat(timespec='seconds') for t,stamp in zip(value['timestamps'],timestamps))):fail('PERIOD_INVALID')
    load=value['loadKwh']
    if type(load) is not list or len(load)!=8760:fail('LOAD_INVALID')
    if scope=='TOOL' and not lifetime and any(v is not None for v in load):fail('LOAD_INVALID')
    for v in load:
        if v is not None:decimal(v)
    if lifetime:
        projection=obj(value['projection'],('operatingYears','firstYearLidRatio','annualDegradationRatio','confidenceRatio','classification')+
            (('confidenceClassification','geometryReference') if execution12 else ()),'PROJECTION_INVALID')
        if type(projection['operatingYears']) is not int or not 1<=projection['operatingYears']<=9007199254740991:fail('PROJECTION_INVALID')
        for key in ('firstYearLidRatio','annualDegradationRatio','confidenceRatio'):
            if projection[key] is not None:
                ratio=decimal(projection[key],ratio=True,places=6)
                if key!='confidenceRatio' and ratio>=1:fail('PROJECTION_INVALID')
        classification=projection['classification']
        if classification is not None:
            obj(classification,('mode','minuteCounts','sourceReferences'),'CLASSIFICATION_INVALID')
            if classification['mode'] not in ('TOU','SPOT'):fail('CLASSIFICATION_INVALID')
            counts=classification['minuteCounts'];sources=classification['sourceReferences']
            if (type(counts) is not list or len(counts)!=8760
                    or any(type(row) is not list or len(row)!=5 or any(type(v) is not int or not 0<=v<=60 for v in row) or sum(row)>60 for row in counts)
                    or type(sources) is not list or not sources):fail('CLASSIFICATION_INVALID')
            seen=set()
            for source in sources:
                if type(source) is dict and 'sourceKind' in source:
                    if classification['mode']!='SPOT' or len(sources)!=1 or not project_price_source(source,context['countryCode']):fail('CLASSIFICATION_INVALID')
                    continue
                personal=type(source) is dict and ('copyId' in source or 'copyRevision' in source)
                obj(source,('countryCode','releaseId')+(('copyId','copyRevision') if personal else ()),'CLASSIFICATION_INVALID')
                if personal and (not identity(source['copyId']) or type(source['copyRevision']) is not int or not 1<=source['copyRevision']<=9007199254740991):fail('CLASSIFICATION_INVALID')
                key=(source['releaseId'],source.get('copyId'),source.get('copyRevision'))
                if source['countryCode']!=context['countryCode'] or not identity(source['releaseId']) or key in seen:fail('CLASSIFICATION_INVALID')
                seen.add(key)
    if type(value['radiation']) is not dict or 'reference' not in value['radiation']:fail('RESOURCE_REFERENCE_REQUIRED')
    radiation=obj(value['radiation'],('reference','timeStandard','utcOffsetHours','unit','latitudeDeg','longitudeDeg','ghi','dni','dhi')+(('metadataCanonicalJson',) if execution15 else ()),'RADIATION_INVALID')
    # Preserve the existing resource port's exact identity, not a second source
    # descriptor or a location/default inferred by the professional plugin.
    reference=obj(radiation['reference'],('countryCode','regionObjectId','sourceYear','resourceVersion','artifactSha256'),'RESOURCE_REFERENCE_INVALID')
    if (reference['countryCode']!=context['countryCode'] or not identity(reference['regionObjectId'])
            or type(reference['sourceYear']) is not int or not 1<=reference['sourceYear']<=9998
            or any(type(reference[k]) is not str or re.fullmatch('[a-f0-9]{64}',reference[k]) is None for k in ('resourceVersion','artifactSha256'))):fail('RESOURCE_REFERENCE_INVALID')
    if execution15:irradiance_correction(radiation)
    # These are actual normalized source metadata, not a country-derived timezone.
    if radiation['timeStandard']!='BJT' or type(radiation['utcOffsetHours']) is not int or radiation['utcOffsetHours']!=8 or radiation['unit']!='W/m2':fail('RADIATION_INVALID')
    for k in ('latitudeDeg','longitudeDeg'):
        if type(radiation[k]) not in (int,float) or not isfinite(radiation[k]):fail('RADIATION_INVALID')
    for k in ('ghi','dni','dhi'):
        if type(radiation[k]) is not list or len(radiation[k])!=8760 or any(v is not None and (type(v) not in (int,float) or not isfinite(v)) for v in radiation[k]):fail('RADIATION_INVALID')
    if execution12:
        history=projection['confidenceClassification']
        if history is not None:
            project_source=type(history) is dict and 'sourceInput' in history
            obj(history,('mode','countryCode','nodeId','regionObjectId','sourceStartMonth','sourceEndMonth','mappingRule','sourceMonths','minuteCounts')+(('sourceInput',) if project_source else ()),'CONFIDENCE_CLASSIFICATION_INVALID')
            if project_source and (not project_price_source(history['sourceInput'],context['countryCode']) or history['sourceInput']['importId']!=history['nodeId']):fail('CONFIDENCE_CLASSIFICATION_INVALID')
            if (history['mode']!='SPOT' or history['countryCode']!=context['countryCode']
                    or not all(identity(history[k]) for k in ('nodeId','regionObjectId'))
                    or history['mappingRule']!='REFERENCE_MONTH_DAY_HOUR_DROP_FEB29_V1'):fail('CONFIDENCE_CLASSIFICATION_INVALID')
            def month_number(month):
                if type(month) is not str or re.fullmatch(r'[0-9]{4}-(?:0[1-9]|1[0-2])',month) is None or not 1<=int(month[:4])<=9998:fail('CONFIDENCE_CLASSIFICATION_INVALID')
                return int(month[:4])*12+int(month[5:])-1
            first=month_number(history['sourceStartMonth']);last=month_number(history['sourceEndMonth'])
            # Existing period starts immediately after the explicit business
            # month; that business month is not a historical cutoff candidate.
            if last-first!=11 or last>=start.year*12+start.month-2:fail('CONFIDENCE_CLASSIFICATION_INVALID')
            sources=history['sourceMonths'];counts=history['minuteCounts']
            if type(sources) is not list or len(sources)!=12 or type(counts) is not list or len(counts)!=8760:fail('CONFIDENCE_CLASSIFICATION_INVALID')
            absent_months=set()
            for index,source in enumerate(sources):
                obj(source,('sourceMonth','releaseId'),'CONFIDENCE_CLASSIFICATION_INVALID')
                if month_number(source['sourceMonth'])!=first+index or source['releaseId'] is not None and not identity(source['releaseId']):fail('CONFIDENCE_CLASSIFICATION_INVALID')
                if project_source and source['releaseId'] is not None:fail('CONFIDENCE_CLASSIFICATION_INVALID')
                if not project_source and source['releaseId'] is None:absent_months.add(int(source['sourceMonth'][5:]))
            for stamp,row in zip(timestamps,counts):
                if (type(row) is not list or len(row)!=5 or any(type(v) is not int or not 0<=v<=60 for v in row)
                        or sum(row) not in (0,60) or sum(v!=0 for v in row)>1
                        or stamp.month in absent_months and any(row)):fail('CONFIDENCE_CLASSIFICATION_INVALID')
        geometry=projection['geometryReference']
        if geometry is not None:
            bound=execution14 and type(geometry) is dict and 'metadataCanonicalJson' in geometry
            obj(geometry,('tiltDeg','azimuthDeg','groundAlbedoRatio','referenceYear','sourceArtifactSha256','methodVersion')+(('metadataCanonicalJson',) if bound else ()),'GEOMETRY_REFERENCE_INVALID')
            if type(geometry['referenceYear']) is not int or geometry['referenceYear']!=reference['sourceYear']:fail('GEOMETRY_REFERENCE_INVALID')
            if bound:
                bound_parent_geometry(geometry,reference,value['radiation'])
            elif geometry['sourceArtifactSha256']!=reference['artifactSha256'] or geometry['methodVersion']!='SOUTH_CONTINUOUS_ISOTROPIC_REFERENCE_V1':fail('GEOMETRY_REFERENCE_INVALID')
            if decimal(geometry['tiltDeg'])>90 or decimal(geometry['azimuthDeg'])>360:fail('GEOMETRY_REFERENCE_INVALID')
            decimal(geometry['groundAlbedoRatio'],ratio=True)
    equipment=obj(value['equipment'],('module','inverter'),'EQUIPMENT_REQUIRED')
    module=obj(equipment['module'],('productId','configurationVersion','ratedPowerWp'),'EQUIPMENT_REQUIRED')
    inverter=obj(equipment['inverter'],('productId','configurationVersion','ratedAcKw','maximumAcKw','quantity'),'EQUIPMENT_REQUIRED')
    for product in (module,inverter):
        if not text(product['productId']) or not text(product['configurationVersion']):fail('EQUIPMENT_REQUIRED')
    capacity=decimal(value['installedCapacityKw'],positive=True,places=4 if execution13 else 12)
    panel_quantity=capacity/(decimal(module['ratedPowerWp'],positive=True)/1000)
    if not execution13 and panel_quantity.denominator!=1:fail('CAPACITY_INVALID')
    if execution12:
        for key in ('ratedAcKw','maximumAcKw'):
            if inverter[key] is not None:decimal(inverter[key],positive=True)
        if inverter['quantity'] is not None and (type(inverter['quantity']) is not int or not 1<=inverter['quantity']<=9007199254740991):fail('EQUIPMENT_REQUIRED')
        return p,timestamps,capacity,None
    rated=decimal(inverter['ratedAcKw'],positive=True)
    maximum=rated if inverter['maximumAcKw'] is None else decimal(inverter['maximumAcKw'],positive=True)
    if type(inverter['quantity']) is not int or not 1<=inverter['quantity']<=9007199254740991:fail('EQUIPMENT_REQUIRED')
    return p,timestamps,capacity,maximum*inverter['quantity']


def irradiance_correction(radiation):
    """The native adapter binds this canonical text to the exact published cache entry."""
    code='IRRADIANCE_REFERENCE_INVALID';raw=radiation.get('metadataCanonicalJson');ref=radiation['reference']
    if type(raw) is not str or len(raw.encode('utf-8'))>256*1024 or sha256(raw.encode('utf-8')).hexdigest()!=ref['resourceVersion']:fail(code)
    def unique(pairs):
        result={}
        for key,value in pairs:
            if key in result:fail(code)
            result[key]=value
        return result
    def invalid(*_):fail(code)
    try:metadata=json.loads(raw,object_pairs_hook=unique,parse_constant=invalid)
    except (ValueError,TypeError,RecursionError):fail(code)
    if (type(metadata) is not dict or metadata.get('countryCode')!=ref['countryCode']
            or metadata.get('regionObjectId')!=ref['regionObjectId'] or metadata.get('year')!=ref['sourceYear']
            or metadata.get('artifactSha256')!=ref['artifactSha256'] or metadata.get('level') not in ('COUNTY','CITY','PROVINCE')):fail(code)
    correction=metadata.get('pvIrradianceCorrection')
    if correction is None:return dict(status='UNCALIBRATED',ratio=None,sampleCount=0)
    if type(correction) is not dict or correction.get('methodVersion') not in ('PV_IRRADIANCE_EMPIRICAL_V1','PV_IRRADIANCE_CITY_ESTIMATE_V1','PV_IRRADIANCE_PUBLIC_REFERENCE_V1','PV_IRRADIANCE_MANUAL_V1'):fail(code)
    status=correction.get('status');ratio=correction.get('ratio');count=correction.get('sampleCount')
    if type(count) is not int or count<0:fail(code)
    if correction['methodVersion']=='PV_IRRADIANCE_MANUAL_V1':
        manual=correction.get('manual')
        if (status!='AVAILABLE' or count!=0 or type(manual) is not dict or type(manual.get('reason')) is not str
                or not manual['reason'].strip() or len(manual['reason'])>1000):fail(code)
        decimal(ratio,positive=True)
        if type(ratio) is not str or re.fullmatch(r'(?:0|[1-9][0-9]*)(?:\.[0-9]{1,12})?',ratio) is None:fail(code)
        return dict(status='AVAILABLE',ratio=ratio,sampleCount=0,methodVersion=correction['methodVersion'],manual=dict(reason=manual['reason']))
    if status=='NO_SAMPLES':
        if ratio is not None or count!=0:fail(code)
        return dict(status='UNCALIBRATED',ratio=None,sampleCount=0)
    if correction['methodVersion']=='PV_IRRADIANCE_PUBLIC_REFERENCE_V1':
        reference=correction.get('reference')
        if status!='AVAILABLE' or count!=0 or type(reference) is not dict:fail(code)
        level=reference.get('level');category=reference.get('resourceClass')
        if level not in ('COUNTY','CITY','PROVINCE'):fail(code)
        if any(type(reference.get(k)) is not str or not reference[k].strip() for k in ('regionId','regionName')):fail(code)
        if reference.get('year') is not None and type(reference['year']) is not int:fail(code)
        if category is not None and (type(category) is not int or category not in (1,2,3,4)):fail(code)
        if level=='CITY' and category is None:fail(code)
        uplift=reference.get('upliftRatio')
        # Historical city references carry a small ratio of their own; new ones have none.
        if uplift!='0' and (level!='CITY' or type(uplift) is not str or re.fullmatch(r'0\.[0-9]{1,2}',uplift) is None):fail(code)
        if decimal(reference.get('targetHours'),positive=True)!=decimal(reference.get('hours'),positive=True)*(1+Fraction(uplift)):fail(code)
        refs=reference.get('sourceRefs')
        if type(refs) is not list or not refs or any(type(s) is not dict or any(type(s.get(k)) is not str or not s[k].strip() for k in ('title','locator')) for s in refs):fail(code)
        decimal(ratio,positive=True)
        return dict(status='AVAILABLE',ratio=ratio,sampleCount=0,methodVersion=correction['methodVersion'],reference=reference)
    if correction['methodVersion']=='PV_IRRADIANCE_CITY_ESTIMATE_V1':
        if status!='AVAILABLE' or count!=0:fail(code)
        estimate=correction.get('estimate')
        if type(estimate) is not dict:fail(code)
        for key in ('sourceCityId','sourceCityName'):
            if type(estimate.get(key)) is not str or not estimate[key].strip():fail(code)
        if (type(estimate.get('sourceYear')) is not int or type(estimate.get('sourceSampleCount')) is not int
                or estimate['sourceSampleCount']<1 or type(estimate.get('sourceSnapshotSha256')) is not str
                or re.fullmatch('[a-f0-9]{64}',estimate['sourceSnapshotSha256']) is None):fail(code)
        uplift=decimal(estimate.get('upliftRatio'),positive=True)
        if not Fraction(3,100)<=uplift<=Fraction(8,100):fail(code)
        for key in ('sourceMedianHours','targetHours'):decimal(estimate.get(key),positive=True)
        decimal(ratio,positive=True)
        summary={key:estimate[key] for key in ('sourceCityId','sourceCityName','sourceYear','sourceSampleCount',
            'sourceMedianHours','upliftRatio','targetHours','sourceSnapshotSha256')}
        return dict(status='AVAILABLE',ratio=ratio,sampleCount=0,methodVersion=correction['methodVersion'],estimate=summary)
    if status!='AVAILABLE' or count<1:fail(code)
    decimal(ratio,positive=True)
    return dict(status='AVAILABLE',ratio=ratio,sampleCount=count)


def display(value,places):
    """Existing business HALF_UP at the named result exit; never used as input."""
    sign='-' if value<0 else '';value=abs(value)
    scale=10**places;scaled=value*scale;whole,tail=divmod(scaled.numerator,scaled.denominator)
    whole+=2*tail>=scaled.denominator
    if not whole:return '0'
    integer,fraction=divmod(whole,scale)
    end=str(fraction).rjust(places,'0').rstrip('0') if places else ''
    return sign+str(integer)+('.'+end if end else '')
