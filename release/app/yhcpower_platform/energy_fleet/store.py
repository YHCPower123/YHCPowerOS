"""One transaction per simulated quarter. Queue, cursor and counters commit together."""
import datetime as dt
import json
import sqlite3
import time
import uuid
import zlib
from contextlib import contextmanager
from dataclasses import asdict
from functools import lru_cache
from pathlib import Path
from . import facility
from .telemetry import Equipment,measure
from .model import Config,Curve,Reference,demo,simulate

MAX_MACHINES=64
HISTORY=384
DEMO='demo-zhongshan-2024'
RATES=('load','grid','export','pv','wind','charge','discharge','water','gas','steam','cold','heat','workshop','ev')


def enc(x):
    return json.dumps(x,ensure_ascii=False,separators=(',',':'),allow_nan=False)


@lru_cache(maxsize=MAX_MACHINES)
def unpack(payload):
    return json.loads(zlib.decompress(payload))


class Fleet:
    def __init__(self,root:Path,reference=None):
        self.path=root/'simulation.sqlite3'
        self.ref=Reference(reference)

    @contextmanager
    def db(self,write=False):
        db=sqlite3.connect(self.path,timeout=2,isolation_level=None)
        db.row_factory=sqlite3.Row
        try:
            db.execute('BEGIN IMMEDIATE' if write else 'BEGIN')
            yield db
            db.commit()
        finally:
            db.close()

    def setup(self,seed=True,now=None):
        self.path.parent.mkdir(mode=0o700,parents=True,exist_ok=True)
        if self.path.is_symlink() or self.path.parent.is_symlink():
            raise ValueError('仿真目录无效')
        with self.db(True) as db:
            db.execute("""CREATE TABLE IF NOT EXISTS machine(
               id TEXT PRIMARY KEY,owner TEXT NOT NULL,config TEXT NOT NULL,source TEXT NOT NULL,
               start TEXT NOT NULL,payload BLOB NOT NULL,n INTEGER NOT NULL,peak REAL NOT NULL,
               state TEXT NOT NULL,cursor INTEGER DEFAULT 0,seq INTEGER DEFAULT 0,due INTEGER DEFAULT 0,
               run INTEGER DEFAULT 1,energy REAL NOT NULL,activity REAL,total TEXT NOT NULL,
               UNIQUE(owner, config))""")
            db.execute("""CREATE TABLE IF NOT EXISTS broadcast(
               id TEXT NOT NULL,seq INTEGER NOT NULL,frame TEXT NOT NULL,PRIMARY KEY(id,seq))""")
            db.execute("""CREATE TABLE IF NOT EXISTS equipment(
               id TEXT PRIMARY KEY,parameters TEXT NOT NULL)""")
            facility.setup(db)
            from . import receiver
            receiver.setup(db)
            if seed and not db.execute('SELECT 1 FROM machine WHERE id=?',(DEMO,)).fetchone():
                # Start at a business morning so the initial display includes all relevant channels.
                self._insert(db,'',DEMO,Config('中山 · 光储工厂示范',loop=True),demo(),(182*96+32))
                db.execute("UPDATE machine SET state='running',due=? WHERE id=?",(int(time.time() if now is None else now),DEMO))

    def _insert(self,db,owner,mid,c,curve,cursor=0):
        if db.execute('SELECT count(*)+(SELECT count(*) FROM factory) FROM machine').fetchone()[0]>=MAX_MACHINES:
            raise ValueError('测试实例资源已满')
        if db.execute("SELECT 1 FROM machine WHERE owner=? AND json_extract(config,'$.name')=?",(owner,c.name)).fetchone():
            raise ValueError('该名称已使用')
        body=zlib.compress(enc(curve.kw).encode())
        db.execute("""INSERT INTO machine(id,owner,config,source,start,payload,n,peak,state,cursor,energy,total)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,?)""",(mid,owner,enc(asdict(c)),curve.source,curve.start.isoformat(),body,
          len(curve.kw),max(curve.kw),'paused',cursor,c.kwh*c.soc/100,'{}'))

    def add(self,owner,config,curve):
        if not owner:
            raise ValueError('缺少管理身份')
        mid=uuid.uuid4().hex
        with self.db(True) as db:
            self._insert(db,owner,mid,config,curve)
        return {'id':mid}

    def batch(self,owner,entries,equipment):
        if not owner or not 1<=len(entries)<=16:
            raise ValueError('请检查仿真点位数量')
        ids=[]
        with self.db(True) as db:
            for cfg,curve in entries:
                mid=uuid.uuid4().hex
                self._insert(db,owner,mid,cfg,curve)
                db.execute('INSERT INTO equipment VALUES(?,?)',(mid,enc(asdict(equipment))))
                ids.append(mid)
        return dict(id=ids[0],ids=ids)

    @staticmethod
    def _require(db,owner,mid):
        row=db.execute("SELECT * FROM machine WHERE id=? AND (owner=? OR id=?)",(mid,owner,DEMO)).fetchone()
        if row is None:
            raise LookupError
        return row

    def create_site(self,owner,site):
        with self.db(True) as db:
            return facility.create(db,owner,site,MAX_MACHINES)

    def list(self,owner,sites=False):
        with self.db() as db:
            rows=db.execute("""SELECT id,config,source,start,n,state,cursor,seq,run,peak,
                (SELECT parameters FROM equipment e WHERE e.id=machine.id) equipment FROM machine
                WHERE owner=? OR id=? ORDER BY rowid DESC""",(owner,DEMO))
            return (facility.listing(db,owner) if sites else [])+[dict(**{k:r[k] for k in r.keys() if k not in ('config','equipment')},
                    config=json.loads(r['config']),equipment=json.loads(r['equipment']) if r['equipment'] else None) for r in rows]

    def history(self,owner,mid,after=0):
        with self.db() as db:
            if mid.startswith('plant-'):
                facility.require(db,mid,owner)
                return [json.loads(r[0]) for r in db.execute("SELECT frame FROM factory_log WHERE id=? AND seq>? ORDER BY seq DESC LIMIT ?",(mid,after,HISTORY))][::-1]
            self._require(db,owner,mid)
            return [json.loads(r[0]) for r in db.execute("""SELECT frame FROM broadcast
                WHERE id=? AND seq>? ORDER BY seq DESC LIMIT ?""",(mid,after,HISTORY))][::-1]

    def action(self,owner,mid,cmd,now=None):
        now=int(time.time() if now is None else now)
        with self.db(True) as db:
            if mid.startswith('plant-'):
                return facility.action(db,owner,mid,cmd,now)
            r=self._require(db,owner,mid)
            if cmd=='pause' and r['state']=='running':
                db.execute("UPDATE machine SET state='paused' WHERE id=?",(mid,))
            elif cmd=='start' and r['state']=='paused':
                db.execute("UPDATE machine SET state='running',due=? WHERE id=?",(now,mid))
            elif cmd=='replay' and r['state']=='ended':
                cfg=Config(**json.loads(r['config']))
                db.execute("""UPDATE machine SET state='running',cursor=0,run=run+1,
                    activity=NULL,energy=?,total='{}',due=? WHERE id=?""",(cfg.kwh*cfg.soc/100,now,mid))
            else:
                raise ValueError('仿真机状态已变化，请刷新')

    def tick(self,now=None):
        now=int(time.time() if now is None else now)
        with self.db() as db:
            ids=[r[0] for r in db.execute("SELECT id FROM machine WHERE state='running' AND due<=?",(now,))]
            sites=db.execute("SELECT id FROM factory WHERE state='running' AND due<=?",(now,)).fetchall()
        for site in sites:
            with self.db(True) as db:
                row=db.execute("SELECT * FROM factory WHERE id=? AND state='running' AND due<=?",(site[0],now)).fetchone()
                if row is not None:
                    facility.advance(db,row,now,HISTORY)
        for mid in ids:
            with self.db(True) as db:
                row=db.execute("SELECT * FROM machine WHERE id=? AND state='running' AND due<=?",(mid,now)).fetchone()
                if row is None:
                    continue
                self.advance(db,row,now)

    def advance(self,db,r,now):
        cfg=Config(**json.loads(r['config']))
        curve=Curve(dt.datetime.fromisoformat(r['start']),unpack(r['payload']))
        i=r['cursor']
        t=curve.at(i)
        load=curve.kw[i]
        ref=self.ref.at(t)
        v=simulate(cfg,load,r['energy'],*ref,ratio=load/(r['peak'] or 1),previous=r['activity'])
        record=db.execute('SELECT parameters FROM equipment WHERE id=?',(r['id'],)).fetchone()
        eq=Equipment(**json.loads(record[0])) if record else Equipment.standard(cfg)
        if record:
            eq.adjust(v)
            v['workshop']=min(v['workshop'],v['load']-v['ev'])
        seq=r['seq']+1
        total=json.loads(r['total'])
        for k in RATES:
            total[k]=total.get(k,0)+v[k]/4
        total['air']=total.get('air',0)+15*v['air']
        total['cost']=total.get('cost',0)+v['grid']*v['price']/4
        total['loss']=total.get('loss',0)+v['loss']
        frame=dict(**v,seq=seq,run=r['run'],at=now,interval=t.isoformat(timespec='minutes'),
            points=measure(v,total,cfg,eq,seq,ref[2]),pointVersion=1,
            total=total,cycle=i+1,stepSeconds=900,source='simulation')
        from .receiver import mirror_demo
        mirror_demo(db,r['id'],r['owner'],frame,cfg.seconds)
        db.execute("INSERT INTO broadcast VALUES(?,?,?)",(r['id'],seq,enc(frame)))
        db.execute("DELETE FROM broadcast WHERE id=? AND seq<=?",(r['id'],seq-HISTORY))
        i+=1
        if i==r['n'] and cfg.loop:
            i=0
        db.execute("""UPDATE machine SET cursor=?,seq=?,energy=?,activity=?,total=?,state=?,due=? WHERE id=?""",
            (i,seq,v['energy'],v['activity'],enc(total),'ended' if i==r['n'] else 'running',now+cfg.seconds,r['id']))
