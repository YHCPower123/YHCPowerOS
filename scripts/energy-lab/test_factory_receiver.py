import json,hashlib,os,sqlite3,time
from pathlib import Path
from fastapi import FastAPI,HTTPException
from fastapi.testclient import TestClient
import pytest
from yhcpower_platform.energy_fleet.routes import BASE,attach
from yhcpower_platform.energy_fleet.store import Fleet
import factory_receiver as reader

def example(n=2):
 return dict(park='甲园区',factory='甲厂',seconds=900,loop=True,clock='calendar',
  profile=dict(format='yhc.park-meters.v1',start='2025-12-01T00:00',meters=[
    dict(label='计量点 '+str(i),role='unverified',kw=[i*160]*35040,quality='S'*35040) for i in range(n)]))
def auth():
 raw=os.urandom(32).hex()
 return hashlib.sha256(raw.encode()).hexdigest(),{'Authorization':'Bearer '+raw}

class Gate:
 async def require(self,r,*_):
  if 'Admin' not in r.headers:raise HTTPException(401)
 async def require_platform_administrator(self,r):
  if r.headers['Admin']=='none':raise HTTPException(403)
  return dict(subject=dict(user=dict(userId=r.headers['Admin'])))

def test_only_owner_can_delegate_read_only_projection(tmp_path):
 ref=Path(os.environ['YHC_SIM_TEST_REF']); app=FastAPI()
 f=Fleet(tmp_path,ref);f.setup(False);a=f.create_site('a',example(4))['id']; b=f.create_site('b',example())['id']
 ts=int(time.time());f.action('a',a,'start',ts);f.tick(ts)
 attach(app,Gate(),tmp_path,ref)
 with TestClient(app) as c:
  key,authn=auth();url=BASE+'/'+a+'/receiver';wire='/api/v2/system/factory-meter-readings'
  owner={'Admin':'a'}
  for who,code in (({},401),({'Admin':'none'},403),({'Admin':'b'},404)):
   assert c.post(url,json={'receiver':key},headers=who).status_code==code
  assert c.get(wire).status_code==401
  assert c.get(wire,headers=owner).status_code==401
  assert c.post(wire,headers=authn).status_code in (404,405)
  assert c.get(BASE+'/telemetry',headers=authn).status_code!=200
  assert c.get(wire,headers=authn).status_code==403
  assert c.post(url,json={'receiver':key},headers=owner).status_code==200
  assert c.get(wire,headers=auth()[1]).status_code==403
  assert c.get(wire,headers=authn,params={'mid':b}).status_code==422
  r=c.get(wire,headers=authn)
  assert r.status_code==200 and 'no-store' in r.headers['cache-control']
  doc=r.json()
  assert len(doc['sites'])==1 and doc['sites'][0]['id']==a
  assert all(k not in r.text for k in ('owner','payload','profile','loop','token','solar','integral','config'))
  assert doc['sites'][0]['frames'][0]['kw']==[0,160,320,480]
  assert c.get(wire,headers={**authn,'cookie':'private=0'}).status_code==403
  assert c.get(wire,headers={**authn,'origin':'https://example.org'}).status_code==403
  assert c.post(BASE+'/'+a+'/pause',headers=authn).status_code==401
  assert c.get(BASE,headers=authn).status_code==401
  with f.db(True) as con:con.execute('update factory_receiver set expires=1')
  assert c.get(wire,headers=authn).status_code==403
  assert c.post(url,json={'receiver':key},headers=owner).status_code==200
  assert c.post(url,json={'receiver':None},headers=owner).status_code==200
  assert c.get(wire,headers=authn).status_code==403

def test_ingest_actual_time_and_gap(tmp_path):
 import datetime as dt
 con=sqlite3.connect(tmp_path/'collector.db')
 con.executescript((Path(__file__).parent/'mapped.sql').read_text())
 con.executescript((Path(__file__).parent/'factory_receiver.sql').read_text())
 ts=1797778800
 def packet(n):
  return dict(seq=n,at=ts+n*900,broadcastAt=dt.datetime.fromtimestamp(ts+n*900,dt.timezone(dt.timedelta(hours=8))).strftime('%Y-%m-%dT%H:%M'),interval='2025-12-20T23:00',kw=[0+n,120.1+n],quality='SM')
 s=dict(id='plant-'+'c'*32,park='园',factory='厂',meters=['表1','表2'],state='running',frames=[packet(i) for i in (0,1,3)])
 for m,i in zip(s['frames'],[0,1,3]):m['seq']+=1;m['interval']='2025'+m['broadcastAt'][4:]
 doc=dict(now=ts+2701,expires=ts+5000,sites=[s])
 for _ in range(2):reader.receive(con,doc,ts+2701)
 assert con.execute('select count(*) from point_bins').fetchone()==(6,)
 assert con.execute('select count(*) from feed_packets').fetchone()==(6,)
 assert con.execute('select count(*) from plant_frames').fetchone()==(3,)
 assert con.execute('select value from point_bins order by id').fetchall()==[(0,),(120.1,),(1,),(121.1,),(3,),(123.1,)]
 assert con.execute('select count(*) from point_bins where covered>0').fetchone()==(2,)
 s['frames'][0]['kw'][0]=99
 with pytest.raises(ValueError):reader.receive(con,doc,ts+2701)
 assert con.execute('select value from point_bins order by id limit 1').fetchone()==(0,)
 with pytest.raises(ValueError):reader.receive(con,doc,ts+9999)
 con.close()

def test_schedule_uses_server_cadence_and_monotonic_request_time():
 for period in (1,2,3,5,15,30,60,120,180,300,900,1800):
  doc=dict(now=3600,sites=[dict(period=period)])
  assert reader.poll_delay(doc,.07,3599)==pytest.approx(min(15,period)-.07)
  assert .15<=reader.poll_delay(doc,2.3,3600)<=.5
  assert reader.poll_delay(doc,5,None)>=.15
