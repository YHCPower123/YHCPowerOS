"""Simulator-only measurements. Stable keys, units and provenance live together."""
import csv
from dataclasses import dataclass,replace
from datetime import datetime
from decimal import Decimal
from io import StringIO
import math
import re
from .model import Curve, STEP, number

@dataclass(frozen=True)
class Equipment:
    kva: float=1250
    voltage: float=400
    chargers: int=4
    gun_kw: float=60
    ev_percent: float=6.5
    air_max: float=6.5
    steam_max: float=295.2
    cold_max: float=160
    heat_max: float=90

    def __post_init__(self):
        if (not number(self.kva,1) or not number(self.voltage,200,1000) or
            type(self.chargers)!=int or not 0<=self.chargers<=1000 or
            not number(self.gun_kw,1,1200) or not number(self.ev_percent,0,100) or
            not all(number(v) for v in (self.air_max,self.steam_max,self.cold_max,self.heat_max))):
            raise ValueError('参数无效，请检查设备容量、电压和充电枪数量')

    @classmethod
    def standard(cls,cfg):
        return cls(steam_max=cfg.gas*8.2 if cfg.gas<=1000000/8.2 else 1000000)

    def adjust(self,v):
        # Submeter of existing whole-plant demand. Never counted a second time.
        v.update(ev=min(v['load']*self.ev_percent/100,self.chargers*self.gun_kw),
                 air=self.air_max*v['activity'],steam=self.steam_max*v['activity'],
                 cold=self.cold_max*v['activity']*min(1,max(v['temp']-17,0)/20),
                 heat=self.heat_max*v['activity'])

def split_table(config,table):
    if not isinstance(table,dict) or set(table)!={'csv','kind','stamp','labels'}:
        raise ValueError
    kind,stamp,labels,text=(table[k] for k in ('kind','stamp','labels','csv'))
    if (kind,stamp) not in (('kw','start'),('kwh','start'),('kw','end'),('kwh','end'),('counter','reading')):
        raise ValueError('请核对时间和读数类型')
    if (type(text)!=str or type(labels)!=list or not 1<=len(labels)<=16 or
        not all(type(k)==str and k==k.strip() and k for k in labels) or len(set(labels))!=len(labels)):
        raise ValueError('请为每个计量点设置不同的名称')
    configs=[replace(config,name=config.name.strip()+' · '+x) for x in labels]
    values=[[] for _ in labels]
    last=prev=None
    for i,row in enumerate(csv.reader(StringIO(text),strict=True),2):
        try:
            if len(row)!=1+len(labels) or not re.fullmatch(r'\d{4}-\d\d-\d\d \d\d:\d\d',row[0]):
                raise ValueError
            t=datetime.fromisoformat(row[0])
            if t.minute%15 or (last is not None and t-last!=STEP):
                raise ValueError
            if not all(re.fullmatch(r'[0-9]{1,16}(?:\.[0-9]{1,12})?',s) for s in row[1:]):
                raise ValueError
            reads=[Decimal(s) for s in row[1:]]
        except ValueError:
            raise ValueError(f'第 {i} 行读数或时间异常，须为连续的 15 分钟') from None
        last=t
        if kind=='counter':
            before,prev=prev,reads
            if before is None:
                continue
            reads=[x-y for x,y in zip(reads,before)]
        start=t if stamp=='start' else t-STEP
        if not 1990<=start.year<=2099 or len(values[0])>=35136:
            raise ValueError('单表最多 366 天，年份应在 1990 至 2099')
        if not values[0]:
            first=start
        for col,(lst,val) in enumerate(zip(values,reads),1):
            kw=val if kind=='kw' else val*4
            if not 0<=kw<=1000000:
                raise ValueError(f'第 {i} 行第 {col} 个点位读数回退或越界')
            lst.append(float(kw))
    if len(values[0])<2:
        raise ValueError('至少需要两个有效区间')
    source={'counter':'累计表底差分','kw':'平均功率','kwh':'区间电量'}[kind]
    return [(c,Curve(first,v,'导入'+source)) for c,v in zip(configs,values)]

# The order defines the overview and the point catalogue, not a vendor register map.
GROUPS=[
 ('grid','配电房','三相低压侧 · 平衡负荷近似',
 'net 净受电功率 kW|import 购电功率 kW|export 反送功率 kW|vab AB线电压 V|vbc BC线电压 V|vca CA线电压 V|ia A相电流 A|ib B相电流 A|ic C相电流 A|hz 频率 Hz|kvar 无功功率 kvar|kva 视在功率 kVA|rating 额定容量 kVA|ratio 负载率 %|in 正向电量 kWh 累计|out 反向电量 kWh 累计'),
 ('meter','电表','企业输入曲线 · 车间及充电均已包含在总负荷内',
 'kw 总有功功率 kW 输入|kwh 累计用电 kWh 累计|delta 区间电量 kWh 区间|pf 功率因数 —|price 购电单价 元/kWh 参考|tier 当前时段 — 参考|cost 购电电费 元 累计|workshop 车间分表 kW|over 超目标功率 kW'),
 ('pv','光伏','中山参考气象 · 固定逆变效率近似',
 'ac 交流出力 kW|dc 直流功率 kW|v 母线电压 V|i 直流电流 A|ghi 水平辐照 W/m² 参考|ambient 环境温度 ℃ 参考|panel 组件温度 ℃|ratio 出力率 %|total 发电量 kWh 累计'),
 ('ess','储能','正放负充 · 净负荷、分时价与可用容量联合调度',
 'power 变流器有功 kW|soc 荷电状态 %|energy 存储电量 kWh|v 簇端电压 V|i 电池电流 A|temp 簇温 ℃|mode 调度状态 —|in 累计充电 kWh 累计|out 累计放电 kWh 累计|loss 转换损耗 kWh 累计'),
 ('ev','充电桩','从总负荷提取充电分量 · 按单枪额定功率约束',
 'kw 站侧功率 kW|guns 在充枪数 把|idle 空闲枪数 把|v 输出电压 V|i 合计直流电流 A|ratio 利用率 %|total 站侧用电 kWh 累计'),
 ('wind','风电','参考风速 · 切入 3、额定 12、切出 25 m/s',
 'kw 有功出力 kW|speed 风速 m/s 参考|rpm 叶轮转速 rpm|gear 齿轮箱温度 ℃|ratio 出力率 %|total 发电量 kWh 累计'),
 ('water','水表','负荷滞后 · 基础用水与工艺流量',
 'flow 瞬时流量 m³/h|inlet 供水压力 MPa|outlet 出口压力 MPa|temp 水温 ℃|delta 区间用量 m³ 区间|total 累计水量 m³ 累计'),
 ('cold','冷量表','按环境温度调节 · 供回水温差换算',
 'power 制冷功率 kWₜₕ|supply 供水温度 ℃|return 回水温度 ℃|dt 温差 K|flow 循环流量 m³/h|total 累计冷量 kWhₜₕ 累计'),
 ('heat','热量表','生产用热 · 供回水温差换算',
 'power 供热功率 kWₜₕ|supply 供水温度 ℃|return 回水温度 ℃|dt 温差 K|flow 循环流量 m³/h|total 累计热量 kWhₜₕ 累计'),
 ('gas','天然气','标况体积 · 跟随工艺负荷',
 'flow 标况流量 Nm³/h|p 管道表压 kPa|temp 介质温度 ℃|delta 区间用气 Nm³ 区间|total 累计气量 Nm³ 累计'),
 ('air','压缩空气','标况体积 · 按分钟流量积分',
 'flow 供气流量 Nm³/min|p 母管压力 MPa|temp 排气温度 ℃|dew 压力露点 ℃|delta 区间用量 Nm³ 区间|total 累计供气 Nm³ 累计'),
 ('steam','蒸汽','质量流量 · 过程负荷滞后响应',
 'flow 蒸汽流量 kg/h|p 管道表压 MPa|temp 蒸汽温度 ℃|delta 区间用量 kg 区间|total 累计蒸汽 kg 累计')]

def catalog():
    result=[]
    for key,title,note,fields in GROUPS:
        pts=[]
        for field in fields.split('|'):
            code,label,unit,*kind=field.split()
            pts.append(dict(key=key+'.'+code,label=label,unit=unit,kind=kind[0] if kind else '仿真'))
        result.append(dict(key=key,title=title,note=note,points=pts))
    return result

MODULES=catalog()

def measure(v,t,c,e,seq,wind):
    a=v['activity']
    x=math.sin(.47*seq)
    net=v['grid']-v['export']
    pf=.91+.065*a
    kva=abs(net)/pf
    u=e.voltage*(1.012-.026*min(1.5,kva/e.kva)+.002*x)
    i=kva*1000/(math.sqrt(3)*u)
    pv=v['pv']
    dc=pv/.975
    module=v['temp']+.03*v['ghi']
    bus=(660-.98*(module-25)) if pv else 0
    st=v['storage']
    pack=680+1.6*(v['soc'] or 0)
    ev=v['ev']
    guns=math.ceil(ev/e.gun_kw)
    ev_v=580+18*x if guns else 0
    speed=v['wind']/c.wind if c.wind else 0
    def thermal(k,supply,sign,dt):
        delta=dt*(.65+.35*a) if v[k] else 0
        return [v[k],supply,supply+sign*delta,delta,v[k]/(1.163*delta) if delta else 0,t[k]]
    values={
      'grid':[net,v['grid'],v['export'],u,u*(1-.002*x),u*(1+.002*x),i,i*(1-.015*x),i*(1+.015*x),
              50+.018*x,kva*math.sqrt(1-pf**2),kva,e.kva,kva/e.kva*100,t['grid'],t['export']],
      'meter':[v['load'],t['load'],v['load']/4,pf if v['load'] else None,v['price'],v['tier'],t['cost'],v['workshop'],v['over']],
      'pv':[pv,dc,bus,dc*1000/bus if bus else 0,v['ghi'],v['temp'],module,100*pv/c.pv,t['pv']] if c.pv else None,
      'ess':[st,v['soc'],v['energy'],pack,1000*st*(1/c.eff if st>=0 else c.eff)/pack,
             24+5*abs(st)/c.kw+.06*(v['temp']-20),v['mode'],t['charge'],t['discharge'],t['loss']] if c.kw else None,
      'ev':[ev,guns,e.chargers-guns,ev_v,ev*960/ev_v if ev else 0,100*ev/(e.gun_kw*e.chargers),t['ev']] if e.chargers else None,
      'wind':[v['wind'],wind,6+10*speed**.33 if speed else 0,max(18,v['temp']+12)+30*speed,
              100*speed,t['wind']] if c.wind else None,
      'water':[v['water'],.42-.035*a,.405-.05*a,17+.22*v['temp'],v['water']/4,t['water']] if c.water else None,
      'cold':thermal('cold',7,1,5) if e.cold_max else None,
      'heat':thermal('heat',62,-1,12) if e.heat_max else None,
      'gas':[v['gas'],18-1.9*a,15+.25*v['temp'],v['gas']/4,t['gas']] if c.gas else None,
      'air':[v['air'],.78-.06*a,38+10*a,2+1.5*a,v['air']*15,t['air']] if e.air_max else None,
      'steam':[v['steam'],.93-.08*a,195+9*a,v['steam']/4,t['steam']] if e.steam_max else None}
    result={}
    for group in MODULES:
        fields=group['points']
        data=values[group['key']] or [None]*len(fields)
        for spec,val in zip(fields,data,strict=True):
            result[spec['key']]=val
    return result
