import {readingColumns} from './energyDisplay'
import {analyseTime,cycleNames,limits,periodSet,rule,type TimeReport,type QuerySpec} from './timeCompare';
import {method,stampLocal,type Selection} from './pointHistory';
import {pointKey,type Comparison,type ComparedPage} from './pointComparison';

export type Request={plan:number;start:number;end:number;cuts:number[];picks:{device:string;point:string}[]};
type Fetch=(a:Request)=>Promise<ComparedPage[]>;
export async function collectPeriods(points:Selection[],spec:QuerySpec,now:number,fetch:Fetch){
 const plan=points[0]?.plan;
 if(plan==null||points.length>64||points.some(x=>x.plan!==plan)||new Set(points.map(x=>pointKey(x.device,x.point.id))).size!==points.length)
  throw Error('请选择同一配置下的 1 至 64 个不同点位。');
 const width=Math.max(...points.map(x=>x.point.archiveSeconds));
 const q={...spec,includeYear:true};
 const ranges=periodSet(q,now,width);
 const picks=points.map(x=>({device:x.device,point:x.point.id}));
 // Each period uses one ordered batch in a native read transaction.
 const reads=new Map<string,Promise<ComparedPage[]>>();
 const pages=await Promise.all(ranges.map(r=>{
  if(!r)return null;
  const key=r.cuts.join(',');
  if(!reads.has(key))reads.set(key,fetch({plan,start:r.start,end:r.end,cuts:r.cuts,picks}));
  return reads.get(key)!;
 }));
 if(pages.some(group=>group&&group.length!==points.length))throw Error('incomplete periods');
 return points.map((p,i)=>analyseTime({...p,start:ranges[0].start,end:ranges[0].end},q,ranges,pages.map(rows=>rows?.[i]??null)));
}
export type PlotMetric='total'|'delta'|'ratio';
export function periodGraph(reports:TimeReport[],metric:PlotMetric,ref:number):Comparison{
 const base=reports[0]!,{start,end,cuts,grain}=base.current;
 const series=reports.map(r=>{
  const s=r.lines[0]!.series!;
  const unit=metric==='ratio'?'%':metric==='delta'?r.diffUnit:r.unit;
  const periods=s.periods.map((b,i)=>{
   const row=r.rows[i]!,c=row.changes[ref];
   const amount=metric==='total'?b.amount:metric==='delta'?c?.delta??null:c?.ratio==null?null:100*c.ratio;
   return {...b,name:row.label,amount};
  });
  return {...s,unit,periods,name:s.name+' · '+r.p.point.code};
 });
 return {series,start,end,cuts,grain,plan:base.p.plan};
}
export async function multiBook(reports:TimeReport[]){
 const first=reports[0]!;
 const {utils,write}=await import('xlsx');
 const book=utils.book_new();
 type Cells=(string|number|null)[];
 const columns=first.lines.slice(1).flatMap(l=>[l.name,l.kind+'差值',l.kind+'增减']);
 const id=['序号','设备','点位','编码','指标','单位'];
 const summary:Cells[]=[[...id,'本期',...columns,'差值单位','覆盖情况','说明','设备 ID','点位 ID','历史设置']];
 const trend:Cells[]=[[...id,first.sliceName,'本期',...columns,'差值单位','覆盖情况']];
 const detail:Cells[]=[[...id,first.sliceName,'期间','开始','截止','数值','有效秒数','时段秒数','覆盖','断点数','边界窗口数','窗口数']];
 const meta:Cells[]=[['来源',first.p.plan<0?'工厂电表 · 脱敏同期读数':'本地采集','多点跨期对比',cycleNames[first.q.mode]],['时区',Intl.DateTimeFormat().resolvedOptions().timeZone],
  ['比较规则',rule],['有效时段',limits],['统计口径','各点独立，不合并总分表。部分覆盖时仅比较已记录数据。'],
  ['时段',first.q.mode==='custom'?'同比取去年同一起点起的等长时段。其余对比按前一等长时段或指定起点。':'本地自然周期，未结束的周期按当前进度截取。'],[],
  ['序号','设备','点位','期间','开始','截止','有效秒数','区间秒数','状态','未分段值','未分段秒数','单位','协议','倍率','偏移','采集秒','保存间隔秒','计算方式']];
 reports.forEach((r,i)=>{
  const d=r.p,p=d.point;
  const key=[i+1,d.name,p.name,p.code,r.metric,r.unit];
  const changes=r.changes.flatMap((c,j)=>[r.lines[j+1]!.total,c.delta,c.ratio]);
  const notes=r.changes.flatMap((c,j)=>c.note?[r.cols[j]+' '+c.note]:[]);
  summary.push([...key,r.lines[0]!.total,...changes,r.diffUnit,r.lines.map(l=>l.name+' '+l.quality).join('，'),notes.join('，'),d.device,p.id,d.plan]);
  r.lines.forEach(l=>meta.push([i+1,d.name,p.name,l.name,l.range?stampLocal(l.range.start):null,l.range?stampLocal(l.range.end):null,
   l.covered,l.span,l.quality,l.series?.unassigned??null,l.series?.unassignedSeconds??null,r.unit,d.protocol,p.scale,p.offset,p.sampleSeconds,p.archiveSeconds,method(p.mode)]));
  for(const row of r.rows){
   const statuses=r.lines.map((l,j)=>{
    const b=row.cells[j],status=b?.status??'无对应时段';
    detail.push([...key,row.label,l.name,b?stampLocal(b.from):null,b?stampLocal(b.to):null,b?.amount??null,b?.seconds??null,b?.span??null,status,b?.gaps??null,b?.edge??null,b?.windows??null]);
    return l.name+' '+status;
   });
   trend.push([...key,row.label,row.values[0]!,...row.changes.flatMap((c,j)=>[row.values[j+1]!,c.delta,c.ratio]),r.diffUnit,statuses.join('，')]);
  }
 });
 function add(title:string,rows:Cells[],widths:number[],pct:number[]=[]){
  const sh=utils.aoa_to_sheet(rows);
  const base=rows===summary?6:7
  const columns=rows===detail?[10]:rows===meta?[9]:[base,...first.cols.flatMap((_,i)=>[base+1+3*i,base+2+3*i])]
  readingColumns(sh,utils.encode_cell,1,rows.length,columns)
  sh['!cols']=widths.map(wch=>({wch}));
  if(rows!==meta)sh['!autofilter']={ref:sh['!ref']!};
  for(let i=1;i<rows.length;i++)for(const col of pct){
   const cell=sh[utils.encode_cell({r:i,c:col})];
   if(cell?.t==='n')cell.z='0.00%;[Red]-0.00%;0.00%';
  }
  utils.book_append_sheet(book,sh,title);
 }
 const widths=[9,26,24,14,14,12],refs=first.cols.flatMap(()=>[20,23,22]),pct=first.cols.map((_,i)=>9+3*i);
 add('点位对比',summary,[...widths,20,...refs,13,66,42,40,40,13],pct);
 add('分段趋势',trend,[...widths,21,20,...refs,13,66],pct.map(x=>x+1));
 add('覆盖明细',detail,[...widths,20,16,24,24,20,14,14,18,13,14,13]);
 add('时段与口径',meta,[18,45,23,18,24,24,14,14,16,20,16,14,17,12,12,12,12,56]);
 return new Blob([write(book,{bookType:'xlsx',type:'array',compression:true})],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
}
