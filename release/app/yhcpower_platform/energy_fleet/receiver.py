"""One-way staging reader. Desktop proves possession, owner alone can delegate a plant."""
import hashlib
import json
import re
import time
from . import facility

LEASE=86400
PERIODS=(1,2,3,5,15,30,60,120,180,300,900,1800)

def setup(db):
    db.execute('''CREATE TABLE IF NOT EXISTS campus_cloud(
        site TEXT NOT NULL,at INTEGER NOT NULL,seq INTEGER NOT NULL,period INTEGER NOT NULL,
        body TEXT NOT NULL,PRIMARY KEY(site,at),UNIQUE(site,seq))''')
    db.execute("""CREATE TABLE IF NOT EXISTS factory_delivery(
      id TEXT PRIMARY KEY REFERENCES factory(id) ON DELETE CASCADE,period INTEGER NOT NULL)""")
    db.execute("""CREATE TABLE IF NOT EXISTS factory_receiver(
    id TEXT PRIMARY KEY REFERENCES factory(id),receiver TEXT NOT NULL,expires INTEGER NOT NULL)""")

def interval(db,mid):
    row=db.execute('SELECT period FROM factory_delivery WHERE id=?',(mid,)).fetchone()
    if not row:return 1
    if row[0] not in PERIODS:raise ValueError
    return row[0]

def assign(store,owner,mid,body):
    if type(body)==dict and set(body)=={'period'}:
        with store.db(True) as db:
            facility.require(db,mid,owner)
            value=body['period']
            if type(value)!=int or value not in PERIODS:raise ValueError('请选择有效的传输间隔')
            if db.execute('SELECT clock FROM factory WHERE id=?',(mid,)).fetchone()[0]!='calendar':raise ValueError
            db.execute('INSERT INTO factory_delivery(id,period) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET period=excluded.period',(mid,value))
            return dict(period=interval(db,mid))
    if type(body)!=dict or set(body)!={'receiver'}:raise ValueError
    receiver=body['receiver']
    now=int(time.time())
    with store.db(True) as db:
        facility.require(db,mid,owner)
        if receiver is None:
            db.execute('DELETE FROM factory_receiver WHERE id=?',(mid,))
            return dict(expires=None)
        if type(receiver)!=str or not re.fullmatch('[0-9a-f]{64}',receiver):raise ValueError
        clock,meta=db.execute('SELECT clock,meta FROM factory WHERE id=?',(mid,)).fetchone()
        if clock!='calendar' or any(m['role'] not in ('main','sub','unverified','independent') for m in json.loads(meta)):
            raise ValueError('请仅接入同期播报的用电计量点')
        if db.execute("""SELECT 1 FROM factory_receiver r JOIN factory f USING(id)
           WHERE r.receiver=? AND f.owner<>? AND r.expires>?""",(receiver,owner,now)).fetchone():
            raise ValueError('该接收端已关联其他账户')
        if db.execute('SELECT 1 FROM factory_receiver WHERE id=? AND receiver<>? AND expires>?',(mid,receiver,now)).fetchone():
            raise ValueError('请先解除已有接收端')
        db.execute('INSERT OR REPLACE INTO factory_receiver(id,receiver,expires) VALUES(?,?,?)',(mid,receiver,now+LEASE))
        return dict(expires=now+LEASE)

def status(store,owner,mid):
    with store.db() as db:
        facility.require(db,mid,owner)
        row=db.execute('SELECT receiver,expires FROM factory_receiver WHERE id=? AND expires>?',(mid,int(time.time()))).fetchone()
        return dict(period=interval(db,mid),**(dict(expires=row[1],suffix=row[0][-8:]) if row else dict(expires=None)))

# Four reference channels, in engineering units. The original settlement
# quarter is never modified. Derived equipment are illustrative allocations.
from datetime import datetime, timedelta, timezone
from functools import lru_cache
import math
LOCAL=timezone(timedelta(hours=8))
CAPACITY=(240.,320.,360.,280.)  # kWh
ROOF=(285.,350.,405.,315.)     # kWp

@lru_cache(maxsize=256)
def variations(idx,slot):
    # Independent, replayable random load excursions. Shuffle equal and opposite
    # pulses, never fix the last sample with a large artificial correction.
    from random import Random
    rng=Random(f'power-v2/{slot}/{idx}')
    pulses=[]
    left=449
    while left:
        n=rng.randint(9,32) if left>42 else left
        left-=n
        height=rng.uniform(.18,.30) if pulses else .30
        pulse=[math.sin(math.pi*(j+1)/(n+1))*rng.uniform(.88,1.) for j in range(n)]
        peak=max(pulse)
        pulse=[round(height*v/peak,7) for v in pulse]
        pulses.extend([pulse,[-v for v in reversed(pulse)]])
    rng.shuffle(pulses)
    return (0.,*(v for pulse in pulses for v in pulse),0.)

def grid_power(mean,sec,idx,slot):
    wave=variations(idx,slot)[sec]
    delta=min(.30*mean,round(mean*abs(wave),5))
    return mean+math.copysign(delta,wave)

def solar(stamp,idx):
    if not facility.sunlight(stamp):return 0.
    h=stamp.hour+stamp.minute/60+stamp.second/3600
    day=stamp.timetuple().tm_yday
    season=math.cos((day-172)*math.tau/365)
    sun=max(0.,math.cos((h-12.45)*math.pi/(12+1.2*season)))
    clouds=.88+.07*math.sin(day*3.1+h*3)+.04*math.sin(h*28+idx*.4)
    return ROOF[idx%4]*(.83+.08*season)*sun*clouds

def dispatch(stamp,idx,load,stored):
    # Illustrative time bands, no link to the billing or production tariff.
    cap=CAPACITY[idx%4]; hour=stamp.hour
    pv=solar(stamp+timedelta(seconds=450),idx)
    if hour<6 or 11<=hour<14:
        requested=min(load*.10,cap*.112) if hour<6 else min(pv*.32,cap*.18)
        ac=-max(0,min(requested,(cap*.88-stored)*4/.95))
    elif 9<=hour<11 or 17<=hour<22:
        ac=max(0,min(load*.18,cap*.30,(stored-cap*.20)*4*.95))
    else:ac=0.
    return ac,-ac*(.95 if ac<0 else 1/.95)

@lru_cache(maxsize=512)
def schedule(idx,preceding):
    stored=CAPACITY[idx%4]*.20
    for slot,load in preceding:
        start=datetime.fromtimestamp(slot,LOCAL)
        _,change=dispatch(start,idx,load,stored)
        stored+=change/4
    return stored

def second(f,t,prior=()):
    slot=t//900*900
    if f['at']//900!=t//900 or t<f['at']:raise ValueError('outside published time')
    stamp=datetime.fromtimestamp(t,LOCAL)
    q=datetime.fromtimestamp(slot,LOCAL)
    rows=[]
    for i,mean in enumerate(f['kw']):
        grid=grid_power(mean,t-slot,i,slot//900)
        pv=round(solar(stamp,i),3)
        past=tuple((p['at']//900*900,p['kw'][i]) for p in prior
            if 0<slot-p['at']//900*900<=(q.hour*3600+q.minute*60))
        stored=schedule(i,past)
        battery,change=dispatch(q,i,mean,stored)
        soc=100*(stored+change*(t-slot)/3600)/CAPACITY[i%4]
        battery=round(battery,4)
        supply=grid+pv+battery
        # Power of charging piles and compressor is already contained in supply.
        busy=7<=stamp.hour<21
        ports=(1+(t//1800+i)%4) if busy else int((t//2700+i)%4==0)
        ev=round(min(ports*7*(.966+.025*math.cos(t/42+i)),supply*.15),4)
        compressor=round(min(supply*.12,max(0,supply*(.064+.008*math.sin(t/35+i)))),4)
        air=round(compressor/(.108+.004*math.cos(t/27+i)),3)
        process=max(0,supply-ev-compressor)
        water=round(process*(.008+.00055*math.sin(t/98+i))*(1 if busy else .58),3)
        # Purchased-power allocation, excluding embodied and battery emissions.
        carbon=process*(grid/(grid+pv+max(0,battery)) if grid else 0)*.50
        rows.append([grid,pv,battery,round(soc,4),ev,water,air,compressor,round(process,4),round(carbon,4)])
    return dict(at=t,ref=f['seq'],rows=rows)

def live_slice(frames,now,cursor):
    # Re-send only a short transport overlap for jitter. Never emit future
    # seconds, historical outages or unstarted intervals.
    now_slot=now//900
    recent={f['at']//900:f for f in frames[-2:]}
    start=cursor+1 if cursor and 0<=now-cursor<=4 else now
    return [second(recent[t//900],t,frames) for t in range(start,now+1)
        if t//900 in recent and recent[t//900]['at']<=t and t//900>=now_slot-1]

def batch(frames,now,after,period):
    # Watermarks are seconds measured through, inclusive. A new connection
    # joins the next cycle. Only fully elapsed seconds may be transmitted.
    cutoff=now-now%period-1
    if not after or not 0<now-after<=1825:
        after=now-2 if period==1 else now-1
    if cutoff<=after:return [],after
    ref={f['at']//900:f for f in frames}
    rows=[]
    for t in range(after+1,cutoff+1):
        f=ref.get(t//900)
        if f and t>=f['at']:
            rows.append(second(f,t,frames))
        elif not f and t//900==now//900 and now%900<4:
            # Brief race between the source quarter tick and receiver poll.
            return rows,t-1
    return rows,cutoff


# The sole cloud-enabled site is a built-in, unowned public demo. A trusted
# writer mirrors it at source. Receivers never upload private plant records.
ZS='plant-27b528982bae4815b4c9c4fc05f50469'
DEMO_ID='demo-zhongshan-2024'
def mirror_demo(db,mid,owner,frame,period):
    if mid!=DEMO_ID or owner!='':return
    keep=('at','seq','grid','pv','export','storage','soc','ev','air','load','water','interval')
    db.execute('insert into campus_cloud values(?,?,?,?,?)',
        (ZS,frame['at'],frame['seq'],period,json.dumps({k:frame[k] for k in keep},allow_nan=False)))
    db.execute('delete from campus_cloud where site=? and at<?',(ZS,frame['at']-86410))

def demo_site(db,now,after,span):
    r=db.execute("select state,config from machine where id=? and owner=''",(DEMO_ID,)).fetchone()
    if not r:return None
    cfg=json.loads(r[1])
    if cfg.get('seconds')!=5 or cfg.get('wind')!=0 or cfg.get('kwh')!=300:return None
    start,end=span or (after+1 if after and 0<now-after<=1825 else now-1,now)
    samples=[]
    if r[0]=='running' or span:
        for at,seq,period,body in db.execute('select at,seq,period,body from campus_cloud where site=? and at>=? and at<? order by at',(ZS,start-4,end)):
            a=json.loads(body)
            # Net onsite PV is included once. Exports never supply the factory.
            pv=max(0,a['pv']-a['export'])
            air=a['air']*60
            compressor=min(air*.108,a['load']-a['ev'])
            process=a['load']-a['ev']-compressor
            co2=process*.5*a['grid']/max(1e-9,a['grid']+pv+max(0,a['storage']))
            row=[a['grid'],pv,a['storage'],a['soc'],a['ev'],a['water'],air,compressor,process,co2]
            # A reading has one bounded 5-second validity interval, not a
            # compressed 15 minutes. Do not hold values across source gaps.
            for t in range(max(at,start),min(end,at+period)):
                samples.append(dict(at=t,ref=seq,rows=[row]))
    return dict(id=ZS,park='制造业示范园区',factory='中山光储项目',meters=['进线总表'],
                state=r[0],frames=[],samples=samples,period=5,through=end-1)

def directory(store,owner):
    with store.db() as db:
        items=[dict(park=r[0],name=r[1],count=len(json.loads(r[2])),state=r[3],cloud=False,
                    linked=bool(r[4] and r[4]>time.time()),last=None)
               for r in db.execute("""select f.park,f.name,f.meta,f.state,r.expires from factory f
                   left join factory_receiver r using(id) where f.owner=? and f.clock='calendar'""",(owner,))]
        zs=db.execute("select state from machine where id=? and owner=''",(DEMO_ID,)).fetchone()
        if zs:
            row=db.execute("select at,body from campus_cloud where site=? order by at desc limit 1",(ZS,)).fetchone()
            items.append(dict(park='制造业示范园区',name='中山光储项目',count=1,state=zs[0],cloud=True,
                linked=None,last=dict(at=row[0],**{k:json.loads(row[1])[k] for k in ('grid','pv','storage','soc','export')}) if row else None))
        return dict(items=items,now=int(time.time()))

def archive_page(db,grant,key,now,begin,end):
    mid,park,name,meta,state,expiry=grant
    if begin<expiry-LEASE or end>now or end<=begin or end-begin>3600:return None
    if key==ZS:return demo_site(db,now,0,(begin,end))
    if key!=mid or end>now-now%interval(db,mid):return None
    frames=[]
    for (raw,) in db.execute('select frame from factory_log where id=? order by seq desc limit 200',(mid,)):
        f=json.loads(raw)
        if f['at']<end:
            frames.append({k:f[k] for k in ('seq','at','broadcastAt','interval','kw','quality')})
    frames.reverse()
    by_slot={f['at']//900:f for f in frames}
    samples=[]
    for t in range(begin,end):
        f=by_slot.get(t//900)
        if f and t>=f['at']:
            samples.append(second(f,t,frames))
    return dict(id=mid,park=park,factory=name,meters=[m['label'] for m in json.loads(meta)],
        state=state,frames=[f for f in frames if f['at']//900>=begin//900],
        period=interval(db,mid),through=end-1,samples=samples)

def project(store,token,period=None,cursor=0,progress=None,campus=False,history=None):
    key=hashlib.sha256(token.encode('ascii')).hexdigest()
    now=int(time.time())
    sites=[]
    with store.db() as db:
        grants=db.execute("""SELECT f.id,f.park,f.name,f.meta,f.state,r.expires FROM factory_receiver r
           JOIN factory f USING(id) WHERE r.receiver=? AND r.expires>? AND f.clock='calendar' ORDER BY f.rowid""",(key,now)).fetchall()
        if not grants:return None
        if history:
            grant=next((r for r in grants if r[0]==history[0] or history[0]==ZS),None)
            if not campus or not grant:return None
            page=archive_page(db,grant,history[0],now,*history[1:])
            if not page:return None
            return dict(now=now,expires=grant[-1],sites=[page])
        for mid,park,name,meta,state,expiry in grants:
            labels=[m['label'] for m in json.loads(meta)]
            frames=[]
            for (raw,) in db.execute('SELECT frame FROM factory_log WHERE id=? ORDER BY seq DESC LIMIT 96',(mid,)):
                f=json.loads(raw)
                if not now-86400 < f['at'] <= now:continue
                frames.append({k:f[k] for k in ('seq','at','broadcastAt','interval','kw','quality')})
            frames.reverse()
            site=dict(id=mid,park=park,factory=name,meters=labels,state=state,frames=frames)
            if period=='auto':
                seconds=interval(db,mid)
                after=(progress or {}).get(mid,0)
                samples,through=batch(frames,now,after,seconds) if state=='running' else ([],now-1)
                site.update(period=seconds,through=through,samples=samples)
                if after:
                    site['frames']=frames[-4:] if samples else []
            elif period:
                site['samples']=live_slice(frames,now,cursor) if state=='running' else []
                if cursor:site['frames']=frames[-2:]
            sites.append(site)
        if campus and len(sites)<64:
            zs=demo_site(db,now,(progress or {}).get(ZS,0),None)
            if zs:sites.append(zs)
    return dict(now=now,expires=min(r[-1] for r in grants),sites=sites)

READINGS='/api/v2/system/factory-meter-readings'

def mount(app,router,authorized,store,run):
    from fastapi import Request,HTTPException
    from fastapi.responses import JSONResponse
    import asyncio
    # Separate authentication scheme. A device principal cannot act on admin APIs.
    async def authorize_meter(request:Request):
        if request.method!='GET' or request.url.path!=READINGS:raise HTTPException(403)
        if any(k in request.headers for k in ('cookie','origin','transfer-encoding')):raise HTTPException(403)
        if len(request.headers.getlist('authorization'))!=1:raise HTTPException(401)
        if request.url.query:raise HTTPException(422)
        m=re.fullmatch('Bearer ([0-9a-f]{64})',request.headers.get('authorization',''))
        if not m:raise HTTPException(401)
        db=store()
        if db is None:raise HTTPException(503)
        period=request.headers.get('x-yhc-period')
        since=request.headers.get('x-yhc-after','0')
        positions=request.headers.get('x-yhc-progress','')
        progress={}
        if positions:
            if period!='auto' or len(positions)>3600 or len(request.headers.getlist('x-yhc-progress'))!=1:raise HTTPException(422)
            for pair in positions.split(','):
                match=re.fullmatch(r'(plant-[0-9a-f]{32})=([0-9]{1,10})',pair)
                if not match or match[1] in progress or len(progress)>=64:raise HTTPException(422)
                progress[match[1]]=int(match[2])
        if period not in (None,'1','auto') or not re.fullmatch('[0-9]{1,10}',since):raise HTTPException(422)
        campus=request.headers.get('x-yhc-campus')
        span=request.headers.get('x-yhc-history')
        if campus not in (None,'2') or (campus and period!='auto'):raise HTTPException(422)
        history=None
        if span is not None:
            match=re.fullmatch(r'(plant-[0-9a-f]{32})=([0-9]{1,10})-([0-9]{1,10})',span)
            if not campus or not match or positions or len(request.headers.getlist('x-yhc-history'))!=1:raise HTTPException(422)
            history=(match[1],int(match[2]),int(match[3]))
        doc=await asyncio.to_thread(project,db,m[1],period,int(since),progress,bool(campus),history)
        if doc is None:raise HTTPException(403)
        return JSONResponse(doc,headers={'Cache-Control':'private, no-store'})
    app.state.factory_readings=authorize_meter
    app.add_api_route(READINGS,authorize_meter,methods=['GET'],name='factory_readings')
    @router.get('/{mid}/receiver')
    async def probe(request:Request,mid:str):
        owner=await authorized(request)
        return await run(status,store(),owner,mid)
    @router.post('/{mid}/receiver')
    async def register(request:Request,mid:str):
        owner=await authorized(request)
        if request.headers.get('content-type','').split(';')[0]!='application/json':raise HTTPException(415)
        data=bytearray()
        async for chunk in request.stream():
            if len(data)+len(chunk)>256:raise HTTPException(413)
            data.extend(chunk)
        try:body=json.loads(data)
        except ValueError:raise HTTPException(422) from None
        return await run(assign,store(),owner,mid,body)
