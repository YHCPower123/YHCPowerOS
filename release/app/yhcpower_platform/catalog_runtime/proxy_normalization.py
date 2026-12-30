"""Bounded, offline preview of the three explicitly approved proxy corrections.

This is not an importer or a write API. A complete live scoped read and approval
are required before the existing repository transaction can consume a plan.
Original records live in the review/recovery artifact, never a supply catalog.
"""
from copy import deepcopy
from hashlib import sha256
import json

from .monthly_catalog import business_key, plan_month_maintenance, window

RULES = {
    'JS_220': ('CN_P_32', 'voltageLevel', '220千伏', '220千伏及以上'),
    'SD_35': ('CN_P_37', 'voltageLevel', '35千伏及以上', '35-110千伏（不含110千伏）'),
    'SN_CATEGORY': ('CN_P_61', 'userCategory', '大工业用电', '工商业用电'),
}

# Approved existing GEO identities (PA_PROVINCE_61 / PA_PROVINCE_61_YULIN).
# Aliases only admit source labels; they never rename source evidence or choose
# another area. The caller's exact area_rules allowlist remains required.
SN_SOURCE_ALIASES = {
    'e8443fda-3601-58fa-bb28-44ff72fc645f': frozenset(('陕西省', '陕西省网')),
    '050d1dd8-4638-5316-ac97-5471a6e3eb1a': frozenset(('榆林', '榆林地区')),
}


def revision_values(data):
    """Feed the existing V22 editor, preserving every monetary field exactly."""
    from .v22_review import V22EditValues, COMPONENTS
    tiers = dict(sharp='SHARP',peak='PEAK',flat='FLAT',valley='VALLEY',deepValley='DEEP_VALLEY')
    rates = {r['tierCode']:r['energyPrice'] for r in data.get('rates',[])}
    components = {r['componentCode']:r['energyPrice'] for r in data.get('components',[])}
    if (len(rates)!=len(data.get('rates',[])) or len(components)!=len(data.get('components',[]))
            or set(rates)-set(tiers.values()) or set(components)-set(COMPONENTS)):
        raise ValueError('Unsupported or duplicate monetary fields must not be discarded')
    values = {name:data.get(name) for name in ('priceAreaObjectId','billingPeriod','sourcePriceAreaName',
        'provinceCode','userCategory','userType','billingMode','voltageLevel','agencyPurchasePriceCnyPerKwh',
        'pendingAgencyPriceText','otherAreaMonthCategoryText','demandPriceCnyPerKwMonth','capacityPriceCnyPerKvaMonth','taxIncluded')}
    values.update(pricesCnyPerKwh={name:rates.get(code) for name,code in tiers.items()},
                  componentsCnyPerKwh={code:components.get(code) for code in COMPONENTS})
    return V22EditValues.model_validate(values).model_dump(by_alias=True,mode='json')


def digest(value):
    return sha256(json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(',', ':')).encode()).hexdigest()


def preview(records, area_rules, formal_revision):
    """area_rules uses exact, independently inventoried area object IDs.

    The storage business_key is authoritative: scope/owner/category/area/month/
    category/type/mode/voltage/tax. No textual area matching or price averaging.
    records must include all drafts referencing these bases, even drafts moved
    to another price area. A current-area-only draft query is incomplete.
    """
    if not isinstance(formal_revision, int) or isinstance(formal_revision, bool) or formal_revision < 0:
        raise ValueError('formalRevision must be an explicit nonnegative integer')
    if not area_rules or any(rule not in RULES for rule in area_rules.values()):
        raise ValueError('Exact area IDs and approved rule IDs are required')
    scoped = sorted((deepcopy(r) for r in records if r['data'].get('priceAreaObjectId') in area_rules),
                    key=lambda r: r['release']['releaseId'])
    conflicts, changes, protected, edits = [], [], [], []
    drafts = {}
    for r in records:
        if r['release']['status']=='DRAFT' and r['data'].get('baseReleaseId'):
            drafts.setdefault(r['data']['baseReleaseId'],[]).append(r['release']['releaseId'])
    combined = {'replaceReleaseIds': [], 'segments': []}
    known = set()
    for r in scoped:
        release, data = r['release'], r['data']; identity = release['releaseId']
        rule = area_rules[data['priceAreaObjectId']]
        province, field, old, new = RULES[rule]
        if (identity in known or release['categoryCode'] != 'PROXY_TARIFF'
                or release['schemaVersion'] != '3.0.0' or release['scopeType'] != 'GLOBAL'
                or release.get('ownerOemId') is not None or data.get('provinceCode') != province
                or data.get('currency') != 'CNY' or data.get('energyUnit') != 'CNY/kWh'):
            conflicts.append({'code':'SCOPE_MISMATCH','releaseId':identity}); continue
        known.add(identity)
        if release['status'] != 'PUBLISHED' or data.get(field) != old:
            continue
        if rule == 'SN_CATEGORY' and (data.get('sourcePriceAreaName') not in SN_SOURCE_ALIASES.get(data['priceAreaObjectId'], ())
                or data.get('billingMode') != '两部制' or data.get('voltageLevel') != '1-10(20)千伏'):
            continue
        if identity in drafts:
            protected.append({'baseReleaseId':identity,'draftReleaseIds':sorted(drafts[identity])}); continue
        proposed = deepcopy(r); proposed['data'][field] = new
        month = data['billingPeriod']
        start, end, stopped = window(r)
        if month < start or end is not None and month >= end or stopped is not None and month >= stopped:
            conflicts.append({'code':'MONTH_SCOPE_MISMATCH','releaseId':identity}); continue
        targets = [target for target in scoped if target['release']['releaseId'] != identity
                   and target['release']['status'] in ('PUBLISHED', 'INACTIVE')
                   and business_key(target) == business_key(proposed)
                   and window(target)[0] <= month and (window(target)[1] is None or month < window(target)[1])]
        if len(targets) > 1:
            conflicts.append({'code':'AMBIGUOUS_TARGET','releaseId':identity,
                              'targetReleaseIds':[t['release']['releaseId'] for t in targets]}); continue
        target = targets[0] if targets else None
        if target and (target['release']['status'] != 'PUBLISHED' or
                       window(target)[2] is not None and month >= window(target)[2]):
            conflicts.append({'code':'STOPPED_TARGET','releaseId':identity}); continue
        if target and rule == 'SN_CATEGORY':
            # Conservative comparison of all business facts, not only one rate.
            trace = {'sourceWorkbookSha256','sourceSheetRow','sourceLocator','sourceName','sourceUrl',
                     'publishDate','collectDate','baseReleaseId','draftRevision','dataStatus'}
            before = {k:v for k,v in proposed['data'].items() if k not in trace}
            after = {k:v for k,v in target['data'].items() if k not in trace}
            if before != after:
                conflicts.append({'code':'TARGET_VALUE_CONFLICT','releaseId':identity,
                    'targetReleaseId':target['release']['releaseId'], 'businessKey':list(business_key(proposed))}); continue
        if not target:
            try: values = revision_values(proposed['data'])
            except ValueError:
                conflicts.append({'code':'UNSUPPORTED_EXISTING_EDIT_VALUES','releaseId':identity}); continue
            edits.append({'baseReleaseId':identity,'expectedBaseSha256':digest(r),'requireNewDraft':True,'values':values})
        plan = plan_month_maintenance([r], month, 'DELETE' if target else 'UPDATE',
            None if target else {field:new}, occupied_records=scoped)
        combined['replaceReleaseIds'].extend(plan['replaceReleaseIds'])
        combined['segments'].extend(plan['segments'])
        changes.append({'ruleId':rule,'releaseId':identity,'field':field,'original':old,'replacement':new,
            'oldBusinessKey':list(business_key(r)), 'newBusinessKey':list(business_key(proposed)),
            'keepReleaseId':target['release']['releaseId'] if target else None,
            'decision':'KEEP_ORIGINAL_TARGET' if target else 'CORRECT_SOURCE'})
    for area in sorted(area_rules):
        if not any(r['data']['priceAreaObjectId']==area for r in scoped):
            conflicts.append({'code':'MISSING_AREA_SNAPSHOT','priceAreaObjectId':area})
    scoped_ids = {r['release']['releaseId'] for r in scoped}
    related_drafts = [deepcopy(r) for r in records if r['release']['status'] == 'DRAFT'
        and r['data'].get('baseReleaseId') in scoped_ids
        and r['release']['releaseId'] not in scoped_ids]
    recovery = sorted(scoped + related_drafts, key=lambda r: r['release']['releaseId'])
    result = {'mode':'PREVIEW_ONLY','readyForExecution':False,'formalRevision':formal_revision,
        'areaRules':dict(sorted(area_rules.items())), 'changes':changes,'conflicts':conflicts,
        'protectedDrafts':protected,'revisionEdits':[] if conflicts else edits,
        'recoveryRecords':recovery, 'transactionPlan':None if conflicts else combined,
        'requiresFreshCompleteScopeRead':True}
    return {**result,'fingerprint':digest(result)}
