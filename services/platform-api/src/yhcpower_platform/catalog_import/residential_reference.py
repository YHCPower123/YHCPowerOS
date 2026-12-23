"""Exact reviewed source material; never a substitute for live GEO selection."""
from functools import lru_cache
import gzip
from hashlib import sha256
import json
from pathlib import Path
from copy import deepcopy

PLAN_SHA='3a4d7b5eeafe7e85bd99fa0d6ffe12ff6aa9a710691484e3cd717d0e0e13d795'
GEO_SHA='ae7ecd26474cd968bc4ddb0501b552c531c1d1e3846a028c62e942f3db0449c9'
COLLECTED_SHA='1a6a483daf78508365650f66e5c60b21245152919db5f0a2238574f18fe27bc4'


@lru_cache(maxsize=3)
def reference_bytes(name='residential-20261004.json'):
    expected={'residential-20261004.json':PLAN_SHA,'residential-geo-20261004.json':GEO_SHA,
              'residential-collected-20261004.json':COLLECTED_SHA}[name]
    path=Path(__file__).parent/'assets'/(name+'.gz')
    if not path.is_file():return b'{}' if name.startswith('residential-geo-') else b'{"groups":[],"records":[],"groupedCandidates":[],"sources":[]}'
    raw=gzip.decompress(path.read_bytes())
    if sha256(raw).hexdigest()!=expected:raise RuntimeError('Reviewed resident reference asset differs')
    return raw


def reference_plan():return json.loads(reference_bytes())
def reference_geo_checks():return json.loads(reference_bytes('residential-geo-20261004.json'))
def digest(value):return sha256(json.dumps(value,ensure_ascii=False,sort_keys=True,separators=(',',':')).encode()).hexdigest()


def region_label(group):
    g=group['geographicBinding'];province=g['administrativeRegion'];source=g['sourceRegion']
    if g['countryCode']=='VN' and province==source=='national_standard_retail':return '越南全国居民标准电价'
    return province if source==province else province+'/'+source


def business_data(data):return {k:v for k,v in data.items() if k not in ('provenance','sourceNotes')}


def collected_groups():
    """59 source groups, including incomplete facts; no live IDs or import gate.

    The immutable source bytes remain distinct from system mapping decisions.
    Known old payloads retain their established scheme and source identities.
    """
    source=json.loads(reference_bytes('residential-collected-20261004.json'))
    old={g['groupId']:g for g in reference_plan()['groups']}
    records={r['recordId']:r for r in source['records']}
    groups=[];families={}
    for original in source['groupedCandidates']:
        g=deepcopy(original);prior=old[g['groupId']]
        rows=[records[rid] for rid in g['sourceRecordIds']]
        d=deepcopy(prior['payload']['data'] if prior['payload'] else g['dataDraftWithoutGeoIds'])
        if d is None:
            record=rows[0];facts=record['normalizedFacts'];admin=record['adminSourceRecord']
            d={k:deepcopy(facts[k]) for k in ('countryCode','effectiveFromMonth','effectiveToMonthExclusive','currency','seasons')}
            d.update(usePurpose='RESIDENTIAL',voltageBand='LT_1_KV',schemeCode=g['schemeCode'],
                displayName=g['geographicBinding']['administrativeRegion']+'·'+('自愿分时（非冬季）' if 'optional_tou' in admin.get('rate_plan_choices',[]) else '居民目录价（档界未知）'),
                energyUnit=facts['currency']+'/kWh',taxTreatment={'tax_inclusive':'INCLUDED','tax_exclusive':'EXCLUDED'}.get(admin['tax_status'],'UNKNOWN'),cycle={'kind':'UNKNOWN'},
                provenance={'kind':'SOURCE_REVIEW','libraryFileId':'libfile_05818b1090288191b4c44ec7034e9bdb','version':'0',
                    'recordId':record['recordId'],'researchCutoff':'2026-10-02','readyForProductionImport':False,
                    'fieldPaths':{field:f'records[recordId={record["recordId"]}]/normalizedFacts/{field}' for field in facts}},
                sourceNotes=json.dumps({'groupId':g['groupId'],'sourceRecordIds':g['sourceRecordIds'],'adminSourceRecords':[r['adminSourceRecord'] for r in rows]},ensure_ascii=False,separators=(',',':')))
            for season in d['seasons']:
                for tier in season['tiers']:
                    for original_field,target in (('lowerBoundary','lowerExclusiveKwh'),('upperBoundary','upperInclusiveKwh')):
                        boundary=tier.pop(original_field)
                        if boundary['status']!='unknown':raise RuntimeError('Unexpected collected boundary representation')
                        tier[target]='UNKNOWN'
        cycles={r['adminSourceRecord']['tier_period'] for r in rows}
        if cycles and all(c and c.startswith('not_applicable_') for c in cycles):d['cycle']={'kind':'NOT_APPLICABLE'}
        if not prior['payload']:
            # Keep historical versions in one source family, but different
            # simultaneous collected plans retain distinct immutable IDs.
            family=(d['countryCode'],g['geographicBinding']['administrativeRegion'],d['displayName'],g['schemeCode'])
            members=families.setdefault(family,[])
            same_month=any(month==d['effectiveFromMonth'] for month,_ in members)
            code=members[0][1] if members and not same_month else 'RESIDENTIAL_'+g['groupId'][3:].upper()
            members.append((d['effectiveFromMonth'],code));d['schemeCode']=code
        g.update(data=d,sourceKeys=sorted({sid for r in rows for sid in r['adminSourceRecord']['source_ids']}),
                 legacyReady=bool(prior['payload']))
        groups.append(g)
    return groups
