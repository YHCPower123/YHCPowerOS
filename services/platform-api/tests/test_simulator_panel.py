import json
import os
from pathlib import Path
import pytest
from fastapi import FastAPI,HTTPException
from fastapi.testclient import TestClient
from yhcpower_platform.energy_fleet.routes import attach, BASE
from yhcpower_platform.energy_fleet.store import Fleet
from yhcpower_platform.energy_fleet.model import Config, demo

REF=Path(os.environ["YHC_SIM_TEST_REF"]) if 'YHC_SIM_TEST_REF' in os.environ else None
pytestmark=pytest.mark.skipif(not REF or not REF.is_file(),reason='fixture required')

class TestAccess:
    async def require(self,request,feature,op,country):
        if not request.headers.get('x-case'): raise HTTPException(401)
        assert country=='CN' and op=='MAINTAIN'
    async def require_platform_administrator(self,request):
        user=request.headers['x-case']
        if user not in ('test-a','test-b'): raise HTTPException(403)
        return {'subject':{'user':{'userId':user}}}

def packet():
    return dict(config={'name':'实验线','seconds':900,'wind':50},equipment={'kva':630,'chargers':3},
        table={'kind':'counter','stamp':'reading','labels':['总表','分表'],
        'csv':'2024-02-29 23:45,101.12,901\n2024-03-01 00:00,103.12,902\n2024-03-01 00:15,105.12,902'})

def test_stream(tmp_path):
    app=FastAPI()
    attach(app,TestAccess(),tmp_path,REF)
    with TestClient(app) as c:
        assert c.get(BASE+'/points').status_code==401
        c.headers['x-case']='ordinary'
        assert c.get(BASE+'/points').status_code==403
        c.headers['x-case']='test-a'
        defs=c.get(BASE+'/points').json()['modules']
        assert len(defs)==12
        keys=[k['key'] for d in defs for k in d['points']]
        assert len(set(keys))==len(keys)>=72
        data=packet()
        r=c.post(BASE,json=data)
        assert r.status_code==200,r.text
        a,b=r.json()['ids']
        assert len(c.get(BASE).json()['items'])==3
        data['table']['labels']=['A','分表']
        assert c.post(BASE,json=data).status_code==422
        assert len(c.get(BASE).json()['items'])==3
        db=Fleet(tmp_path,REF)
        for uid,v in [(a,[8,8]),(b,[4,0])]:
            db.action('test-a',uid,'start',1)
            db.tick(1)
            db.tick(901)
            f=c.get(BASE+'/'+uid+'/frames').json()['frames']
            assert [x['load'] for x in f]==v
            assert f[0]['interval']=='2024-02-29T23:45'
            assert f[1]['points']['meter.kwh']==sum(v)/4
            assert f[1]['points']['ev.guns']<=3
            assert f[0]['points']['grid.rating']==630
            assert set(f[0]['points'])==set(keys)
            assert f[1]['points']['gas.total']==f[1]['total']['gas']
            assert c.get(BASE+'/'+uid+'/frames?after=1').json()['frames']==f[1:]
            assert c.get(BASE+'/'+uid+'/frames?after=2').json()['frames']==[]
            assert Fleet(tmp_path,REF).history('test-a',uid)==f
        c.headers['x-case']='test-b'
        assert c.get(BASE+'/'+a+'/frames').status_code==404
        assert c.post(BASE+'/'+a+'/replay').status_code==404
        assert len(c.get(BASE).json()['items'])==1

def test_import_errors(tmp_path):
    app=FastAPI()
    attach(app,TestAccess(),tmp_path,REF)
    with TestClient(app) as c:
        c.headers['x-case']='test-a'
        for value in ('', '900', '-1', 'NaN', '1e8', '=1', '902,9'):
            p=packet()
            p['table']['csv']=p['table']['csv'].replace('902',value)
            assert c.post(BASE,json=p).status_code==422
        for e in ({'kva':0},{'chargers':1.5},{'voltage':-1},{'kw':1}):
            assert c.post(BASE,json=dict(packet(),equipment=e)).status_code==422
        for t in ({'stamp':'end'}, {'labels':['a','a']},{'csv':packet()['table']['csv'].replace('00:15','00:30')}):
            assert c.post(BASE,json=dict(packet(),table={**packet()['table'],**t})).status_code==422
        assert len(c.get(BASE).json()['items'])==1
        p=packet()
        p['table'].update(stamp='end',kind='kwh')
        uid=c.post(BASE,json=p).json()['ids'][0]
        f=Fleet(tmp_path,REF)
        f.action('test-a',uid,'start',0)
        f.tick(1)
        assert f.history('test-a',uid)[0]['interval']=='2024-02-29T23:30'
        assert f.history('test-a',uid)[0]['load']==404.48

def test_past_and_shutdown(tmp_path):
    f=Fleet(tmp_path,REF)
    f.setup(False)
    mid=f.add('a',Config('旧实例',kw=0,kwh=0,pv=0,gas=0),demo())['id']
    f.action('a',mid,'start',1)
    f.tick(1)
    with f.db(True) as db:
        d=json.loads(db.execute('select frame from broadcast').fetchone()[0])
        d.pop('points')
        db.execute('update broadcast set frame=?',(json.dumps(d),))
    g=Fleet(tmp_path,REF);g.setup(False)
    g.tick(6)
    older,newer=g.history('a',mid)
    assert older==d
    assert newer['points']['ess.soc'] is None
    assert newer['points']['pv.ac'] is None
    assert newer['points']['gas.flow'] is None
    assert newer['seq']==2 and newer['total']['load']>older['total']['load']
