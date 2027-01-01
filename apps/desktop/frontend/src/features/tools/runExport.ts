import type {WorkBook} from 'xlsx'
import {dayBeside} from './pvForecast'
import {dayOf,factorOf,type Company,type DaySum} from './energyScope'
import {loadOf} from './operations'
import type {DayRow} from './energyDays'
/** The running data of one or more projects as an Excel file for people: one line a day, and what it adds up to. */
export type Content='energy'|'income'|'carbon'|'power'|'inverter'
export type Step='hour'|'day'|'month'
export const contents:readonly (readonly [Content,string,string])[]=[['energy','电量','发电、用电、购电、上网、储能和充电'],['inverter','逆变器','每台逆变器每天的发电量'],['power','功率曲线','每 15 分钟的平均功率'],['income','收益估算','按填写的电价估算'],['carbon','碳排放','购电排放和光伏减排']]
export const steps:readonly (readonly [Step,string])[]=[['day','每天一行'],['month','每月一行'],['hour','每小时一行']]
export type Cell=string|number|null
export type Sheet={name:string;head:string[];rows:Cell[][];/** Columns with text, all others are figures. */text:number}
const pad=(n:number)=>String(n).padStart(2,'0')
export const dayText=(at:number)=>{const d=new Date(at*1000);return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`}
const clock=(at:number)=>{const d=new Date(at*1000);return `${dayText(at)} ${pad(d.getHours())}:${pad(d.getMinutes())}`}
type Measure={name:string;unit:string;of:(d:DaySum)=>number|null}
type Group={label:string;company:Company;days:DaySum[];asked:number}
const total=(days:DaySum[],of:Measure['of'])=>days.reduce<number|null>((s,d)=>{const v=of(d);return v==null?s:(s??0)+v},null)
export function sheetsOf(companies:readonly Company[],rows:readonly DayRow[],want:ReadonlySet<Content>,step:Step,now:number):Sheet[]{
 const list=companies.filter(c=>c.site.streamPlan!=null),days=[...rows].sort((a,b)=>a.start-b.start),many=list.length>1
 const sums=new Map(list.map(company=>[company.plan,days.map(r=>dayOf([{company,day:r.days.get(company.plan)}]))])),has=(k:'pv'|'bat'|'ev')=>list.some(c=>c.kinds.includes(k)),factory=list.some(c=>c.hasLoad)
 const energy:Measure[]=[...(has('pv')?[{name:'光伏发电',unit:'kWh',of:(d:DaySum)=>d.total.pv}]:[]),...(factory?[{name:'工厂用电',unit:'kWh',of:(d:DaySum)=>d.load}]:[]),{name:'电网购电',unit:'kWh',of:d=>d.total.grid},...(list.some(c=>!c.hasLoad)?[{name:'上网电量',unit:'kWh',of:(d:DaySum)=>d.out}]:[]),
  ...(has('bat')?[{name:'储能充电',unit:'kWh',of:(d:DaySum)=>d.total.charge},{name:'储能放电',unit:'kWh',of:(d:DaySum)=>d.total.discharge}]:[]),...(has('ev')?[{name:'充电桩用电',unit:'kWh',of:(d:DaySum)=>d.total.ev}]:[])]
 const income:Measure[]=[...(has('pv')?[{name:'光伏收益',unit:'元',of:(d:DaySum)=>d.revenue.pv}]:[]),...(has('bat')?[{name:'储能收益',unit:'元',of:(d:DaySum)=>d.revenue.storage}]:[]),...(has('ev')?[{name:'充电服务收益',unit:'元',of:(d:DaySum)=>d.revenue.charging}]:[]),{name:'收益合计',unit:'元',of:d=>d.revenue.total}]
 const carbon:Measure[]=[{name:'购电排放',unit:'吨 CO₂',of:d=>d.kg==null?null:d.kg/1000},...(has('pv')?[{name:'光伏减排',unit:'吨 CO₂',of:(d:DaySum)=>d.saved==null?null:d.saved/1000}]:[])]
 const title=(m:Measure)=>`${m.name}（${m.unit}）`,hours=(d:DaySum)=>d.curve.length/4,found:Sheet[]=[]
 // Groups of days: one day or one month.
 const groups=(by:'day'|'month'):Group[]=>list.flatMap(company=>{const own=sums.get(company.plan)!,map=new Map<string,Group>()
  days.forEach((r,i)=>{const label=by==='day'?dayText(r.start):dayText(r.start).slice(0,7),g=map.get(label)??map.set(label,{label,company,days:[],asked:0}).get(label)!;g.asked++;if(own[i])g.days.push(own[i]!)})
  return [...map.values()]}).sort((a,b)=>a.label<b.label?-1:a.label>b.label?1:0)
 const lead=(g:Group)=>[g.label,...(many?[g.company.name]:[])],front=(by:string)=>[by,...(many?['项目']:[])]
 const table=(name:string,measures:Measure[],by:'day'|'month',solar=false)=>{
  found.push({name,text:many?2:1,head:[...front(by==='day'?'日期':'月份'),...measures.map(title),...(solar?['等效小时（小时）']:[]),by==='day'?'有记录的时长（小时）':'有记录的天数'],
   rows:groups(by).map(g=>[...lead(g),...measures.map(m=>total(g.days,m.of)),...(solar?[g.days.length&&g.company.plant.pvKw?total(g.days,d=>d.total.pv)!/g.company.plant.pvKw:null]:[]),by==='day'?g.days[0]?hours(g.days[0]):0:g.days.length])})}
 const all=[...energy,...(want.has('income')?income:[]),...(want.has('carbon')?carbon:[])]
 found.push({name:'汇总',text:many?2:1,head:[...(many?['项目','数据']:['数据']),'单位','合计','日均','最高的一天','最高那天的日期'],rows:list.flatMap(c=>{const own=sums.get(c.plan)!.filter((d):d is DaySum=>!!d);return all.map((m):Cell[]=>{
  const sum=total(own,m.of),top=own.reduce<DaySum|null>((b,d)=>(m.of(d)??-Infinity)>(b?m.of(b)??-Infinity:-Infinity)?d:b,null)
  return [...(many?[c.name]:[]),m.name,m.unit,sum,sum==null?null:sum/own.length,top&&m.of(top),top?dayText(top.start):null]})})})
 if(want.has('energy')){
  if(step!=='hour')table('电量',energy,step,has('pv'))
  else found.push({name:'电量',text:many?2:1,head:[...front('时间'),...['光伏发电','工厂用电','电网购电','储能充电','储能放电','充电桩用电'].filter(n=>(n!=='光伏发电'||has('pv'))&&(n!=='工厂用电'||factory)&&(!n.startsWith('储能')||has('bat'))&&(n!=='充电桩用电'||has('ev'))).map(n=>n+'（kWh）'),'有记录的时长（小时）'],
   rows:days.flatMap((r,i)=>Array.from({length:24},(_,h)=>h).flatMap(h=>list.flatMap(c=>{const at=r.start+h*3600,quarters=sums.get(c.plan)![i]?.curve.filter(t=>t.at>=at&&t.at<at+3600)??[]
    if(at>now)return []
    const add=(of:(t:DaySum['curve'][number])=>number|null)=>{const known=quarters.flatMap(t=>of(t)??[]);return known.length?known.reduce((a,b)=>a+b,0)/4:null}
    return [[clock(at),...(many?[c.name]:[]),...(has('pv')?[add(t=>t.pv)]:[]),...(factory?[c.hasLoad?add(t=>t.load):null]:[]),add(t=>t.grid),...(has('bat')?[add(t=>t.battery==null?null:Math.max(0,-t.battery)),add(t=>t.battery==null?null:Math.max(0,t.battery))]:[]),...(has('ev')?[add(t=>t.ev)]:[]),quarters.length/4]]})))})
 }
 if(want.has('inverter'))for(const c of list){
  const units=c.devices.filter(d=>d.type==='PV'&&d.meter!=null)
  if(!units.length)continue
  const kwh=(d:typeof units[number],r:DayRow)=>{const day=r.days.get(c.plan);return !day||d.state==='offline'?null:(day.meters[d.meter!]?.pv??0)*(d.share??1)},sum=units.map(d=>days.reduce<number|null>((s,r)=>{const v=kwh(d,r);return v==null?s:(s??0)+v},null))
  found.push({name:many?`逆变器 ${list.indexOf(c)+1}`:'逆变器',text:1,head:[many?`${c.name}（kWh）`:'日期（单位 kWh）',...units.map(d=>d.name)],rows:[...days.map((r):Cell[]=>[dayText(r.start),...units.map(d=>kwh(d,r))]),['合计',...sum],['装机（kWp）',...units.map(d=>d.capacity??null)],['等效小时（小时）',...units.map((d,i)=>d.capacity&&sum[i]!=null?sum[i]!/d.capacity:null)]]})
 }
 if(want.has('power'))found.push({name:'功率曲线',text:many?2:1,head:[...front('时间'),...(has('pv')?['光伏功率（kW）']:[]),...(factory?['工厂用电（kW）']:[]),'电网购电（kW）',...(has('bat')?['储能功率（kW，充电为负）']:[]),...(has('ev')?['充电桩功率（kW）']:[])],
  rows:days.flatMap((_,i)=>list.flatMap(c=>(sums.get(c.plan)![i]?.curve??[]).map((t):Cell[]=>[clock(t.at),...(many?[c.name]:[]),...(has('pv')?[t.pv]:[]),...(factory?[c.hasLoad?loadOf(t):null]:[]),t.grid,...(has('bat')?[t.battery]:[]),...(has('ev')?[t.ev]:[])])))})
 if(want.has('income'))table('收益估算',income,step==='month'?'month':'day')
 if(want.has('carbon'))table('碳排放',carbon,step==='month'?'month':'day')
 return found
}
export function notesOf(companies:readonly Company[],rows:readonly DayRow[],want:ReadonlySet<Content>,now:number):Cell[][]{
 const starts=rows.map(r=>r.start).sort((a,b)=>a-b),names=companies.map(c=>c.name).join('、'),one=companies.length===1?companies[0]:undefined
 return [['项目',names],['时间范围',starts.length?`${dayText(starts[0]!)} 至 ${dayText(starts.at(-1)!)}`:''],['导出时间',clock(now)],
  ...(one?[['光伏装机（kWp）',one.plant.pvKw??'没有填写'],['储能容量（kWh）',one.plant.storageKwh??'没有填写']] as Cell[][]:[]),...(companies.some(c=>c.org.sample)?[['数据来源','示例项目的演示数据']]:[['数据来源','设备读数']]),
  ['空白格','那段时间没有记录，不等于零。'],['等效小时','发电量除以光伏装机。'],['工厂用电','电网购电加光伏、储能放电，减去储能充电和充电桩。'],
  ...(want.has('income')?[['收益估算','按电量和填写的电价估算，不含设备折旧和运维费用。'],...companies.map((c):Cell[]=>[`${c.name}的电价（元/kWh）`,[['平均',c.prices.buy],['储能放电时',c.prices.peak],['储能充电时',c.prices.valley],['充电服务费',c.prices.service]].filter(([,v])=>v).map(([n,v])=>`${n} ${v}`).join('，')||'没有填写'])]:[]),
  ...(want.has('carbon')?companies.map((c):Cell[]=>{const f=factorOf(c.org,now);return [`${c.name}的购电排放因子（kg/kWh）`,f??'没有选择']}):[])]
}
export async function exportFile(sheets:readonly Sheet[],notes:Cell[][]):Promise<Blob>{
 const {utils,write}=await import('xlsx'),book:WorkBook=utils.book_new()
 const width=(rows:Cell[][],c:number)=>Math.min(46,Math.max(10,...rows.slice(0,200).map(r=>{const v=r[c];return typeof v==='number'?12:[...(v??'')].reduce((n,x)=>n+(x>'\u2e80'?2:1),2)})))
 for(const s of sheets){
  const rows=[s.head,...s.rows],ws=utils.aoa_to_sheet(rows)
  for(let r=1;r<rows.length;r++)for(let c=s.text;c<s.head.length;c++){const cell=ws[utils.encode_cell({r,c})];if(cell?.t==='n')cell.z='#,##0.00'}
  ws['!cols']=s.head.map((_,c)=>({wch:width(rows,c)}))
  if(s.rows.length>1&&!s.name.startsWith('逆变器'))ws['!autofilter']={ref:ws['!ref']!}
  utils.book_append_sheet(book,ws,s.name)
 }
 const ws=utils.aoa_to_sheet(notes);ws['!cols']=[{wch:38},{wch:70}];utils.book_append_sheet(book,ws,'说明')
 return new Blob([write(book,{bookType:'xlsx',type:'array',compression:true})],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'})
}
/** From the first to the last day, both with it. */
export function daysFrom(first:number,last:number){const list:number[]=[];for(let at=last;at>=first;at=dayBeside(at,-1))list.push(at);return list}
export const fileName=(name:string,rows:readonly DayRow[])=>{const s=rows.map(r=>dayText(r.start).replaceAll('-','')).sort();return `${name.replace(/[\\/:*?"<>|]/g,'').slice(0,40)}-运行数据-${s[0]}${s.length>1?'至'+s.at(-1):''}.xlsx`}
