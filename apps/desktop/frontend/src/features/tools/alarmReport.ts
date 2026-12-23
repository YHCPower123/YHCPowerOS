import {stampLocal} from './pointHistory';

export const names:Record<string,string>={offline:'设备离线',interrupt:'采集中断',missing:'点位断采',invalid:'读数无效',high:'高于上限',low:'低于下限',rollback:'累计读数回退'};
export const grades=['未分级','一般','重要','紧急'] as const;
export const phases={new:'待确认',ack:'已确认',note:'处理中',done:'已处理'} as const;
export const verbs={ack:'确认告警',note:'处理跟进',done:'完成处理'} as const;
export const reason:Record<string,string>={normal:'已恢复',changed:'规则或点表变更',stopped:'手动停采'};
export type Action={id:number;type:keyof typeof verbs;actor:string;text:string;at:number};
export type Entry={id:number;device:string;point:string;label:string;kind:string;level:number;started:number;ended:number|null;reason:string;
 stage:keyof typeof phases;actions:Action[];detail:{deviceName:string;pointName:string;code:string;value:number|null;limit:number;unit:string;plan:number;revision:number;n:number}};
export type Page={active:number;desired:boolean;stamp:number;now:number;pending:boolean;since:number;limit:number;total?:number;events:Entry[];oversize?:boolean};
export const state=(e:Entry)=>e.ended==null?'告警中':reason[e.reason]??'已结束';
export const levelName=(e:Entry)=>grades[e.level]??grades[0];
export function evidence(e:Entry){
 const {value,limit,unit,n}=e.detail;
 if(e.kind==='offline')return '连续 '+limit+' 次通信失败';
 if(e.kind==='interrupt')return '后台连续 '+limit+' 秒无有效更新';
 if(e.kind==='missing')return limit+' 秒没有收到读数';
 if(e.kind==='invalid')return '连续 '+limit+' 次读数缺失或无效';
 if(e.kind==='rollback')return limit+' → '+value+' '+unit;
 return value+' '+unit+'  '+(e.kind==='high'?'>':'<')+'  '+limit+' '+unit+' · 连续 '+n+' 次';
}

type Group={name:string;count:number;active:number;urgent:number;pending:number};
function add(map:Map<string,Group>,id:string,name:string,e:Entry){
 const group=map.get(id)??{name,count:0,active:0,urgent:0,pending:0};
 group.count++;
 if(e.ended==null)group.active++;
 if(e.level===3)group.urgent++;
 if(e.stage==='new')group.pending++;
 map.set(id,group);
}
export function analyse(events:Entry[]){
 const days=new Map<string,Group>(),equipment=new Map<string,Group>(),types=new Map<string,Group>();
 const levels=[3,2,1,0].map(level=>({level,name:grades[level]!,count:0}));
 let total=0,active=0,recovered=0,pending=0,done=0,delay=0,confirmed=0;
 for(const e of events){
  total++;
  if(e.ended==null)active++;
  if(e.reason==='normal')recovered++;
  if(e.stage==='new')pending++;
  if(e.stage==='done')done++;
  const ack=e.actions?.find(a=>a.type==='ack');
  if(ack&&ack.at>=e.started){delay+=ack.at-e.started;confirmed++}
  const bucket=levels.find(b=>b.level===e.level)??levels[3]!;
  bucket.count++;
  const day=stampLocal(e.started).slice(0,10);
  add(days,day,day,e);
  add(types,e.kind,names[e.kind]??e.kind,e);
  add(equipment,e.device||'',e.detail.deviceName||'后台采集',e);
 }
 const rank=(m:Map<string,Group>)=>[...m.values()].sort((a,b)=>b.count-a.count||a.name.localeCompare(b.name));
 return {total,active,recovered,pending,done,confirmed,levels,meanAck:confirmed?Math.round(10*delay/confirmed)/10:null,
  daily:[...days.values()].sort((a,b)=>a.name.localeCompare(b.name)),ranking:rank(equipment),types:rank(types)};
}

export async function alarmWorkbook(events:Entry[],at:number,filter:string){
 const {utils,write}=await import('xlsx');
 const book=utils.book_new(),stats=analyse(events);
 type Row=(number|string|null)[];
 function sheet(title:string,rows:Row[],widths:number[],auto=true){
  const ws=utils.aoa_to_sheet(rows);
  ws['!cols']=widths.map(wch=>({wch}));
  if(auto&&rows.length>1)ws['!autofilter']={ref:ws['!ref']!};
  utils.book_append_sheet(book,ws,title);
 }
 sheet('统计概览',[
  ['本地采集 · 告警统计','按触发时间筛选，处理状态和恢复状态分别统计'],
  ['查询时间',stampLocal(at)],['筛选条件',filter],['告警总数',stats.total],['告警中',stats.active],
  ['自然恢复',stats.recovered],['待确认',stats.pending],['已处理',stats.done],
  ['平均确认耗时（秒）',stats.meanAck],['有效确认样本',stats.confirmed],
  ['说明','按日报表仅列有告警的日期。旧告警未分级，操作人由本机填报。'],
  ['等级','次数'],...stats.levels.map(l=>[l.name,l.count]),
  ['告警类型','次数'],...stats.types.map(t=>[t.name,t.count])
 ],[28,80],false);
 const series=(s:Group[])=>s.map(g=>[g.name,g.count,g.urgent,g.active,g.pending]);
 const columns=['次数','紧急','告警中','待确认'];
 sheet('按日趋势',[['触发日期',...columns],...series(stats.daily)],[20,14,14,14,14]);
 sheet('设备排行',[['设备（按 ID 归集）',...columns],...series(stats.ranking)],[34,14,14,14,14]);
 const details:Row[]=[['告警编号','等级','类型','运行状态','处理进度','设备','点位','点位编码','触发时间','结束时间','截至查询时持续秒数',
  '触发读数','比较值','判据单位','触发判据','点位设置编号','规则版本','确认人','确认时间','设备 ID','点位 ID']];
 const log:Row[]=[['告警编号','记录编号','设备与点位','等级','操作','操作人（本机填报）','记录时间','处理记录']];
 for(const e of events){
  const d=e.detail,ack=e.actions.find(a=>a.type==='ack');
  const unit=e.kind==='offline'||e.kind==='invalid'?'次':e.kind==='interrupt'||e.kind==='missing'?'秒':d.unit;
  details.push([e.id,levelName(e),names[e.kind]??e.kind,state(e),phases[e.stage],d.deviceName||'后台采集',d.pointName,d.code,
   stampLocal(e.started),e.ended==null?null:stampLocal(e.ended),Math.max(0,(e.ended??at)-e.started),d.value,d.limit,unit,
   evidence(e),d.plan,d.revision,ack?.actor??null,ack?stampLocal(ack.at):null,e.device,e.point]);
  for(const a of e.actions)log.push([e.id,a.id,e.label,levelName(e),verbs[a.type],a.actor,stampLocal(a.at),a.text]);
 }
 sheet('告警明细',details,[13,12,19,21,14,24,24,15,23,23,23,16,14,14,45,12,12,18,23,39,39]);
 sheet('处理记录',log,[14,14,40,12,15,25,23,72]);
 const buffer=write(book,{type:'array',bookType:'xlsx',compression:true});
 return new Blob([buffer],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
}
