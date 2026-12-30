"""Plant-level simulation only. One transaction and one clock for all of a plant's meters."""
from datetime import datetime,timedelta,timezone
from functools import lru_cache
import json
import math
import re
import statistics
import uuid
import zlib
from .model import number,SPEEDS,STEP

ROLES=('unverified','main','sub','independent','mixedPV','solar')
PATTERN=r'[\w .·（）()/-]{1,40}'
def pack(x):
    return json.dumps(x,allow_nan=False,ensure_ascii=False,separators=(',',':'))

def sunlight(t):
    # NOAA fractional year, China local time. City-level representative, not a site survey.
    n=366 if datetime(t.year,12,31).timetuple().tm_yday==366 else 365
    y=math.tau*(t.timetuple().tm_yday-1+(t.hour+t.minute/60-12)/24)/n
    c,s=math.cos,math.sin
    eq=229.18*(.000075+.001868*c(y)-.032077*s(y)-.014615*c(2*y)-.040849*s(2*y))
    dec=.006918-.399912*c(y)+.070257*s(y)-.006758*c(2*y)+.000907*s(2*y)-.002697*c(3*y)+.00148*s(3*y)
    lat=math.radians(23.13)
    hour=math.radians((t.hour*60+t.minute+eq+4*113.26-480)/4-180)
    return s(lat)*s(dec)+c(lat)*c(dec)*c(hour)>0

def separate(t0,kw,quality):
    """Estimate additive PV only. Never reuse residual as verified demand."""
    out=[];notes=[];n=len(kw)
    for a in range(0,n,96):
        visible=[i for i in range(a,a+96) if sunlight(t0+i*STEP)]
        b,e=visible[0],visible[-1]
        am=statistics.median(kw[b-4:b]);pm=statistics.median(kw[e+1:e+5])
        filled=any(ch!='S' for ch in quality[b-4:b]+quality[e+1:e+5])
        for i in range(a,a+96):
            if i<b or i>e:
                out.append(0);notes.append('night')
            else:
                base=am+(pm-am)*(i-b)/(e-b)
                out.append(round(max(0,kw[i]-base),4))
                notes.append('filled' if filled or quality[i]!='S' else 'estimated')
    return out,notes

def label(x):
    if type(x)!=str or not x.strip() or x!=x.strip() or not re.fullmatch(PATTERN,x):
        raise ValueError('请检查园区、工厂与计量点名称')
    return x

def parse(data):
    if type(data)!=dict or set(data)!={'format','start','meters'} or data['format']!='yhc.park-meters.v1':
        raise ValueError('请选择园区负荷文件')
    start=datetime.fromisoformat(data['start'])
    if start.isoformat(timespec='minutes')!=data['start'] or start.tzinfo or start.minute%15 or start.second or start.microsecond or not 1990<=start.year<2100:
        raise ValueError('请使用北京时间 15 分钟整刻')
    ms=data['meters'];meta=[];seen=set();n=None
    if type(ms)!=list or not 1<=len(ms)<=16:
        raise ValueError('请配置 1–16 个计量点')
    for m in ms:
        if type(m)!=dict or set(m)!={'label','role','kw','quality'} or m['role'] not in ROLES:
            raise ValueError('请核对计量点口径')
        key=label(m['label'])
        if key in seen:raise ValueError('请勿重复导入同一计量点')
        seen.add(key)
        v=m['kw'];q=m['quality']
        if type(v)!=list or not 2<=len(v)<=35136 or (n!=None and len(v)!=n) or not all(number(x) for x in v):
            raise ValueError('请检查各表功率、长度与区间是否一致')
        n=len(v)
        if type(q)!=str or len(q)!=n or not re.fullmatch('[SIRM]+',q):
            raise ValueError('请核对原值与补值标记')
        if m['role']=='mixedPV' and (start.hour or start.minute or n%96):
            raise ValueError('请为光伏叠加表上传从零点开始的完整日数据')
        meta.append(dict(label=key,role=m['role'],raw=q.count('S'),filled=n-q.count('S'),peak=max(v)))
    return start,n,meta

def setup(db):
    db.execute("""CREATE TABLE IF NOT EXISTS factory(
       id TEXT PRIMARY KEY,owner TEXT NOT NULL,park TEXT NOT NULL,name TEXT NOT NULL,
       start TEXT,n INTEGER,meta TEXT,payload BLOB,seconds INTEGER,loop INTEGER,clock TEXT,last_slot INTEGER,
       state TEXT DEFAULT 'paused',cursor INTEGER DEFAULT 0,seq INTEGER DEFAULT 0,
       due INTEGER DEFAULT 0,run INTEGER DEFAULT 1,totals TEXT,UNIQUE(owner,park,name))""")
    db.execute("""CREATE TABLE IF NOT EXISTS factory_log(
       id TEXT NOT NULL,seq INTEGER NOT NULL,frame TEXT NOT NULL,PRIMARY KEY(id,seq))""")

def create(db,owner,site,limit):
    if type(site)!=dict:raise ValueError
    site=site.copy()
    mode=site.pop('clock','sequence')
    if mode not in ('sequence','calendar'):raise ValueError
    if not owner or type(site)!=dict or set(site)!={'park','factory','seconds','loop','profile'} or type(site['loop'])!=bool or type(site['seconds'])!=int or site['seconds'] not in SPEEDS:
        raise ValueError('请核对工厂播报参数')
    park=label(site['park']);name=label(site['factory'])
    start,n,meta=parse(site['profile'])
    if mode=='calendar':
        end=start+n*STEP
        if n not in (35040,35136) or start.hour or start.minute or end.year!=start.year+1 or (end.month,end.day)!=(start.month,start.day) or site['seconds']!=900 or not site['loop']:
            raise ValueError('请提供连续一整年并按同期整刻循环播报')
    if db.execute("SELECT 1 FROM factory WHERE owner=? AND park=? AND name=?",(owner,park,name)).fetchone():
        raise ValueError('该园区已有同名工厂，请核对原记录')
    if db.execute("SELECT (SELECT count(*) FROM machine)+count(*) FROM factory").fetchone()[0]>=limit:
        raise ValueError('测试实例资源已满')
    mid='plant-'+uuid.uuid4().hex
    body=zlib.compress(pack(site['profile']['meters']).encode())
    db.execute("""INSERT INTO factory(id,owner,park,name,start,n,meta,payload,seconds,loop,clock)
       VALUES(?,?,?,?,?,?,?,?,?,?,?)""",(mid,owner,park,name,start.isoformat(timespec='minutes'),n,
       pack(meta),body,site['seconds'],site['loop'],mode))
    return dict(id=mid,ids=[mid])

def listing(db,owner):
    rows=db.execute("""SELECT id,park,name,start,n,meta,seconds,loop,clock,state,cursor,seq,run
        FROM factory WHERE owner=? ORDER BY rowid DESC""",(owner,))
    return [dict(id=r['id'],park=r['park'],clock=r['clock'],meters=json.loads(r['meta']),state=r['state'],run=r['run'],
            cursor=r['cursor'],seq=r['seq'],n=r['n'],start=r['start'],source='工厂多点同步',
            config=dict(name=r['name'],seconds=r['seconds'],loop=bool(r['loop']))) for r in rows]

def require(db,mid,owner):
    r=db.execute('SELECT state FROM factory WHERE id=? AND owner=?',(mid,owner)).fetchone()
    if r is None:raise LookupError
    return r[0]

def action(db,owner,mid,cmd,now):
    state=require(db,mid,owner)
    if cmd=='pause' and state=='running':
        db.execute("UPDATE factory SET state='paused' WHERE id=?",(mid,))
    elif cmd=='start' and state=='paused':
        db.execute("UPDATE factory SET state='running',due=? WHERE id=?",(now,mid))
    elif cmd=='replay' and state=='ended':
        db.execute("UPDATE factory SET state='running',due=?,run=run+1,cursor=0,totals=NULL WHERE id=?",(now,mid))
    else:raise ValueError('请刷新工厂状态')

@lru_cache(maxsize=8)
def processed(mid,start,blob):
    ms=json.loads(zlib.decompress(blob))
    for m in ms:
        if m['role']=='mixedPV':
            m['estimate'],m['basis']=separate(start,m['kw'],m['quality'])
    return ms

def demand(meters,kw):
    roles=[m['role'] for m in meters]
    if all(r=='independent' for r in roles):return sum(kw)
    if roles.count('main')==1 and all(r in ('main','sub') for r in roles):return kw[roles.index('main')]
    return None

def advance(db,r,now,history):
    i=r['cursor'];mid=r['id'];seq=r['seq']+1
    start=datetime.fromisoformat(r['start'])
    target=None;slot=None;due=now+r['seconds']
    if r['clock']=='calendar':
        slot=(now//900)*900;due=slot+900
        target=datetime.fromtimestamp(slot,timezone(timedelta(hours=8))).replace(tzinfo=None)
        src_year=start.year+int((target.month,target.day)<(start.month,start.day))
        try:
            i=(target.replace(year=src_year)-start)//STEP
        except ValueError:
            i=None  # leap day absent from this source year
        if i is None or r['last_slot'] is not None and slot<=r['last_slot']:
            db.execute('UPDATE factory SET due=? WHERE id=?',(due,mid))
            return
    ms=processed(mid,start,r['payload'])
    kw=[m['kw'][i] for m in ms]
    pv=[m['estimate'][i] if 'estimate' in m else None for m in ms]
    old=json.loads(r['totals']) if r['totals'] else [[0]*len(ms),[0]*len(ms)]
    total=[None if m['role']=='mixedPV' else old[0][j]+kw[j]/4 for j,m in enumerate(ms)]
    solar=[None if v is None else old[1][j]+v/4 for j,v in enumerate(pv)]
    frame=dict(broadcastAt=target.isoformat(timespec='minutes') if target else None,seq=seq,run=r['run'],at=now,interval=(start+i*STEP).isoformat(timespec='minutes'),
        cycle=i+1,stepSeconds=900,source='simulation',kw=kw,quality=''.join(m['quality'][i] for m in ms),
        load=demand(ms,kw),solarReference=pv,solarBasis=[m['basis'][i] if 'basis' in m else None for m in ms],
        integral=total,solarIntegral=solar)
    db.execute("INSERT INTO factory_log VALUES(?,?,?)",(mid,seq,pack(frame)))
    db.execute('DELETE FROM factory_log WHERE id=? AND seq<=?',(mid,seq-history))
    i+=1
    if i==r['n'] and r['loop']:i=0
    db.execute("UPDATE factory SET cursor=?,seq=?,totals=?,state=?,due=?,last_slot=? WHERE id=?",
               (i,seq,pack([total,solar]),'ended' if i==r['n'] else 'running',due,slot,mid))
