import {readingColumns} from './energyDisplay'
import {periodOf,type Mode} from './historyTotals';
import {comparisonRanges} from './intensity';
import {calendar,clock,comparison,type ComparedPage,type Grain} from './pointComparison';
import {method,stampLocal,type Selection} from './pointHistory';

export type QuerySpec={mode:Mode;value:string;until:string;base:string;includeYear?:boolean};
export const cycleNames={day:'日',month:'月',year:'年',custom:'自定义'} as const;
type Range={start:number;end:number;cuts:number[];grain:Grain};
export type PeriodSet=[Range,Range|null,Range|null];
export function rollingPair(now:number,width:number,duration=900):QuerySpec{
 // Leave the active storage window alone.
 const end=Math.floor(now/width)*width-1,start=end-duration;
 return {mode:'custom',value:clock(start),until:clock(end),base:''};
}
export function periodSet(q:QuerySpec,now:number,width=1):PeriodSet{
 const {mode,value,until,base}=q;
 const full=periodOf(mode,value,until);
 const start=full.start,end=Math.min(full.end,now);
 if(start>=end||!Number.isSafeInteger(end)||end>253402300799)throw Error('请选择已经开始的有效时段。');
 if(mode==='custom'){
  const length=end-start;
  if(full.end>now)throw Error('本期截止时间不能晚于当前时间。');
  const other=base?periodOf('custom',base,clock(now)).start:start-length;
  if(other<0||other+length>now||other===start)throw Error('请选择不同的对比起点，并确保对比时段已结束。');
  if(!Number.isSafeInteger(width)||width<1)throw Error('保存间隔不可用。');
  const step=[1,5,15,30,60,300,900,1800,3600,7200,14400,43200,86400,604800,2592000]
    .find(n=>length<=36*n&&n%width===0)??Math.ceil(length/(36*width))*width;
  function make(t:number):Range{
   const cuts=[t];
   while(cuts.at(-1)!<t+length)cuts.push(Math.min(t+length,cuts.at(-1)!+step));
   return {start:t,end:t+length,cuts,grain:'hour'};
  }
  let year:Range|null=null;
  if(q.includeYear){
   const ref=new Date(start*1000),month=ref.getMonth(),date=ref.getDate(),hour=ref.getHours();
   ref.setFullYear(ref.getFullYear()-1);
   // An absent local clock time (e.g. Feb 29) must not spill into the next day.
   if(+ref>=0&&ref.getMonth()===month&&ref.getDate()===date&&ref.getHours()===hour)year=make(+ref/1000);
  }
  return [make(start),year,make(other)];
 }
 const grain=mode==='day'?'hour':mode==='month'?'day':'month';
 const make=(start:number,end:number):Range=>({start,end,grain,cuts:calendar(start,end,grain)});
 const current=make(start,end);
 const refs=start<new Date(1971,0,1).getTime()/1000
  ?{prior:null,year:null}:comparisonRanges(mode,full,now);
 // February 29 has no day match. For YTD on leap day the prior year ends
 // at the end of February, never at year-end.
 const d=new Date(end*1000);
 const leapCut=mode==='year'&&d.getMonth()===1&&d.getDate()===29;
 function refPeriod(s:{start:number;end:number}|null){
  if(!s||s.start<0)return null;
  const stop=leapCut?+new Date(d.getFullYear()-1,2,1)/1000:s.end;
  return stop>s.start?make(s.start,stop):null;
 }
 const year=refPeriod(refs.year);
 return [current,year,mode==='year'?year:refPeriod(refs.prior)];
}
export function change(value:number|null,base:number|null){
 const delta=value==null||base==null?null:
  Math.abs(value-base)<=Number.EPSILON*8*Math.max(Math.abs(value),Math.abs(base))?0:value-base;
 const ratio=delta!=null&&base!=null&&base>0?delta/base:null;
 const note=value==null?'本期无数据':base==null?'无对比数据':base===0?'基期为零':base<0?'基期为负':'';
 return {delta,ratio:ratio!=null&&Number.isFinite(ratio)?ratio:null,note};
}
export function windowRequest(p:Selection,r:Range){
 return {plan:p.plan,start:r.start,end:r.end,cuts:r.cuts,picks:[{device:p.device,point:p.point.id}]};
}
function label(mode:Mode,at:number,index:number,span:number){
 const s=stampLocal(at);
 if(mode==='custom')return span>=86400?s.slice(5,16):s.slice(11);
 if(mode==='year')return s.slice(5,7)+' 月';
 if(mode==='month')return s.slice(8,10)+' 日';
 return s.slice(11,16)+(index>23?' *':'');
}
export const rule='差值 = 本期 − 对比期。增减比例 = 差值 ÷ 对比期。基期不大于零时不计算比例。';
export const limits='只比较相同设置下的读数，没有读数的时段留空。';
export function analyseTime(p:Selection,q:QuerySpec,ranges:PeriodSet,pages:(ComparedPage|null)[]){
 const custom=q.mode==='custom',annual=q.mode==='year';
 const items=custom&&!q.includeYear?[0,2]:annual?[0,1]:[0,1,2];
 const current=ranges[0];
 const results=ranges.map((r,i)=>{
  const page=pages[i];
  if(!r){if(page)throw Error('wrong period');return null}
  if(!page)throw Error('missing period');
  const s=comparison([{...p,start:r.start,end:r.end}],r.grain,[page],r.cuts).series[0]!;
  if(s.trend.some(t=>t.at<r.start||t.at>r.end))throw Error('timestamp mismatch');
  return s;
 });
 const first=results[0]!;
 const lines=items.map(i=>{
  const s=results[i],r=ranges[i];
  const name=i===0?'本期':annual?'上年':i===1?'上年同期':custom?(q.includeYear?(q.base?'指定时段':'前一时段'):'对比期'):q.mode==='day'?'前一日':'上月';
  const kind=i===0?'本期':annual?'同比 / 环比':i===1?'同比':custom&&q.base?'较指定时段':'环比';
  const span=r?r.end-r.start:0,covered=s?.covered??0;
  const quality=!r?'无对应日期':!s?.windows?'无记录':!covered?'无有效段':covered===span?'完整':'部分覆盖';
  return {name,kind,range:r,span,quality,covered,series:s,total:s?.total??null,partial:covered>0&&covered<span};
 });
 const count=Math.max(...lines.map(l=>l.range?l.range.cuts.length-1:0));
 const rows=Array.from({length:count},(_,i)=>{
  const cells=lines.map(l=>l.series?.periods[i]??null);
  const t=cells.find(Boolean)!;
  const values=cells.map(cell=>cell?.amount??null);
  const changes=values.slice(1).map(v=>change(values[0]!,v));
  return {label:label(q.mode,t.from,i,current.end-current.start),cells,values,changes};
 });
 const changes=lines.slice(1).map(l=>change(first.total,l.total));
 const cols=lines.slice(1).map(l=>l.kind);
 const diffUnit=first.unit==='%'?'百分点':first.unit;
 const sliceName=custom?'本期起点':q.mode==='day'?'时刻':q.mode==='month'?'日期':'月份';
 return {p,q,lines,rows,changes,cols,unit:first.unit,diffUnit,metric:first.label,sliceName,current,
  partial:lines.some(l=>l.partial),unassigned:lines.some(l=>l.series?.unassignedSeconds)};
}
export type TimeReport=ReturnType<typeof analyseTime>;

export async function timeBook(r:TimeReport){
 const {utils,write}=await import('xlsx');
 const book=utils.book_new();
 type Row=(string|number|null)[];
 function add(name:string,rows:Row[],widths:number[],percents:number[],start:number){
  const sheet=utils.aoa_to_sheet(rows);
  const columns=name==='跨期摘要'?[3,8,11]:name==='覆盖明细'?[5]:[1,...r.cols.flatMap((_,i)=>[2+3*i,3+3*i])]
  readingColumns(sheet,utils.encode_cell,start,rows.length,columns)
  sheet['!cols']=widths.map(wch=>({wch}));
  for(let i=start;i<rows.length;i++)for(const c of percents){
   const cell=sheet[utils.encode_cell({r:i,c})];if(cell?.t==='n')cell.z='0.00%;[Red]-0.00%;0.00%';
  }
  if(start===1)sheet['!autofilter']={ref:sheet['!ref']!};
  utils.book_append_sheet(book,sheet,name);
 }
 const {p,q,unit,metric,diffUnit}=r;
 const summary:Row[]=[
  [p.plan<0?'工厂电表 · 脱敏同期读数':'本地采集','单点跨期对比',cycleNames[q.mode],Intl.DateTimeFormat().resolvedOptions().timeZone],
  ['历史设置',p.plan,'设备',p.name,'点位',p.point.name,'编码',p.point.code,'协议',p.protocol],
  ['设备 ID',p.device,'点位 ID',p.point.id,'倍率',p.point.scale,'偏移',p.point.offset],
  ['计算',method(p.point.mode),'采集秒数',p.point.sampleSeconds,'保存间隔秒数',p.point.archiveSeconds],
  ['比较规则',rule],['有效时段',limits],['数据覆盖',r.partial?'仅已覆盖部分可供观察，不能视为完整周期变化。':'按有效记录统计'],[],
  ['期间','开始时间','截止时间',metric+' / '+unit,'有效秒数','区间秒数','覆盖情况','比较','差值 / '+diffUnit,'增减比例','说明','未分到时段 / '+unit,'未分段秒数']
 ];
 r.lines.forEach((l,i)=>{
  const c=r.changes[i-1];
  summary.push([l.name,l.range?stampLocal(l.range.start):null,l.range?stampLocal(l.range.end):null,l.total,l.covered,l.span,l.quality,
   l.kind,c?.delta??null,c?.ratio??null,c?.note??'',l.series?.unassigned??null,l.series?.unassignedSeconds??null]);
 });
 const trend:Row[]=[[r.sliceName,'本期 / '+unit,...r.lines.slice(1).flatMap(l=>[l.name+' / '+unit,l.kind+'差值 / '+diffUnit,l.kind+'增减比例']),'覆盖提示']];
 const detail:Row[]=[['分段','期间','开始','截止','指标','数值','单位','有效秒数','区间秒数','状态','断点数','边界窗口数','保存条数']];
 for(const row of r.rows){
  const notes:string[]=[];
  r.lines.forEach((l,i)=>{
   const t=row.cells[i];
   if(t?.status!=='完整')notes.push(l.name+' '+(t?.status??'无对应时段'));
   detail.push([row.label,l.name,t?stampLocal(t.from):null,t?stampLocal(t.to):null,metric,t?.amount??null,unit,t?.seconds??null,
    t?.span??null,t?.status??'无对应时段',t?.gaps??null,t?.edge??null,t?.windows??null]);
  });
  trend.push([row.label,row.values[0]!,...row.changes.flatMap((c,i)=>[row.values[i+1]!,c.delta,c.ratio]),notes.join('，')]);
 }
 add('跨期摘要',summary,[20,40,24,40,16,20,16,18,20,18,24,24,20],[9],9);
 add('趋势对比',trend,[18,20,...r.cols.flatMap(()=>[22,26,23]),56],[4,7],1);
 add('覆盖明细',detail,[18,20,25,25,15,22,14,16,16,17,12,14,16],[],1);
 return new Blob([write(book,{bookType:'xlsx',type:'array',compression:true})],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
}
