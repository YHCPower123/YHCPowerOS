"""Product-only mini-program account and staging preferences. Never creates a login through the service account."""
import asyncio
from functools import partial
import re
import secrets
from time import monotonic
from typing import Annotated, Literal

from fastapi import HTTPException, Request, Response
from fastapi.responses import HTMLResponse
from pydantic import BaseModel, ConfigDict, Field
from ..request_guard import request_address
from .wechat_identity import MINI_INVITE, WechatIdentity, WechatIdentityError
from .staging_wechat_login import PROFILE_URL, ORIGIN
from .energy_alarm_trial import Trial
from .account_service import AccountError, token_hash

PREFIX = '/api/v2/account/web-login/mini'
SERVICE = 'wx0000000000000002'
MINI = 'wx0000000000000001'
SAFE = {'Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff',
        'Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"}


class Choice(BaseModel):
    planPage:int|None=Field(None,strict=True,ge=0,le=10000)
    resultKey:str|None=Field(None,pattern=r'^[a-f0-9]{64}$')
    meter:int|None=Field(None,strict=True,ge=0,le=128)
    projectId:str|None=Field(None,pattern=r'^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$')
    model_config=ConfigDict(extra='forbid')
    code:str=Field(pattern=r'^[a-zA-Z0-9_-]{1,256}$')
    topic:Literal['account','project','article','alarm']|None=None
    action:Literal['projects','project','result','lookup','profile','bind','unbind','channel','consent','register','energy','energy-on','energy-off']
    revision:int|None=Field(None,strict=True,ge=1,le=1000000)
    templates:list[Annotated[str,Field(pattern=r'^[A-Za-z0-9_-]{6,128}$')]]|None=Field(None,min_length=1,max_length=3)
    via:Literal['mini','service','off']|None=None
    nickname:str|None=Field(None,min_length=1,max_length=30,pattern=r'^[^\x00-\x1f\x7f<>]+$')
    invite:str|None=Field(None,pattern='^'+MINI_INVITE+'$')



# One isolated simulation lease on the staging product. Independent of the
# alarms, notification grants and billable plans. Never infer a site from a client ID.
class Mirror(BaseModel):
    model_config=ConfigDict(extra='forbid',strict=True)
    action:Literal['mirror']
    packet:str=Field(min_length=12,max_length=16384)
    signature:str=Field(pattern=r'^[a-f0-9]{128}$')


def energy_owner(owner):
    import hashlib
    return hashlib.sha256(('sim-energy-v25:'+str(owner)).encode()).hexdigest()


def energy_store():
    from pathlib import Path
    return Trial(Path.home()/'.energy-notifications-v1'/'sim-energy-v25')


def energy_valid(d,now):
    import math
    def same(v,fields):
        return type(v) is dict and set(v)==set(fields.split())
    def num(v):
        return type(v) in (int,float) and 0<=v<1e12 and math.isfinite(v)
    def text(t):
        return type(t) is str and 0<len(t)<=256 and not re.search(r'[\x00-\x1f<>\\]|://|@\w',t)
    def close(a,b):
        return math.isclose(a,b,rel_tol=1e-7,abs_tol=.000001)
    if not same(d,'company start end period metrics products gas grid carbon scope1 scope2 factor gridFactor'):
        return False
    if d['company']!='智造一厂' or not text(d['period']):return False
    first,last=d['start'],d['end']
    if type(first)!=int or type(last)!=int or not -5<=now-last<=35:return False
    n,extra=divmod(last-first,10)
    if extra or not 1<=n<=24:return False
    if not all(num(d[k]) for k in 'gas grid carbon scope1 scope2 factor gridFactor'.split()):return False
    if not (close(d['carbon'],d['scope1']+d['scope2']) and close(d['scope1'],d['gas']*d['factor'])
            and close(d['scope2'],d['grid']*d['gridFactor'])):return False
    if not isinstance(d['metrics'],list) or len(d['metrics'])!=4:return False
    for m in d['metrics']:
        if not same(m,'total values') or not num(m['total']) or not isinstance(m['values'],list):return False
        if len(m['values'])!=n or not all(map(num,m['values'])):return False
    if not isinstance(d['products'],list) or len(d['products'])!=2:return False
    for item,(name,unit) in zip(d['products'],[('精密壳体','件'),('密封组件','套')]):
        if same(item,'product missing') and item['product']==name and item['missing'] is True:continue
        if not same(item,'product unit period quantity intensity total parts sections comparison finding scope note'):return False
        if (item['product'],item['unit'],item['period'])!=(name,unit,d['period']):return False
        if not all(text(item[k]) for k in ('comparison','finding','scope','note')):return False
        if not all(num(item[k]) for k in ('quantity','intensity','total')) or not item['quantity']:return False
        if not close(item['quantity']*item['intensity'],item['total']):return False
        if not all(isinstance(item[k],list) and len(item[k])==5 for k in ('parts','sections')):return False
        for part in item['parts']:
            if not same(part,'kg each percent') or not all(map(num,part.values())):return False
            if part['percent']>100.000001 or not close(part['kg'],part['each']*item['quantity']):return False
        if not close(sum(p['kg'] for p in item['parts']),item['total']):return False
        for s in item['sections']:
            if not same(s,'title method columns rows') or not text(s['title']) or not text(s['method']):return False
            if not isinstance(s['rows'],list) or not 1<=len(s['rows'])<=20:return False
            for row in [s['columns'],*s['rows']]:
                if not isinstance(row,list) or len(row)!=5 or not all(map(text,row)):return False
    return True


def energy_dispatch(action, owner=None, revision=None, device=None):
    import json
    def reject(status):
        raise HTTPException(status,'SIM_ENERGY_UNAVAILABLE',headers=SAFE)
    store=energy_store()
    linked={'state':'unlinked'}
    try:
        with store.lock():
            if store.path.is_symlink():raise PermissionError()
            s=json.loads(store.path.read_text('utf8'))
            now=int(store.now())
            if now>=s['until']:raise PermissionError()
            if device is not None:
                from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey
                from cryptography.exceptions import InvalidSignature
                try:
                    Ed25519PublicKey.from_public_bytes(bytes.fromhex(s['device'])).verify(
                        bytes.fromhex(device.signature),b'yhc-sim-energy-v25\n'+device.packet.encode())
                except InvalidSignature:reject(403)
                try:
                    packet=json.loads(device.packet)
                except (ValueError,RecursionError):reject(422)
                if not isinstance(packet,dict) or set(packet)!={'at','revision','record'}:reject(422)
                if type(packet['at'])!=int or abs(now-packet['at'])>20:reject(403)
                if type(packet['revision'])!=int:reject(422)
                d=packet['record']
                if d is None:
                    return {'state':'enabled' if s['enabled'] else 'off','revision':s['revision'],'last':s['last'],'since':s.get('since',0)}
                if not s['enabled'] or packet['revision']!=s['revision']:reject(403)
                if not energy_valid(d,now):reject(422)
                if d['end']<=s['last'] or d['start']<s.get('since',0):reject(409)
                s.update(last=d['end'],record=d)
                store.save(s)
                return {'state':'stored','last':s['last'],'since':s.get('since',0)}
            if not owner or not secrets.compare_digest(energy_owner(owner),s['owner']):return linked
            if action!='energy':
                if revision!=s['revision']:reject(409)
                enable=action=='energy-on'
                if enable!=s['enabled']:
                    s.update(enabled=enable,revision=revision+1,record=None,last=s['last'],since=now if enable else 0)
                    store.save(s)
            out={'revision':s['revision'],'now':now,'until':s['until']}
            if not s['enabled']:return dict(out,state='off')
            if not s['record']:return dict(out,state='waiting')
            return dict(out,state='live' if -5<=now-s['last']<=35 else 'stale',record=s['record'])
    except (PermissionError,FileNotFoundError):
        if device is not None:reject(403)
        return linked
    except (ValueError,OSError,KeyError,TypeError):
        reject(503)


# The same repository instance as the authenticated desktop/web cloud library.
# Only a verified mini identity can read its own index. Never accept owner or file paths.
# A drill-down is a projection, not a new run. It is pinned to a specific owner-checked
# package and proposal, including for identically numbered proposals on different meters.
def selection_key(package_sha, combined, row):
    import hashlib, json
    return hashlib.sha256(json.dumps([package_sha,combined,row],sort_keys=True,
                          separators=(',',':')).encode()).hexdigest()


def _expect(condition):
    if not condition:
        raise ValueError('unavailable result')


def _one(seq):
    a,=seq
    return a


def _number(value):
    if value is None:
        return None
    _expect(isinstance(value,str) and len(value)<=192 and re.fullmatch(r'-?\d+(?:\.\d+)?',value))
    return value


def _cell(record):
    if not record or record.get('status')!='COMPLETE':
        return None
    return _number(record.get('value'))


def _metrics(data, market):
    keys=['projectIrr','equityIrr','projectNpv','equityNpv','projectPayback','equityPayback']
    if not market:
        keys.extend(['projectDynamicPayback','equityDynamicPayback'])
    return {k:_cell(data.get(k)) for k in keys}


class _SavedView:
    """Resolve only the selected paths in the desktop codec. No file extraction, inputs or hourly vectors."""
    def __init__(self,z,manifest):
        self.z=z
        self.raw=manifest
        fmt=manifest.get('storageFormat')
        self.packed=fmt is not None
        self.shared=fmt=='YHC_PROJECT_SHARED_V1'
        self.cached={}
        self.remaining=12*1024*1024
        self.steps=150000
        if self.packed:
            _expect(self.shared or fmt in ('YHC_PROJECT_ARCHIVE_PACK_V1','YHC_PROJECT_ARCHIVE_PACK_V2'))
            _expect(0<manifest['logicalBytes']<=268435456 and re.fullmatch('[a-f0-9]{64}',manifest['logicalSha256']))
            self.keys=set(manifest['blockIds'] if self.shared else manifest['blocks'])
            _expect(len(self.keys)<=16384)

    def block(self,key):
        import base64, hashlib, json, zlib
        _expect(key in self.keys and re.fullmatch('[a-f0-9]{64}',key))
        if key in self.cached:
            return self.cached[key]
        _expect(len(self.cached)<1200)
        if self.shared:
            info=self.z.getinfo('blocks/'+key)
            _expect(info.file_size<=3*1024*1024)
            spec=json.loads(self.z.read(info))
        else:
            spec=self.raw['blocks'][key]
        size=spec['decodedBytes']
        encoding=spec['encoding']
        _expect(encoding in ('tree-v1','columns-v1','json-array-v1') and type(size) is int
                and 0<size<=min(self.remaining,2*1024*1024))
        self.remaining-=size
        decoder=zlib.decompressobj(-15)
        payload=decoder.decompress(base64.b64decode(spec['data'],validate=True),size+1)
        _expect(decoder.eof and not decoder.unused_data and len(payload)==size and
                hashlib.sha256(encoding.encode()+b'\0'+payload).hexdigest()==key)
        value=json.loads(payload)
        if encoding=='columns-v1':
            names,values=value
            _expect(0<len(names)<=128 and sorted(set(names))==names and len(values)<=10000)
            _expect(all(len(v)==len(names) for v in values))
            value={'a':[{'o':{k:{'v':cell} for k,cell in zip(names,v)}} for v in values]}
        elif encoding=='json-array-v1':
            _expect(isinstance(value,list) and len(value)<=10000)
            value={'a':[{'v':v} for v in value]}
        self.cached[key]=value
        return value

    def node(self,obj):
        self.steps-=1
        _expect(self.steps>=0)
        for _ in range(10):
            if not self.packed:
                return ('a' if isinstance(obj,list) else 'o' if isinstance(obj,dict) else 'v'),obj
            _expect(type(obj) is dict and len(obj)==1)
            kind,v=next(iter(obj.items()))
            if kind=='r':
                obj=self.block(v)
                continue
            _expect(kind=='o' and type(v) is dict or kind=='a' and type(v) is list or
                    kind=='v' and not isinstance(v,(dict,list)))
            return kind,v
        raise ValueError('depth')

    def get(self,*keys):
        item=self.raw['root'] if self.packed else self.raw
        for k in keys:
            kind,value=self.node(item)
            _expect(kind==('a' if type(k) is int else 'o'))
            item=value[k]
        return self.node(item)[1]

    def expand(self,obj,depth=0):
        _expect(depth<=20)
        kind,value=self.node(obj)
        if kind=='o':
            return {k:self.expand(v,depth+1) for k,v in value.items()}
        if kind=='a':
            return [self.expand(v,depth+1) for v in value]
        return value

    def plain(self,*keys):
        parent=self.get(*keys[:-1])
        return self.expand(parent[keys[-1]])


def _energy(v,path,models):
    from decimal import Decimal, localcontext
    fields=(('PV','generationKwh','PV','光伏发电'),('WIND','generationKwh','WIND','风电发电'),
            ('STORAGE','totals','storageChargeKwh','储能充电'),('STORAGE','totals','storageDischargeKwh','储能放电'),
            ('CHARGING','totals','chargingDeliveredKwh','充电桩充电'),('DIESEL','generationKwh','DIESEL','柴油发电'))
    def kwh(src):
        if src is None or type(src) is str:
            return _number(src)
        a,b=src['numerator'],src['denominator']
        _expect(all(isinstance(x,str) and len(x)<=256 and re.fullmatch('-?[0-9]+',x) for x in (a,b)) and int(b)>0)
        with localcontext() as ctx:
            ctx.prec=36
            return _number(format(Decimal(a)/Decimal(b),'.6f'))
    if not v.get(*path,'years'):
        return []
    _expect(v.get(*path,'years',0,'year')==1)
    months=(*path,'years',0,'months')
    result=[]
    _expect(len(v.get(*months))<=12)
    for i in range(len(v.get(*months))):
        at=(*months,i)
        month=v.get(*at,'month')
        _expect(re.fullmatch('[0-9]{4}-(?:0[1-9]|1[012])',month))
        readings=[]
        for model,group,key,label in fields:
            if model in models:
                record=v.get(*at)
                value=v.plain(*at,group,key) if group in record and key in v.get(*at,group) else None
                readings.append(dict(label=label,value=kwh(value)))
        result.append(dict(month=month,values=readings))
    return result


def _financial(view,years):
    _expect(view['status']=='COMPLETE' and len(view['tables'])<=16)
    tables=[]
    def label(value):
        _expect(isinstance(value,str) and 0<len(value)<=72 and not re.search(r'[<>\x00-\x1f]',value))
        return value
    for table in view['tables']:
        rows=[]
        _expect(len(table['rows'])<=120)
        for row in table['rows']:
            _expect(re.fullmatch(r'[a-zA-Z0-9._-]{1,96}',row['lineId']) and len(row['cells'])==years+1)
            rows.append(dict(code=row['lineId'],label=label(row['label']),unit=label(row['unit']),
                             values=[_cell(x) for x in row['cells']]))
        if rows:
            tables.append(dict(label=label(table['label']),rows=rows))
    return tables


def _point(view,market):
    physical_id,finance_id=(view.get('calculation','selection','actual',k+'RequestId') for k in ('physical','finance'))
    records=('calculation','records')
    p=(*records,physical_id,'result')
    f=(*records,finance_id,'result')
    _expect(physical_id!=finance_id and view.get(*p,'requestId')==physical_id and view.get(*f,'requestId')==finance_id)
    _expect(view.get(*records,finance_id,'operation')=='MODEL_FINANCIAL_STATEMENTS_V1')
    _expect(view.get(*records,physical_id,'operation')=='COUPLED_FORMAL_FIRST_YEAR_V1')
    for field in ('runId','inputSha256'):
        _expect(view.get(*p,field)==view.get(*f,'runIdentity',field))
    labels={'PV':'光伏','WIND':'风电','STORAGE':'储能','CHARGING':'充电','DIESEL':'柴油发电'}
    capacities=[]
    models=[]
    for i in range(len(view.get(*p,'models'))):
        m=(*p,'models',i)
        code=view.get(*m,'modelCode')
        _expect(code in labels and code not in models)
        models.append(code)
        for field,unit in [('capacityKw','kW'),('capacityKwh','kWh')]:
            if field in view.get(*m,'physical'):
                value=_number(view.get(*m,'physical',field))
                if value is not None:
                    capacities.append(dict(label=labels[code],value=value,unit=unit))
    years=view.get(*f,'evaluation','operatingYears')
    _expect(type(years) is int and 0<years<=100 and years==view.get(*p,'projection','operatingYears'))
    group=(*f,'cashViews' if market else 'views')
    slot=_one(i for i in range(len(view.get(*group))) if view.get(*group,i,'scopeCode')=='COMBINED')
    combined=view.plain(*group,slot)
    return dict(years=years,discount=_number(view.get(*f,'evaluation','discountRate')),
        capacities=capacities,metrics=_metrics(combined['metrics'],market),
        tables=_financial(combined,years),months=_energy(view,(*p,'projection'),models))


def _proposal_result(z,rows,labels,root,row,multi,info,meter):
    import hashlib, json
    market=row['basis']=='MARKET'
    _expect(row['basis'] in ('MARKET','INVESTOR'))
    display=json.loads(row['display_json'])
    if multi:
        members=json.loads(row['sources_json'])
        _expect(2<=len(members)<=128 and len(display)==len(members))
        ids=[s['workspaceId'] for s in members]
        _expect(root not in ids and len(set(ids))==len(ids) and set(ids)<=labels.keys())
        _expect(0<=meter<=len(ids))
    else:
        _expect(meter==0)
        members=[dict(workspaceId=row['project_id'],projectVersionId=row['project_version_id'],
                      archiveSha256=row['archive_sha256'],draftRevision=row['draft_revision'])]
    versions=rows('project_version')
    archives=rows('project_coupling_archive')
    result=dict(basis=row['basis'],number=info['number'],scope=info['scope'],at=info['at'],
                members=[labels[s['workspaceId']] for s in members] if multi else [],metrics={})
    for index,source in enumerate(members,1):
        scope=source['workspaceId']
        version=source['projectVersionId']
        v=_one(x for x in versions if x['project_version_id']==version)
        a=_one(x for x in archives if x['project_version_id']==version)
        raw=a['payload_json']
        _expect(v['project_id']==scope and v['saved_at']==a['created_at'] and a['schema_version']==1)
        _expect(hashlib.sha256(raw.encode()).hexdigest()==a['payload_sha256']==source['archiveSha256'])
        view=_SavedView(z,json.loads(raw))
        _expect(view.get('schemaVersion')==1 and view.get('projectId')==scope and
                view.get('projectVersionId')==version and view.get('createdAt')==a['created_at'])
        revision=source['draftRevision']
        _expect(type(revision) is int and revision>0 and revision==view.get('draftRevision'))
        if not multi or meter==index:
            point=_point(view,market)
            cached=display[index-1] if multi else display
            _expect(cached['capacities']==point['capacities'])
            if not multi:
                _expect(cached.get('irr')==point['metrics']['projectIrr'] and
                        cached.get('payback')==point['metrics']['projectPayback' if market else 'projectDynamicPayback'])
            result.update(point,revision=revision,scope=labels[scope])
    if multi and not meter:
        # No addition on the phone. Pre-confirmation rows have no qualifying receipt.
        receipt=display[0].get('totalMetrics') or {}
        if (receipt.get('method')=='yhc_finance.cashflow_metrics/1'
                and re.fullmatch('[a-f0-9]{64}',receipt.get('kernelSha256',''))):
            result['metrics']=_metrics(receipt['market' if market else 'investor'],market)
    _expect(len(json.dumps(result,ensure_ascii=False).encode())<=768*1024)
    return result

def plan_index(path, project, deep, package_sha='', result_key=None, meter=0, page=0):
    import zipfile
    from ..cloud_project import read_metadata
    meta = read_metadata(path)
    if meta.get('format') != 'YHC_DESKTOP_PROJECT_V1' or meta.get('projectId') != str(project):
        raise ValueError('project')
    name = meta.get('name') or ''
    if not isinstance(name,str):
        raise ValueError('name')
    item = dict(projectId=str(project), name=name.strip()[:120] or '未命名项目')
    if not deep:
        return item
    item.update(files=len(meta.get('attachments',[])), missing=len(meta.get('missingAttachments',[])),plans=None)
    if result_key is not None:
        import hashlib
        from ..cloud_project import MAX_PACKAGE_BYTES
        _expect(0<path.stat().st_size<=MAX_PACKAGE_BYTES)
        with path.open('rb') as src:
            check=hashlib.sha256()
            for chunk in iter(lambda:src.read(256*1024),b''):
                check.update(chunk)
            _expect(check.hexdigest()==package_sha)
            src.seek(0)
            with zipfile.ZipFile(src) as z:
                _expect(len(z.namelist())==len(set(z.namelist())))
                return _saved_rows(z,item,project,package_sha,result_key,meter)
    with zipfile.ZipFile(path) as zip_file:
        return _saved_rows(zip_file,item,project,package_sha,None,0,page)


def _saved_rows(zip_file,item,project,package_sha,result_key,meter,page=0):
    import json
    from datetime import datetime, timezone
    def rows(table):
        key = 'records/'+table+'.jsonl'
        if key not in zip_file.namelist():
            return None
        info = zip_file.getinfo(key)
        if info.file_size>(32 if table=='project_coupling_archive' else 8)*1024*1024:
            raise ValueError('too large')
        with zip_file.open(info) as member:
            return [json.loads(line) for line in member if line.strip()]
    try:
        standard=rows('project_proposal')
        combined=rows('project_meter_proposal')
        if standard is None and combined is None:
            return item
        labels={str(project):'项目'}
        for v in rows('project_meter_scope') or []:
            if v['root_project_id']!=str(project) or type(v['ordinal'])!=int or v['ordinal']<1:
                raise ValueError('scope')
            _expect(v['workspace_id'] not in labels and '计量点 '+str(v['ordinal']) not in labels.values())
            labels[v['workspace_id']]='计量点 '+str(v['ordinal'])
        result=[]
        selected=[]
        for multi, records in [(False,standard),(True,combined)]:
            for row in records or []:
                if row['project_id'] not in labels or multi and row['project_id']!=str(project):
                    raise ValueError('scope')
                scope='计量点合计' if multi else labels[row['project_id']]
                if type(row['number'])!=int or not 0<row['number']<=9007199254740991:
                    raise ValueError('number')
                when=datetime.fromisoformat(row['adopted_at'])
                if not when.tzinfo:
                    raise ValueError('time')
                entry=dict(scope=scope,number=row['number'],at=int(when.astimezone(timezone.utc).timestamp()),
                           resultKey=selection_key(package_sha,multi,row),basis=row.get('basis') if row.get('basis') in ('INVESTOR','MARKET') else None)
                result.append(entry)
                if result_key is not None and result_key==entry['resultKey']:
                    selected.append((row,multi,entry))
        if result_key is not None:
            return dict(result=_proposal_result(zip_file,rows,labels,str(project),*_one(selected),meter))
        result.sort(key=lambda x:x['at'],reverse=True)
        page=min(page,max(0,(len(result)-1)//100))
        item.update(plans=result[page*100:(page+1)*100],total=len(result),page=page)
    except (KeyError,TypeError,ValueError,OverflowError,RecursionError):
        if result_key is not None:
            raise
        # Legacy or incomplete packages have no verifiable proposal index.
        pass
    return item


async def project_library(web,owner,project_id,result_key=None,meter=0,page=0):
    import zlib
    from uuid import UUID
    from zipfile import BadZipFile
    import asyncpg
    errors=(asyncpg.PostgresError,asyncpg.InterfaceError,OSError,ValueError,TypeError,KeyError,
            AttributeError,RuntimeError,RecursionError,BadZipFile,HTTPException)
    source=getattr(web,'mini_project_reader',None)
    async def plans():
        if source is None:
            raise RuntimeError('offline')
        state=await source.state(owner)
        temporary={UUID(str(x['projectId'])) for x in state.get('temporaryProjects',[])}
        active=[p for p in dict.fromkeys(UUID(str(v)) for v in state['uploadedProjectIds']) if p not in temporary]
        web_ids={UUID(str(v)) for v in state.get('webProjectIds',[])}
        limit=asyncio.Semaphore(4)
        async def one(project):
            async with limit:
                pack=await source.package(owner,project)
                if not pack:
                    return None
                path,sha=pack
                if not re.fullmatch('[a-f0-9]{64}',sha) or path.is_symlink():
                    raise ValueError('unavailable')
                try:
                    row=await asyncio.to_thread(plan_index,path,project,project_id is not None,sha,result_key,meter,page)
                    if result_key is not None:
                        _expect('result' in row)
                except (KeyError,IndexError,AttributeError,TypeError,ValueError,OverflowError,RecursionError,
                        ArithmeticError,zlib.error,BadZipFile,RuntimeError) as err:
                    if result_key is not None:
                        raise ValueError('unavailable') from err
                    return None
                row['source']='H5' if project in web_ids else 'DESKTOP'
                return row
        if project_id is not None:
            key=UUID(project_id)
            return await one(key) if key in active else None
        async def safe(key):
            try:
                return await one(key)
            except errors:
                return None
        result=await asyncio.gather(*(safe(key) for key in active))
        return dict(plans=[v for v in result if v],plansState='partial' if None in result else 'ok')
    try:
        result=await asyncio.wait_for(plans(),timeout=6)
    except ValueError:
        if result_key is not None:
            raise HTTPException(409,'SAVED_RESULT_UNAVAILABLE',headers=SAFE) from None
        if project_id is not None:
            raise HTTPException(503,'MINI_PROJECT_UNAVAILABLE',headers=SAFE) from None
        result=dict(plans=[],plansState='error')
    except errors:
        if project_id is not None:
            raise HTTPException(503,'MINI_PROJECT_UNAVAILABLE',headers=SAFE) from None
        result=dict(plans=[],plansState='error')
    if project_id is not None:
        if result is None:
            raise HTTPException(404,'MINI_PROJECT_NOT_FOUND',headers=SAFE)
        if result_key is not None:
            return dict(state='result',projectId=project_id,resultKey=result_key,meter=meter,result=result['result'])
        return dict(state='project',item=result)
    result.update(state='projects',energy=None,energyState='error',ttl=60)
    try:
        # Use the existing, independently revocable simulation lease. No sample fallback.
        view=await asyncio.to_thread(energy_dispatch,'energy',owner)
        mode=view['state']
        if mode in ('live','stale','waiting'):
            record=view.get('record') or {}
            result.update(energy=dict(name=record.get('company') or '企业能碳项目',end=record.get('end')),
                          ttl=max(1,min(60,view['until']-view['now'])))
        result['energyState']=mode
    except errors:
        pass
    return result


def selected_channel(channels, topic):
    value=channels.get(topic) if isinstance(channels,dict) else None
    return value if value in ('mini','service') and topic in ('account','project','article','alarm') else 'off'


def attach_preferences(router,web):
    if not web.mini_product:
        return
    # Production serves the account and its messages. Energy and project previews are still on trial.
    trial=web.origin==ORIGIN
    pending={}
    official=web.official

    @router.post(PREFIX+'/choice')
    async def choice(request:Request,response:Response,body:Choice|Mirror):
        web.check(request)
        response.headers.update(SAFE)
        def refuse(code='MINI_CHOICE_INVALID',status=422):
            raise HTTPException(status,code,headers=SAFE)
        if not trial and body.action not in ('lookup','register','profile','bind','unbind','channel','consent'):
            refuse('MINI_CHOICE_UNAVAILABLE',404)
        if isinstance(body,Mirror):
            return await asyncio.to_thread(energy_dispatch,'mirror',device=body)
        if (body.projectId is not None)!=(body.action in ('project','result')):refuse()
        if body.planPage is not None and body.action!='project':refuse()
        if (body.resultKey is not None)!=(body.action=='result'):refuse()
        if body.meter is not None and body.action!='result':refuse()
        if (body.revision is not None)!=(body.action in ('energy-on','energy-off')):refuse()
        if (body.topic is not None)!=(body.action=='channel') or (body.via is not None)!=(body.action=='channel'):
            refuse()
        if (body.templates is not None)!=(body.action=='consent'):refuse()
        if (body.action in ('profile','register')) != bool((body.nickname or '').strip()):
            refuse()
        if body.invite is not None and body.action!='register':refuse()
        if not web.mini_exchange:refuse('MINI_LOGIN_UNAVAILABLE',503)
        try:
            web.accounts.throttle('mini-choice:'+request_address(request))
            who=await asyncio.to_thread(web.mini_exchange,body.code)
        except AccountError as err:
            refuse(err.code,err.status)
        except WechatIdentityError:
            refuse('MINI_LOGIN_REJECTED',401)
        web.mini_member(who)
        args={'appId':MINI,'openId':who.open_id}
        async def db(action,**payload):
            return await web.call(official.repository.call,'mini-'+action,{**args,**payload})
        async def messages(action,**payload):
            return await web.call(official.repository.call,'message-'+action,{**args,**payload})
        if body.action=='lookup':
            found=await db('lookup')
            return {'state':'known' if found.get('displayName') else 'register',
                    'nickname':found.get('displayName','')}
        if body.action=='register':
            await web.call(partial(official.mini_action,invite=body.invite),'register-self',who,None,body.nickname.strip())
            return {'state':'registered'}
        owner=await web.call(official.mini_owner,who)
        if body.action in ('projects','project','result'):
            return await project_library(web,owner,body.projectId,body.resultKey,body.meter or 0,body.planPage or 0)
        if body.action in ('energy','energy-on','energy-off'):
            return await asyncio.to_thread(energy_dispatch,body.action,owner,body.revision)
        if body.action=='profile':
            return await db('profile',displayName=body.nickname.strip())
        if body.action=='bind':
            # Match only the two live proofs initiating this explicit notification binding.
            # A UnionID is never an account lookup key and is not persisted.
            if not who.union_id:refuse('MINI_SAME_WECHAT_UNAVAILABLE',409)
            now=monotonic()
            for key in list(pending):
                if pending[key][0]<=now:pending.pop(key,None)
            if len(pending)>=64:refuse('MINI_BUSY',429)
            state=secrets.token_hex(24)
            try:url=official.identity.official_account_authorization(web.origin+PREFIX+'/notice-callback',state)
            except WechatIdentityError:refuse('MINI_SERVICE_UNAVAILABLE',503)
            pending[token_hash(state)]=(now+180,args,token_hash(who.union_id))
            return {'url':url}
        if body.action=='unbind':
            await messages('unbind')
            return {'state':'unbound'}
        if body.action=='consent':
            # What the person just allowed in WeChat's own dialog. WeChat itself refuses a send without it.
            await messages('consent',templates=body.templates)
            return {'state':'allowed'}
        if body.via=='service':
            recipient=(await db('destination')).get('serviceId')
            if not recipient:refuse('MINI_FOLLOW_REQUIRED',409)
            try:
                subscribed,union=await asyncio.to_thread(official.identity.official_account_follow,
                    WechatIdentity(SERVICE,recipient,None))
            except WechatIdentityError:refuse('MINI_SERVICE_UNAVAILABLE',503)
            if not subscribed:
                await messages('unbind')
                refuse('MINI_FOLLOW_REQUIRED',409)
            if not union or not who.union_id or union!=who.union_id:refuse('MINI_SAME_WECHAT_UNAVAILABLE',409)
        return {'channels':(await messages('channel',topic=body.topic,via=body.via))['channels']}

    @router.get(PREFIX+'/notice-callback',include_in_schema=False)
    async def callback(request:Request,state:str='',code:str=''):
        web.check(request)
        def page(text,follow=False):
            link=('<p><a href="'+PROFILE_URL+'">打开源和储服务号</a></p>' if follow else '')
            return HTMLResponse('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>通知接收设置</title><h3>服务号通知</h3><p>'+text+'</p>'+link,headers=SAFE)
        record=pending.pop(token_hash(state),None) if re.fullmatch('[a-f0-9]{48}',state) else None
        if not record or record[0]<=monotonic() or not re.fullmatch('[a-zA-Z0-9_-]{1,256}',code):
            return page('本次设置未完成，请返回小程序重新操作。')
        until,args,expected=record
        try:
            linked=await asyncio.to_thread(official.identity.official_account_identity,code)
            if linked.app_id!=SERVICE:return page('服务号不匹配。')
            followed,union=await asyncio.to_thread(official.identity.official_account_follow,linked)
            if not followed:return page('请关注后返回小程序，再点一次「核验关注」。',True)
            if not union or not secrets.compare_digest(expected,token_hash(union)) or monotonic()>=until:
                return page('无法核实两个入口是否为同一微信，未绑定。')
            await web.call(official.repository.call,'mini-follow',{**args,'serviceId':linked.open_id})
        except (WechatIdentityError,HTTPException):
            return page('未能核验关注，原设置已保留。')
        return page('已核验本人关注。请返回小程序选择需要的通知，未自动订阅。')
