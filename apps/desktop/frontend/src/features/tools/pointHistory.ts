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

/** The readings first, then what they add up to; what only a technician asks for stands on the last sheet. */
export async function historyWorkbook(s:Snapshot){
 const {utils,write}=await import('xlsx');
 const book=utils.book_new();
 const {name,device,protocol,plan,point:p,start,end}=s.selection;
 const sheet=(title:string,rows:(string|number|null)[][],widths:number[],figures:number[]=[])=>{
  const ws=utils.aoa_to_sheet(rows);
  if(figures.length)readingColumns(ws,utils.encode_cell,1,rows.length,figures)
  ws['!cols']=widths.map(wch=>({wch}));
  if(rows.length>1&&title==='读数')ws['!autofilter']={ref:ws['!ref']!};
  utils.book_append_sheet(book,ws,title);
 };
 const u='（'+p.unit+'）',share=s.covered/(end-start)*100;
 sheet('读数',[
  ['时间','读数'+u,s.label+'（'+s.unit+'）','最低'+u,'最高'+u,'记录情况'],
  ...s.rows.map(r=>[stampLocal(r.at),r.value,r.amount,r.lo,r.hi,r.status])
 ],[21,18,20,16,16,20],[1,2,3,4]);
 sheet('汇总',[
  ['项目','内容','单位'],['设备',name,null],['读数',p.name,p.unit],['开始时间',stampLocal(start),null],['结束时间',stampLocal(end),null],
  [s.label,s.total,s.unit],['最低',s.min,p.unit],['最高',s.max,p.unit],['读数条数',s.rows.length,'条'],['有记录的时间占比',Math.round(share*100)/100,'%'],
  ['空白格','那段时间没有完整的记录，不等于零。',null]
 ],[20,46,12],[1]);
 if(s.raw.length)sheet('最近收到的读数',[
  ['时间','读数'+u,'收到时间','记录情况'],...s.raw.map(r=>[stampLocal(r.at),r.value,stampLocal(r.written),quality(r)])
 ],[21,18,21,14],[1]);
 sheet('技术信息',[
  ['数据来源',protocol==='工厂用能'?'工厂用能，演示估算':plan<0?'工厂电表，脱敏读数':'本机采集'],['设备编号',device],['点位编号',p.code],['通信协议',protocol],
  ['读数类型',readingNames[p.mode]],['采集间隔（秒）',p.sampleSeconds],['保存间隔（秒）',p.archiveSeconds],['倍率（已计入）',p.scale],['偏移（已计入）',p.offset],
  ['中断次数',s.breaks],['计算方式',protocol==='工厂用能'?'按有效秒值汇总':method(p.mode)],['说明',describeWindow]
 ],[20,70]);
 const buffer=write(book,{bookType:'xlsx',type:'array',compression:true});
 return new Blob([buffer],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
}
