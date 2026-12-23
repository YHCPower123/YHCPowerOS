"""Explicit collected source groups → current formal administrative identities.

Pure plan only: never imports tariffs, changes their values, invents IDs, or
uses record ordering/price equality to resolve an identity.
"""
from collections import defaultdict
from .residential_reference import collected_groups, digest

# Source record lists are fixed in the reviewed immutable source asset. Codes
# below express those lists against the existing formal GEO code vocabulary.
SOURCE_REGION_CODES={
 'RG-071f0f4122454d4b':(('CN_C_4401',),()),
 'RG-af1c008b757a099f':(('CN_C_4413',),()),
 'RG-80194af72d07364d':(('CN_D_440703000000','CN_D_440704000000','CN_D_440705000000','CN_D_440784000000'),()),
 'RG-edbea5f4955ea567':(('CN_C_4405',),()),
 'RG-fe84a74077a51b5a':(('CN_C_4403',),()),
 'RG-c946332016991c1f':(('CN_C_1504','CN_C_1505'),()),
 'RG-1d948c0a42d1e1fd':(('CN_C_1507',),()),
 'RG-6a5dc9babafe7517':(('CN_C_1522',),()),
 'RG-c356cec29c38ea3b':(('CN_C_6501',),()),
 'RG-83ac5af5985256b3':(('CN_C_6501','CN_C_6523','CN_C_6504'),()),
 'RG-d1454cf66cd7d236':(('CN_D_654003000000',),()),
 'RG-31ca27ac77f5f144':(('CN_C_6540','CN_C_6542','CN_C_6543','CN_C_6527','CN_C_6505','CN_C_6528','CN_C_6529','CN_C_6531','CN_C_6530','CN_C_6532'),('CN_D_654003000000',)),
}

def plan_residential_geo_scopes(records,regions):
    """Return exact metadata rows and local unresolved facts without mutation.

    Callers supply their current published GLOBAL residential records and GEO
    identities. Multiple technical releases of the SAME object do not create
    ambiguity; distinct object IDs sharing a code do.
    """
    index=defaultdict(set)
    for r in regions:
        if r.get('countryCode','CN')=='CN':index[r['code']].add(r['objectId'])
    all_groups=collected_groups()
    scheme_counts=defaultdict(int)
    for g in all_groups:scheme_counts[(g['data']['countryCode'],g['data']['schemeCode'])]+=1
    groups=[g for g in all_groups if g['groupId'] in SOURCE_REGION_CODES]
    by_object=defaultdict(list)
    for record in records:by_object[record['release']['objectId']].append(record)
    rows=[];unresolved=[]
    for object_id,versions in sorted(by_object.items()):
        matches={}
        for record in versions:
            d=record['data']
            if d.get('countryCode')!='CN':continue
            for g in groups:
                source_ids=set(g['sourceRecordIds'])|{g['data']['provenance']['recordId']}
                codes={g['data']['schemeCode']} if scheme_counts[(d['countryCode'],g['data']['schemeCode'])]==1 else set()
                if g['groupId']=='RG-af1c008b757a099f':
                    codes.add('RESIDENTIAL_'+digest(['CN','广东省','广东·省级电网普通户'])[:16].upper())
                if d['provenance']['recordId'] in source_ids or d['schemeCode'] in codes:matches[g['groupId']]=g
        if not matches:continue
        if len(matches)!=1:
            unresolved.append({'objectId':object_id,'reason':'SOURCE_GROUP_NOT_UNIQUE','sourceGroupIds':sorted(matches)});continue
        g=next(iter(matches.values()));include,exclude=SOURCE_REGION_CODES[g['groupId']]
        bad=[code for code in include+exclude if len(index[code])!=1]
        if bad:
            unresolved.append({'objectId':object_id,'sourceGroupId':g['groupId'],'reason':'GEO_CODE_NOT_UNIQUE','codes':bad});continue
        geo=g['geographicBinding'];qualification=geo.get('utilityScope') or geo['sourceRegion']
        rows.append({'countryCode':'CN','objectId':object_id,
          'regionObjectIds':[next(iter(index[c])) for c in include],
          'excludedRegionObjectIds':[next(iter(index[c])) for c in exclude],
          'qualification':qualification,'sourceGroupId':g['groupId'],'sourceRecordIds':g['sourceRecordIds'][:]})
    return {'rows':rows,'unresolved':unresolved}
