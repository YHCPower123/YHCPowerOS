import {readingColumns,readingText} from './energyDisplay'
import {stampLocal,method,type Selection} from './pointHistory';
import {readingNames,rateUnit} from './readingTypes';

export const pointKey=(device:string,point:string)=>JSON.stringify([device,point]);
export const grains={hour:'小时',day:'日',month:'月',year:'年'} as const;
export type Grain=keyof typeof grains;
export type ComparedPage={
 device:string;point:string;windows:number;
 trend:[number,number|null,boolean][];
 // Native area, seconds, interruptions, boundary windows, window count.
 buckets:[number,number,number,number,number][];
 unassigned:[number,number];
};
export const num=(n:number|null|undefined)=>readingText(n);
export const clock=(n:number)=>stampLocal(n).replace(' ','T');
export function calendar(start:number,end:number,grain:Grain){
 if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||end<=start||end>253402300799)throw Error('请检查起止时间，结束时间须晚于开始时间。');
 const cuts=[start];
 let at=start;
 while(at<end){
  const d=new Date(at*1000);
  const y=d.getFullYear(),m=d.getMonth(),day=d.getDate();
  const following=grain==='hour'?at+3600-d.getMinutes()*60-d.getSeconds():
   Number(grain==='day'?new Date(y,m,day+1):grain==='month'?new Date(y,m+1,1):new Date(y+1,0,1))/1000;
  if(!Number.isFinite(following)||following<=at)throw Error('无法解析本地日历时间。');
  at=Math.min(end,following);
  cuts.push(at);
  if(cuts.length>10001)throw Error('超过 10,000 个时段，请选择更大的统计周期或缩短查询范围。');
 }
 return cuts;
}
export function periodName(start:number,g:Grain){
 const text=stampLocal(start);
 return g==='hour'?text.slice(0,13)+':00':text.slice(0,g==='day'?10:g==='month'?7:4);
}
export function comparison(selected:Selection[],grain:Grain,pages:ComparedPage[],bounds?:number[]){
 const base=selected[0];
 if(!base||pages.length!==selected.length)throw Error('incomplete selection');
 const {start,end,plan}=base,cuts=bounds??calendar(start,end,grain);
 if(cuts.length<2||cuts.length>10001||cuts[0]!==start||cuts.at(-1)!==end||
    cuts.some((t,i)=>!Number.isSafeInteger(t)||i>0&&t<=cuts[i-1]!))throw Error('period mismatch');
 const seen=new Set<string>();
 const series=selected.map((sel,i)=>{
  const p=sel.point,page=pages[i]!,rate=rateUnit(p.unit);
  if(sel.plan!==plan||sel.start!==start||sel.end!==end||sel.device!==page.device||p.id!==page.point||
     seen.has(pointKey(sel.device,p.id))||page.buckets.length!==cuts.length-1||!Object.hasOwn(readingNames,p.mode)||
     (p.mode==='rate'&&!rate))throw Error('point mismatch');
  seen.add(pointKey(sel.device,p.id));
  const state=p.mode==='gauge',unit=p.mode==='rate'?rate![0]:p.unit;
  const convert=(area:number,seconds:number)=>seconds?area/(state?seconds:p.mode==='rate'?rate![1]:1):null;
  const [residual,unassignedSeconds]=page.unassigned;
  let area=residual,covered=unassignedSeconds,breaks=0,edges=0,windows=0;
  const periods=page.buckets.map(([a,s,gaps,edge,n],j)=>{
   const from=cuts[j]!,to=cuts[j+1]!,span=to-from;
   if(!Number.isFinite(a)||!Number.isInteger(s)||s<0||s>span||n<0)throw Error('invalid coverage');
   area+=a;covered+=s;breaks+=gaps;edges+=edge;windows+=n;
   return {from,to,name:periodName(from,grain),amount:convert(a,s),seconds:s,gaps,edge,windows:n,span,
    status:!n?'无记录':!s?'无连续段':s<span?'部分覆盖':'完整'};
  });
  if(covered>end-start||windows!==page.windows||page.trend.length>windows)throw Error('history count');
  let last=start-1;
  const trend=page.trend.map(([at,y,split])=>{
   if(at<=last||at>end||y!=null&&!Number.isFinite(y))throw Error('trend');
   last=at;return {at,y,split};
  });
  return {sel,unit,periods,trend,windows,state,label:state?'加权均值':'用量',covered,breaks,edges,
   total:convert(area,covered),unassigned:convert(residual,unassignedSeconds),unassignedSeconds,
   name:sel.name+' · '+p.name,short:p.name,latest:trend.at(-1)};
 });
 return {series,grain,plan,start,end,cuts};
}
export type Comparison=ReturnType<typeof comparison>;
export type CompareLine=Comparison['series'][number];
export const seriesColor=(i:number)=>['#53e2c2','#ffb662','#71baff','#e6a5fa','#f18192','#b5e771','#82def8','#f5dc66'][i]??'hsl('+i*137.508%360+' 78% 73%)';
export function scaleFor(series:CompareLine[],stats:boolean){
 const units=new Set(series.map(r=>stats?r.unit:r.sel.point.unit)),relative=units.size>1;
 const bounds=series.map(r=>{
  let lo=Infinity,hi=-Infinity;
  for(const val of stats?r.periods.map(p=>p.amount):r.trend.map(p=>p.y)){
   if(val!=null){lo=Math.min(lo,val);hi=Math.max(hi,val)}
  }
  return {lo,hi};
 });
 const value=(i:number,n:number)=>{
  if(!relative)return n;
  const {lo,hi}=bounds[i]!;
  return hi===lo?50:100*(n-lo)/(hi-lo);
 };
 return {relative,unit:relative?'相对位置 %':[...units][0]??'',value};
}
export const compareNote='各点位分别统计，总表与分表不合并。';
export const edgeNote='跨查询边界不拆算。完整落在查询内却跨统计边界的窗口仅计入区间汇总，另列未分配值。缺测留空，状态量按有效时间加权。';
export const trendNote='趋势图取每段最后一次读数，时间较长时会抽取部分读数显示；统计使用全部读数。';
export async function comparisonWorkbook(r:Comparison){
 const {utils,write}=await import('xlsx');
 const wb=utils.book_new();
 type Cells=(string|number|null)[];
 function add(name:string,rows:Cells[],widths:number[],filters=true){
  const sheet=utils.aoa_to_sheet(rows);
  const columns=name==='查询摘要'?[5,7,10]:name==='统计明细'?[8]:name==='趋势读数'?[5]:r.series.map((_,i)=>3+i)
  readingColumns(sheet,utils.encode_cell,1,rows.length,columns)
  if(name==='统计明细')readingColumns(sheet,utils.encode_cell,1,rows.length,[12],'0.00%')
  sheet['!cols']=widths.map(wch=>({wch}));
  if(filters&&rows.length>1)sheet['!autofilter']={ref:sheet['!ref']!};
  utils.book_append_sheet(wb,sheet,name);
 }
 const summary:Cells[]=[
  [r.plan<0?'工厂电表 · 脱敏同期读数':'本地采集','多点历史对比'],['历史设置',r.plan],['统计周期',grains[r.grain]],
  ['开始时间',stampLocal(r.start)],['结束时间',stampLocal(r.end)],
  ['时区',Intl.DateTimeFormat().resolvedOptions().timeZone],['统计方法',compareNote],['边界',edgeNote],['趋势',trendNote],[],
  ['序号','设备','点位','编码','读数类型','末次读数','读数单位','区间用量或加权均值','统计单位','有效秒数','未分配值','未分配秒数','断点数','边界窗口数','保存条数','趋势记录数','协议','采集秒数','保存间隔秒数','设备 ID','点位 ID','计算方式','已应用倍率','已应用偏移']
 ];
 const table:Cells[]=[['统计周期','起始时间','截止时间',...r.series.map((s,i)=>(i+1)+' '+s.name+' '+s.label+'（'+s.unit+'）')]];
 const details:Cells[]=[['统计周期','起始时间','截止时间','序号','设备','点位','点位编码','指标','数值','单位','有效秒数','时段秒数','覆盖比例','断点数','边界窗口数','保存条数','状态']];
 const trend:Cells[]=[['采样时间','序号','设备','点位','点位编码','读数','单位','衔接情况']];
 r.series.forEach((s,i)=>{
  const p=s.sel.point;
  summary.push([i+1,s.sel.name,p.name,p.code,readingNames[p.mode],s.latest?.y??null,p.unit,s.total,s.unit,s.covered,s.unassigned,s.unassignedSeconds,s.breaks,s.edges,s.windows,s.trend.length,s.sel.protocol,p.sampleSeconds,p.archiveSeconds,s.sel.device,p.id,method(p.mode),p.scale,p.offset]);
  for(const t of s.trend)trend.push([stampLocal(t.at),i+1,s.sel.name,p.name,p.code,t.y,p.unit,t.y==null?'缺测':t.split?'分段':'有效']);
 });
 r.series[0]!.periods.forEach((period,j)=>{
  const time=[period.name,stampLocal(period.from),stampLocal(period.to)];
  table.push([...time,...r.series.map(s=>s.periods[j]!.amount)]);
  r.series.forEach((s,i)=>{
   const q=s.periods[j]!;
   details.push([...time,i+1,s.sel.name,s.sel.point.name,s.sel.point.code,s.label,q.amount,s.unit,q.seconds,q.span,q.seconds/q.span,q.gaps,q.edge,q.windows,q.status]);
  });
 });
 add('查询摘要',summary,[19,30,26,16,28,16,16,27,16,16,16,17,12,16,16,16,16,16,16,41,41,54,15,15],false);
 add('按'+grains[r.grain]+'对比',table,[22,24,24,...r.series.map(()=>47)]);
 add('统计明细',details,[22,24,24,9,24,25,15,16,22,13,15,15,18,12,16,16,15]);
 add('趋势读数',trend,[24,9,25,25,14,19,14,16]);
 return new Blob([write(wb,{bookType:'xlsx',type:'array',compression:true})],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
}
