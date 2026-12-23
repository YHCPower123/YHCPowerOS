import type {Frame} from './energyLab';
import {sample,type Process,type Value} from './industry';
import {gridFactor,precision,counterDelta} from './parkMetrics';
import {cumulative,pointsOf,productionTotals,type Plant} from './production';
import {storageArea} from './systemAnalysis';
import {atTime,describeFootprint,numberText} from './footprintReport';

export type Mode='day'|'month'|'year'|'custom';
export type Span={start:number;end:number;label:string};
export function periodOf(mode:Mode,value:string,until=''):Span{
 const bad=()=>{throw Error('请填写有效的本机日期与起止时间')};
 function exact(s:string){
  if(!/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d)?$/.test(s))return bad();
  const t=new Date(s).getTime()/1000;
  if(!Number.isSafeInteger(t)||t<0||atTime(t).replace(' ','T')!==(s.length===16?s+':00':s))return bad();
  return t;
 }
 if(mode==='custom'){
  const start=exact(value),end=exact(until);
  if(end<=start)throw Error('结束时间须晚于开始时间');
  return {start,end,label:atTime(start)+' 至 '+atTime(end)};
 }
 const start=exact(value+({day:'',month:'-01',year:'-01-01'})[mode]+'T00:00');
 const next=new Date(start*1000);
 if(mode==='day')next.setDate(next.getDate()+1);
 if(mode==='month')next.setMonth(next.getMonth()+1);
 if(mode==='year')next.setFullYear(next.getFullYear()+1);
 const end=next.getTime()/1000;
 return {start,end,label:({day:'日报',month:'月报',year:'年报'})[mode]+' · '+value};
}

// Additive quantities only. Never store an average of unit footprints or sum rounded emissions.
export type Stats={
 metered?:boolean;
 first:number;last:number;covered:number;segments:number;count:number;
 meters:Value[];rates:Value[];outputs:Value[];gridFactor:number;gasFactor:number
};
const sum=(a:Value,b:Value)=>a===null||b===null?null:a+b;
function plus(a:Value[],b:Value[]){
 if(a.length!==b.length)throw Error('计量点版本不一致');
 return a.map((v,i)=>sum(v,b[i]??null));
}
export function mergeStats(a:Stats,b:Stats):Stats{
 if(!!a.metered!==!!b.metered||a.last>b.first||a.gridFactor!==b.gridFactor||a.gasFactor!==b.gasFactor)throw Error('采集区间重叠或因子不一致');
 const touch=a.last===b.first?1:0;
 return {metered:!!a.metered,first:a.first,last:b.last,covered:a.covered+b.covered,segments:a.segments+b.segments-touch,
  count:a.count+b.count-touch,meters:plus(a.meters,b.meters),rates:plus(a.rates,b.rates),
  outputs:plus(a.outputs,b.outputs),gasFactor:a.gasFactor,gridFactor:a.gridFactor};
}
export function addPair(a:Frame,b:Frame,seconds:number,factor=gridFactor):Stats|null{
 const dt=b.at-a.at,pa=a.production,pb=b.production;
 if(!pa||!pb||!a.process||!b.process||a.mapping!==b.mapping||a.process.metered!==b.process.metered||b.gap||dt<=0||dt>(b.jointSeconds??seconds)+2||a.session!==b.session||
   a.process.count>b.process.count||a.process.factor!==b.process.factor||
   (pa.plant!==pb.plant&&JSON.stringify(pa.plant)!==JSON.stringify(pb.plant)))return null;
 const pair=[a,b];
 const trapezoid=(x:Value|undefined,y:Value|undefined,scale:number)=>x==null||y==null?null:(x+y)*dt/(2*scale);
 const aux=(key:keyof Process,scale=3600)=>trapezoid(sample(a,key),sample(b,key),scale);
 const rates=pointsOf(pa.plant).map((p,i)=>{
  const x=pa.points[i],y=pb.points[i];
  if(cumulative(p))return x==null||y==null||y<x?null:y-x;
  return trapezoid(x,y,p.kind==='air'?60:3600);
 });
 const outputs=pa.outputs.map((x,i)=>{const y=pb.outputs[i];return x==null||y==null||y<x?null:y-x});
 const meters:Value[]=[...[0,1,2,5].map(i=>counterDelta(pair,i)),storageArea(pair)?.output??null,
  aux('air',60),aux('compressor'),aux('steam'),aux('fire'),aux('boiler')];
 return {metered:!!a.process.metered,first:a.at,last:b.at,covered:dt,segments:1,count:2,gridFactor:factor,gasFactor:a.process.factor,meters,rates,outputs};
}
export function accumulate(frames:Frame[],seconds:number,factor=gridFactor){
 let result:Stats|null=null;
 for(let i=1;i<frames.length;i++){
  const step=addPair(frames[i-1]!,frames[i]!,seconds,factor);
  if(step)result=result?mergeStats(result,step):step;
 }
 return result;
}
export function periodFactory(t:Stats,plant:Plant,index:number){
 const [purchased,shop,pv,wind,area,air,compressor,steam,gas,boiler]=t.meters;

 const grid=purchased==null?null:precision(precision(purchased)*t.gridFactor);
 const gross=purchased==null||pv==null||wind==null||area==null?null:
  precision(precision(purchased)+precision(precision(pv)+precision(wind)))+precision(precision(area/3.6)/1000);
 const boundary={grid,gross,shop:shop==null?null:precision(shop),air:air??null,compressor:compressor??null,
  steam:steam??null,gas:gas??null,boiler:boiler??null,factor:t.gasFactor};
 return productionTotals(plant,boundary,true,(i,counter)=>(counter?t.outputs:t.rates)[i]??null,index,!!t.metered);
}
export function historicalReport(t:Stats,plant:Plant,index:number,span:Span,version:number,otherVersions=false,trimmed=false){
 if(t.first<span.start||t.last>span.end||t.covered<=0||t.covered>t.last-t.first)throw Error('时段超出所选范围');
 const factory=periodFactory(t,plant,index);
 const duration=span.end-span.start;
 const pct=Math.floor(10000*t.covered/duration)/100;
 const cover=t.covered===duration?'完整覆盖':'部分覆盖 · '+(pct===0?'<0.01':numberText(pct,2))+'%';
 const quality=cover+' · '+t.segments+' 段 · '+t.covered+' / '+duration+' 秒。有效采样首末为 '+atTime(t.first)+' 至 '+atTime(t.last)+
  '。仅计版本 V'+version+' 的完整采样区间。'+(otherVersions?'另有其他设置下的读数，请分开查看。':'')+(trimmed?'电脑空间不足，较早的读数已清理。':'')+'间断不补值，不外推。';
 const report=describeFootprint(factory,index,plant.name,plant.products[index]!.name,t.first,t.last,t.count,t.covered,span.label,quality);
 report.note=cover+' · V'+version+'。'+(otherVersions?'不包含其他设置下的读数。':'')+report.note;
 return report;
}
