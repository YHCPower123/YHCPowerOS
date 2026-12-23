import type {Medium,Plant} from './production';
import {periodOf,periodFactory,type Stats,type Span,type Mode} from './historyTotals';
import {atTime} from './footprintReport';

export function metric(t:Stats|null,plant:Plant,index:number,step:number,kind:Medium){
 if(!t||!plant.products[index]||t.covered<=0)return null;
 const p=periodFactory(t,plant,index).selected;
 const stage=step<0?undefined:p.stages[step];
 if(step>=0&&!stage)return null;
 const basis=stage??p;
 const items=(stage?[stage]:p.stages).flatMap(s=>s.items).filter(x=>x.kind===kind);
 const amount=items.length&&items.every(x=>x.amount!=null&&!x.problem&&!x.over)?
  items.reduce((sum,x)=>sum+x.amount!,0):null;
 const {quantity,kg,intensity:carbon,name}=basis;
 return {quantity,kg,amount,name,carbon,unit:p.unit,collected:p.collected,
  energy:quantity&&quantity>0&&amount!=null?amount/quantity:null,
  issue:(!quantity?'无有效产量':carbon==null?p.issue||'用能信息不足':!items.length?'未使用该介质':amount==null?'该介质缺测':''),
  methods:[...new Set(items.map(x=>x.method))].join(' / ')};
}
export function compare(n:number|null|undefined,d:number|null|undefined){
 return n==null||d==null||d<=0?null:100*(n-d)/d;
}
const sec=(d:Date)=>d.getTime()/1000;
const span=(start:number,end:number):Span=>({start,end,label:atTime(start)+' 至 '+atTime(end)});
function shift(s:number,by:'day'|'month'|'year'){
 const d=new Date(s*1000);
 const date=d.getDate();
 if(by==='day')d.setDate(date-1);
 else if(by==='month')d.setMonth(d.getMonth()-1);
 else d.setFullYear(d.getFullYear()-1);
 return by!=='day'&&d.getDate()!==date?null:sec(d);
}
// Calendar periods use the same cut in the previous period. Feb 29 has no prior-year day.
export function comparisonRanges(mode:Mode,r:Span,now=r.end){
 const cut=Math.min(now,r.end);
 function ago(by:Mode){
  if(cut<=r.start)return null;
  if(by==='custom')return span(r.start-(cut-r.start),r.start);
  const start=shift(r.start,by);
  if(start==null)return null;
  if(mode==='custom'){
   const end=shift(cut,by);
   return end!=null&&end>start?span(start,end):null;
  }
  const k=mode==='day'?10:mode==='month'?7:4;
  const full=periodOf(mode,atTime(start).slice(0,k));
  if(cut===r.end)return full;
  const end=shift(cut,by);
  return span(start,Math.min(full.end,end??full.end));
 }
 return {prior:ago(mode),year:ago('year')};
}
export function slices(mode:Mode,r:Span,minSeconds=1){
 const length=r.end-r.start;
 const calendar=mode==='custom'?(length>86400*62?'year':length>86400*2?'month':'custom'):mode;
 const size=calendar==='day'?3600:Math.max(minSeconds,[60,300,900,1800,3600,7200].find(x=>length<=48*x)??7200);
 const out:Span[]=[];
 let cursor=r.start;
 while(cursor<r.end){
  const d=new Date(cursor*1000);
  let stop:number;
  if(calendar==='month'||calendar==='year'){
   d.setHours(0,0,0,0);
   if(calendar==='month')d.setDate(d.getDate()+1);
   else {d.setDate(1);d.setMonth(d.getMonth()+1)}
   stop=sec(d);
  }else stop=(Math.floor(cursor/size)+1)*size;
  const end=Math.min(stop,r.end);
  const time=atTime(cursor);
  const label=calendar==='year'?time.slice(0,7):calendar==='month'?time.slice(5,10):
    length>86400?time.slice(5,16):time.slice(11,16);
  out.push({start:cursor,end,label});cursor=end;
 }
 return out;
}
