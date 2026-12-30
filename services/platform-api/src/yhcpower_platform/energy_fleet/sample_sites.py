"""Example stations replayed from anonymised curves, and one factory that combines them.

`sites.gz` is base data, kept out of Git like the other curves. Without it these
examples are simply not offered. The factory's own load is synthetic (model.demo):
the stations were metered without the factories behind them."""
import datetime as dt
from functools import lru_cache
import gzip, hashlib, json, math
from pathlib import Path
from . import model

HERE=Path(__file__).resolve().parent
SHA='b7da9fcaa0c6fe1fd1e080983fc083c7317fafb46fd618bdff2c942c0377c190'
LOCAL=dt.timezone(dt.timedelta(hours=8))
PERIOD=5
FACTORY='plant-c5b87ce1a9604e0f8d3a6b7214f0e001'
# Workshops: label, share of the photovoltaics, peak load in kW, shifts.
WORKSHOPS=(('冲压车间',.40,820,'double'),('装配车间',.35,680,'double'),('公用与充电',.25,560,'flat'))

@lru_cache(1)
def stations():
    path=HERE/'sites.gz'
    if not path.is_file() or not path.stat().st_size:return {}
    raw=path.read_bytes()
    if hashlib.sha256(raw).hexdigest()!=SHA:raise ValueError('example stations changed')
    return {s['id']:s for s in json.loads(gzip.decompress(raw))['sites']}

def directory():
    """Every example here: id to (park, name, meters)."""
    found={k:(s['park'],s['name'],['并网总表']) for k,s in stations().items()}
    if found:found={FACTORY:('制造业示范园区','工厂光储充综合示例',[w[0] for w in WORKSHOPS]),**found}
    return found

def quarter(site,slot):
    # Whole weeks are repeated, so a weekday is always replayed on the same weekday.
    local=dt.datetime.fromtimestamp(slot,LOCAL)
    day=(local.date()-dt.date.fromisoformat(site['first'])).days%site['days']
    return day*96+local.hour*4+local.minute//15

@lru_cache(8)
def sunshine(key):
    """Quarter-hour mean power. Hours are metered energy, which the quarters add up to again."""
    hours=stations()[key]['hours']
    power=[]
    for i,own in enumerate(hours):
        before,after=hours[i-1] if i else 0,hours[i+1] if i+1<len(hours) else 0
        parts=[max(0,own+(before-own)*f if f>0 else own-(after-own)*f) for f in (.375,.125,-.125,-.375)]
        total=sum(parts)
        power.extend(p*own*4/total/10 if total else 0. for p in parts)
    return power

@lru_cache(4096)
def station(key,slot):
    """(pv, battery, soc, charging) of one station, means of a quarter in kW and %."""
    site=stations()[key];k=quarter(site,slot)
    if site['kind']=='pv':return sunshine(key)[k],0.,0.,0.
    if site['kind']=='storage':return 0.,site['power'][k]/10,site['soc'][k]/10,0.
    return 0.,0.,0.,site['power'][k]/10

@lru_cache(1)
def shift():
    curve=model.demo().kw
    peak=max(curve)
    return [v/peak for v in curve]

def consumption(slot,shifts):
    # The nearest day of the reference year with the same weekday.
    local=dt.datetime.fromtimestamp(slot,LOCAL).replace(tzinfo=None)
    try:day=local.replace(year=model.YEAR.year)
    except ValueError:day=local.replace(year=model.YEAR.year,day=28)
    day+=dt.timedelta(days=(local.weekday()-day.weekday()+3)%7-3)
    curve=shift()
    value=curve[(day-model.YEAR)//model.STEP%len(curve)]
    return value if shifts=='double' else .35+.5*value

@lru_cache(1)
def parts():
    chosen={}
    for key,s in stations().items():
        if s.get('factory'):chosen[s['kind']]=(key,s['factory'])
    return chosen

@lru_cache(4096)
def factory(slot):
    """Per workshop (load, pv, battery, soc, charging). Nothing flows back into the grid."""
    chosen=parts()
    key,scale=chosen['pv'];pv=station(key,slot)[0]*scale
    key,scale=chosen['storage'];_,battery,soc,_=station(key,slot);battery*=scale
    key,scale=chosen['charging'];ev=station(key,slot)[3]*scale
    rows=[]
    for i,(_,share,peak,shifts) in enumerate(WORKSHOPS):
        load=peak*consumption(slot,shifts);own=ev if i==len(WORKSHOPS)-1 else 0.
        need=(load+own)*.95
        sun=min(pv*share,need)
        rows.append((load,sun,min(battery/len(WORKSHOPS),need-sun),soc,own))
    return rows

def ripple(t,turns,shift):
    # Whole turns in a quarter: the mean power, and so the energy, stays as metered.
    step=t%900//PERIOD
    return .6*math.sin(math.tau*turns*step/180+shift)+.4*math.sin(math.tau*(turns*3+1)*step/180+2*shift)

@lru_cache(4096)
def reading(key,t):
    slot=t//900*900
    sun=1+.012*ripple(t,2,1.);use=1+.018*ripple(t,5,.3)
    if key!=FACTORY:
        pv,battery,soc,ev=station(key,slot)
        pv*=sun;out=pv+battery-ev
        # A station has no factory behind it: what it does not use itself leaves through the meter.
        return [[max(0.,-out),pv,battery,soc,ev,0.,0.,0.,max(0.,out),0.]]
    rows=[]
    for load,pv,battery,soc,ev in factory(slot):
        load*=use;pv*=sun
        grid=load+ev-pv-battery
        compressor=load*.1;process=load-compressor
        carbon=process*.5*grid/max(1e-9,grid+pv+max(0.,battery))
        rows.append([grid,pv,battery,soc,ev,load*.008,compressor/.108,compressor,process,carbon])
    return rows

def project(key,start,end):
    park,name,meters=directory()[key]
    samples=[dict(at=t,ref=t//PERIOD,rows=reading(key,t//PERIOD*PERIOD)) for t in range(start,end)]
    return dict(id=key,park=park,state='running',through=end-1,factory=name,meters=meters,period=PERIOD,frames=[],samples=samples)
