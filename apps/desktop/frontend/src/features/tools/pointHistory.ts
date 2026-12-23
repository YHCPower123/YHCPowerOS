import {readingColumns} from './energyDisplay'
import {rateUnit,readingNames,type Reading} from './readingTypes';
import type {PointWindow} from './mappedFeeds';

export type HistoryPoint={id:string;name:string;code:string;unit:string;mode:Reading;sampleSeconds:number;archiveSeconds:number;scale:number;offset:number};
export type HistoryDevice={id:string;name:string;protocol:string;points:HistoryPoint[]};
export type HistoryPlan={id:number;created:number;devices:HistoryDevice[]};
export type Selection={plan:number;device:string;name:string;protocol:string;point:HistoryPoint;start:number;end:number};
export type HistoryBin=PointWindow & {lo:number|null;hi:number|null};
type Sample={at:number;value:number|null;code:string;written:number};
export type HistoryPage={bins:HistoryBin[];raw:Sample[];first?:number|null;last?:number|null};
export type Snapshot=ReturnType<typeof historySnapshot>;
export const describeWindow='只统计完整落在所选时段内的读数，中断的时段留空。';
export const recentNote='这里显示设备最近收到的读数。更早的历史按保存间隔保留。';
export const stampLocal=(s:number)=>{
 const d=new Date(s*1000),pad=(n:number)=>String(n).padStart(2,'0');
 return d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate())+' '+pad(d.getHours())+':'+pad(d.getMinutes())+':'+pad(d.getSeconds());
};
export const method=(mode:Reading)=>mode==='counter'?'连续有效读数的正向增量，回退时重新起算':mode==='rate'?'按相邻有效读数梯形积分，保留正负方向':'按有效秒数加权，状态量不计用量';
export const quality=(r:{code:string;value:number|null})=>r.value==null?'缺测':r.code==='estimated'?'含估算':r.code==='ok'?'正常':'部分采集';
export function historySnapshot(selection:Selection,page:HistoryPage){
 const {start,end,point}=selection,{mode,unit:sourceUnit}=point;
 const rate=rateUnit(sourceUnit);
 if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start>=end||
    !Object.hasOwn(readingNames,mode)||(mode==='rate'&&!rate))throw Error('invalid range or unit');
 const unit=mode==='rate'?rate![0]:sourceUnit,label=mode==='gauge'?'加权均值':'区间用量';
 let covered=0,sum=0,breaks=0,edges=0,prior:number|undefined;
 let min:number|null=null,max:number|null=null;
 const rows=page.bins.filter(b=>b.at>=start&&b.at<=end).map(b=>{
  if(b.step!==point.sampleSeconds||b.width!==point.archiveSeconds||b.at<b.slot||(b.at>b.slot+b.width||b.at===b.slot+b.width&&selection.protocol!=='工厂用能')||
     (prior!==undefined&&b.at<=prior)||b.covered<0||!Number.isFinite(b.area))throw Error('invalid point window');
  // The worker attributes each increment to its ending observation. A slot
  // may include one preceding step. Broken windows have no exact first time.
  const since=b.gaps?(selection.protocol==='工厂用能'?b.slot:b.slot-b.step):b.at-b.covered;
  const edge=b.covered>0&&since<start;
  const split=!!b.gaps||!b.covered||prior!==undefined&&b.at-b.covered!==prior;
  prior=b.at;
  const seconds=edge?0:b.covered;
  const amount=seconds?b.area/(mode==='rate'?rate![1]:mode==='counter'?1:seconds):null;
  const clipped=b.slot<start;
  const rollup=selection.device==='@rollup'&&selection.protocol==='工厂用能';
  const lo=clipped||rollup?b.value:b.lo,hi=clipped||rollup?b.value:b.hi;
  if(lo!=null)min=min===null?lo:Math.min(min,lo);
  if(hi!=null)max=max===null?hi:Math.max(max,hi);
  if(seconds){covered+=seconds;sum+=mode==='gauge'?b.area:amount!}
  breaks+=b.gaps;
  if(edge)edges++;
  const status=b.value!=null&&!b.gaps&&seconds?quality(b):
    [b.value==null?'缺测':'',b.gaps?'含断点':'',edge?'跨界未计':!seconds?'无连续段':''].filter(Boolean).join(' · ');
  return {at:b.at,slot:b.slot,value:b.value,code:b.code,count:clipped?null:b.n,lo,hi,seconds,amount,edge,split,status};
 });
 if(covered>end-start)throw Error('overlapping history');
 const total=covered?(mode==='gauge'?sum/covered:sum):null;
 const raw=page.raw.filter(r=>r.at>=start&&r.at<=end);
 return {selection,unit,label,covered,breaks,edges,total,min,max,rows,raw,first:page.first,last:page.last};
}

export function readSeries(s:Snapshot,quantity:boolean){
 return s.rows.map(r=>({at:r.at,y:quantity?r.amount:r.value,split:r.split||r.edge}));
}

export async function historyWorkbook(s:Snapshot){
 const {utils,write}=await import('xlsx');
 const book=utils.book_new();
 const {plan,name,device,protocol,point:p,start,end}=s.selection;
 const sheet=(name:string,rows:(string|number|null)[][],widths:number[])=>{
  const ws=utils.aoa_to_sheet(rows);
  if(name==='查询摘要')readingColumns(ws,utils.encode_cell,17,18,[1])
  else readingColumns(ws,utils.encode_cell,1,rows.length,name==='历史明细'?[2,3,4,5]:[1])
  ws['!cols']=widths.map(wch=>({wch}));
  if(rows.length>1&&name!=='查询摘要')ws['!autofilter']={ref:ws['!ref']!};
  utils.book_append_sheet(book,ws,name);
 };
 sheet('查询摘要',[
  ['数据来源',protocol==='工厂用能'?'工厂用能 · 演示估算':plan<0?'工厂电表 · 脱敏同期读数':'本地采集 · 设备点位历史'],['设备',name],['设备 ID',device],['协议',protocol],['点位',p.name],
  ['点位编号',p.code],['点位 ID',p.id],['历史设置',plan],['采集周期（秒）',p.sampleSeconds],['保存间隔（秒）',p.archiveSeconds],
  ['读数类型',readingNames[p.mode]],['读数单位',p.unit],['倍率（已应用）',p.scale],['偏移（已应用）',p.offset],
  ['开始时间（本地）',stampLocal(start)],['结束时间（本地）',stampLocal(end)],['保存条数',s.rows.length],
  [s.label+'（'+s.unit+'）',s.total],['计入秒数',s.covered],['查询时长（秒）',end-start],['断点数',s.breaks],['未计跨界窗口',s.edges],
  ['计算方式',(protocol==='工厂用能'?'按有效秒值汇总':method(p.mode))],['口径',describeWindow],['明细说明',recentNote],['缺测说明','缺读数或没有可计连续段时对应数值留空，不代表零。左端截断时极值仅取末次读数。']
 ],[27,95]);
 sheet('历史明细',[
  ['窗口起点','末次采样时间','末次读数（'+p.unit+'）',s.label+'（'+s.unit+'）','最低（'+p.unit+'）','最高（'+p.unit+'）','计入秒数','采样次数','状态','末次采集标记'],
  ...s.rows.map(r=>[stampLocal(r.slot),stampLocal(r.at),r.value,r.amount,r.lo,r.hi,r.seconds,r.count,r.status,r.code])
 ],[24,24,23,25,18,18,14,14,29,18]);
 sheet('近期读数',[
  ['采集时间','读数（'+p.unit+'）','保存时间','质量','采集标记'],
  ...s.raw.map(r=>[stampLocal(r.at),r.value,stampLocal(r.written),quality(r),r.code])
 ],[24,22,24,16,16]);
 const buffer=write(book,{bookType:'xlsx',type:'array',compression:true});
 return new Blob([buffer],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
}
