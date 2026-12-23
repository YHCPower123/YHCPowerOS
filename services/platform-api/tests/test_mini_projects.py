"""Offline, synthetic, same WebLogin and cloud project read contract."""
import json
from types import SimpleNamespace
from uuid import UUID,uuid4
from zipfile import ZipFile
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from test_mini_product_entry import Fake, StagingWechatLogin, WebLogin, ORIGIN
from yhcpower_platform.cloud_project import create_cloud_project_router
from yhcpower_platform.identity_oem import mini_notifications as n

@pytest.fixture
def library(tmp_path,monkeypatch):
    f=Fake()
    f.owner,f.project,f.temp,f.other,f.web=[uuid4() for _ in range(5)]
    f.requests=[]
    f.approved=f.owner
    async def member(who):
        assert who is f.identity
        return f.owner
    official=StagingWechatLogin(f,identity=f,mini_product=True)
    official.mini_owner=member
    app=FastAPI()
    web=WebLogin(official,f,ORIGIN,mini_exchange=f.mini_program_identity)
    app.include_router(web.router())
    f.items=[f.project,f.temp,f.web]
    async def state(owner):
        if getattr(f,'offline',False):raise TimeoutError
        return dict(uploadedProjectIds=list(map(str,f.items)) if owner==f.approved else [],
                    webProjectIds=[str(f.web)],temporaryProjects=[dict(projectId=str(f.temp))])
    async def package(owner,uid):
        assert owner==f.approved and uid in (f.project,f.web)
        f.requests.append(uid)
        return tmp_path/(str(uid)+'.zip'),'a'*64
    def store(uid,wrong=False):
        with ZipFile(tmp_path/(str(uid)+'.zip'),'w') as package:
            package.writestr('project.json',json.dumps(dict(format='YHC_DESKTOP_PROJECT_V1',
                name='网页方案' if uid==f.web else '中山光储',projectId=str(f.temp if wrong else uid),
                attachments=[dict(name='DO-NOT-SEND')],missingAttachments=[])))
            if uid==f.web:return
            scope=str(uuid4())
            package.writestr('records/project_meter_scope.jsonl',json.dumps(dict(root_project_id=str(uid),workspace_id=scope,ordinal=2,number='DO-NOT-SEND')))
            for key,proj in [('project_proposal',scope),('project_meter_proposal',str(uid))]:
                package.writestr('records/'+key+'.jsonl',json.dumps(dict(project_id=proj,number=1,adopted_at='2026-12-01T00:03:00.000Z',
                  settings_json='DO-NOT-SEND',basis='INVESTOR',display_json='DO-NOT-SEND')))
    f.store=store
    store(f.project);store(f.web)
    app.include_router(create_cloud_project_router(f,SimpleNamespace(state=state,package=package),web))
    client=TestClient(app,base_url=ORIGIN,headers={'origin':ORIGIN})
    def pull(action='projects',**kw):
        return client.post(n.PREFIX+'/choice',json=dict(code='synthetic',action=action,**kw))
    f._mini_test_repo=web.mini_project_reader
    f.pull=pull
    f.mode='live'
    def energy(action,owner,*_):
        assert action=='energy'
        if owner!=f.approved:return dict(state='unlinked')
        if f.mode=='failed':raise OSError
        return dict(state=f.mode,record=dict(company='智造一厂',end=1797759095,private='DO-NOT-SEND'),until=1797759135,now=1797759097)
    monkeypatch.setattr(n,'energy_dispatch',energy)
    return f

def test_both_groups_and_no_payload(library):
    f=library
    resp=f.pull()
    assert resp.status_code==200 and resp.headers['cache-control']=='no-store'
    assert 'DO-NOT-SEND' not in resp.text and str(f.temp) not in resp.text
    assert [v['name'] for v in resp.json()['plans']]==['中山光储','网页方案']
    assert resp.json()['energy']['name']=='智造一厂'
    assert f.requests==[f.project,f.web]
    assert not f.history
    detail=f.pull('project',projectId=str(f.project))
    assert detail.status_code==200 and 'DO-NOT-SEND' not in detail.text
    assert sorted(row['scope'] for row in detail.json()['item']['plans'])==['计量点 2','计量点合计']
    assert f.pull('project',projectId=str(f.web)).json()['item']['plans'] is None

def test_no_owner_or_temporary_or_read_after_revoke(library):
    f=library
    for extra in [dict(owner=str(f.other)),dict(projectId=str(f.other)),dict(topic='article'),dict(via='mini'),dict(revision=1)]:
        assert f.pull(**extra).status_code==422
    for uid in [f.other,f.temp]:
        assert f.pull('project',projectId=str(uid)).status_code==404
    assert not f.requests
    f.owner=f.other
    r=f.pull()
    assert r.json()['plans']==[] and r.json()['energy'] is None
    assert f.pull('project',projectId=str(f.project)).status_code==404
    assert not f.requests

@pytest.mark.parametrize('mode',['off','unlinked','failed','waiting','stale'])
def test_energy_only_when_approved(library,mode):
    f=library;f.mode=mode
    d=f.pull().json()
    assert len(d['plans'])==2 and d['energyState']==('error' if mode=='failed' else mode)
    assert bool(d['energy'])==(mode in ('waiting','stale'))

def test_isolated_failure(library):
    f=library;f.store(f.project,True)
    d=f.pull().json()
    assert len(d['plans'])==1 and d['plansState']=='partial' and d['energy']
    f.offline=True
    d=f.pull().json()
    assert d['plansState']=='error' and d['energy']
