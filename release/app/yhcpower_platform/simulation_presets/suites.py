"""Coupled class differences and immutable evidence from the original owners.

No product, regional price, or calculation authority is introduced here.
"""
from copy import deepcopy
import re
from decimal import Decimal
from .models import SimulationPresetError, normalize_configuration, publication_missing_fields
from .repository import content_sha256
from .service import scope, revision_and_actor
from ..system_settings.models import PvPreviewDefaults,StoragePreviewDefaults,WindPreviewDefaults,ChargingPreviewDefaults,DieselPreviewDefaults

MODELS=('WIND','PV','DIESEL','STORAGE','CHARGING')
TYPES=('RESIDENTIAL','COMMERCIAL_INDUSTRIAL','UTILITY_SCALE')
CATEGORY='COUPLED_SIMULATION_PROFILE'
DEFAULT_MODELS=dict(zip(('PV','STORAGE','WIND','CHARGING','DIESEL'),
    (PvPreviewDefaults,StoragePreviewDefaults,WindPreviewDefaults,ChargingPreviewDefaults,DieselPreviewDefaults)))
MAX_BYTES=1048576

def closed(value,keys):
    if type(value) is not dict or set(value)!=set(keys):raise ValueError('COUPLED_SUITE_INPUT_INVALID')
    return value

def merge(base,patch):
    out=deepcopy(base)
    for key,value in patch.items():
        out[key]=merge(out.get(key,{}) if isinstance(out.get(key),dict) else {},value) if type(value) is dict else deepcopy(value)
    return out

def class_defaults(value,kind):
    out=deepcopy(value)
    for field in ('economicProfiles','formalProfiles'):
        if type(out.get(field)) is dict:out[field]={kind:out[field][kind]} if kind in out[field] else {}
    return out

def common_finance(value):
    closed(value,('enabled','values'))
    if type(value['enabled']) is not bool or type(value['values']) is not dict:raise ValueError('COUPLED_SUITE_COMMON_INVALID')
    amounts={'investment.grossCny','investment.inputVatCny','annualOperatingCostCny','disposalCny'}
    amounts|={'workingCapital.'+k for k in ('cashTurnoverDays','receivableTurnoverDays','inventoryTurnoverDays','payableTurnoverDays','workingCapitalDaysPerYear')}
    amounts|={'workingCapitalBases.'+k for k in ('cashCny','receivableCny','inventoryCny','payableCny')}
    ratios={'asset.residualRatio','financing.loanRatio','financing.annualInterestRate','expense.insuranceRatio','expense.managementRatio'}
    ratios|={'taxes.tiers.'+t+'.'+k for t in ('LOW','MIDDLE','HIGH') for k in ('vatRatio','localEducationRatio','cityConstructionRatio','educationRatio','propertyRatio','landUseRatio','incomeTaxRatio')}
    integers={'asset.depreciationYears','financing.loanYears'}
    for key,v in value['values'].items():
        if key not in amounts|ratios|integers|{'financing.repaymentMode','taxes.smallEnterprise'}:raise ValueError('COUPLED_SUITE_COMMON_INVALID')
        if v is None:continue
        if key in amounts|ratios:
            if type(v) is not str or not re.fullmatch(r'[0-9]{1,30}(?:\.[0-9]{1,24})?',v) or key in ratios and Decimal(v)>1:raise ValueError('COUPLED_SUITE_COMMON_INVALID')
        elif key in integers:
            if type(v) is not int or not 1<=v<=9007199254740991:raise ValueError('COUPLED_SUITE_COMMON_INVALID')
        elif key=='taxes.smallEnterprise':
            if type(v) is not bool:raise ValueError('COUPLED_SUITE_COMMON_INVALID')
        elif v not in ('EQUAL_PRINCIPAL','ANNUITY'):raise ValueError('COUPLED_SUITE_COMMON_INVALID')
    return deepcopy(value)

def normalize_suite_draft(value):
    version=value.get('contractVersion') if type(value) is dict else None
    v2=version=='2.0.0'
    closed(value,('contractVersion','projectType','profile','models','commonFinance')+(('financialPolicy',) if v2 else ()))
    if version not in ('1.0.0','2.0.0') or value['projectType'] not in TYPES:raise ValueError('COUPLED_SUITE_INPUT_INVALID')
    if v2:
        if value['financialPolicy']!={'mode':'COUNTRY_CURRENT','category':'FINANCIAL_CALCULATION_PLUGIN','presetKey':'COUNTRY_FINANCE_DEFAULT'}:raise ValueError('COUPLED_SUITE_FINANCIAL_POLICY_INVALID')
        if any(k.startswith('taxes.tiers.') for k in value['commonFinance'].get('values',{})):raise ValueError('TAX_RULE_OWNED_BY_FINANCE')
    profile=normalize_configuration(value['profile']);kind=value['projectType']
    if profile['category']!=CATEGORY or profile['contractVersion']!='1.0.0' or profile['projectTypes']!=[kind]:raise ValueError('COUPLED_SUITE_CLASS_INVALID')
    closed(value['models'],MODELS);models={}
    for model,row in value['models'].items():
        closed(row,('sourceRevision','changes'))
        if type(row['sourceRevision']) is not int or not 0<=row['sourceRevision']<=9007199254740991 or type(row['changes']) is not dict:raise ValueError('COUPLED_SUITE_INPUT_INVALID')
        for field in ('economicProfiles','formalProfiles'):
            if field in row['changes'] and (type(row['changes'][field]) is not dict or set(row['changes'][field])-{kind}):raise ValueError('COUPLED_SUITE_CLASS_INVALID')
        # Original owner schema/ranges, including nullable explicit clears.
        # Context-dependent validators run again on the merged source below.
        raw=row['changes']
        if v2 and 'tiers' in raw.get('economicProfiles',{}).get(kind,{}).get('taxParameters',{}):raise ValueError('TAX_RULE_OWNED_BY_FINANCE')
        if model=='STORAGE' and 'minimumSpreadCnyPerKwh' in raw and 'minimumSpreadMode' not in raw:
            raw={**raw,'minimumSpreadMode':'EXPLICIT_AMOUNT'}
        DEFAULT_MODELS[model].model_validate(raw)
        models[model]=deepcopy(row)
    result=dict(contractVersion=version,projectType=kind,profile=profile,models=models,commonFinance=common_finance(value['commonFinance']))
    if v2:result['financialPolicy']=deepcopy(value['financialPolicy'])
    import json
    if len(json.dumps(result,ensure_ascii=False,separators=(',',':'),allow_nan=False).encode())>MAX_BYTES:raise ValueError('COUPLED_SUITE_TOO_LARGE')
    return result

def owner_evidence(model,row,kind):
    closed(row,('modelCode','revision','defaults','threshold'))
    if row['modelCode']!=model or type(row['revision']) is not int or row['revision']<0 or type(row['defaults']) is not dict:raise SimulationPresetError('COUPLED_SUITE_SOURCE_UNAVAILABLE',503)
    DEFAULT_MODELS[model].model_validate(row['defaults'])
    source=dict(modelCode=model,revision=row['revision'],defaults=class_defaults(row['defaults'],kind),threshold=deepcopy(row['threshold']))
    return dict(availability='AVAILABLE' if row['revision']>0 else 'MISSING',owner=dict(modelCode=model,revision=row['revision'],sha256=content_sha256(source)),source=source)

async def validate_suite_draft(draft,owners,connection=None):
    value=normalize_suite_draft(draft);kind=value['projectType'];bindings={}
    for model in MODELS:
        row=await owners.get(model,connection)
        evidence=owner_evidence(model,row,kind)
        if evidence['owner']['revision']!=value['models'][model]['sourceRevision']:raise SimulationPresetError('COUPLED_SUITE_SOURCE_CHANGED')
        merged=merge(evidence['source']['defaults'],value['models'][model]['changes'])
        DEFAULT_MODELS[model].model_validate(merged)
        bindings[model]={**evidence,'changes':value['models'][model]['changes']}
    return value,bindings

def draft_from(profile,payload):
    value=dict(contractVersion=payload['contractVersion'],projectType=payload['projectType'],profile=deepcopy(profile['configuration']),
        models={m:dict(sourceRevision=b['owner']['revision'],changes=deepcopy(b['changes'])) for m,b in payload['models'].items()},
        commonFinance=deepcopy(payload['commonFinance']))
    if payload['contractVersion']=='2.0.0':value['financialPolicy']=deepcopy(payload['financialPolicy'])
    return value

def publication_candidate(value,bindings,profile):
    ref={key:profile[key] for key in ('objectId','releaseId','version','contentSha256')}
    payload=dict(contractVersion=value['contractVersion'],countryCode=profile['countryCode'],projectType=value['projectType'],profileReference=ref,
        models=bindings,commonFinance=value['commonFinance'],sourceRefs=value['profile']['sourceRefs'])
    if value['contractVersion']=='2.0.0':payload['financialPolicy']=deepcopy(value['financialPolicy'])
    return payload

class CoupledParameterSuitesService:
    def __init__(self,repository,owners):self.repository,self.owners=repository,owners
    async def _view(self,repo,country,key):
        state=await repo.presets.state(country,CATEGORY,key)
        def pair(profile,payload):
            return dict(profile=deepcopy(profile),payload=deepcopy(payload),suiteSha256=content_sha256(payload)) if profile and payload else None
        draft=pair(state['draft'],await repo.payload(state['draft']['releaseId']) if state['draft'] else None)
        current=pair(state['current'],await repo.payload(state['current']['releaseId']) if state['current'] else None)
        return dict(countryCode=country,presetKey=key,revision=state['revision'],status='REMOVED' if state.get('removedAt') else state['status'],
            removedAt=state.get('removedAt'),draft=draft,current=current,legacyProfile=deepcopy(state['current']) if state['current'] and not current else None)
    async def state(self,country,key,project_type=None):
        scope(country,CATEGORY,key);result=await self._view(self.repository,country,key)
        # Separate live owner view for editing. Never rewrite an existing payload.
        kind=result['draft']['payload']['projectType'] if result['draft'] else result['current']['payload']['projectType'] if result['current'] else (result['legacyProfile']['configuration']['projectTypes'][0] if result['legacyProfile'] and len(result['legacyProfile']['configuration']['projectTypes'])==1 else 'COMMERCIAL_INDUSTRIAL')
        if project_type is not None:
            if project_type not in TYPES:raise ValueError('COUPLED_SUITE_CLASS_INVALID')
            if result['revision']==0:kind=project_type
            elif project_type!=kind:raise ValueError('COUPLED_SUITE_CLASS_INVALID')
        result['owners']={m:owner_evidence(m,await self.owners.get(m),kind) for m in MODELS}
        return result
    async def list(self,country):
        scope(country,CATEGORY)
        rows=await self.repository.presets.states(country,CATEGORY)
        items=[]
        for row in rows:
            if not row.get('removedAt'):items.append(await self._view(self.repository,country,row['presetKey']))
        return dict(countryCode=country,items=items)
    async def save(self,country,key,expected,draft,actor):
        scope(country,CATEGORY,key);revision_and_actor(expected,actor)
        value=normalize_suite_draft(draft)
        if value['profile']['countryCode']!=country or value['profile']['presetKey']!=key:raise ValueError('COUPLED_SUITE_SCOPE_INVALID')
        async def action(repo,connection):
            old=await repo.presets.state(country,CATEGORY,key)
            if old.get('removedAt'):raise SimulationPresetError('COUPLED_SUITE_REMOVED')
            if old['revision']!=expected:raise SimulationPresetError('SIMULATION_PRESET_REVISION_CONFLICT')
            normalized,bindings=await validate_suite_draft(value,self.owners,connection)
            state=await repo.write_profile('save',country,key,expected,normalized['profile'],actor)
            payload=publication_candidate(normalized,bindings,state['draft'])
            await repo.put_payload(state['draft']['releaseId'],payload,actor)
            return await self._view(repo,country,key)
        return await self.repository.atomic(action)
    async def validate(self,country,key,expected):
        scope(country,CATEGORY,key);revision_and_actor(expected,'00000000-0000-4000-8000-000000000001')
        row=await self._view(self.repository,country,key)
        if row['revision']!=expected:raise SimulationPresetError('SIMULATION_PRESET_REVISION_CONFLICT')
        if row['status']=='REMOVED':raise SimulationPresetError('COUPLED_SUITE_REMOVED')
        if not row['draft']:raise SimulationPresetError('SIMULATION_PRESET_DRAFT_MISSING',422)
        d=row['draft'];value,bindings=await validate_suite_draft(draft_from(d['profile'],d['payload']),self.owners)
        payload=publication_candidate(value,bindings,d['profile'])
        if payload!=d['payload']:raise SimulationPresetError('COUPLED_SUITE_SOURCE_CHANGED')
        missing=publication_missing_fields(value['profile'])
        fingerprint=content_sha256(dict(revision=expected,payload=payload))
        return dict(validationFingerprint=fingerprint,issues=[dict(model=None,field=x,reason='MISSING') for x in missing],owners={m:b['owner'] for m,b in bindings.items()})
    async def publish(self,country,key,expected,fingerprint,actor):
        scope(country,CATEGORY,key);revision_and_actor(expected,actor)
        if type(fingerprint) is not str or not re.fullmatch('[a-f0-9]{64}',fingerprint):raise ValueError('COUPLED_SUITE_VALIDATION_REQUIRED')
        async def action(repo,connection):
            row=await self._view(repo,country,key)
            if row['status']=='REMOVED':raise SimulationPresetError('COUPLED_SUITE_REMOVED')
            if row['revision']!=expected:raise SimulationPresetError('SIMULATION_PRESET_REVISION_CONFLICT')
            if not row['draft']:raise SimulationPresetError('SIMULATION_PRESET_DRAFT_MISSING',422)
            d=row['draft'];value,bindings=await validate_suite_draft(draft_from(d['profile'],d['payload']),self.owners,connection)
            payload=publication_candidate(value,bindings,d['profile'])
            if payload!=d['payload']:raise SimulationPresetError('COUPLED_SUITE_SOURCE_CHANGED')
            if content_sha256(dict(revision=expected,payload=payload))!=fingerprint:raise SimulationPresetError('COUPLED_SUITE_VALIDATION_CHANGED')
            missing=publication_missing_fields(value['profile'])
            if missing:raise SimulationPresetError('SIMULATION_PRESET_INCOMPLETE',422,missing)
            for other in await repo.presets.states(country,CATEGORY):
                if other['presetKey']!=key and not other.get('removedAt') and other['status']=='PUBLISHED' and other['current'] and value['projectType'] in other['current']['configuration']['projectTypes']:
                    # Existing legacy common record may be upgraded in place; no second current key.
                    raise SimulationPresetError('COUPLED_SUITE_CLASS_ALREADY_PUBLISHED')
            await repo.write_profile('publish',country,key,expected,None,actor)
            return await self._view(repo,country,key)
        return await self.repository.atomic(action)
    async def stop(self,country,key,expected,actor):
        scope(country,CATEGORY,key);revision_and_actor(expected,actor)
        async def action(repo,connection):
            await repo.write_profile('stop',country,key,expected,None,actor)
            return await self._view(repo,country,key)
        return await self.repository.atomic(action)
    async def remove(self,country,key,expected,release,actor):
        scope(country,CATEGORY,key);revision_and_actor(expected,actor)
        return await self.repository.atomic(lambda repo,connection:repo.remove(country,key,expected,release,actor))
    async def current(self,country,kind):
        scope(country,CATEGORY)
        if kind not in TYPES:raise ValueError('COUPLED_SUITE_CLASS_INVALID')
        rows=await self.repository.presets.states(country,CATEGORY);revision=sum(row['revision'] for row in rows)
        applicable=[r for r in rows if r['current'] and kind in r['current']['configuration']['projectTypes']]
        available=[r for r in applicable if not r.get('removedAt') and r['status']=='PUBLISHED']
        if len(available)>1:raise SimulationPresetError('COUPLED_SUITE_AMBIGUOUS')
        suite=None
        if available:
            row=await self._view(self.repository,country,available[0]['presetKey']);suite=row['current'];status='PUBLISHED' if suite else 'LEGACY_ONLY'
        else:status='STOPPED' if any(not r.get('removedAt') and r['status']=='STOPPED' for r in applicable) else 'REMOVED' if any(r.get('removedAt') for r in applicable) else 'MISSING'
        return dict(contractVersion='1.0.0',countryCode=country,projectType=kind,revision=revision,status=status,suite=suite)
    async def history(self,country,release):
        scope(country,CATEGORY)
        profile=await self.repository.presets.history(country,CATEGORY,release);payload=await self.repository.payload(release)
        if payload is None:raise SimulationPresetError('COUPLED_SUITE_LEGACY_ONLY',404)
        # Publication status is mutable outside the immutable payload.
        return dict(profile={**profile,'status':'PUBLISHED'},payload=payload,suiteSha256=content_sha256(payload))
    async def head(self,country):
        items=[await self.current(country,kind) for kind in TYPES]
        return dict(contractVersion='1.0.0',countryCode=country,revision=max((r['revision'] for r in items),default=0),
            items=[dict(projectType=r['projectType'],status=r['status'],releaseId=r['suite']['profile']['releaseId'] if r['suite'] else None,
                suiteSha256=r['suite']['suiteSha256'] if r['suite'] else None) for r in items])
