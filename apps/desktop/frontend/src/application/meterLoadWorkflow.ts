import {parseLoadPolicy,parseProductionCalendar,type ProductionCalendar,type LoadDefaults} from './loadPolicy';

export type ShiftId='morning'|'afternoon'|'evening'|'night';
export type ShiftRatios=Record<ShiftId,string>;
export type ShiftOverrides=Record<Exclude<ShiftId,'morning'>,string|null>;
export interface MeterLoadContent {parameters:Record<string,unknown>;ratioOverrides:ShiftOverrides;legacyBaseRatios:ShiftRatios|null}
export interface MeterLoadState {projectId:string;meterId:string;revision:number;content:MeterLoadContent;inheritedRatios:ShiftRatios;effectiveRatios:ShiftRatios;copiedFromProjectId:string|null}
export interface SavedMonthlyWeightProfile {profileId:string;policyId:string;policyVersion:string;baseRatiosPercent:string[];effectiveRatiosPercent:string[]}
export interface CapturedPercentages {baseRatiosPercent:string[];amplitudesPercent:string[];fixedOffsetsPercent:string[];effectiveRatiosPercent:string[];effectiveRatios?:string[]}
export interface SavedLoadInitialization {projectId:string;baseRatios:ShiftRatios;monthlyMultipliers?:string[];monthlyWeightProfile?:SavedMonthlyWeightProfile;percentageCapture?:{method:string;monthly:CapturedPercentages;shifts:CapturedPercentages}}
export interface SavedLoadDefaults {projectId:string;defaultParameters:LoadDefaults}
export interface MeterLoadResult {projectId:string;meterId:string;currentRevision:number|null;status:'NONE'|'CURRENT'|'STALE';lastSuccess:null|{sourceRevision:number;algorithmVersion:string;output:Record<string,unknown>}}
export interface MeterGenerationWindow {historyWindowStart:string;historyWindowEndExclusive:string;calendar:Record<string,unknown>;tou:Record<string,unknown>}
export interface MeterGenerationRequest {action:'RESIMULATE'|'COMPLETE';historyWindowEndExclusive:string;windows:MeterGenerationWindow[]}
export interface MeterLoadPort {
 currentPolicy?(country:string):Promise<unknown>;
 calendarPreset?(country:string,year:number):Promise<ProductionCalendar|null>;
 fetchTou?(request:LoadTouRequest):Promise<MonthlyTouInput>;
 personalTou?(copyId:string):Promise<unknown>;
 initialization(projectId:string):Promise<SavedLoadInitialization|null>;
 defaults(projectId:string):Promise<SavedLoadDefaults|null>;
 list(projectId:string):Promise<MeterLoadState[]>;
 read(projectId:string,meterId:string):Promise<MeterLoadState|null>;
 result(projectId:string,meterId:string):Promise<MeterLoadResult>;
 save(projectId:string,meterId:string,expectedRevision:number|null,content:MeterLoadContent):Promise<MeterLoadState>;
 generate(projectId:string,meterId:string,expectedRevision:number,generation?:MeterGenerationRequest):Promise<MeterLoadResult>;
}

// JSON parameters are copied in full, including fields not owned by this page.
const copy=<T>(value:T):T=>JSON.parse(JSON.stringify(value)) as T;
const decimal=/^\d+(?:\.\d+)?$/;
function moveDecimal(value:string,places:number):string {
 if(!decimal.test(value))throw new Error('请输入非负数。');
 const [integer='',fraction='']=value.split('.');
 const digits=integer+fraction,point=integer.length+places;
 const expanded=point<=0?'0.'+'0'.repeat(-point)+digits:point>=digits.length?digits+'0'.repeat(point-digits.length):digits.slice(0,point)+'.'+digits.slice(point);
 const [whole='',tail='']=expanded.split('.');
 const normalized=whole.replace(/^0+(?=\d)/,'');
 const suffix=tail.replace(/0+$/,'');
 return suffix?normalized+'.'+suffix:normalized;
}
export const ratioToPercent=(value:string):string=>value===''?'':moveDecimal(value,2);
export const percentToRatio=(value:string):string=>moveDecimal(value.trim(),-2);
export const scheduleObject=(value:unknown):Record<string,unknown>=>value!==null&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:{};
export interface LoadTouLocation {provinceObjectId:string;cityObjectId:string|null;countyObjectId:string|null}
export interface LoadTouRequest {countryCode:string;location:LoadTouLocation;source:'PLATFORM'|'PERSONAL';months:string[]}
export interface MonthlyTouInput {countryCode:string;source:'PLATFORM'|'PERSONAL';months:Array<{businessMonth:string;location:Record<string,unknown>;response?:Record<string,unknown>|null;personal?:{copyId:string;copyRevision:number;record:Record<string,unknown>}|null}>}
export interface LoadTouContext {countryCode:string;location:LoadTouLocation|null;selection:unknown}
export function savedLoadCountry(content:unknown):string {
 const value=scheduleObject(content);
 return value.schemaVersion===4&&typeof value.countryCode==='string'&&/^[A-Z]{2}$/.test(value.countryCode)?value.countryCode:'';
}
export function loadTouMonths(p:Record<string,unknown>):string[] {
 const add=(s:string,n:number)=>{const index=Number(s.slice(5))-1+n;return String(Number(s.slice(0,4))+Math.floor(index/12)).padStart(4,'0')+'-'+String(index%12+1).padStart(2,'0');};
 const valid=(s:string)=>/^[0-9]{4}-(0[1-9]|1[0-2])$/.test(s)&&s.slice(0,4)!=='0000';
 if(typeof p.historyWindowStart==='string'||typeof p.historyWindowEndExclusive==='string'){
  if(typeof p.historyWindowStart!=='string'||typeof p.historyWindowEndExclusive!=='string')return [];
  const first=p.historyWindowStart.slice(0,7),end=p.historyWindowEndExclusive.slice(0,7);
  if(!valid(first)||!valid(end)||add(first,12)!==end||p.historyWindowStart.slice(8,10)!=='01'||p.historyWindowEndExclusive.slice(8,10)!=='01')return [];
  return Array.from({length:12},(_,i)=>add(first,i));
 }
 if(!Number.isInteger(p.year)||Number(p.year)<1||Number(p.year)>9999)return [];
 return Array.from({length:12},(_,i)=>String(p.year).padStart(4,'0')+'-'+String(i+1).padStart(2,'0'));
}
/** Restore identity only, not tariff selection. Multiple/unknown paths require explicit location re-selection. */
export function savedLoadTouLocation(country:string,selection:unknown,records:ReadonlyArray<{release:Record<string,any>;data:Record<string,any>}>):LoadTouLocation|null {
 const geo=scheduleObject(selection),context=scheduleObject(geo.selectionContext),data=scheduleObject(geo.data);
 if(context.countryCode!=null&&context.countryCode!==country)return null;
 const id=context.selectedRegionObjectId??data.regionObjectId;if(typeof id!=='string')return null;
 const rows=records.filter(r=>r.release.categoryCode==='ADMIN_REGION'&&r.release.objectId===id
  &&(typeof context.month!=='string'||(r.release.businessMonth==null||r.release.businessMonth<=context.month)&&(r.release.businessEndMonth==null||context.month<r.release.businessEndMonth)&&(r.release.stoppedFromMonth==null||context.month<r.release.stoppedFromMonth)));
 if(rows.length!==1)return null;
 let row=rows[0];const location:LoadTouLocation={provinceObjectId:'',cityObjectId:null,countyObjectId:null},seen=new Set<string>();
 while(row&&!seen.has(String(row.release.releaseId))){
  seen.add(String(row.release.releaseId));
  if(row.data.level==='COUNTRY')return (row.data.regionCode===country||row.data.countryCode===country)&&location.provinceObjectId?location:null;
  if(row.data.level==='PROVINCE')location.provinceObjectId=String(row.release.objectId);
  else if(row.data.level==='CITY')location.cityObjectId=String(row.release.objectId);
  else if(['COUNTY','DISTRICT'].includes(row.data.level))location.countyObjectId=String(row.release.objectId);
  else return null;
  const parents=records.filter(r=>r.release.releaseId===row!.data.parentRegionReleaseId);if(parents.length!==1)return null;row=parents[0];
 }
 return null;
}

/** Project-captured source -> exact window input. No catalog reads or holiday inference. */
function calendarWindow(p:Record<string,unknown>):{start:string;end:string;years:number[]}|null {
 const months=loadTouMonths(p);if(months.length!==12)return null;
 const first=months[0]!,last=months[11]!,lastYear=Number(last.slice(0,4)),lastMonth=Number(last.slice(5));
 return {start:first+'-01',end:String(lastMonth===12?lastYear+1:lastYear).padStart(4,'0')+'-'+String(lastMonth===12?1:lastMonth+1).padStart(2,'0')+'-01',years:[...new Set(months.map(month=>Number(month.slice(0,4))))]};
}
export function projectCalendarForWindow(source:unknown,country:string,p:Record<string,unknown>):Record<string,unknown>|null {
 let value:ProductionCalendar;
 try{value=parseProductionCalendar(copy(source));}catch{return null;}
 const window=calendarWindow(p);if(value.countryCode!==country||!window)return null;
 const {start,end,years}=window;
 const rows=years.map(year=>value.years.find(row=>row.year===year));
 if(rows.some(row=>!row||row.coverageStatus!=='COMPLETE'))return null;
 const included=(date:string)=>date>=start&&date<end;
 const covered=rows as ProductionCalendar['years'];
 const holidays=covered.flatMap(row=>row.holidays.filter(included)).sort(),adjustedWorkdays=covered.flatMap(row=>row.adjustedWorkdays.filter(included)).sort();
 const holidayGroups=covered.flatMap(row=>row.holidayGroups).map(group=>({...copy(group),applicableDates:group.dates.filter(included)})).filter(group=>group.applicableDates.length);
 const holidayGroupsByDate:Record<string,string[]>={};
 for(const group of holidayGroups)for(const date of group.applicableDates)(holidayGroupsByDate[date]??=[]).push(group.id);
 return {schemaVersion:'1.2',countryCode:country,calendarVersion:value.calendarVersion,coverageStatus:'COMPLETE',
  historyWindowStart:start,historyWindowEndExclusive:end,calendarPolicy:'DELETE_FEB29_NO_REDISTRIBUTION',coveredYears:years,
  sourceEvidence:covered.map(({year,sourceKind,documentNumber,publishedDate,sourceUrl,evidenceUrl})=>({year,...(sourceKind?{sourceKind}:{}),documentNumber,publishedDate,sourceUrl,evidenceUrl})),
  holidays,adjustedWorkdays,holidayGroups,holidayGroupsByDate};
}

export type LoadPhase='idle'|'loading'|'unsaved'|'saving'|'saved'|'generating'|'success'|'failed';

export class MeterLoadWorkflow {
 projectId:string|null=null;
 meterId:string|null=null;
 meters:MeterLoadState[]=[];
 initialization:SavedLoadInitialization|null=null;
 defaults:SavedLoadDefaults|null=null;
 saved:MeterLoadState|null=null;
 content:MeterLoadContent|null=null;
 result:MeterLoadResult|null=null;
 phase:LoadPhase='idle';
 message='';
 failureKind:'read'|'save'|'generate'|null=null;
 private epoch=0;
 private edits=0;
 private touEpoch=0;
 private calendarEpoch=0;
 private touContext:LoadTouContext={countryCode:'',location:null,selection:null};
 touBusy=false;
 touMessage='';
 calendarMessage='';
 calendarBusy=false;
 get calendarIssue():string {
  const p=this.content?.parameters,calendar=scheduleObject(p?.calendar);
  if(!Array.isArray(calendar.holidays))return '节假日日历';
  if(calendar.schemaVersion==='1.2'){
   const expected=calendarWindow(p??{});
   if(!expected||calendar.countryCode!==this.touContext.countryCode||calendar.historyWindowStart!==expected.start||calendar.historyWindowEndExclusive!==expected.end)return '当前模拟范围的节假日日历';
  }
  return '';
 }
 applyProjectCalendar(replace=false):boolean {
  if(!this.content||this.busy)return false;
  if(Object.hasOwn(this.content.parameters,'calendar')&&!replace){this.calendarMessage='现有节假日日历保持原值。';return false;}
  const calendar=projectCalendarForWindow(this.defaults?.defaultParameters.productionCalendar,this.touContext.countryCode,this.content.parameters);
  if(!calendar){this.calendarMessage='当前项目的节假日日历未覆盖所选国家或模拟范围，请补充相应资料。';return false;}
  this.editParameter('calendar',calendar);this.calendarMessage='节假日日历已应用，请核对后保存参数。';return true;
 }
 // Explicit user action reads current publication; project-captured defaults remain immutable here.
 async acquireCalendar():Promise<void> {
  if(!this.content||!this.projectId||!this.meterId||this.busy||this.calendarBusy)return;
  const country=this.touContext.countryCode,parameters=copy(this.content.parameters);
  if(!/^[A-Z]{2}$/.test(country)||!calendarWindow(parameters)){this.calendarMessage='请先明确项目国家和完整的十二个月模拟范围。';return;}
  if(!this.port.currentPolicy&&!this.port.calendarPreset){this.calendarMessage='获取未完成，请在已连接的桌面端重试，原参数未改变。';return;}
  const ticket=++this.calendarEpoch,epoch=this.epoch,edits=this.edits;
  const current=()=>ticket===this.calendarEpoch&&epoch===this.epoch&&edits===this.edits;
  this.calendarBusy=true;this.calendarMessage='正在获取节假日日历…';
  try {
   let source:ProductionCalendar|undefined;
   if(this.port.currentPolicy){const policy=parseLoadPolicy(await this.port.currentPolicy(country),country);if(!current())return;if(policy.status==='PUBLISHED')source=policy.defaultParameters?.productionCalendar;}
   if(this.port.calendarPreset){
    const rows=[...(source?.countryCode===country?source.years:[])];
    for(const year of calendarWindow(parameters)!.years)if(!rows.some(row=>row.year===year)){
     const preset=await this.port.calendarPreset(country,year);if(!current())return;
     if(preset){const parsed=parseProductionCalendar(preset);if(parsed.countryCode!==country||parsed.years.length!==1||parsed.years[0]!.year!==year)throw Error('LOAD_CALENDAR_INVALID');rows.push(parsed.years[0]!);}
    }
    if(rows.length)source={countryCode:country,calendarVersion:'USER_PRODUCTION_CALENDAR_V1',years:rows};
   }
   const calendar=projectCalendarForWindow(source,country,parameters);
   if(!calendar){this.calendarMessage='所选国家或模拟范围的节假日日历尚不可用，原参数未改变。';return;}
   this.editParameter('calendar',calendar);this.calendarMessage='节假日日历已应用，请核对后保存参数。';
  }catch{if(current())this.calendarMessage='获取未完成，原参数未改变，请检查连接后重试。';}
  finally{if(ticket===this.calendarEpoch)this.calendarBusy=false;}
 }
 private cancelCalendar():void {this.calendarEpoch++;this.calendarBusy=false;this.calendarMessage='';}
 cancelTou():void {this.touEpoch++;this.touBusy=false;}
 setTouContext(context:LoadTouContext):void {
  if(JSON.stringify(context)!==JSON.stringify(this.touContext)){this.cancelTou();this.cancelCalendar();this.touMessage='';this.touContext=copy(context);}
 }
 async acquireTou():Promise<void> {
  if(!this.content||!this.projectId||!this.meterId||this.busy||this.touBusy)return;
  const months=loadTouMonths(this.content.parameters),context=copy(this.touContext);
  if(!context.location||!['CN','VN'].includes(context.countryCode)){this.touMessage='请先保存项目的国家和具体地区，再获取分时时段。';return;}
  if(months.length!==12){this.touMessage='请明确完整的十二个月模拟范围。';return;}
  if(!this.port.fetchTou){this.touMessage='获取未完成，请在已连接的桌面端重试。';return;}
  const ticket=++this.touEpoch,epoch=this.epoch,edits=this.edits;
  const current=()=>ticket===this.touEpoch&&epoch===this.epoch&&edits===this.edits;
  this.touBusy=true;this.touMessage='正在获取模拟期间分时时段…';
  try {
   const selected=scheduleObject(context.selection),source=selected.source==='PERSONAL'?'PERSONAL':'PLATFORM';
   let personal:Record<string,unknown>|null=null;
   if(source==='PERSONAL'){
    if(!this.port.personalTou||typeof selected.copyId!=='string')throw new Error('PERSONAL_RESELECT');
    personal=scheduleObject(await this.port.personalTou(selected.copyId));if(!current())return;
    if(personal.copyId!==selected.copyId||personal.revision!==selected.copyRevision||personal.priceAreaObjectId!==selected.priceAreaObjectId||!Array.isArray(personal.records))throw new Error('PERSONAL_RESELECT');
   }
   const fetched=await this.port.fetchTou({countryCode:context.countryCode,location:context.location,source,months});if(!current())return;
   if(fetched.countryCode!==context.countryCode||fetched.source!==source||!Array.isArray(fetched.months))throw new Error('CONTEXT');
   const snapshot=copy(fetched);
   if(personal){
    snapshot.months=snapshot.months.map(item=>{
     const matches=(personal!.records as unknown[]).map(scheduleObject).filter(r=>r.catalogType==='tou-plans'&&r.month===item.businessMonth);
     const record=matches.length===1?matches[0]:null;
     const eligible=item.location.status==='RESOLVED'&&item.location.priceAreaObjectId===selected.priceAreaObjectId&&record&&scheduleObject(record.data).priceAreaObjectId===selected.priceAreaObjectId;
     return {businessMonth:item.businessMonth,location:item.location,personal:eligible?{copyId:String(selected.copyId),copyRevision:Number(selected.copyRevision),record}:null};
    });
   }
   this.editParameter('tou',{monthlyInput:snapshot});
   this.touMessage='本次分时时段已读取，请核对后保存参数。';
  }catch(error){if(current())this.touMessage=String(error).includes('PERSONAL_RESELECT')?'个人电价库选择已变化，请在项目资料中重新选择后再获取。':'获取未完成，原参数未改变，请检查连接后重试。';}
  finally{if(ticket===this.touEpoch)this.touBusy=false;}
 }
 constructor(private readonly port:MeterLoadPort,private readonly newId:()=>string=()=>crypto.randomUUID()) {}
 get busy():boolean {return ['loading','saving','generating'].includes(this.phase);}
 get dirty():boolean {return !!this.content&&(!this.saved||JSON.stringify(this.content)!==JSON.stringify(this.saved.content));}
 get ratios():ShiftRatios {
  const inherited=this.saved?.inheritedRatios??this.initialization?.baseRatios??this.content?.legacyBaseRatios??{morning:'1',afternoon:'',evening:'',night:''};
  return {morning:inherited.morning,afternoon:this.content?.ratioOverrides.afternoon??inherited.afternoon,evening:this.content?.ratioOverrides.evening??inherited.evening,night:this.content?.ratioOverrides.night??inherited.night};
 }
 get curveStatus():'NONE'|'CURRENT'|'STALE' {
  if(!this.result?.lastSuccess)return 'NONE';
  return this.dirty||this.result.status!=='CURRENT'||this.result.lastSuccess.sourceRevision!==this.saved?.revision?'STALE':'CURRENT';
 }
 dispose():void {this.epoch++;this.cancelTou();this.cancelCalendar();}
 async openProject(projectId:string|null):Promise<void> {
  const epoch=++this.epoch;
  this.cancelCalendar();
  this.cancelTou();this.touMessage='';
  this.projectId=projectId;this.meterId=null;this.meters=[];this.saved=null;this.content=null;this.result=null;this.initialization=null;this.defaults=null;this.message='';this.failureKind=null;this.phase=projectId?'loading':'idle';
  if(!projectId)return;
  try {
   const [initialization,defaults,meters]=await Promise.all([this.port.initialization(projectId),this.port.defaults(projectId),this.port.list(projectId)]);
   if(epoch!==this.epoch)return;
   if(initialization&&initialization.projectId!==projectId||defaults&&defaults.projectId!==projectId||meters.some(m=>m.projectId!==projectId))throw new Error('selection');
   this.initialization=initialization;this.defaults=defaults;this.meters=meters;
   this.phase='idle';
   if(meters[0])await this.openMeter(meters[0].meterId);
  } catch {if(epoch===this.epoch){this.phase='failed';this.failureKind='read';this.message='负荷资料读取失败，请重新选择项目。';}}
 }
 async openMeter(meterId:string):Promise<void> {
  if(!this.projectId)return;
  const projectId=this.projectId,epoch=++this.epoch;
  this.cancelCalendar();
  this.cancelTou();this.touMessage='';
  this.meterId=meterId;this.saved=null;this.content=null;this.result=null;this.phase='loading';this.message='';this.failureKind=null;
  try {
   const [saved,result]=await Promise.all([this.port.read(projectId,meterId),this.port.result(projectId,meterId)]);
   if(epoch!==this.epoch)return;
   if(!saved||saved.projectId!==projectId||saved.meterId!==meterId||result.projectId!==projectId||result.meterId!==meterId)throw new Error('selection');
   this.saved=copy(saved);this.content=copy(saved.content);this.result=result;this.phase=result.status==='CURRENT'?'success':'saved';
  } catch {if(epoch===this.epoch){this.phase='failed';this.failureKind='read';this.message='计量点读取失败，请重新选择。';}}
 }
 newMeter():void {
  if(!this.projectId||this.busy)return;
  this.epoch++;this.edits++;
  this.cancelCalendar();
  this.cancelTou();this.touMessage='';
  this.meterId=this.newId();this.saved=null;this.result=null;
  this.content={parameters:{meterName:'',productionSchedule:copy(this.defaults?.defaultParameters.productionSchedule??{})},ratioOverrides:{afternoon:null,evening:null,night:null},legacyBaseRatios:null};
  if(this.initialization?.monthlyWeightProfile&&(this.initialization.monthlyMultipliers||this.initialization.percentageCapture)){
   this.content.parameters.monthlyRatiosPercent=copy(this.initialization.monthlyWeightProfile.effectiveRatiosPercent);
   this.content.parameters.monthlyWeightSource=copy(this.initialization.percentageCapture?{profile:this.initialization.monthlyWeightProfile,percentageCapture:{method:this.initialization.percentageCapture.method,monthly:this.initialization.percentageCapture.monthly}}:{profile:this.initialization.monthlyWeightProfile,fixedMultipliers:this.initialization.monthlyMultipliers});
  }
  this.phase='unsaved';this.message='';this.failureKind=null;
 }
 editParameter(key:string,value:unknown):void {
  if(!this.content)return;this.cancelTou();this.cancelCalendar();this.touMessage='';this.content.parameters[key]=copy(value);
  if(key==='monthlyRatiosPercent')delete this.content.parameters.monthlyWeightSource;
  this.edits++;this.phase='unsaved';this.message='';this.failureKind=null;
 }
 editSchedule(key:string,value:unknown):void {
  if(!this.content)return;
  this.editParameter('productionSchedule',{...scheduleObject(this.content.parameters.productionSchedule),[key]:value});
 }
 editRatio(key:Exclude<ShiftId,'morning'>,value:string):void {
  if(!this.content)return;
  this.cancelCalendar();
  this.cancelTou();this.touMessage='';
  this.content.ratioOverrides[key]=value;this.edits++;this.phase='unsaved';this.message='';this.failureKind=null;
 }
 async saveOnly():Promise<boolean> {
  if(!this.projectId||!this.meterId||!this.content||this.busy)return false;
  this.cancelCalendar();
  this.cancelTou();
  const epoch=this.epoch,edits=this.edits,projectId=this.projectId,meterId=this.meterId;
  const content=copy(this.content);
  if(!this.initialization&&!this.saved){
   const ratios=this.ratios;
   if(Object.values(ratios).some(v=>!decimal.test(v))){this.phase='failed';this.failureKind='save';this.message='请填写下午、晚间和夜间的负荷比例。';return false;}
   content.legacyBaseRatios=copy(ratios);
  }
  this.phase='saving';this.message='';this.failureKind=null;
  try {
   const saved=await this.port.save(projectId,meterId,this.saved?.revision??null,content);
   if(epoch!==this.epoch)return false;
   if(saved.projectId!==projectId||saved.meterId!==meterId)throw new Error('selection');
   this.saved=copy(saved);
   if(edits===this.edits)this.content=copy(saved.content);
   this.meters=[...this.meters.filter(m=>m.meterId!==meterId),copy(saved)];
   this.phase=this.dirty?'unsaved':'saved';this.message='负荷参数已保存。';
   return !this.dirty;
  } catch {if(epoch===this.epoch){this.phase='failed';this.failureKind='save';this.message='保存失败，修改已保留。请检查后重试。';}return false;}
 }
 async saveAndGenerate(sourceIssue=''):Promise<void> {
  const epoch=this.epoch;
  if(await this.saveOnly()&&epoch===this.epoch)await this.retryGeneration(sourceIssue);
 }
 /** Existing project consumer supplies explicitly acquired calendar/TOU windows.
  * Energy and once-only captured ratios never come from this action request.
  * Does not add a tool-page action or define project-total energy semantics.
  */
 async generateRolling(generation:MeterGenerationRequest):Promise<void>{
  if(!this.saved||this.dirty||this.busy)return;
  const epoch=this.epoch,edits=this.edits,{projectId,meterId}=this.saved;
  this.phase='generating';this.message='';this.failureKind=null;
  const current=()=>epoch===this.epoch&&edits===this.edits;
  try{
   const latest=await this.port.read(projectId,meterId);if(!current())return;
   if(!latest||latest.projectId!==projectId||latest.meterId!==meterId)throw Error('LOAD_METER_NOT_FOUND');
   const result=await this.port.generate(projectId,meterId,latest.revision,copy(generation));if(!current())return;
   if(result.projectId!==projectId||result.meterId!==meterId||result.currentRevision!==latest.revision||!result.lastSuccess)throw Error('LOAD_RESPONSE_IDENTITY_INVALID');
   this.saved=copy(latest);this.content=copy(latest.content);this.result=copy(result);
   this.phase='success';this.message=generation.action==='COMPLETE'?'缺失月份已补全，已有月份保持不变。':'最近十二个月负荷已重新模拟。';
  }catch(error){if(!current())return;this.phase='failed';this.failureKind='generate';this.message=String(error).includes('REVISION')?'参数或曲线已变化，请重新读取后再操作。':'本次模拟未完成，已保存的参数与曲线保持不变。';}
 }
 async retryGeneration(sourceIssue=''):Promise<void> {
  if(!this.saved||this.dirty||this.busy||this.failureKind==='save'||this.failureKind==='read')return;
  if(sourceIssue){this.phase='failed';this.failureKind='generate';this.message=sourceIssue+'参数已保存，可以补充后继续。';return;}
  const epoch=this.epoch,{projectId,meterId,revision}=this.saved;
  this.phase='generating';this.message='';this.failureKind=null;
  try {
   const result=await this.port.generate(projectId,meterId,revision);
   if(epoch!==this.epoch)return;
   if(result.projectId!==projectId||result.meterId!==meterId||result.status!=='CURRENT'||result.lastSuccess?.sourceRevision!==revision)throw new Error('selection');
   this.result=result;this.phase=this.dirty?'unsaved':'success';this.message=this.dirty?'上次保存参数的负荷已生成，当前修改尚未保存。':'全年负荷已生成。';
  } catch(error) {
   if(epoch!==this.epoch)return;
   this.phase='failed';this.failureKind='generate';
   const code=String(error);
   this.message=code.includes('REVISION')?'参数已变化，请重新读取计量点后再生成。':code.includes('TOU')?'生成失败，请补充分时时段；已保存的参数和上次曲线仍保留。':code.includes('CALENDAR')?'生成失败，请补充节假日日历；已保存的参数和上次曲线仍保留。':'生成失败，已保存的参数和上次曲线仍保留，可以重试生成。';
  }
 }
}
