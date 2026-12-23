"""Staging-only telemetry. No external service or device secrets in tests."""
import json
import os
from pathlib import Path
import pytest
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from test_mini_messages import scene
from yhcpower_platform.identity_oem import mini_notifications as n

def synthetic():
    path=os.getenv('MINI_TEST_DATA')
    if path:
        return json.loads(Path(path).read_text('utf8'))
    return dict(company='智造一厂',start=1000,end=1010,period='测试',grid=1,gas=1,carbon=2.5,
        scope1=2,scope2=.5,gridFactor=.5,factor=2,metrics=[dict(total=1,values=[1])]*4,
        products=[dict(product=x,missing=True) for x in ('精密壳体','密封组件')])

@pytest.fixture
def mirror(scene,tmp_path,monkeypatch):
    clock=[0]
    b=n.Trial(tmp_path,lambda:clock[0])
    b.path=tmp_path/'energy.json'
    monkeypatch.setattr(n,'energy_store',lambda:b)
    doc=synthetic()
    clock[0]=doc['start']
    private=Ed25519PrivateKey.generate()
    b.save(dict(owner=n.energy_owner(scene.owner),until=doc['end']+80,device=private.public_key().public_bytes_raw().hex(),
                enabled=False,revision=1,last=0,record=None))
    def phone(action='energy',**kw):
        return scene.client.post(n.PREFIX+'/choice',json=dict(action=action,code='synthetic',**kw))
    def write(revision=2,bad=False,record=doc):
        clock[0]=max(clock[0],doc['end']+2)
        packet=json.dumps(dict(at=clock[0],revision=revision,record=record),ensure_ascii=False)
        key=Ed25519PrivateKey.generate() if bad else private
        return scene.client.post(n.PREFIX+'/choice',json=dict(action='mirror',packet=packet,signature=key.sign(b'yhc-sim-energy-v25\n'+packet.encode()).hex()))
    return scene,phone,write,clock,doc

def test_scope_and_revocation(mirror):
    s,p,w,clock,doc=mirror
    assert p().json()['state']=='off'
    assert w(1).status_code==403
    clock[0]=doc['start']
    assert p('energy-on',revision=1).json()['state']=='waiting'
    assert w(bad=True).status_code==403
    assert w().status_code==200
    assert w().status_code==409
    assert p().json()['record']==doc
    s.owner='unrelated'
    assert p().json()=={'state':'unlinked'}
    assert p('energy-off',revision=2).json()=={'state':'unlinked'}
    s.owner='demo'
    clock[0]+=40
    assert p().json()['state']=='stale'
    assert p('energy-off',revision=2).json()['state']=='off'
    assert 'record' not in p().json()
    assert p('energy-on',revision=1).status_code==409
    assert w().status_code==403
    clock[0]+=50
    assert p().json()=={'state':'unlinked'}

def test_reject_wrong_company_or_extra_fields(mirror):
    s,p,w,clock,doc=mirror
    p('energy-on',revision=1)
    for r in ({**doc,'company':'other'},{**doc,'address':'unknown'},{**doc,'end':clock[0]+25},
              {**doc,'metrics':[]},{**doc,'carbon':-1},{**doc,'products':[{'missing':True,'product':'替代'}]}):
        assert w(record=r).status_code==422
    assert p(revision=3).status_code==422
    assert p(user='demo').status_code==422
    assert p().json()['state']=='waiting'
    assert w().status_code==200


def test_after_disabled_period_require_new_observations(mirror):
    s,p,w,clock,doc=mirror
    assert p('energy-on',revision=1).status_code==200
    assert w().status_code==200
    assert p('energy-off',revision=2).json()['state']=='off'
    clock[0]+=4
    assert p('energy-on',revision=3).json()['state']=='waiting'
    assert w(revision=2).status_code==403
    assert w(revision=4).status_code==409
    assert p().json()['state']=='waiting'

def test_signed_writer_cannot_request_site_or_change_reader(mirror):
    s,p,w,clock,doc=mirror
    assert p('energy-on',revision=1).status_code==200
    assert w(record=None).json()['state']=='enabled'
    assert p('energy',company='other').status_code==422
    assert w(record={**doc,'owner':'other'}).status_code==422
    assert p('energy-off',revision=2).json()['state']=='off'
    assert w(record=None).json()['state']=='off'
