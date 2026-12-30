"""Collected residential facts bound to existing catalog area identities.

Source-specific labels map to existing dimensions; remaining qualifications are
notes. This does not create GEO records or assert historical GEO coverage.
"""
from copy import deepcopy
import json

from .residential_reference import collected_groups,digest
from ..catalog_runtime.models import CatalogRuntimeError

# Source-to-existing-dimension correspondence, not tariff business rules.
# Province-wide groups use the live administrative binding tree below.
SOURCE_AREAS={
    'RG-071f0f4122454d4b':('PA_PROVINCE_44_PRD_5','PA_PROVINCE_44_PRD_6'),
    'RG-af1c008b757a099f':('PA_PROVINCE_44_HUIZHOU',),
    'RG-80194af72d07364d':('PA_PROVINCE_44_JIANGMEN','PA_PROVINCE_44_PRD_6'),
    'RG-edbea5f4955ea567':('PA_PROVINCE_44_EAST_WEST_WINGS',),
    'RG-fe84a74077a51b5a':('PA_SHENZHEN',),
    'RG-fea21e4b2d6ddbdf':('PA_PROVINCE_15',),
    'RG-c946332016991c1f':('PA_MENGDONG',),
    'RG-1d948c0a42d1e1fd':('PA_MENGDONG',),
    'RG-6a5dc9babafe7517':('PA_MENGDONG',),
    **{gid:('PA_PROVINCE_65',) for gid in ('RG-c356cec29c38ea3b','RG-83ac5af5985256b3','RG-d1454cf66cd7d236','RG-31ca27ac77f5f144')},
}


def formal_geo(snapshot):
    return [r for r in snapshot.records if r['release']['status']=='PUBLISHED' and
            r['release']['scopeType']=='GLOBAL' and r['release'].get('ownerOemId') is None]


def area_records(snapshot,country):
    """One immutable catalog anchor per existing area, never a fake time map."""
    areas={}
    for r in sorted(formal_geo(snapshot),key=lambda r:(r['release'].get('businessMonth') or r['release']['validFrom'],r['release']['version'])):
        if r['release']['categoryCode']=='PRICE_AREA' and snapshot.area_countries.get(r['release']['objectId'])==country:
            areas[r['release']['objectId']]=r
    return areas


def targets(group,snapshot):
    country=group['data']['countryCode'];areas=area_records(snapshot,country)
    codes=SOURCE_AREAS.get(group['groupId'])
    if codes:return [r for r in areas.values() if r['data']['priceAreaCode'] in codes]
    if country=='VN':return list(areas.values())
    geo=formal_geo(snapshot);regions=[r for r in geo if r['release']['categoryCode']=='ADMIN_REGION']
    by_release={r['release']['releaseId']:r['release']['objectId'] for r in regions}
    province=group['geographicBinding']['administrativeRegion']
    members={r['release']['objectId'] for r in regions if r['data']['level']=='PROVINCE' and r['data']['displayName']==province}
    while True:
        found={r['release']['objectId'] for r in regions if by_release.get(r['data'].get('parentRegionReleaseId')) in members}
        if found<=members:break
        members|=found
    ids={r['data']['priceAreaObjectId'] for r in geo if r['release']['categoryCode']=='REGION_PRICE_AREA_BINDING' and r['data']['regionObjectId'] in members}
    return [r for oid,r in areas.items() if oid in ids]


def bind_collected(group,area):
    g=deepcopy(group);d=g['data'];oid=area['release']['objectId']
    d.update(priceAreaObjectId=oid,priceAreaReleaseId=area['release']['releaseId'])
    d.pop('priceAreaReferences',None)
    d['sourceNotes']=json.dumps({'originalSourceNotes':d['sourceNotes'],
        'systemAreaMapping':{'sourceGroupId':g['groupId'],'sourceRecordIds':g['sourceRecordIds'],
            'countryCode':d['countryCode'],'priceAreaCode':area['data']['priceAreaCode'],'priceAreaObjectId':oid,
            'rule':'采用既有实际价区；来源中的额外供区、户型、资格条件仅作备注。省级同价传播为系统采用范围，不声称已逐子区官方核验。',
            'geoReferenceMeaning':'现有目录身份锚点；不声称覆盖政策历史月份。'}},ensure_ascii=False,separators=(',',':'))
    g.update(sourceGroupId=g['groupId'],groupId=g['groupId']+'@'+oid,
        priceAreaObjectId=oid,priceAreaName=area['data']['displayName'],payload={'data':d})
    return g


def expand_collected(snapshot,*,country=None):
    result=[]
    for group in collected_groups():
        if country is not None and group['data']['countryCode']!=country:continue
        selected=targets(group,snapshot)
        if not selected:
            # Missing actual identity is a row-local resolution issue. Keep
            # the source visible and allow the country's other groups through.
            g=deepcopy(group);g['data'].update(priceAreaObjectId='',priceAreaReleaseId='')
            g['data'].pop('priceAreaReferences',None)
            g.update(sourceGroupId=g['groupId'],groupId=g['groupId']+'@UNRESOLVED',priceAreaObjectId='',priceAreaName='',payload={'data':g['data']})
            result.append(g);continue
        result.extend(bind_collected(group,area) for area in selected)
    return result


async def resolve_collected(group,snapshot):
    original=next((g for g in collected_groups() if g['groupId']==group['sourceGroupId']),None)
    if original is None or group['data']['countryCode']!=original['data']['countryCode']:
        raise CatalogRuntimeError('IMPORT_COUNTRY_CONFLICT','采集来源不属于当前国家。',status_code=422)
    matches=[r for r in targets(original,snapshot) if r['data']['displayName']==group['priceAreaName']]
    if len(matches)!=1:
        raise CatalogRuntimeError('IMPORT_AREA_UNRESOLVED','适用价区未唯一匹配本国既有实际价区。',status_code=422)
    area=matches[0];d=group['data'];d.update(priceAreaObjectId=area['release']['objectId'],priceAreaReleaseId=area['release']['releaseId'])
    d.pop('priceAreaReferences',None)
    d['sourceNotes']=json.dumps({'originalSourceNotes':d['sourceNotes'],
        'systemAreaMapping':{'sourceGroupId':original['groupId'],'sourceRecordIds':original['sourceRecordIds'],
            'priceAreaCode':area['data']['priceAreaCode'],'priceAreaObjectId':area['release']['objectId'],
            'rule':'采用既有实际价区；额外适用条件仅作备注。省级传播为系统采用范围，非逐子区官方核验。',
            'geoReferenceMeaning':'现有目录身份锚点；不声称覆盖政策历史月份。'}},ensure_ascii=False,separators=(',',':'))
    return {'fingerprint':digest(area),'selection':{'countryCode':d['countryCode'],'priceAreaObjectId':d['priceAreaObjectId']},'months':[]}


def existing_collected(rows,group):
    """Completion preserves a current source version, including user corrections.

    Fixed source/scheme identity + country/area/policy month determine ownership;
    price equality alone cannot identify a source. An edited workbook still uses
    the ordinary explicit UPDATE flow (completionOnly is false).
    """
    d=group['data'];original=next(g for g in collected_groups() if g['groupId']==group['sourceGroupId'])
    codes={original['data']['schemeCode']}
    # These two known first-batch user edits predate workbook source identities.
    # Preserve their existing deterministic scheme IDs; do not infer from price.
    aliases={'RG-af1c008b757a099f':('广东省','广东·省级电网普通户'),
             'RG-014c8ba1449fceb5':('海南省','海南·海南电网普通低压户')}
    if original['groupId'] in aliases:
        region,name=aliases[original['groupId']];codes.add('RESIDENTIAL_'+digest([d['countryCode'],region,name])[:16].upper())
    candidates=[r for r in rows if r['release']['schemaVersion']=='2.0.0' and r['release']['scopeType']=='GLOBAL'
        and r['data']['countryCode']==d['countryCode'] and r['data']['priceAreaObjectId']==d['priceAreaObjectId']
        and r['data']['effectiveFromMonth']==d['effectiveFromMonth']]
    source_ids=set(original['sourceRecordIds'])|{original['data']['provenance']['recordId']}
    exact=[r for r in candidates if r['data']['provenance']['recordId'] in source_ids]
    return exact or [r for r in candidates if r['data']['schemeCode'] in codes]
