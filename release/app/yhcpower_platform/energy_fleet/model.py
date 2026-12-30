"""15-minute mean AC powers. Simulated operational telemetry only, never a formal run."""
import csv
import datetime as dt
import gzip
import hashlib
import io
import json
import math
import random
import re
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

STEP = dt.timedelta(minutes=15)
YEAR = dt.datetime(2024,1,1)
SPEEDS = (1,5,15,30,60,300,900)


def number(v, lo=0, hi=1000000):
    return type(v) in (int,float) and lo <= v <= hi and math.isfinite(v)


@dataclass(frozen=True)
class Config:
    name: str
    pv: float = 760
    wind: float = 0
    kw: float = 125
    kwh: float = 300
    limit: float = 1250
    soc: float = 50
    eff: float = .95
    pr: float = .84
    water: float = 12
    gas: float = 36
    seconds: int = 5
    loop: bool = False

    def __post_init__(self):
        if not isinstance(self.name,str) or not re.fullmatch(r'[\w .·（）()/-]{1,42}',self.name) or not self.name.strip():
            raise ValueError('请填写 1–42 字的仿真机名称')
        if (not all(number(x) for x in (self.pv,self.wind,self.kw,self.kwh,self.limit,self.water,self.gas))
            or bool(self.kw)!=bool(self.kwh) or not number(self.soc,10,90) or not number(self.eff,.5,1)
            or not number(self.pr,.1,1) or type(self.loop)!=bool
            or type(self.seconds)!=int or self.seconds not in SPEEDS):
            raise ValueError('参数超出范围。停用储能时功率和容量都应设为 0')


@dataclass
class Curve:
    start: dt.datetime
    kw: list
    source: str = '导入负荷'

    def at(self,i):
        return self.start + i*STEP

    @classmethod
    def csv(cls,text):
        if type(text)!=str or len(text)>2000000:
            raise ValueError('单点 CSV 超出范围')
        rows=csv.reader(io.StringIO(text.removeprefix('\ufeff')),strict=True)
        head=next(rows,[])
        if head not in (['时间','负荷(kW)'],['时间','用量(kWh)']):
            raise ValueError('请使用两列：时间,负荷(kW) 或 时间,用量(kWh)')
        factor=4 if head[1]=='用量(kWh)' else 1
        a=[]
        for i,row in enumerate(rows,2):
            if len(a)>=35136:
                raise ValueError('单个测点最多 366 天')
            try:
                stamp,val=row
                t=dt.datetime.fromisoformat(stamp)
                if t.tzinfo or not 1990<=t.year<=2099 or t.minute%15 or t.second or t.microsecond:
                    raise ValueError
                v=float(val)*factor
                if not number(v) or not val.strip() or '_' in val:
                    raise ValueError
            except (ValueError,OverflowError):
                raise ValueError(f'第 {i} 行时间或数值异常，需北京时间整刻与非负用量') from None
            if not a:
                start=t
            elif t!=start+len(a)*STEP:
                raise ValueError(f'第 {i} 行存在重复、缺测或乱序，应为 {(start+len(a)*STEP):%Y-%m-%d %H:%M}')
            a.append(v)
        if len(a)<2:
            raise ValueError('至少需要两个连续读数')
        return cls(start,a,'导入区间电量' if factor==4 else '导入平均功率')


@lru_cache(maxsize=1)
def demo():
    # Synthetic shifts, weekly downtime, seasonal cooling and correlated process variability.
    rng=random.Random(240701)
    kw=[]
    delta=0.
    for i in range(366*96):
        t=YEAR+i*STEP
        h=t.hour+t.minute/60
        if i%96==0:
            scale=(1,.8,.27)[max(0,t.weekday()-4)]*rng.uniform(.9,1.1)
        shift=0.12 if h<6 or h>=23 else .5 if h<8 or h>=20 else .38 if 12<=h<13.5 else 1.
        delta=.8*delta+rng.uniform(-12,12)
        cooling=max(0,math.cos((t.timetuple().tm_yday-208)*math.tau/366))*max(0,1-abs(h-15)/8)
        kw.append(round(95+(520*shift+95*cooling)*scale+delta,3))
    return Curve(YEAR,kw,'合成工厂 · 双班制')


class Reference:
    def __init__(self, path=None):
        raw=(path or Path(__file__).with_name('reference.gz')).read_bytes()
        if hashlib.sha256(raw).hexdigest()!='0cec958d370e34a4d322da4017a9b25f1170bf405488db6aceb610f6f3370c6a':
            raise ValueError('仿真参考包校验失败')
        self.doc=json.loads(gzip.decompress(raw))

    def at(self,t):
        # Use the same calendar month/day/hour, explicitly retaining Feb 29.
        d=self.doc
        m=str(t.month)
        h=int((t.replace(year=2024)-YEAR).total_seconds()//3600)
        tier=d['periods'][m][t.hour*4+t.minute//15]
        rates=d['tariff'][m]
        return (*d['hours'][h],tier,rates[tier],max(rates[s] for s in set(d['periods'][m])))


def simulate(cfg,load,energy,ghi,temp,wind_speed,tier,price,high,*,ratio=None,previous=None):
    # Horizontal reference, ambient temperature + simplified nominal module heating.
    pv=cfg.pv*min(1,ghi/1000*cfg.pr*max(0,1-.0036*(temp+.03*ghi-25)))
    wind=cfg.wind*(min(1,max(0,(wind_speed**3-3**3)/(12**3-3**3))) if wind_speed<25 else 0)
    net=load-pv-wind
    eta=cfg.eff
    upper=cfg.kwh*.90
    lower=cfg.kwh*.10
    room=min(cfg.kw,max(0,upper-energy)*4/eta)
    available=min(cfg.kw,max(0,energy-lower)*4*eta)
    charge=discharge=0.
    mode='待机'
    if net<0:
        charge=min(-net,room)
        if charge>0: mode='消纳余电'
    elif net>cfg.limit:
        discharge=min(net-cfg.limit,available)
        if discharge>0: mode='限制需量'
    elif tier=='VALLEY' and price<high*eta*eta:
        charge=min(room,cfg.limit-net)
        if charge>0: mode='谷段充电'
    elif tier in ('SHARP','PEAK'):
        discharge=min(net,available)
        if discharge>0: mode='峰段供电'
    grid=net+charge-discharge
    stored=min(upper,max(lower,energy+(charge*eta-discharge/eta)*.25))
    # Water and gas coefficients are rates at the curve peak. Lag avoids abrupt hydraulic steps.
    r=min(1,load/800) if ratio is None else ratio
    prev=r if previous is None else previous
    activity=.68*r+.32*prev
    return dict(load=load,grid=max(0,grid),export=max(0,-grid),pv=pv,wind=wind,ghi=ghi,temp=temp,
        before=energy,energy=stored,charge=charge,discharge=discharge,storage=discharge-charge,
        soc=100*stored/cfg.kwh if cfg.kwh else None,mode=mode,price=price,tier=tier,
        loss=(charge*(1-eta)+discharge*(1/eta-1))*.25,over=max(0,grid-cfg.limit),
        water=cfg.water*(.08+.92*activity),gas=cfg.gas*(.04+.96*activity**1.15),
        air=6.5*activity,steam=cfg.gas*8.2*activity,heat=90*activity,cold=8*activity*max(temp-17,0),
        workshop=load*.58,ev=load*.065,activity=activity)
