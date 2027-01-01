import type {BuildFile,BuildPort,BuildRecord,BuildStep,BuildTemplate,Device,DueDate,OrderKind,OrderState,Upkeep,WorkOrder} from '../../application/buildRecords'
import type {ProjectRecord} from '../../application/projectRecords'
import type {Company} from './energyScope'
/** Work orders, devices and dates of an example. They live in this program until it is closed; nothing is sent anywhere. */
type Step=BuildStep
type Row=Omit<WorkOrder,'state'|'steps'|'done'>&{list:Step[]}
type Entry={project:ProjectRecord;port:BuildPort}
const field=(label:string,type:'TEXT'|'DATE'|'NUMBER'='TEXT')=>({label,type}),step=(name:string,hint:string,...labels:string[])=>({name,hint,mark:null,photos:true,fields:[field('完成日期','DATE'),field('处理人'),...labels.map(l=>field(l))]})
const templates:BuildTemplate[]=([['例行巡检',[step('外观检查','组件、支架、线缆和箱体有没有破损、松动、锈蚀','发现的问题'),step('设备运行检查','逆变器、储能柜有没有告警和异常声响','告警内容')]],['组件清洗',[step('清洗前','拍下清洗前的样子','脏污情况'),step('清洗后','拍下清洗后的样子','情况说明')]],
 ['故障维修',[step('现场查看','拍下故障的位置和设备铭牌','故障现象','原因判断'),step('处理和恢复','','处理办法','更换的部件')]]] as const).map(([name,steps],i)=>({id:'t'+i,name,kind:'MIXED',use:'ORDER',steps,own:false,canChange:false} as unknown as BuildTemplate))
const day=(by:number)=>{const d=new Date(Date.now()+8*3600000+by*86400000);return d.toISOString().slice(0,10)}
const people=[{id:'a',name:'运维一组',me:false},{id:'b',name:'运维二组',me:false}],known=new Map<string,Entry>()
export function sampleCare(company:Company):Entry{
 const old=known.get(company.id)
 if(old)return old
 let count=0
 const next=()=>'s'+ ++count,orders:Row[]=[],files=new Map<string,ArrayBuffer>()
 const project:ProjectRecord={id:company.id,code:'示例',name:company.name,kind:'CI',place:'',regionCode:null,longitude:null,latitude:null,pvKw:company.plant.pvKw??0,windKw:0,storageKwh:company.plant.storageKwh??0,shared:false,mine:true,canChange:true,stages:[],createdAt:new Date().toISOString()}
 function add(kind:OrderKind,title:string,plannedOn:string|null,assignedTo:string|null,template:string,done=0,confirmed=false){
  const from=templates.find(t=>t.id===template)??templates[0]!,at=new Date().toISOString(),id=next()
  orders.unshift({id,kind,title,plannedOn,assignedTo,person:people.find(p=>p.id===assignedTo)?.name??'',mine:false,by:'示例',createdAt:at,canChange:true,
   list:from.steps.map((s,i)=>({...s,id:next(),position:i+1,answers:i<done?{完成日期:day(-6),处理人:'运维一组'}:{},note:'',state:i<done?'DONE':'TODO',doneAt:i<done?at:null,doneBy:i<done?'示例':'',confirmedAt:confirmed?at:null,confirmedBy:confirmed?'示例':'',files:[]} as Step))})
 }
 const state=(o:Row):OrderState=>o.list.every(s=>s.confirmedAt)?'CONFIRMED':o.list.every(s=>s.state==='DONE')?'DONE':o.list.some(s=>s.state!=='TODO')?'DOING':'TODO'
 const show=({list,...o}:Row):WorkOrder=>({...o,state:state({...o,list}),steps:list.length,done:list.filter(s=>s.state==='DONE').length}),all=()=>({orders:orders.map(show),people})
 const one=(id:string):BuildRecord=>{const o=orders.find(r=>r.id===id||r.list.some(s=>s.id===id))!;return {started:true,canConfirm:true,usedBytes:[...files.values()].reduce((s,f)=>s+f.byteLength,0),mostBytes:100*1024**2,mostFileBytes:6*1024**2,keepDays:null,ownRoom:false,steps:o.list.map(s=>({...s})),order:show(o)}}
 const issue=company.state.issues[0]
 add('INSPECT','上月例行巡检',day(-8),'a','t0',2,true)
 if(company.kinds.includes('pv'))add('CLEAN','屋面组件清洗',day(5),'b','t1')
 if(issue)add('REPAIR',(issue.device+'：'+issue.text).slice(0,60),day(1),'a','t2',1)
 const inverters=company.devices.filter(d=>d.type==='PV').length,cabinets=company.devices.filter(d=>d.type==='STORAGE').length
 const devices:Device[]=([['INVERTER','逆变器',inverters,day(-400),day(1426)],['STORAGE','储能柜',cabinets,day(-400),day(22)]] as const).flatMap(([kind,name,quantity,deliveredOn,warrantyUntil])=>quantity?[{id:next(),kind,name,brand:'',model:'',serialCount:0,quantity,deliveredOn,warrantyUntil,note:'',canChange:true}]:[])
 const dates:{id:string;kind:DueDate['kind'];title:string;dueOn:string;daysBefore:number}[]=[{id:next(),kind:'INSURANCE',title:'财产一切险',dueOn:day(18),daysBefore:30},{id:next(),kind:'PERMIT',title:'电工证复审',dueOn:day(95),daysBefore:30}],handled=new Map<string,string>()
 const serials=new Map<string,string[]>(),until=(d:string)=>Math.round((Date.parse(d)-Date.parse(day(0)))/86400000)
 const upkeep=():Upkeep=>({devices:[...devices],dates:[...dates.map(d=>({...d,device:false})),...devices.flatMap(d=>d.warrantyUntil?[{id:d.id,device:true,kind:'WARRANTY' as const,title:d.name,dueOn:d.warrantyUntil,daysBefore:30}]:[])].map(d=>({...d,days:until(d.dueOn),handledOn:handled.get(d.id)??null,canChange:true})).sort((a,b)=>a.days-b.days)})
 const none=async():Promise<never>=>{throw Error('BUILD_FILE_NOT_KEPT')}
 const port:BuildPort={epoch:0,local:null,
  record:async(_p,order)=>one(order!),
  orders:async(_p,method='GET',id,body)=>{
   const b=body as {kind:OrderKind;title:string;plannedOn:string|null;assignedTo:string|null;templateId?:string}|undefined
   if(method==='POST'&&b)add(b.kind,b.title,b.plannedOn,b.assignedTo,b.templateId??'t0')
   const row=orders.find(o=>o.id===id);if(method==='PUT'&&b&&row)Object.assign(row,{kind:b.kind,title:b.title,plannedOn:b.plannedOn,assignedTo:b.assignedTo,person:people.find(p=>p.id===b.assignedTo)?.name??''})
   return all()},
  change:async(_p,method,tail,body)=>{
   const [,what,id]=tail.split('/')
   if(what==='files'){const s=orders.flatMap(o=>o.list).find(s=>s.files.some(f=>f.id===id))!;s.files=s.files.map(f=>f.id===id?{...f,void:true}:f);return one(s.id)}
   const row=orders.flatMap(o=>o.list).find(s=>s.id===id)
   if(!row||method!=='PUT')return none()
   const b=body as Pick<Step,'answers'|'note'|'state'>&{confirmed?:boolean},at=new Date().toISOString(),done=b.state==='DONE'
   Object.assign(row,{answers:b.answers,note:b.note,state:b.state,doneAt:done?row.doneAt??at:null,doneBy:done?'示例':'',...(b.confirmed===undefined?{}:{confirmedAt:b.confirmed?at:null,confirmedBy:b.confirmed?'示例':''})})
   return one(row.id)},
  templates:async()=>({templates,canKeepOwn:false}),
  add:async(_p,id,file)=>{
   const row=orders.flatMap(o=>o.list).find(s=>s.id===id)!,data=await file.data.arrayBuffer(),key=next();files.set(key,data)
   const entry:BuildFile={id:key,kind:file.mime.startsWith('image/')?'PHOTO':'FILE',name:file.name,mime:file.mime,bytes:data.byteLength,sha256:key,takenAt:null,longitude:null,latitude:null,uploadedAt:new Date().toISOString(),by:'示例',void:false,onServer:true,keepUntil:null}
   row.files=[...row.files,entry];if(row.state==='TODO')Object.assign(row,{state:'DOING'});return one(id)},
  read:async(_p,file)=>files.get(file.id)??none(),
  upkeep:async(_p,method='GET',tail='',body)=>{
   const [,what,id='',mark]=tail.split('/'),b=body as Record<string,never>|undefined
   if(mark){if((b as {handled?:boolean}|undefined)?.handled)handled.set(id,day(0));else handled.delete(id)}
   else if(what){const list=(what==='devices'?devices:dates) as {id:string}[],i=list.findIndex(r=>r.id===id)
    if(method==='DELETE')list.splice(i,1)
    else if(b){const rest:Record<string,unknown>={...b},row={...rest,id:id||next()} as {id:string}
     if(what==='devices'){const own=(rest.serials??[]) as string[];serials.set(row.id,own);Object.assign(row,{serialCount:own.length,canChange:true})}
     if(i<0)list.unshift(row);else list[i]=row}}
   return upkeep()},
  serials:async(_p,id)=>({serials:serials.get(id)??[]}),
  sale:none,saleBill:none,review:none,packs:none,green:none,addGreen:none,readGreen:none,salePrices:none,ownShares:none} 
 const entry={project,port};known.set(company.id,entry);return entry
}
