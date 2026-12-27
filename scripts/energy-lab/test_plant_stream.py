"""Local synthetic tests, no outside services."""
import datetime as dt
import json, math, sqlite3, time
from pathlib import Path
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from yhcpower_platform.energy_fleet import receiver as source
from yhcpower_platform.energy_fleet.store import Fleet
from yhcpower_platform.energy_fleet.routes import attach
from test_factory_receiver import Gate, example, auth
import factory_receiver as reader

START=1797784200//900*900
def frame(ts=START):
    stamp=dt.datetime.fromtimestamp(ts,reader.BJT).isoformat(timespec="minutes")[:16]
    return dict(seq=12,at=ts,broadcastAt=stamp,interval='2025'+stamp[4:],kw=[664,728,784,752],quality='SISM')

def test_model():
    for slot in (0,1,24,37,48,73,94):
        ts=START//86400*86400+slot*900
        f=frame(ts)
        seconds=[source.second(f,t) for t in range(ts,ts+900)]
        for i,kw in enumerate(f['kw']):
            data=[s['rows'][i] for s in seconds]
            assert len(set(x[0] for x in data))>40
            assert min(x[0] for x in data)>=.7*kw-1e-8 and max(x[0] for x in data)<=1.3*kw+1e-8
            assert min(x[0] for x in data)<.73*kw and max(x[0] for x in data)>1.27*kw
            assert source.second(f,ts+661)==seconds[661]
            assert math.fsum(x[0] for x in data)==pytest.approx(kw*900,abs=1e-7)
            assert data[0][0]==data[-1][0]==kw
            for grid,pv,batt,soc,ev,water,air,compressor,process,carbon in data:
                assert 15<=soc<=90 and min(pv,ev,water,air,process,carbon)>=0
                assert grid+pv+batt==pytest.approx(ev+compressor+process,abs=.003)
                assert carbon<=process*.5+.001
                if (ts//3600+8)%24 in (0,1,2,3,4,22,23):assert pv==0
    z=frame();z['kw']=[0]*4
    assert all(x[0]==0 for x in source.second(z,START)['rows'])

def test_endpoint(tmp_path,monkeypatch):
    import os
    ref=Path(os.environ['YHC_SIM_TEST_REF']);app=FastAPI()
    f=Fleet(tmp_path,ref); f.setup(False)
    a=f.create_site('a',example(4))['id']
    ts=int(time.time())
    f.action('a',a,'start',ts);f.tick(ts)
    attach(app,Gate(),tmp_path,ref)
    with TestClient(app) as c:
        key,headers=auth()
        source.assign(f,'a',a,dict(receiver=key))
        live={**headers,'X-YHC-Period':'1'}
        assert c.get(source.READINGS,headers={'X-YHC-Period':'1'}).status_code==401
        assert c.get(source.READINGS,headers={**live,'Origin':'https://invalid.example'}).status_code==403
        assert c.get(source.READINGS,headers={**live,'X-YHC-Period':'0'}).status_code==422
        legacy=c.get(source.READINGS,headers=headers).json()
        assert 'samples' not in legacy['sites'][0]
        doc=c.get(source.READINGS,headers=live).json()
        s=doc['sites'][0]
        assert len(s['samples'])==1 and s['samples'][0]['at']==doc['now']
        assert set(s)=={'id','state','park','factory','frames','samples','meters'}
        f.action('a',a,'pause')
        assert not c.get(source.READINGS,headers=live).json()['sites'][0]['samples']
        source.assign(f,'a',a,{'receiver':None})
        assert c.get(source.READINGS,headers=live).status_code==403

def database(path):
    db=sqlite3.connect(path)
    for fn in ('mapped.sql','factory_receiver.sql'):
        db.executescript(Path(__file__).with_name(fn).read_text('utf8'))
    db.execute('update plant_control set enabled=1,generation=3')
    db.commit()
    return db

def message(ts,f):
    s=dict(id='plant-'+'c'*32,park='园',factory='厂',meters=['计量点 0'+str(i) for i in range(1,5)],
        state='running',frames=[f],samples=[source.second(f,ts)])
    return dict(now=ts,expires=ts+600,sites=[s])

def test_storage(tmp_path):
    path=tmp_path/'demo.sqlite'
    con=database(path)
    stream=reader.stream.Windows(con,3)
    f=frame()
    for i in range(900):
        now=START+i
        doc=message(now,f)
        stream.accept(doc,now)
        assert stream.accept(doc,now)['sites'][0]['at']==now
        if i==53: assert con.execute('select count(*) from point_bins').fetchone()[0]==0
    con.close()
    con=database(path)
    assert con.execute("select count(*) from point_bins").fetchone()==(600,)
    assert con.execute("select count(*) from feed_packets").fetchone()==(0,)
    for m,power in enumerate(f['kw']):
        actual=con.execute("select sum(covered),sum(area),sum(n),sum(gaps) from point_bins where point like ?",('%-0'+str(m+1)+'.grid',)).fetchone()
        assert actual==pytest.approx((900,900*power,900,0))
    reader.stream.Windows(con,3).accept(doc,now)
    assert con.execute("select count(*) from point_bins").fetchone()==(600,)

def test_gap_reconfigure_and_fail_closed(tmp_path):
    con=database(tmp_path/'demo.sqlite')
    stream=reader.stream.Windows(con,3)
    f=frame()
    for i in [0,1,2,4,59]:
        doc=message(START+i,f);stream.accept(doc,START+i)
    assert con.execute("select distinct n,covered,gaps from point_bins").fetchall()==[(5,5,1)]
    with con:
        con.execute("insert into plant_policy values(?,?)",(f"plant-{'c'*32}",'[1,5,15,30]'))
    for i in range(60,90):
        stream.accept(message(START+i,f),START+i)
    assert con.execute('select width,count(*) from point_bins group by width order by width').fetchall()==[(1,300),(5,60),(15,20),(30,10),(60,40)]
    doc=message(START+90,f)
    doc['sites'][0]['samples'][0]['rows'][0][3]=150
    with pytest.raises(ValueError): stream.accept(doc,START+90)
    with con:
        con.execute("create trigger fail before insert on point_bins begin select raise(abort,'io');end")
    with pytest.raises(sqlite3.Error):stream.accept(message(START+90,f),START+90)
    assert con.execute('select max(at) from point_bins').fetchone()[0]==START+90
    with con:con.execute("drop trigger fail")
    stream.accept(message(START+90,f),START+90)
    assert con.execute('select max(at) from point_bins').fetchone()[0]==START+91

PERIODS=(1,2,3,5,15,30,60,120,180,300,900,1800)
def test_cadence_admin_only(tmp_path):
    from yhcpower_platform.energy_fleet.routes import BASE
    import os
    ref=Path(os.environ['YHC_SIM_TEST_REF']); app=FastAPI()
    f=Fleet(tmp_path,ref); f.setup(False)
    mid=f.create_site('a',example(4))['id']
    ts=int(time.time());f.action('a',mid,'start',ts);f.tick(ts)
    attach(app,Gate(),tmp_path,ref)
    key,headers=auth();source.assign(f,'a',mid,dict(receiver=key))
    url=BASE+'/'+mid+'/receiver';owner={'Admin':'a'}
    with TestClient(app) as c:
        before=c.get(url,headers=owner).json()
        assert before['period']==1
        for h,code in [(headers,401),({'Admin':'none'},403),({'Admin':'b'},404)]:
            assert c.post(url,json={'period':30},headers=h).status_code==code
        for p in [True,0,1.5,4,3600,'60']:
            assert c.post(url,json={'period':p},headers=owner).status_code in [400,422]
        for p in PERIODS:
            r=c.post(url,json={'period':p},headers=owner)
            assert r.status_code==200
            assert c.get(url,headers=owner).json()=={**before,'period':p}
            data=c.get(source.READINGS,headers={**headers,'X-YHC-Period':'auto'}).json()
            assert data['sites'][0]['period']==p
        assert c.get(source.READINGS,headers={**headers,'X-YHC-Period':'auto','X-YHC-Progress':'invalid'}).status_code==422
        assert 'samples' not in c.get(source.READINGS,headers=headers).json()['sites'][0]

def test_aligned_batches_all_intervals_and_archive(tmp_path):
    t0=START//3600*3600
    fs=[dict(frame(t0+i*900),seq=50+i,kw=[500+100*i,666,788,888]) for i in range(4)]
    for p in PERIODS:
        part=source.batch(fs,t0+p-1,t0-1,p)
        assert part==([],t0-1)
        samples,end=source.batch(fs,t0+p,t0-1,p)
        assert [x['at'] for x in samples]==list(range(t0,t0+p))
        assert source.batch(fs,t0+p,end,p)==([],end)
        assert end==t0+p-1
    # Fast to slow and back. A change never discards a partial batch.
    a,e=source.batch(fs,t0+5,t0-1,5)
    b,e=source.batch(fs,t0+120,e,120)
    c,e=source.batch(fs,t0+123,e,1)
    assert [s['at'] for s in a+b+c]==list(range(t0,t0+123))
    for i,widths in enumerate([[1,5,15,30],[60,300,900,1800],[3600]*4]):
        path=tmp_path/f'cadence{i}.sqlite'
        db=database(path);w=reader.stream.Windows(db,3)
        for step in (1800,3600):
            ts=t0+step;doc=message(ts-1,fs[step//900-1]);doc['now']=ts
            site=doc['sites'][0]
            samples,end=source.batch(fs,ts,ts-1801,1800)
            site.update(period=1800,through=end,frames=fs[:step//900],samples=samples)
            if step==1800:
                with db:db.execute('insert into plant_policy values(?,?)',(site['id'],json.dumps(widths)))
            preview=w.accept(doc,ts)['sites'][0]
            assert preview['period']==1800 and preview['at']==ts-1 and len(preview['tail'])==90
            assert w.accept(doc,ts)['sites'][0]['at']==ts-1
        db.close();db=sqlite3.connect(path)
        for j,width in enumerate(widths):
            rows=db.execute("select slot,n,area,gaps from point_bins where point like ? order by slot",('%-0'+str(j+1)+'.grid',)).fetchall()
            assert len(rows)==3600//width and all(x[1]==width and not x[3] for x in rows)
            assert sum(x[2] for x in rows)/3600==pytest.approx(sum(f['kw'][j] for f in fs)/4)
            if width<=900:
                for k,f in enumerate(fs):
                    assert sum(x[2] for x in rows if (x[0]-t0)//900==k)==pytest.approx(f['kw'][j]*900)
        db.close()

def pair(ts,f,through=None):
    """Two projects in one answer, as the example data sends them."""
    doc=message(ts,f)
    other=json.loads(json.dumps(doc['sites'][0]))
    other.update(id='plant-'+'d'*32,factory='二厂')
    doc['sites'].append(other)
    return doc

def test_one_project_stops_alone(tmp_path):
    con=database(tmp_path/'demo.sqlite')
    stream=reader.stream.Windows(con,3)
    first,second='plant-'+'c'*32,'plant-'+'d'*32
    f=frame()
    def run(begin,end):
        for i in range(begin,end):view=stream.accept(pair(START+i,f),START+i)
        return {s['id']:s for s in view['sites']}
    def saved(site):
        return con.execute("select slot-?,n,gaps from point_bins where point=? order by slot",(START,site+'-01.grid')).fetchall()
    run(0,60)
    with con:con.execute('insert into plant_halt(site,since) values(?,?)',(first,START+90))
    view=run(60,240)
    assert 'at' not in view[first] and view[first]['tail']==[]
    assert view[second]['at']==START+239
    assert saved(first)==[(0,60,0),(60,30,1)]
    # The pages go on showing the last seconds, also after a restart.
    at,packet=con.execute('select at,packet from plant_last where site=?',(first,)).fetchone()
    assert at==START+89 and json.loads(packet)['tail'][-1]['at']==START+88
    assert [r[1] for r in saved(second)]==[60]*4
    # Stopped again after a restart of the reader: nothing comes back by itself.
    stream=reader.stream.Windows(con,3)
    assert 'at' not in run(240,300)[first]
    assert con.execute('select at from plant_last where site=?',(first,)).fetchone()==(START+89,)
    # Started again: new readings only, and the stop is no hole to repair.
    with con:con.execute('update plant_halt set until=? where site=?',(START+300,first))
    assert run(300,420)[first]['at']==START+419
    assert saved(first)==[(0,60,0),(60,30,1),(300,60,0),(360,60,0)]
    assert not [task for task in stream.holes(START+420) if task[0]==first]

def test_the_last_seconds_survive_when_everything_is_stopped(tmp_path):
    con=database(tmp_path/'demo.sqlite')
    stream=reader.stream.Windows(con,3);f=frame()
    for i in range(20):stream.accept(pair(START+i,f),START+i)
    with con:con.execute("update plant_control set enabled=0,generation=4")
    assert stream.accept(pair(START+20,f),START+20) is None
    stream.finish_pending()
    assert [r[0] for r in con.execute('select at from plant_last')]==[START+19]*2

def test_readings_from_before_the_stop_are_kept(tmp_path):
    con=database(tmp_path/'demo.sqlite')
    stream=reader.stream.Windows(con,3)
    first='plant-'+'c'*32;f=frame()
    stream.accept(message(START,f),START)
    with con:con.execute('insert into plant_halt(site,since) values(?,?)',(first,START+30))
    doc=message(START+60,f);site=doc['sites'][0]
    site.update(period=60,through=START+59,samples=[source.second(f,START+i) for i in range(60)])
    view=stream.accept(doc,START+60)
    assert 'at' not in view['sites'][0]
    assert con.execute("select n,at from point_bins where point=?",(first+'-01.grid',)).fetchall()==[(30,START+30)]
