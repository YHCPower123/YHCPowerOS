"""Offline contract exercise, with no live account, session, commercial gateway or socket."""
from copy import deepcopy
from datetime import datetime, timezone, timedelta
from uuid import uuid4
import json
import os
from pathlib import Path

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from yhcpower_platform.identity_oem.energy_sync import Lease, create_energy_router

class Sessions:
    def __init__(self):
        self.owner, self.tenant = uuid4(), uuid4()
        self.publish = True
        self.member = True
        self.packs = 1
        self.expires = datetime.now(timezone.utc) + timedelta(hours=1)
        self.enabled = True
        self.epoch = uuid4()
        self.site = uuid4()
    async def authenticate(self, request):
        return {"userId": self.owner}
    async def personal_member(self, owner):
        return self.member
    async def resolve(self, request, owner, site):
        return Lease(self.tenant, owner, site, self.epoch, self.expires, self.packs, self.publish) if self.enabled and site == self.site else None

class Memory:
    def __init__(self):
        self.data={}
    async def read(self,key):
        return deepcopy(self.data.get(key))
    async def update(self,key,change):
        candidate,receipt=change(await self.read(key))
        self.data[key]=deepcopy(candidate)
        return receipt

@pytest.fixture
def case():
    s=Sessions()
    repo=Memory()
    app=FastAPI()
    app.include_router(create_energy_router(s,s,s,repo))
    path=f'/api/v2/energy-sync/{s.site}'
    point={"id":str(uuid4()),"name":"总进线","fc":4,"address":6,"format":"int32","order":"ABCD","unit":"kW","offset":0,"scale":0.001}
    dev={"id":str(uuid4()),"name":"合成设备","kind":0,"protocol":"Modbus TCP","port":502,"unitId":1,"seconds":10,"timeout":1500,"points":[point]}
    config={"version":1,"includeHost":False,"includeSeries":True,"devices":[dev]}
    if os.getenv("SYNTHETIC_PLAN"):
        config=json.loads(Path(os.environ["SYNTHETIC_PLAN"]).read_text("utf-8"))
    packet={"base":0,"requestId":str(uuid4()),"config":config}
    with TestClient(app) as client:
        yield s,client,path,packet,repo

def test_dual_copy_authority_reopen(case):
    s,c,path,p,repo=case
    saved=deepcopy(p)
    assert c.put(path,json=p).json()=={"revision":1,"points":1}
    assert c.put(path,json=p).json()=={"revision":1,"points":1}
    assert c.put(path,json={**p,"requestId":str(uuid4())}).status_code==409
    ref=p["config"]["devices"][0]["points"][0]["id"]
    data={"revision":1,"records":[{"id":ref,"at":1700000000,"value":18.12},{"id":ref,"at":1700000002,"value":None}]}
    assert c.post(path+'/readings',json=data).json()["accepted"]==2
    assert c.post(path+'/readings',json=data).json()["accepted"]==0
    data["records"][0]["value"]=23.1
    assert c.post(path+'/readings',json=data).status_code==409
    s.publish=False
    for agent in ["OtherPC","Mobile"]:
        r=c.get(path,headers={"user-agent":agent})
        assert r.headers["cache-control"]=="no-store"
        snap=r.json()
        assert snap["config"]==saved["config"] and "host" not in snap["config"]["devices"][0]
        assert [x["value"] for x in snap["records"]]==[18.12,None]
    assert c.put(path,json=p).status_code==403
    first=s.owner;s.owner=uuid4()
    assert c.get(path).status_code==404
    s.owner=first;s.tenant=uuid4()
    assert c.get(path).status_code==404
    assert p==saved

def test_membership_and_revocation(case):
    s,c,path,p,repo=case
    s.member=False
    assert c.put(path,json=p).status_code==403
    s.member=True;s.packs=0
    assert c.put(path,json=p).status_code==403
    s.packs=1
    assert c.put(path,json=p).status_code==200
    s.enabled=False
    assert c.get(path).status_code==403
    s.enabled=True;s.expires=datetime.now(timezone.utc)-timedelta(seconds=1)
    assert c.get(path).status_code==403
    assert len(repo.data)==1

def test_limits_and_redaction(case):
    s,c,path,p,repo=case
    device=p["config"]["devices"][0]
    for field,value in [('host','192.168.1.30'),('password','example')]:
        device[field]=value
        assert c.put(path,json=p).status_code in (400,422)
        del device[field]
    pt=device["points"][0]
    device["points"]=[{**pt,"id":str(uuid4()),"address":i*2} for i in range(101)]
    assert c.put(path,json=p).status_code==403
    s.packs=2
    assert c.put(path,json=p).json()=={"revision":1,"points":101}
    p["config"]["includeSeries"]=False
    r=c.put(path,json={**p,"base":1,"requestId":str(uuid4())})
    assert r.status_code==200
    e={"revision":2,"records":[{"id":device["points"][0]["id"],"at":1700000000,"value":1}]}
    assert c.post(path+'/readings',json=e).status_code==403
    assert c.get(path).json()["records"]==[]
    assert c.get(path+'?userId=1').status_code==403


@pytest.mark.parametrize("count,packs", [(500,5),(501,6),(600,6),(601,7),(1001,11),(2001,21)])
def test_customer_chooses_packs_instead_of_hard_ceiling(case,count,packs):
    s,c,path,p,_=case
    device=p["config"]["devices"][0]
    pt=device["points"][0]
    device["points"]=[{**pt,"id":str(uuid4()),"address":i*2} for i in range(count)]
    s.packs=packs-1
    assert c.put(path,json=p).status_code==403
    s.packs=packs
    assert c.put(path,json=p).json()=={"revision":1,"points":count}
    s.packs+=10
    assert len(c.get(path).json()["config"]["devices"][0]["points"])==count
    if count>1000:
        for i in range(0,count,400):
            batch=[{"id":x["id"],"at":1700000000,"value":3} for x in device["points"][i:i+400]]
            assert c.post(path+"/readings",json={"revision":1,"records":batch}).json()["accepted"]==len(batch)
        assert len(c.get(path).json()["latest"])==count

def test_many_independent_devices(case):
    s,c,path,p,_=case
    source=p['config']['devices'][0]
    p['config']['devices']=[{**source,'id':str(uuid4()),'port':1000+i,
        'points':[{**source['points'][0],'id':str(uuid4())}]} for i in range(501)]
    s.packs=6
    assert c.put(path,json=p).json()=={'revision':1,'points':501}

@pytest.mark.parametrize("full", [True,False])
def test_meter_gateway_redaction_and_mapping(case,full):
    _,client,path,p,_=case
    d=p["config"]["devices"][0]
    d.update(protocol="MQTT",port=1883,gatewayId=str(uuid4()))
    d.pop("unitId")
    pt=d["points"][0]
    for k in ["fc","address","format","order"]:
        pt.pop(k)
    pt.update(code="P01",key="power")
    p["config"]["includeHost"]=full
    if full:
        d.update(host="192.168.2.40",topic="lab/meter",sn="M01")
    else:
        for k in ("topic","sn"):
            d[k]="private"
            assert client.put(path,json=p).status_code==422
            del d[k]
    d["points"].append({**pt,"id":str(uuid4()),"code":"P02"})
    assert client.put(path,json=p).status_code==422
    d["points"].pop()
    if full:
        d["topic"]="lab/#"
        assert client.put(path,json=p).status_code==422
        d["topic"]="lab/meter"
    assert client.put(path,json=p).json()=={"revision":1,"points":1}
    assert client.get(path).json()["config"]==p["config"]
