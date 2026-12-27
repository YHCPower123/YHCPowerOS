// Reading semantics are independent of register encoding, byte order and scale.
// Existing lab mappings keep their original meaning when no override is stored.
export const readingNames={counter:'累计读数',rate:'瞬时读数 · 功率或流量',gauge:'瞬时读数 · 状态量'};
export type Reading=keyof typeof readingNames;
type Sensor={kind:number;protocol:string};
type Tag={unit:string;reading?:Reading|undefined;key?:string|undefined;address?:number|undefined;scale?:number};
const rates:Record<string,[string,number]>={
 kW:['kWh',3600],MW:['MWh',3600],W:['Wh',3600],kW冷:['kWh冷',3600],kW热:['kWh热',3600],
};
export function rateUnit(u:string):[string,number]|null{
 if(Object.hasOwn(rates,u))return rates[u]!;
 const m=/^([^/]+)\/(h|min|s)$/.exec(u);
 return m?[m[1]!,m[2]==='h'?3600:m[2]==='min'?60:1]:null;
}
const totals=new Set(['Wh','kWh','MWh','kWh冷','kWh热','GJ','m³','Nm³','m3','Nm3','kg','t','件','个','台','次','脉冲']);
const states=new Set(['%','m/s','状态','℃','°C','MPa','kPa','Pa','bar','V','A','Hz','pH']);
const utilities=[['flow','boiler','pressure'],['flow','power','pressure'],['flow','temp','pressure']];
export function parkReading(i:number):Reading{
 if(i<18)return i===7?'gauge':i%2===1?'counter':'rate';
 return [20,23,25,26].includes(i)?'gauge':'rate';
}
function fixed(d:Sensor,p:Tag):Reading|null{
 const k=d.kind;
 if(k>=0&&k<9){
  const slot=d.protocol==='MQTT'?[k===6?'flow':'power',k===3?'soc':'total'].indexOf(p.key??''):(p.address??-1)-6-4*k;
  if(slot===0||slot===(d.protocol==='MQTT'?1:2))return parkReading(k*2+(slot?1:0));
 }
 if(d.protocol==='MQTT'){
  const j=utilities[k-9]?.indexOf(p.key??'')??-1;
  if(j>=0)return parkReading(18+(k-9)*3+j);
  if(k>=13&&k<=15)return 'counter';
  if(k===16||k===17)return k===16&&p.key==='e101'?'counter':'rate';
 }
 return null;
}
function byUnit(u:string):Reading|null{
 return states.has(u)?'gauge':rateUnit(u)?'rate':totals.has(u)?'counter':null;
}
export function resolveReading(d:Sensor,p:Tag):Reading{
 return p.reading??fixed(d,p)??byUnit(p.unit)??'gauge';
}
export function readingProblem(d:Sensor,p:Tag){
 if(p.reading===undefined)return '';
 if(!Object.hasOwn(readingNames,p.reading))return '读数类型无效';
 const required=fixed(d,p);
 if(required&&required!==p.reading)return '此采集通道输出'+readingNames[required]+'，请匹配读数类型';
 const u=byUnit(p.unit);
 if(u&&u!==p.reading)return p.unit+' 对应'+readingNames[u]+'，请核对工程单位';
 if(p.reading==='rate'&&!rateUnit(p.unit))return '瞬时功率或流量请使用 kW、Nm³/h、Nm³/min 等速率单位';
 if(p.reading==='counter'&&p.scale!=null&&p.scale<=0)return '累计读数倍率必须为正';
 return '';
}
export function describeReading(mode:Reading,u:string){
 const rate=rateUnit(u);
 if(mode==='counter')return '后值减前值，按 '+u+' 保存增量。回退或换表时从新基点开始，不跨段相减。';
 if(mode==='rate')return rate?'相邻两次读数的平均值 × 间隔秒数 ÷ '+rate[1]+'，累计为 '+rate[0]+'。':'请配置带时间基准的速率单位。';
 return '保存末值、最小值、最大值和时间加权均值，不计入用量。';
}
export function summarize(series:{at:number;values:(number|null)[]}[],i:number,seconds:number,mode:Reading,unit:string){
 const rate=rateUnit(unit);
 if(mode==='rate'&&!rate)return null;
 let value=0,covered=0,breaks=0;
 for(let j=1;j<series.length;j++){
  const a=series[j-1]!,b=series[j]!,x=a.values[i],y=b.values[i],dt=b.at-a.at;
  if(dt<=0||dt>seconds+2||x==null||y==null||mode==='counter'&&y<x){breaks++;continue}
  value+=mode==='counter'?y-x:(x+y)*dt/2;
  covered+=dt;
 }
 return covered?{breaks,covered,value:mode==='counter'?value:value/(mode==='rate'?rate![1]:covered),
   unit:mode==='rate'?rate![0]:unit}:null;
}
