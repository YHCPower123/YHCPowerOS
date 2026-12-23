import os,time,json,sqlite3,hashlib
from pathlib import Path
import pytest
from test_plant_stream import START,frame,message,database,source,Fleet,reader
from test_factory_receiver import example,auth,Gate
from fastapi import FastAPI
from fastapi.testclient import TestClient
from yhcpower_platform.energy_fleet.routes import attach

def test_repair_previous_four(tmp_path):
    path=tmp_path/'data.sqlite'
    db=database(path)
    w=reader.stream.Windows(db,3)
    f=frame()
    for i in range(60):
        if 39<=i<=42:continue
        w.accept(message(START+i,f),START+i)
    db.close()
    db=sqlite3.connect(path)
    w=reader.stream.Windows(db,3)
    site=message(START,f)['sites'][0]
    mid=site['id']
    assert w.resume()[mid]==START+59
    task=next(w.holes(START+3800))
    assert task[0]==mid and task[-2:]==(START,START+60)
    site.update(period=1,through=START+59,samples=[source.second(f,t) for t in range(START,START+60)])
    page=dict(now=START+3800,expires=START+5100,sites=[site])
    wrong=json.loads(json.dumps(page))
    wrong['sites'][0]['samples'].pop(42)
    assert not w.patch(task,wrong,page['now'])
    assert w.patch(task,page,page['now'])
    assert not w.patch(task,page,page['now'])
    assert db.execute("select count(*),min(n),max(covered),sum(gaps) from point_bins").fetchone()==(40,60,60,0)
    assert list(w.holes(page['now']))==[]
    for i in range(4):
        value=db.execute("select area from point_bins where point like ?",('%-0'+str(i+1)+'.grid',)).fetchone()[0]
        assert value==pytest.approx(sum(s['rows'][i][0] for s in site['samples']))
    assert not w.active

def test_guarded_history_and_isolation(tmp_path,monkeypatch):
    ts=int(time.time())//900*900
    monkeypatch.setattr(time,'time',lambda:ts)
    ref=Path(os.environ['YHC_SIM_TEST_REF'])
    store=Fleet(tmp_path,ref);store.setup(True,ts)
    a=store.create_site('a',example(4))['id']
    b=store.create_site('b',example(4))['id']
    store.action('a',a,'start',ts);store.tick(ts)
    key,headers=auth()
    source.assign(store,'a',a,dict(receiver=key))
    monkeypatch.setattr(time,'time',lambda:ts+3700)
    store.tick(ts+3700)
    app=FastAPI();attach(app,Gate(),tmp_path,ref)
    with TestClient(app) as c:
        live={**headers,'X-YHC-Period':'auto'}
        assert len(c.get(source.READINGS,headers=live).json()['sites'])==1
        live['X-YHC-Campus']='2'
        packet=c.get(source.READINGS,headers=live).json()
        assert len(packet['sites'])==2 and packet['sites'][1]['id']==source.ZS
        def hist(site,t,n):
            return c.get(source.READINGS,headers={**live,'X-YHC-History':f'{site}={t}-{t+n}'})
        assert hist(b,ts,60).status_code==403
        assert hist(a,ts+3700,1).status_code!=200
        assert hist(a,ts,3601).status_code!=200
        page=hist(a,ts,60).json()['sites'][0]
        assert len(page['samples'])==60 and page['samples'][0]['at']==ts
        with store.db() as db:
            assert db.execute('select distinct site from campus_cloud').fetchall()[0][0]==source.ZS
        assert hist(source.ZS,ts,60).json()['sites'][0]['samples'][-1]['at']==ts+4
        source.assign(store,'a',a,dict(receiver=None))
        assert hist(a,ts,60).status_code==403


def test_unflushed_restart_lost_response_and_retry(tmp_path):
    path=tmp_path/'crash.sqlite'
    db=database(path)
    f=frame()
    w=reader.stream.Windows(db,3)
    for i in range(87):
        w.accept(message(START+i,f),START+i)
    mid=message(START,f)['sites'][0]['id']
    db.close()  # No finish_pending. Only minute 1 was durable.
    db=sqlite3.connect(path)
    w=reader.stream.Windows(db,3)
    after=w.resume()[mid]
    assert after==START+59
    now=START+240
    samples,through=source.batch([f],now,after,1)
    assert len(samples)==180 and through==now-1
    page=message(now,f)
    page['sites'][0].update(samples=samples,period=1,through=through)
    w.accept(page,now)
    w.accept(page,now)  # Lost acknowledgement, resend same delivery.
    db.close()
    db=sqlite3.connect(path)
    w=reader.stream.Windows(db,3)
    w.accept(page,now)
    assert w.resume()[mid]==now-1
    assert db.execute('select count(*),min(n),max(n),sum(gaps) from point_bins').fetchone()==(160,60,60,0)
    for i in range(4):
        n,area=db.execute('select sum(n),sum(area) from point_bins where point like ?',('%-0'+str(i+1)+'.grid',)).fetchone()
        assert n==240 and area==pytest.approx(sum(source.second(f,START+t)['rows'][i][0] for t in range(240)))
    db.close()


def test_repair_missing_whole_minutes(tmp_path):
    db=database(tmp_path/'gaps.sqlite')
    f=frame()
    w=reader.stream.Windows(db,3)
    for i in [*range(60),*range(180,240)]:
        w.accept(message(START+i,f),START+i)
    now=START+4500
    tasks=list(w.holes(now))
    assert len(tasks)==1 and tasks[0][-2:]==(START+60,START+180)
    site=message(START,f)['sites'][0]
    site.update(period=1,through=START+179,samples=[source.second(f,START+i) for i in range(60,180)])
    page=dict(now=now,expires=now+300,sites=[site])
    assert w.patch(tasks[0],page,now)
    assert not w.patch(tasks[0],page,now)
    assert list(w.holes(now))==[]
    assert db.execute('select count(*),min(n),max(n),sum(gaps) from point_bins').fetchone()==(160,60,60,0)
    db.close()
