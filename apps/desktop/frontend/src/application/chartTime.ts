import type {PvBandClassification} from './pvGenerationClassification';
import type {AnalysisPeriod} from './couplingAnalysisProjection';
import type {HourlyImport} from './couplingImports';
export interface ChartBandSource {timestamps:readonly string[];classification:PvBandClassification|null}
type LoadMonthSource='USER'|'SIMULATED'|'MIXED';
export type ChartMonthDetails=Readonly<Record<string,{source:LoadMonthSource;title:string}>>;
export interface LoadChartSource {load?:HourlyImport|null|undefined;completedLoadIndexes?:readonly number[]|undefined}
export function loadChartMonthSources(inputs:readonly LoadChartSource[]){
 const months:Record<string,LoadMonthSource>={};
 for(const {load,completedLoadIndexes} of inputs){
  const values=load?.series.load_kw;
  if(!load||!values)continue;
  const completed=completedLoadIndexes?new Set(completedLoadIndexes):null;
  load.timestamps.forEach((timestamp,i)=>{
   if(values[i]==null)return;
   const month=timestamp.slice(0,7);
   const source=load.origin==='GENERATED'&&(!completed||completed.has(i))?'SIMULATED':'USER';
   months[month]=months[month]&&months[month]!==source?'MIXED':source;
  });
 }
 return months;
}
export const chartBandColors=['#fff0d6','#fff5c3','#e5f3e4','#dceefb','#ece5fa'];
export function chartCalendar(timestamps:readonly string[]){
 const days=[...new Set(timestamps.map(t=>t.slice(0,10)))].sort(),months=[...new Set(days.map(d=>d.slice(0,7)))].sort((a,b)=>Number(a.slice(5))-Number(b.slice(5))||a.localeCompare(b));
 return {days,months};
}
export function chartWeeks(month:string,days:readonly string[]){
 const selected=days.filter(d=>d.startsWith(month)),anchors=new Set<string>();
 for(const day of selected){const d=new Date(day+'T00:00:00Z');d.setUTCDate(d.getUTCDate()-(d.getUTCDay()+6)%7);anchors.add(d.toISOString().slice(0,10));}
 return [...anchors].sort().map(anchor=>{const end=new Date(anchor+'T00:00:00Z');end.setUTCDate(end.getUTCDate()+7);const endExclusive=end.toISOString().slice(0,10),label=(d:string)=>`${Number(d.slice(5,7))}月${Number(d.slice(8,10))}日`;return {anchor,endExclusive,label:`${label(anchor)}—${label(endExclusive)}`,days:days.filter(d=>d>=anchor&&d<endExclusive).length};});
}
export function chartPeriod(scale:AnalysisPeriod['scale'],month:string,days:readonly string[]):AnalysisPeriod{
 if(scale==='MONTH')return {scale,anchor:month};
 if(scale==='DAY')return {scale,anchor:days.find(d=>d.startsWith(month))??''};
 const weeks=chartWeeks(month,days);return {scale,anchor:weeks.find(w=>w.days===7&&w.anchor.startsWith(month))?.anchor??weeks[0]?.anchor??''};
}
/** Width is CSS pixels, never the canvas backing-store width. */
export function chartAxisTicks(timestamps:readonly string[],indices:readonly number[],width:number,day:boolean){
 if(!indices.length)return [];
 const count=day?Math.min(24,indices.length):Math.max(2,Math.min(16,Math.floor((width||1100)/105)));
 const positions=[...new Set(Array.from({length:count},(_,i)=>Math.round(i*(indices.length-1)/Math.max(count-1,1))))];
 return positions.map(index=>{const stamp=timestamps[indices[index]!]??'';return {index,label:day?`${Number(stamp.slice(11,13))}时`:`${Number(stamp.slice(5,7))}/${Number(stamp.slice(8,10))} ${Number(stamp.slice(11,13))}时`};});
}
/** Display-only month/day/hour mapping of already adopted classifications. */
export function chartBandRows(timestamps:readonly string[],source:ChartBandSource|null|undefined){
 if(!source?.classification)return null;
 const rows=new Map(source.timestamps.map((t,i)=>[t.slice(5,13),source.classification!.minuteCounts[i]]));
 return {mode:source.classification.mode,minuteCounts:timestamps.map(t=>rows.get(t.slice(5,13))??[0,0,0,0,0])};
}
export function chartBandCells(timestamps:readonly string[],indices:readonly number[],source:ChartBandSource|null|undefined,byHour:boolean){
 const rows=chartBandRows(timestamps,source),labels=rows?.mode==='SPOT'?['最高','高价','中间','低价','最低']:['尖','峰','平','谷','深谷'];
 const groups=byHour?Array.from({length:24},(_,h)=>indices.filter(i=>Number(timestamps[i]?.slice(11,13))===h)):indices.map(i=>[i]);
 return groups.map(group=>{const weights=Array(5).fill(0) as number[];let complete=group.length>0;
  for(const i of group){const row=rows?.minuteCounts[i];if(!row||row.length!==5||row.some(v=>!Number.isFinite(v)||v<0)||row.reduce((a,b)=>a+b,0)!==60){complete=false;continue;}row.forEach((v,b)=>weights[b]!+=v);}
  const total=weights.reduce((a,b)=>a+b,0);return {label:complete?weights.flatMap((v,b)=>v>0?[labels[b]!]:[]).join('/'):'—',parts:complete&&total?weights.flatMap((v,b)=>v>0?[{color:chartBandColors[b]!,share:v/total}]:[]):[]};
 });
}
export function paintChartBands(c:CanvasRenderingContext2D,cells:ReturnType<typeof chartBandCells>,left:number,right:number,top:number,height=18){
 const width=(right-left)/Math.max(cells.length,1);c.save();c.font='400 10px sans-serif';c.textAlign='center';c.textBaseline='middle';
 cells.forEach((cell,i)=>{let x=left+i*width;c.fillStyle='#edf1f5';c.fillRect(x,top,width,height);for(const part of cell.parts){c.fillStyle=part.color;c.fillRect(x,top,width*part.share,height);x+=width*part.share;}if(width>=22){c.fillStyle='#284b63';c.fillText(cell.label,left+(i+.5)*width,top+height/2,width-2);}});c.restore();
}

/** Select only a matching already-adopted HISTORY generation. No I/O, cloning or valuation. */
export function cachedChartClassification(common:{countryCode:string;projectType:string;businessMonth:string;provinceObjectId:string|null;cityObjectId:string|null;countyObjectId:string|null},bill:{tariffScope:unknown;spotNodeId:string|null},values:Readonly<Record<string,{classification:PvBandClassification|null}|null>>):PvBandClassification|null{
 const wanted=['HISTORY',common.countryCode,common.projectType,common.businessMonth,common.provinceObjectId,common.cityObjectId,common.countyObjectId,bill.tariffScope,bill.spotNodeId];
 for(const [key,value] of Object.entries(values).reverse()){try{const parts=JSON.parse(key);if(Array.isArray(parts)&&JSON.stringify(parts.slice(0,9))===JSON.stringify(wanted))return value?.classification??null;}catch{/* Unrelated cache entry is not a display authority. */}}
 return null;
}
