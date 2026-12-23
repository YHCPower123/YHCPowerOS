from pathlib import Path
import os
import pytest
from fastapi import FastAPI,HTTPException
from fastapi.testclient import TestClient
from yhcpower_platform.energy_fleet.routes import attach,BASE
from yhcpower_platform.energy_fleet.store import Fleet
REF=Path(os.environ.get('YHC_SIM_TEST_REF',''))
pytestmark=pytest.mark.skipif(not REF.is_file(),reason='local simulator reference')

def site(name='一厂'):
    return dict(park='示例园区',factory=name,seconds=5,loop=True,profile={
        'format':'yhc.park-meters.v1','start':'2026-10-31T00:00','meters':[
        dict(label='8 号',role='unverified',kw=[100,120]*48,quality='SM'*48),
        dict(label='9 号',role='mixedPV',kw=[0,6088]*48,quality='SM'*48)]})

def test_five_boundaries(tmp_path):
    f=Fleet(tmp_path,REF);f.setup(False)
    one=f.create_site('a',site())['id']
    two=f.create_site('a',site('二厂'))['id']
    f.create_site('b',site())
    assert len(f.list('a',True))==2 and len(f.list('b',True))==1 and not f.list('a')
    with pytest.raises(ValueError):f.create_site('a',site())
    with pytest.raises(LookupError):f.action('b',one,'start',100)
    with pytest.raises(LookupError):f.history('b',one)
    f.action('a',one,'start',100);f.tick(100);f.tick(101);f.action('a',one,'pause',102);f.tick(124)
    assert len(f.history('a',one))==1 and not f.history('a',two)
    g=Fleet(tmp_path,REF);g.setup(False);g.action('a',one,'start',135);g.tick(135);g.tick(140)
    a,b,c=g.history('a',one)
    assert [a['cycle'],b['cycle'],c['cycle']]==[1,2,3] and a['kw'][1]==0 and b['kw'][1]==6088
    assert b['quality']=='MM' and b['load'] is None and 'grid' not in b and 'pv' not in b
    assert c['solarReference'][1]==0 and b['solarBasis'][1]=='night'
    assert c['seq']==3 and c['integral']==[80,None] and g.history('a',one,2)==[c]

@pytest.mark.parametrize('roles,result',[(('main','sub'),100),(('independent','independent'),140),(('independent','sub'),None),(('independent','mixedPV'),None),(('unverified','unverified'),None)])
def test_boundaries(tmp_path,roles,result):
    f=Fleet(tmp_path,REF);f.setup(False);packet=site()
    for k,r in enumerate(roles):packet['profile']['meters'][k]['role']=r
    packet['profile']['meters'][1]['kw'][0]=40
    mid=f.create_site('a',packet)['id'];f.action('a',mid,'start',100);f.tick(100)
    assert f.history('a',mid)[0]['load']==result

def test_reject_invalid(tmp_path):
    f=Fleet(tmp_path,REF);f.setup(False)
    for k,v in [('role','unsafe'),('quality','Z'),('kw',[1]),('kw',[1,-1]),('label','8 号')]:
        a=site();a['profile']['meters'][1][k]=v
        with pytest.raises(ValueError):f.create_site('a',a)
    assert not f.list('a',True)

def test_authenticated_site(tmp_path):
    class Gate:
        async def require(self,request,feature,op,country):
            if not request.headers.get('x-case'): raise HTTPException(401)
        async def require_platform_administrator(self,request):
            if request.headers['x-case']=='ordinary': raise HTTPException(403)
            return {'subject':{'user':{'userId':request.headers['x-case']}}}
    app=FastAPI();attach(app,Gate(),tmp_path,REF)
    with TestClient(app) as c:
        assert c.post(BASE,json={'site':site()}).status_code==401
        c.headers['x-case']='ordinary'
        assert c.get(BASE+'?sites=true').status_code==403
        c.headers['x-case']='test-a'
        mid=c.post(BASE,json={'site':site()}).json()['id']
        assert c.get(BASE+'?sites=true').json()['items'][0]['id']==mid
        assert len(c.get(BASE).json()['items'])==1
        c.headers['x-case']='test-b'
        assert c.get(BASE+'/'+mid+'/frames').status_code==404
        assert c.post(BASE+'/'+mid+'/start').status_code==404


def test_same_quarter_and_restart(tmp_path):
    from datetime import datetime,timezone,timedelta
    def china(s):return int(datetime.fromisoformat(s).replace(tzinfo=timezone(timedelta(hours=8))).timestamp())
    f=Fleet(tmp_path,REF);f.setup(False)
    source=site()
    source.update(clock='calendar',seconds=900)
    a=source['profile']
    with pytest.raises(ValueError):f.create_site('a',source)
    a['start']='2025-12-01T00:00'
    a['meters']=[dict(label=str(m),role='unverified',quality='S'*32160+'M'*2880,kw=list(range(35040))) for m in (8,10,26,36)]
    mid=f.create_site('a',source)['id']
    first=china('2026-12-20T22:59:57')
    f.action('a',mid,'start',first);f.tick(first);f.action('a',mid,'pause',first+1)
    f=Fleet(tmp_path,REF);f.setup(False)
    f.action('a',mid,'start',first+2);f.tick(first+2);f.tick(first+3)
    one,two=f.history('a',mid)
    assert one['interval']=='2025-12-20T22:45' and one['broadcastAt']=='2026-12-20T22:45'
    assert one['kw']==[19*96+91]*4 and two['kw']==[19*96+92]*4
    f.tick(china('2027-11-30T23:59'));f.tick(china('2027-12-01T00:01'))
    x,y=f.history('a',mid,2)
    assert x['quality']=='MMMM' and x['cycle']==35040 and y['cycle']==1 and y['quality']=='SSSS'
    f.tick(china('2028-02-29T12:20'))
    assert len(f.history('a',mid))==4
    f.tick(china('2028-03-01T00:03'))
    assert f.history('a',mid,4)[0]['interval']=='2026-03-01T00:00'

def test_daylight_separation():
    from datetime import datetime
    from yhcpower_platform.energy_fleet.facility import separate
    kw=[90]*96;kw[48]=3000;kw[51]=0
    pv,basis=separate(datetime(2026,5,1),kw,'S'*96)
    assert pv[0]==0 and pv[48]==2910 and pv[51]==0 and basis[0]=='night'
