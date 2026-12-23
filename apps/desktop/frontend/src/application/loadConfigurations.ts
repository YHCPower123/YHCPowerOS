import {parseLoadPolicy,parseProductionCalendar,type ProductionCalendar,type CurrentLoadPolicy} from './loadPolicy';
const copy=<T>(value:T):T=>JSON.parse(JSON.stringify(value)) as T;
export function rollingLoadWindow(now=new Date()){
 const year=now.getFullYear(),month=now.getMonth()+1;
 const period=(y:number,m:number)=>`${String(y).padStart(4,'0')}-${String(m).padStart(2,'0')}`;
 const periods=Array.from({length:12},(_,i)=>{const offset=month-1+i;return period(year-1+Math.floor(offset/12),offset%12+1);});
 return {historyWindowStart:period(year-1,month)+'-01',historyWindowEndExclusive:period(year,month)+'-01',periods};
}
export interface LoadPreviewInput {year:number;inputMode:'ANNUAL_ENERGY'|'MONTHLY_ENERGY';energy:string;billingMonth:string|null;historyWindowStart?:string;historyWindowEndExclusive?:string;observedLoadKw?:(string|null)[];enteredEnergy?:{monthlyTargets:Record<string,string>;bandTargets:Record<string,Record<string,string>>;classification?:import('./pvGenerationClassification').PvBandClassification}}
export interface LoadConfiguration {id:string;name:string;countryCode:string;revision:number;current:CurrentLoadPolicy;sourcePolicyId?:string}
export interface PlatformConfiguration {policyId:string;name:string;systemDefault:boolean;current:CurrentLoadPolicy}
export interface LoadConfigurationCatalog {countryCode:string;systemDefaultId:string|null;items:PlatformConfiguration[]}
export interface PreviewResult {algorithmVersion:string;hours:[string,string,string,string,string,Record<string,string>][];monthlyTargets:{period:string;energyKwh:string}[]}
export interface ScheduleStatistics {algorithmVersion:'5.0.0';methodVersion:'SCHEDULE_DAY_STATISTICS_V1';historyWindowStart:string;historyWindowEndExclusive:string;loadSha256:string;months:{month:string;productionDays:number|null;restDays:number|null;weightedRestDays:string|null;effectiveDays:string|null}[];annualEffectiveDays:string|null;billSha256?:string;billReview?:{month:string;coefficient:string|null;matches:boolean|null}[]}
export interface ScheduleStatisticsRequest {projectId?:string;billTotals?:Record<string,string|null>;countryCode:string;current:CurrentLoadPolicy|null;historyWindowStart:string;historyWindowEndExclusive:string;statistics:{timestamps:readonly string[];loadKw:readonly(string|null)[]}}
export interface LoadConfigurationPort {
 statistics?(request:ScheduleStatisticsRequest):Promise<ScheduleStatistics>;
 calendar(country:string,year:number):Promise<ProductionCalendar|null>;
 platform(country:string):Promise<LoadConfigurationCatalog>;
 personal(country:string):Promise<LoadConfiguration[]>;
 default(country:string):Promise<{name:string;current:CurrentLoadPolicy}>;
 save(country:string,id:string|null,expectedRevision:number|null,name:string,current:CurrentLoadPolicy):Promise<LoadConfiguration>;
 delete(country:string,id:string,expectedRevision:number):Promise<void>;
 setDefault(country:string,name:string,current:CurrentLoadPolicy):Promise<void>;
 preview(request:LoadPreviewInput&{countryCode:string;current:CurrentLoadPolicy}):Promise<PreviewResult>;
}
export class LoadConfigurations {
 country='';platform:PlatformConfiguration[]=[];personal:LoadConfiguration[]=[];selectedId='';source:'PLATFORM'|'PERSONAL'='PLATFORM';
 current:CurrentLoadPolicy|null=null;name='';editing=false;busy=false;defaultName='';defaultPolicyId='';error='';message='';result:PreviewResult|null=null;
 private epoch=0;
 private platformKey=0;
 private previewOwner:symbol|null=null;
 private calendarOwner:symbol|null=null;
 constructor(private readonly port:LoadConfigurationPort){}
 private invalidate(){this.epoch++;this.result=null;}
 private async readPlatform(country:string):Promise<void>{
  const key=++this.platformKey;
  try{
   const catalog=await this.port.platform(country);
   if(key!==this.platformKey||country!==this.country)return;
   if(catalog.countryCode!==country)throw Error('LOAD_POLICY_RESPONSE_INVALID');
   const rows=catalog.items.map(row=>({...row,current:parseLoadPolicy(row.current,country)}));
   this.platform=rows;
  }catch(error){if(key===this.platformKey&&country===this.country)throw error;}
 }
 async reloadPlatform():Promise<void>{
  const country=this.country;
  try{await this.readPlatform(country);}
  catch{if(country===this.country)this.error='平台配置暂时无法读取；已保存的个人配置仍可使用。';}
 }
 async open(country:string,year=2026):Promise<void>{
  this.calendarOwner=null;
  this.previewOwner=null;
  this.platformKey++;
  this.invalidate();const ticket=this.epoch;this.country=country;this.busy=true;this.error='';this.message='';this.current=null;this.selectedId='';this.editing=false;this.platform=[];this.personal=[];this.defaultName='';this.defaultPolicyId='';
  try{
   const personal=await this.port.personal(country);if(ticket!==this.epoch)return;this.personal=copy(personal);
   let platformError=false;
   try{await this.readPlatform(country);if(ticket!==this.epoch)return;
   }catch{platformError=true;}
   const selectedDefault=await this.port.default(country);if(ticket!==this.epoch)return;
   const exact=parseLoadPolicy(selectedDefault.current,country);this.defaultName=selectedDefault.name;this.defaultPolicyId=exact.policySnapshot?.policyId??'';
   const local=this.personal.find(row=>row.current.policySnapshot?.policyId===this.defaultPolicyId),platform=this.platform.find(row=>row.policyId===this.defaultPolicyId);
   if(local){this.source='PERSONAL';this.selectedId=local.id;}
   else if(platform){this.source='PLATFORM';this.selectedId=platform.policyId;}
   if(exact.status==='PUBLISHED'){this.current=copy(exact);this.name=selectedDefault.name;}
   await this.ensureCalendar(year);if(ticket!==this.epoch)return;
   this.busy=false;
   if(platformError)this.error='平台配置暂时无法读取；已保存的个人配置仍可使用。';
  }catch{if(ticket===this.epoch)this.error='配置读取未完成，请检查连接后重试。';}
  finally{if(ticket===this.epoch)this.busy=false;}
 }
 select(source:'PLATFORM'|'PERSONAL',id:string):void{
  this.invalidate();this.source=source;this.selectedId=id;this.editing=false;this.message='';this.error='';
  const row=source==='PLATFORM'?this.platform.find(row=>row.policyId===id):this.personal.find(row=>row.id===id);
  this.current=row?copy(row.current):null;this.name=row?.name??'';
 }
 async ensureCalendar(year:number):Promise<void>{
  this.error='';
  if(!this.current?.defaultParameters||this.current.defaultParameters.productionCalendar?.years.some(row=>row.year===year))return;
  const ticket=this.epoch,owner=Symbol();this.calendarOwner=owner;this.busy=true;
  try{
   const raw=await this.port.calendar(this.country,year);if(ticket!==this.epoch)return;
   if(!raw)return;
   const preset=parseProductionCalendar(raw);if(preset.countryCode!==this.country||preset.years.length!==1||preset.years[0]?.year!==year)throw Error('LOAD_CALENDAR_INVALID');
   const saved=this.current.defaultParameters.productionCalendar;
   this.current.defaultParameters.productionCalendar=saved?{countryCode:this.country,calendarVersion:'USER_PRODUCTION_CALENDAR_V1',years:[...copy(saved.years),copy(preset.years[0]!)]}:copy(preset);
  }catch{if(ticket===this.epoch)this.error='该年份的节假日安排暂时无法读取，请刷新重试。';}
  finally{if(this.calendarOwner===owner){this.calendarOwner=null;this.busy=false;}}
 }
 copyPersonal():void{if(!this.current||this.busy)return;this.invalidate();this.current=copy(this.current);this.prepareMetadata();this.name+=' 副本';this.source='PERSONAL';this.selectedId='';this.editing=true;this.message='';}
 edit():void{if(this.source==='PERSONAL'&&this.current&&!this.busy){this.invalidate();this.prepareMetadata();this.editing=true;}}
 private prepareMetadata():void{
  const parameters=this.current?.defaultParameters;if(!parameters)return;
  // Explicit copy/edit only; reading a catalog or reopening a project never backfills it.
  parameters.configurationInfo??={description:'',shiftCategory:'其他排班'};
  if(parameters.monthlyProfile)parameters.monthlyProfile.newProjectRandomAmplitudePercent??=Array(12).fill('10');
  const bases={morning:'100',afternoon:'100',evening:'80',night:'70'};
  for(const shift of parameters.productionSettings?.shifts??[]){
   if(shift.baseLoadRatioPercent===undefined&&shift.newProjectRandomAmplitudePercent===undefined){
    shift.baseLoadRatioPercent=bases[shift.id];shift.newProjectRandomAmplitudePercent=shift.id==='morning'?'0':'10';
   }
  }
 }
 changed():void{this.invalidate();this.message='';}
 async save():Promise<void>{
  if(!this.current||!this.editing||this.busy)return;this.busy=true;this.error='';
  try{
   const current=parseLoadPolicy(copy(this.current),this.country),row=this.personal.find(row=>row.id===this.selectedId);
   const saved=await this.port.save(this.country,row?.id??null,row?.revision??null,this.name.trim(),current);
   this.personal=[...this.personal.filter(item=>item.id!==saved.id),copy(saved)];this.select('PERSONAL',saved.id);this.message='配置已保存。';
   if(saved.current.policySnapshot?.policyId===this.defaultPolicyId)this.defaultName=saved.name;
  }catch{this.error='配置尚未保存，请检查参数或重新读取后重试。';}finally{this.busy=false;}
 }
 async setDefault():Promise<void>{
  if(!this.current||this.editing||this.busy)return;this.busy=true;this.error='';
  try{await this.port.setDefault(this.country,this.name,copy(this.current));this.defaultName=this.name;this.defaultPolicyId=this.current.policySnapshot!.policyId;this.message='已设为默认，之后的新项目将使用此配置。';}
  catch{this.error='默认配置尚未保存，请重试。';}finally{this.busy=false;}
 }
 async delete():Promise<void>{
  const row=this.personal.find(item=>item.id===this.selectedId);if(!row||this.busy)return;this.busy=true;this.error='';
  try{await this.port.delete(this.country,row.id,row.revision);this.personal=this.personal.filter(item=>item.id!==row.id);if(row.current.policySnapshot?.policyId===this.defaultPolicyId){this.defaultName='';this.defaultPolicyId='';}this.select('PERSONAL','');this.message='个人配置已删除。';}
  catch{this.error='删除未完成，请重新读取后重试。';}finally{this.busy=false;}
 }
 async generate(input:LoadPreviewInput):Promise<void>{
  if(!this.current||this.busy)return;const preparation=this.epoch;
  const years=input.historyWindowStart&&input.historyWindowEndExclusive?[Number(input.historyWindowStart.slice(0,4)),Number(input.historyWindowEndExclusive.slice(0,4))-(input.historyWindowEndExclusive.slice(5)==='01-01'?1:0)]:[input.year];
  for(const year of [...new Set(years)]){await this.ensureCalendar(year);if(preparation!==this.epoch||!this.current||this.busy||this.error)return;}
  this.invalidate();const ticket=this.epoch;this.busy=true;this.error='';
  const owner=Symbol();this.previewOwner=owner;
  try{const result=await this.port.preview({countryCode:this.country,current:copy(this.current),...input});if(ticket!==this.epoch)return;this.result=copy(result);}
  catch(reason){if(ticket===this.epoch){
   const code=typeof reason==='string'?reason:reason instanceof Error?reason.message:'';
   this.error=code==='LOAD_CONFIGURATION_PERCENTAGES_REQUIRED'
    ?'请先另存或编辑配置，设置各班次的基础负荷比例后再生成预览。'
    :code==='LOAD_CALENDAR_REQUIRED'
    ?'此配置尚未包含节假日日历，请刷新重试。'
    :code==='LOAD_CALENDAR_YEAR_REQUIRED'
    ?'此配置未包含所选年份的节假日日历，请刷新重试。'
    :'预览生成失败，请重试；若仍失败，请联系支持。';
  }}
  finally{if(this.previewOwner===owner){this.previewOwner=null;this.busy=false;}}
 }
 close():void{this.invalidate();this.platformKey++;this.previewOwner=null;this.calendarOwner=null;this.busy=false;}
}
