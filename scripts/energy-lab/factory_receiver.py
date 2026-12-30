"""Read-only factory telemetry for the Windows simulation collector."""
import calendar
import ctypes
import datetime as dt
import hashlib
import http.client
import json
import math
import os
from pathlib import Path
import re
import secrets
import sqlite3
import sys
import time
import zlib
if __name__=='__main__':
    stream=sys.modules[__name__]  # Native launcher includes the stream module above.
else:
    import plant_stream as stream

class Sample:
    """The published example sites, computed on this PC by the server's own rules.

    The curves never change, so nothing is downloaded and no network is used."""
    def __init__(self,folder):
        require(folder.resolve()==folder and folder.is_dir())
        sys.path.insert(0,str(folder))
        from energy_fleet import public_campus
        self.window=public_campus.window
        self.known=public_campus.directory()
    def live(self,progress):
        doc=self.window(int(time.time()),progress)
        public_projection(doc,self.known)
        return doc
    def page(self,mid,begin,end):
        doc=self.window(int(time.time()),history=f'{mid}={begin}-{end}')
        public_projection(doc,self.known,True)
        return doc
    def close(self):pass

class Remote:
    """A plant that its owner has shared with this PC. Long gaps cost bandwidth, so ask for compression."""
    HOST='staging.example.com'
    PATH='/api/v2/system/factory-meter-readings'
    LIMIT=16777216
    def __init__(self,token):
        self.con=None
        self.headers={'Authorization':'Bearer '+token,'Cache-Control':'no-cache','Accept-Encoding':'gzip',
            'X-YHC-Campus':'2','X-YHC-Period':'auto'}
    def get(self,extra):
        if self.con is None:self.con=http.client.HTTPSConnection(self.HOST,timeout=4)
        self.con.request('GET',self.PATH,headers={**self.headers,**extra})
        r=self.con.getresponse()
        raw=r.read(self.LIMIT+1)
        require(len(raw)<=self.LIMIT)
        if r.getheader('Content-Encoding')=='gzip':
            unpack=zlib.decompressobj(31)
            raw=unpack.decompress(raw,self.LIMIT+1)
            require(unpack.eof and len(raw)<=self.LIMIT)
        return r.status,raw
    def live(self,progress):
        code,raw=self.get({'X-YHC-Progress':progress})
        if code in (401,403):raise PermissionError()
        if code!=200:raise OSError()
        return json.loads(raw)
    def page(self,mid,begin,end):
        code,raw=self.get({'X-YHC-History':f'{mid}={begin}-{end}'})
        if code in (403,422):return None
        if code!=200:raise OSError()
        return json.loads(raw)
    def close(self):
        if self.con:self.con.close()
        self.con=None

def unwatched(root,now):
    # The page touches this file while it is open. Without a reader there is
    # nothing to keep up to date; reopening the page fills the last 24 hours.
    try:return abs(now-(root/'plant-viewer').stat().st_mtime)>IDLE
    except FileNotFoundError:return True

def public_projection(doc,known,history=False):
    sites=doc['sites']
    require(len(sites)==(1 if history else len(known)))
    require(len({s['id'] for s in sites})==len(sites))
    for s in sites:require(known.get(s['id'])==(s['park'],s['factory'],s['meters']))
IDLE=300
BJT=dt.timezone(dt.timedelta(hours=8))

def require(ok):
    if not ok:raise ValueError('invalid telemetry')

def compact(v):
    return json.dumps(v,ensure_ascii=False,separators=(',',':'),allow_nan=False)

def validate(site,wall):
    require(set(site)=={'id','park','factory','meters','state','frames'})
    require(re.fullmatch(r'plant-[0-9a-f]{32}',site['id']) and site['state'] in ('running','paused','ended'))
    tags=site['meters']
    require(isinstance(tags,list) and 1<=len(tags)<=16 and len(set(tags))==len(tags))
    for name in [site['park'],site['factory'],*tags]:
        require(isinstance(name,str) and re.fullmatch(r'[\w .·（）()/-]{1,40}',name))
    require(isinstance(site['frames'],list) and len(site['frames'])<=96)
    prior=0
    for f in site['frames']:
        require(set(f)=={'at','seq','interval','broadcastAt','kw','quality'})
        require(type(f['seq'])==int and prior<f['seq']<2**53 and type(f['at'])==int and wall-86400<f['at']<=wall)
        prior=f['seq']
        slot=f['at']//900*900
        stamp=dt.datetime.fromtimestamp(slot,BJT).replace(tzinfo=None).isoformat(timespec='minutes')
        require(stamp==f['broadcastAt'] and f['interval'][4:]==stamp[4:])
        require(dt.datetime.fromisoformat(f['interval']).isoformat(timespec='minutes')==f['interval'])
        require(isinstance(f['kw'],list) and len(f['kw'])==len(tags)==len(f['quality']) and re.fullmatch('[SIRM]+',f['quality']))
        require(all(type(x) in (int,float) and 0<=x<=1e6 and math.isfinite(x) for x in f['kw']))

def plan_for(site):
    rows=[]
    for i,label in enumerate(site['meters']):
        name=f"{site['factory']} · {label}"
        dev=site['id']+f'-{i+1:02d}'
        rows.append(dict(id=dev,name=name,protocol='电表网关 HTTPS',points=[dict(id=dev+'.kw',name='有功功率',unit='kW',
            sampleSeconds=900,archiveSeconds=900,code='P',mode='rate',scale=1,offset=0)]))
    return rows

def ingest(db,s,when,reference_only=False):
    label=compact(s['meters'])
    key=s['id']
    row=db.execute('select plan,park,factory,labels from plant_catalog where site=?',(key,)).fetchone()
    devices=plan_for(s)
    if not row:
        plan=db.execute("select coalesce(min(id),0)-1 from feed_plans").fetchone()[0]
        db.execute('insert into feed_plans(id,config,created) values(?,?,?)',(plan,compact(devices),when))
        db.execute('insert into plant_catalog values(?,?,?,?,?,?)',(key,plan,s['park'],s['factory'],label,s['state']))
    else:
        plan=row[0]
        require(row[1:]==(s['park'],s['factory'],label))
        db.execute('update plant_catalog set state=? where site=?',(s['state'],key))
    prev=db.execute('select seq,slot,packet from plant_frames where plan=? order by seq desc limit 1',(plan,)).fetchone()
    for frame in s['frames']:
        seq=frame['seq'];slot=frame['at']//900*900
        if prev and seq<=prev[0]:
            old=db.execute('select packet from plant_frames where plan=? and seq=?',(plan,seq)).fetchone()
            if not old and reference_only:
                db.execute('insert into plant_frames values(?,?,?,?,?,?)',(plan,seq,slot,frame['at'],when,compact(frame)))
            else:require(old and json.loads(old[0])==frame)
            continue
        require(not prev or slot>prev[1])
        adjacent=prev and prev[1]+900==slot and prev[0]+1==seq
        raw=compact(frame)
        db.execute('insert into plant_frames values(?,?,?,?,?,?)',(plan,seq,slot,frame['at'],when,raw))
        if reference_only:
            prev=seq,slot,raw
            continue
        # Raw power is already primary-side kW. As in point history, count the
        # trapezoid at the right endpoint, only for contiguous observations.
        for i,d in enumerate(devices):
            val=frame['kw'][i];code='ok' if frame['quality'][i]=='S' else 'estimated'
            previous=json.loads(prev[2]) if adjacent else None
            area=(previous['kw'][i]+val)*450 if previous else 0
            db.execute('insert into feed_packets(plan,device,at,written,code,body) values(?,?,?,?,?,?)',
                (plan,d['id'],slot,when,code,compact([val])))
            status='estimated' if previous and previous['quality'][i]!='S' else code
            db.execute("""insert into point_bins(plan,device,point,slot,step,width,at,value,lo,hi,n,covered,area,gaps,session,code)
                values(?,?,?,?,900,900,?,?,?,?,1,?,?,?,1,?)""",
                (plan,d['id'],d['points'][0]['id'],slot,slot,val,val,val,900 if previous else 0,area,1 if prev and not previous else 0,status))
        prev=seq,slot,raw
    if prev:
        db.execute('delete from feed_packets where plan=? and at<?',(plan,prev[1]-35*900))
        db.execute('delete from plant_frames where plan=? and slot<?',(plan,prev[1]-384*900))

def receive(db,doc,when,generation=None):
    require(set(doc)=={'sites','now','expires'} and type(doc['now'])==type(doc['expires'])==int)
    require(abs(doc['now']-when)<90 and doc['now']<doc['expires']<=doc['now']+86400)
    require(isinstance(doc['sites'],list) and 1<=len(doc['sites'])<=64)
    require(len({s['id'] for s in doc['sites']})==len(doc['sites']))
    for s in doc['sites']:validate(s,doc['now'])
    with db:
        db.execute('begin immediate')
        if generation is not None and not enabled(db,generation):return
        db.execute("update plant_catalog set state='removed' where state<>'removed'")
        for s in doc['sites']:ingest(db,s,when)
        db.execute("update plant_control set pulse=?,healthy=?,expires=?,status='connected'",(when,when,doc['expires']))

def enabled(db,generation):
    return db.execute('select enabled,generation from plant_control').fetchone()==(1,generation)

def protect(data,scope,seal):
    from ctypes import wintypes as win
    class Blob(ctypes.Structure):
        _fields_=[('size',win.DWORD),('data',ctypes.c_void_p)]
    b=ctypes.create_string_buffer(data)
    a=ctypes.create_string_buffer(('yhc:plant-reader:v1:'+scope).encode())
    src=Blob(len(data),ctypes.addressof(b))
    salt=Blob(len(a.raw),ctypes.addressof(a))
    dest=Blob()
    fn=ctypes.windll.crypt32.CryptProtectData if seal else ctypes.windll.crypt32.CryptUnprotectData
    if not fn(ctypes.byref(src),None,ctypes.byref(salt),None,None,1,ctypes.byref(dest)):raise OSError()
    try:return ctypes.string_at(dest.data,dest.size)
    finally:
        ctypes.memset(dest.data,0,dest.size)
        ctypes.windll.kernel32.LocalFree(ctypes.c_void_p(dest.data))

def poll_delay(doc,elapsed,previous):
    # Only the source knows the phase of its reporting interval. Deduct
    # time actually spent in transport/storage, not skew between clocks.
    wait=min(15,min(s['period']-doc['now']%s['period'] for s in doc['sites']))
    if previous==doc['now']:wait=min(.35,wait)
    return max(.2,wait-elapsed)

def run():
    import msvcrt
    root=Path(__file__).parent
    require(root.resolve()==root and re.fullmatch('[a-f0-9]{32}',root.name))
    loc=root/'plant.sqlite3'
    key=root/'plant-reader.dpapi'
    lock=root/'plant-reader.lock'
    for path in [loc,key,lock,root/'plant.sqlite3-wal',root/'plant.sqlite3-shm']:
        require(path.resolve()==path and not path.is_symlink() and (not path.exists() or path.is_file() and path.stat().st_nlink==1))
    generation=int(sys.argv[1])
    with lock.open('a+b') as lease:
        msvcrt.locking(lease.fileno(),msvcrt.LK_LOCK,1)
        db=sqlite3.connect(loc.as_uri()+'?mode=rw',uri=True,timeout=2)
        db.execute('pragma trusted_schema=off')
        db.execute('pragma foreign_keys=on')
        db.execute('pragma synchronous=full')
        if not enabled(db,generation):return
        require(sys.argv[2:] in ([],['--sample']))
        local=sys.argv[2:]==['--sample']
        if local:source=Sample(root/'plant-sample')
        else:
            if not key.exists():
                with key.open('xb') as f:
                    f.write(protect(secrets.token_hex(32).encode(),root.name,True));f.flush();os.fsync(f.fileno())
            require(key.stat().st_size<=4096)
            token=protect(key.read_bytes(),root.name,False).decode()
            require(re.fullmatch('[0-9a-f]{64}',token))
            with db:
                db.execute('update plant_control set receiver=? where generation=?',(hashlib.sha256(token.encode()).hexdigest(),generation))
            source=Remote(token)
        begun=time.monotonic()
        windows=stream.Windows(db,generation)
        preview=stream.Preview(root.name)
        progress=windows.resume()
        scan=0
        # Filling a gap locally costs no traffic, so look for one more often.
        rescan=20 if local else 120
        repairs=[]
        previous_clock=None
        due=time.monotonic()
        try:
            while enabled(db,generation):
                started=time.monotonic()
                now=int(time.time())
                if local and unwatched(root,now):
                    # A pulse of zero lets the page start a new reader at once.
                    with db:db.execute("update plant_control set status='idle',pulse=0 where generation=? and enabled=1",(generation,))
                    break
                try:
                    doc=source.live(','.join(f'{k}={v}' for k,v in progress.items()))
                    require(all('period' in s and 'through' in s for s in doc['sites']))
                    view=windows.accept(doc,int(time.time()))
                    if view is None:break
                    preview.publish(view)
                    progress={s['id']:s['through'] for s in doc['sites']}
                    begun=time.monotonic()
                    # The lightweight heartbeat also notices changed settings.
                    # No new readings are sent until the source period closes.
                    due=begun+poll_delay(doc,begun-started,previous_clock)
                    previous_clock=doc['now']
                    # Recovery must never advance a live cursor or replace a
                    # preview. Only one bounded page between successful polls.
                    if time.monotonic()>=scan and not repairs:
                        repairs=list(windows.holes(doc['now']))
                        scan=time.monotonic()+rescan
                    # Pages computed here cost no traffic: use half a second for them.
                    spent=time.monotonic()
                    while repairs:
                        task=repairs.pop(0)
                        mid,plan,width,begin,end=task
                        try:
                            page=source.page(mid,begin,end)
                            if page:windows.patch(task,page,int(time.time()))
                        except (OSError,http.client.HTTPException,ValueError,KeyError,TypeError):
                            source.close()
                        if not repairs:scan=time.monotonic()+rescan
                        if not local or time.monotonic()-spent>.5:break
                except Exception as ex:
                    source.close()
                    windows.heartbeat=0;scan=0
                    status='pending' if isinstance(ex,PermissionError) else 'storage' if isinstance(ex,sqlite3.Error) else 'offline' if isinstance(ex,(OSError,http.client.HTTPException)) else 'invalid'
                    try:
                        with db:
                            db.execute('update plant_control set status=?,pulse=? where generation=?',(status,now,generation))
                            if status=='pending' and time.monotonic()-begun>900:
                                db.execute("update plant_control set enabled=0,status='expired' where generation=?",(generation,))
                                break
                    except sqlite3.Error:pass
                    due=time.monotonic()+(10 if status=='pending' else 3)
                while due>time.monotonic() and enabled(db,generation):
                    time.sleep(min(.5,max(0,due-time.monotonic())))
        finally:
            source.close()
            windows.finish_pending()
            preview.buf.close()
            db.close()

if __name__=='__main__':run()
