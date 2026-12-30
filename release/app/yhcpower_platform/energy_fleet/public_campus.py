"""Fixed, anonymised energy examples. No account store, input URLs or device control."""
import datetime as dt
from functools import lru_cache
import gzip, hashlib, http.server, json, os, re, socket, sys, time
from pathlib import Path

HERE=Path(__file__).resolve().parent
sys.path.insert(0,str(HERE.parent))
from energy_fleet import model, receiver, sample_sites
FOUR='plant-90a65aad47324fb9aa150d4938e1b529'
ZS=receiver.ZS
PATH='/api/v2/system/demo-campus-readings'
PARK='制造业示范园区'
LABELS=['计量点 %02d'%i for i in range(1,5)]
SOURCE=dt.datetime(2025,12,1)
SHA='e0e57aa21f3995dd080c139d83202f78afc64cdfd99557e53c707760db28b3aa'
ANCHOR=1797800783
FIRST_QUARTER=23626
# Fixed at deployment, never recomputed on restart. Fresh demos have no prior records.
_start_file=HERE/'zhongshan-clock-start.txt'
CALENDAR_START=int(_start_file.read_text('ascii')) if _start_file.exists() else 0
def require(ok):
    if not ok: raise ValueError('invalid public campus input')
@lru_cache(1)
def dataset():
    b=(HERE/'public-4.dat.gz').read_bytes()
    require(hashlib.sha256(b).hexdigest()==SHA)
    arr=json.loads(gzip.decompress(b))
    require(len(arr)==4 and all(len(v)==len(q)==35040 for v,q in arr))
    return arr
@lru_cache(256)
def frame(slot):
    stamp=dt.datetime.fromtimestamp(slot,receiver.LOCAL).replace(tzinfo=None)
    try:src=stamp.replace(year=2025 if stamp.month==12 else 2026)
    except ValueError:return None
    k=(src-SOURCE)//model.STEP
    return dict(at=slot,seq=slot//900,broadcastAt=stamp.isoformat(timespec='minutes'),
                interval=src.isoformat(timespec='minutes'),kw=[v[k] for v,q in dataset()],
                quality=''.join(q[k] for v,q in dataset()))
@lru_cache(9000)
def four(t):
    slot=t//900*900
    f=frame(slot)
    if not f:return None
    day=(t+28800)//86400*86400-28800
    return receiver.second(f,t,tuple(row for a in range(day,slot,900) if (row:=frame(a))))
@lru_cache(1)
def dispatch():
    # Keep the original storage checkpoint and rotate by its reference quarter.
    curve=model.demo()
    ref=model.Reference()
    cfg=model.Config('中山光储项目',loop=True)
    peak=max(curve.kw)
    energy,activity=270.,.2159849322541953
    rows=[]
    for k in range(len(curve.kw)):
        i=(FIRST_QUARTER+k)%len(curve.kw)
        load=curve.kw[i]
        a=model.simulate(cfg,load,energy,*ref.at(curve.at(i)),ratio=load/peak,previous=activity)
        energy,activity=a['energy'],a['activity']
        pv=max(0,a['pv']-a['export'])
        air=a['air']*60
        compressor=min(air*.108,a['load']-a['ev'])
        process=a['load']-a['ev']-compressor
        co2=process*.5*a['grid']/max(1e-9,a['grid']+pv+max(0,a['storage']))
        rows.append([a['grid'],pv,a['storage'],a['soc'],a['ev'],a['water'],air,compressor,process,co2])
    return rows
@lru_cache(192)
def calendar_quarter(slot):
    # Weather, load and TOU all share BJT month/day/quarter, including Feb 29.
    local=dt.datetime.fromtimestamp(slot,receiver.LOCAL)
    source=local.replace(year=model.YEAR.year,tzinfo=None)
    return (source-model.YEAR)//model.STEP

def zhongshan_sample(t,cycle):
    if t<CALENDAR_START:
        # Reproduce exactly what the old service sent for the 24 h backfill.
        tick=(t-ANCHOR)//5
        return dict(at=t,ref=6123+tick,rows=[cycle[tick%len(cycle)]])
    # The five-second sequence identifies a transmission, not a simulation step.
    first=6124+(CALENDAR_START-1-ANCHOR)//5 if CALENDAR_START else 1
    seq=first+(t-CALENDAR_START)//5
    index=calendar_quarter(t//900*900)
    return dict(at=t,ref=seq,rows=[cycle[(index-FIRST_QUARTER)%len(cycle)]])

def directory():
    """Every example that this copy can show, in order: id to (park, name, meters)."""
    return {FOUR:(PARK,'某大型汽车零部件生产厂',LABELS),ZS:(PARK,'中山光储项目',['进线总表']),**sample_sites.directory()}

def project(mid,start,end):
    if mid in sample_sites.directory():return sample_sites.project(mid,start,end)
    common=dict(id=mid,park=PARK,state='running',through=end-1)
    if mid==FOUR:
        frames=[f for slot in range(start//900*900,end,900) if (f:=frame(slot))]
        samples=[x for t in range(start,end) if (x:=four(t))]
        return dict(**common,factory='某大型汽车零部件生产厂',meters=LABELS,period=1,frames=frames,samples=samples)
    require(mid==ZS)
    cycle=dispatch()
    samples=[zhongshan_sample(t,cycle) for t in range(start,end)]
    return dict(**common,factory='中山光储项目',meters=['进线总表'],period=5,frames=[],samples=samples)
def window(now,progress='',history=''):
    sites=[];known=directory()
    if history:
        require(not progress)
        m=re.fullmatch(r'(plant-[0-9a-f]{32})=([0-9]{1,10})-([0-9]{1,10})',history)
        require(m and m[1] in known)
        start,end=int(m[2]),int(m[3])
        require(now-86400<=start<end<=now and end-start<=3600)
        sites.append(project(m[1],start,end))
    else:
        positions={}
        for item in progress.split(',') if progress else []:
            m=re.fullmatch(r'(plant-[0-9a-f]{32})=([0-9]{1,10})',item)
            require(m and m[1] in known and m[1] not in positions)
            positions[m[1]]=int(m[2])
        for mid in known:
            last=positions.get(mid,0)
            start=last+1 if 0<now-last<=1825 else now-1
            sites.append(project(mid,start,now))
    return dict(now=now,expires=now+86400,sites=sites)
class Read(http.server.BaseHTTPRequestHandler):
    def log_message(self,*args):pass
    def do_GET(self):
        if self.path!=PATH or any(x in self.headers for x in ('Authorization','Cookie','Origin','Transfer-Encoding')) or self.headers.get('Content-Length','0')!='0':
            self.send_error(403);return
        try:
            for key in ('X-YHC-Campus','X-YHC-Period','X-YHC-Progress','X-YHC-History'):
                require(len(self.headers.get_all(key,[]))<=1)
            require(self.headers.get('X-YHC-Campus')=='2' and self.headers.get('X-YHC-Period')=='auto')
            doc=window(int(time.time()),self.headers.get('X-YHC-Progress',''),self.headers.get('X-YHC-History',''))
        except ValueError:
            self.send_error(422);return
        b=json.dumps(doc,separators=(',',':'),ensure_ascii=False,allow_nan=False).encode()
        self.send_response(200)
        self.send_header('Cache-Control','no-store')
        self.send_header('Content-Type','application/json; charset=utf-8')
        self.send_header('Content-Length',str(len(b)))
        self.end_headers()
        self.wfile.write(b)
def serve():
    # systemd opens just the local Unix socket. No network listener.
    require(os.environ.get('LISTEN_PID')==str(os.getpid()) and os.environ.get('LISTEN_FDS')=='1')
    sock=socket.socket(fileno=3)
    require(sock.family==socket.AF_UNIX and sock.getsockname()=='/run/yhcpower-public-campus-v1.sock')
    require(CALENDAR_START==0 or (CALENDAR_START>ANCHOR and CALENDAR_START%5==0))
    dataset();dispatch()
    while True:
        client,_=sock.accept()
        with client:
            client.settimeout(4)
            try:Read(client,('local',0),None)
            except (OSError,TimeoutError):pass
if __name__=='__main__':serve()
