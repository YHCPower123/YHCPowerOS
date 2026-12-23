"""Only use synthetic ZIPs or the repo-approved, hash-pinned synthetic engine artifact."""
import hashlib
import json
import os
import re
from pathlib import Path
from uuid import uuid4, UUID
from zipfile import ZipFile

import pytest
from test_mini_projects import library
from yhcpower_platform.identity_oem import mini_notifications as n


def sha(b):
    return hashlib.sha256(b).hexdigest()


def test_account_and_scope(library):
    f=library
    p=str(f.project)
    rows=f.pull('project',projectId=p).json()['item']['plans']
    assert len(rows)==2
    assert len({r['resultKey'] for r in rows})==2
    for r in rows:
        args=dict(projectId=p,resultKey=r['resultKey'])
        assert f.pull('result',**args).status_code==409  # incomplete legacy fixture
        assert f.pull('result',**args,owner=str(f.other)).status_code==422
        assert f.pull('result',**args,meter=-1).status_code==422
        assert f.pull('project',**args).status_code==422
        assert f.pull('result',projectId=str(f.temp),resultKey=args['resultKey']).status_code==404
    assert f.pull('result',projectId=p).status_code==422
    f.items=[]
    assert f.pull('result',**args).status_code==404
    assert not f.history


def case(tmp_path,confirmed=True):
    root=str(uuid4())
    ids=[str(uuid4()),str(uuid4())]
    rows={k:[] for k in ('project_proposal','project_meter_scope','project_meter_proposal','project_version','project_coupling_archive')}
    members=[]
    display=[]
    metric={'projectIrr':{'status':'COMPLETE','value':'0.1523'}}
    for i,scope in enumerate(ids):
        v=str(uuid4())
        at='2026-10-20T00:00:00Z'
        rows['project_meter_scope'].append(dict(workspace_id=scope,root_project_id=root,ordinal=i+1,number='PRIVATE'))
        rows['project_version'].append(dict(project_id=scope,project_version_id=v,saved_at=at))
        identity={'runId':'X','inputSha256':'a'*64}
        physics=dict(**identity,requestId='p',models=[dict(modelCode='PV',physical={'capacityKw':str(50+i)})],
                     projection=dict(operatingYears=1,years=[dict(year=1,months=[])]))
        view=dict(scopeCode='COMBINED',status='COMPLETE',metrics=metric,tables=[dict(label='全投资现金流量表',sectionId='project_cf',rows=[dict(label='净现金流量',unit='元',lineId='project_cf.net_cashflow',cells=[dict(status='COMPLETE',value='0'),dict(status='COMPLETE',value='-17.12')])])])
        finance=dict(requestId='f',runIdentity=identity,evaluation=dict(operatingYears=1,discountRate='0.05'),views=[view],cashViews=[view])
        calc=dict(selection={'actual':dict(physicalRequestId='p',financeRequestId='f')},
                  records=dict(p=dict(operation='COUPLED_FORMAL_FIRST_YEAR_V1',result=physics),f=dict(operation='MODEL_FINANCIAL_STATEMENTS_V1',result=finance)))
        raw=json.dumps(dict(schemaVersion=1,projectId=scope,projectVersionId=v,createdAt=at,draftRevision=1,calculation=calc,content='PRIVATE'))
        h=sha(raw.encode())
        rows['project_coupling_archive'].append(dict(project_version_id=v,payload_json=raw,payload_sha256=h,schema_version=1,created_at=at))
        members.append(dict(workspaceId=scope,projectVersionId=v,archiveSha256=h,draftRevision=1))
        cap=dict(label='光伏',value=str(50+i),unit='kW')
        display.append(dict(label='PRIVATE',capacities=[cap]))
        rows['project_proposal'].append(dict(proposal_id=str(uuid4()),project_id=scope,number=1,basis='MARKET',adopted_at=at,archive_sha256=h,
              project_version_id=v,draft_revision=1,display_json=json.dumps(dict(capacities=[cap],irr='0.1523',payback=None))))
    if confirmed:
        display[0]['totalMetrics']=dict(method='yhc_finance.cashflow_metrics/1',kernelSha256='a'*64,investor=metric)
    rows['project_meter_proposal'].append(dict(project_id=root,proposal_id=str(uuid4()),number=1,basis='INVESTOR',adopted_at=at,
        sources_json=json.dumps(members),display_json=json.dumps(display)))
    path=tmp_path/'synthetic.zip'
    def write():
        with ZipFile(path,'w') as z:
            z.writestr('project.json',json.dumps(dict(format='YHC_DESKTOP_PROJECT_V1',projectId=root,name='合成测试')))
            for k,values in rows.items():
                z.writestr('records/'+k+'.jsonl','\n'.join(map(json.dumps,values)))
        return sha(path.read_bytes())
    return path,UUID(root),rows,write


@pytest.mark.parametrize('confirmed',[True,False])
def test_two_meters_preserve_basis_no_double_count(tmp_path,confirmed):
    path,uid,rows,write=case(tmp_path,confirmed)
    h=write()
    keys={v['scope']:v['resultKey'] for v in n.plan_index(path,uid,True,h)['plans']}
    assert len(set(keys.values()))==3
    def read(scope,meter=0):
        return n.plan_index(path,uid,True,h,keys[scope],meter)['result']
    group=read('计量点合计')
    assert len(group['members'])==2
    assert bool(group['metrics']) is confirmed
    assert 'PRIVATE' not in str(group)
    assert read('计量点合计',2)['capacities'][0]['value']=='51'
    assert read('计量点 1')['basis']=='MARKET'
    assert read('计量点 1')['tables'][0]['rows'][0]['values']==['0','-17.12']
    with pytest.raises(ValueError):read('计量点合计',3)
    with pytest.raises(ValueError):read('计量点 1',1)
    rows['project_version'][0]['project_id']=str(uid)
    h=write()
    with pytest.raises(ValueError):read('计量点 1')
    keys={v['scope']:v['resultKey'] for v in n.plan_index(path,uid,True,h)['plans']}
    with pytest.raises(ValueError):read('计量点 1')
    with pytest.raises(ValueError):read('计量点合计')


@pytest.mark.skipif(not os.getenv('YHC_FULL_CLOUD_PROTOCOL_FIXTURE'),reason='approved synthetic engine fixture only')
def test_designated_engine_archive():
    path=Path(os.environ['YHC_FULL_CLOUD_PROTOCOL_FIXTURE'])
    h=sha(path.read_bytes())
    assert h=='01f751e30881e8035fb376034ae8a9e5da929cdb5a45882199be9c89448c001f'
    with ZipFile(path) as z:
        uid=UUID(json.loads(z.read('project.json'))['projectId'])
        saved=json.loads(z.read('records/project_proposal.jsonl'))
    key=n.plan_index(path,uid,True,h)['plans'][0]['resultKey']
    with pytest.raises(ValueError):n.plan_index(path,uid,True,'0'*64,key)
    out=n.plan_index(path,uid,True,h,key)['result']
    assert out['basis']=='INVESTOR' and out['revision']==saved['draft_revision']==9
    display=json.loads(saved['display_json'])
    assert out['capacities']==display['capacities']
    assert out['metrics']['projectIrr']==display['irr'] and out['metrics']['projectDynamicPayback']==display['payback']
    assert len(out['tables'])==8 and len(out['months'])==12 and out['years']==25
    assert out['months'][0]['month']=='2026-12'
    flow=next(v for t in out['tables'] for v in t['rows'] if v['code']=='project_cf.net_cashflow')
    assert flow['values'][0]=='-1894945.9248' and len(flow['values'])==26
    assert not re.search('settings_json|<html|projectVersionId|boundRequest|phone|siteAddress|payload_json|attachmentPath',json.dumps(out))
    print('verified',out['revision'],len(out['tables']),len(out['months']),len(json.dumps(out).encode()))
def test_project_owner_drill_down_and_prior_page(tmp_path,library):
    path,uid,rows,write=case(tmp_path)
    prototype=rows['project_proposal'][0]
    for i in range(2,103):
        rows['project_proposal'].append(dict(prototype,proposal_id=str(uuid4()),number=i))
    h=write()
    f=library
    f.items=[uid]
    repo=f._mini_test_repo
    async def package(owner,project):
        assert owner==f.approved and project==uid
        return path,h
    repo.package=package
    project=str(uid)
    first=f.pull('project',projectId=project).json()['item']
    second=f.pull('project',projectId=project,planPage=1).json()['item']
    assert len(first['plans'])==100 and len(second['plans'])==4 and second['page']==1
    assert len(set(row['resultKey'] for row in first['plans']+second['plans']))==104
    pick=second['plans'][0]
    payload=dict(projectId=project,resultKey=pick['resultKey'])
    ok=f.pull('result',**payload)
    assert ok.status_code==200 and ok.headers['cache-control']=='no-store'
    assert ok.json()['result']['number']==pick['number']
    for extra in [dict(planPage=1),dict(meter='0'),dict(meter=False)]:
        assert f.pull('result',**payload,**extra).status_code==422
    f.owner=f.other
    assert f.pull('result',**payload).status_code==404
    f.owner=f.approved
    rows['project_proposal'][0]['draft_revision']+=1
    h=write()
    assert f.pull('result',**payload).status_code==409


def test_wrong_block_and_bad_identity(tmp_path):
    path,uid,rows,write=case(tmp_path)
    def reject():
        h=write()
        key=n.plan_index(path,uid,True,h)['plans'][0]['resultKey']
        with pytest.raises(ValueError):n.plan_index(path,uid,True,h,key)
    a=rows['project_coupling_archive'][0]
    raw=a['payload_json']
    a['payload_json']=raw+' '
    reject()
    body=json.loads(raw)
    body['calculation']['records']['f']['result']['runIdentity']['runId']='wrong'
    a['payload_json']=json.dumps(body)
    a['payload_sha256']=rows['project_proposal'][0]['archive_sha256']=sha(a['payload_json'].encode())
    reject()
    import base64,zlib
    v=n._SavedView(None,dict(storageFormat='YHC_PROJECT_ARCHIVE_PACK_V1',logicalBytes=90,logicalSha256='a'*64,
        blocks={'a'*64:dict(encoding='tree-v1',decodedBytes=2,data=base64.b64encode(zlib.compress(b'{}')[2:-4]).decode())}))
    with pytest.raises(ValueError):v.block('a'*64)
