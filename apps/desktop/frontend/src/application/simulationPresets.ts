/** Read-only projection of the classified Native boundary. No publication,
 * product mutation, missing-value fallback or independent business algorithm. */
export type PresetCategory='CABLE_LOSS_PROFILE'|'PV_FORMAL_DEFAULTS'|'COUPLED_SIMULATION_PROFILE';
export type ProjectType='RESIDENTIAL'|'COMMERCIAL_INDUSTRIAL'|'UTILITY_SCALE';
export type FormalOperation='CABLE_LOSS_REFERENCE_V1'|'PV_FORMAL_FIRST_YEAR_V1'|'STORAGE_FORMAL_FIRST_YEAR_V1'|'WIND_FORMAL_FIRST_YEAR_V1'|'CHARGING_FORMAL_FIRST_YEAR_V1'|'DIESEL_FORMAL_FIRST_YEAR_V1'|'COUPLED_FORMAL_FIRST_YEAR_V1'|'MODEL_FINANCIAL_STATEMENTS_V1';
export interface PresetScope{countryCode:string;category:PresetCategory;projectType:ProjectType}
export interface CableParameters{
 currentKind:'DC'|'AC';phase:'DC'|'SINGLE_PHASE'|'THREE_PHASE_BALANCED';connectionClass:'LOW_VOLTAGE'|'KV_10'|'KV_35_110'|null;
 operatingVoltageV:string;referenceInputKw:string;referenceCurrentMode:'DIRECT'|'POWER_DERIVED';referenceCurrentA:string|null;powerFactor:string|null;
 material:string;sectionMm2:string;resistanceOhmPerKm:string;resistanceBasis:string;parallelCount:number;oneWayLengthM:string;
 productReferences:{productId:string;configurationVersion:string;parameters:Record<string,string|number|null>}[];
}
export interface PvParameters{
 baselineEfficiencyRatio:string;baselineDcProfileReleaseId:string|null;baselineAcProfileReleaseId:string|null;baselineDcLossRatio:string|null;baselineAcLossRatio:string|null;
 includedCableSegments:('DC'|'AC')[];installationType:string;tiltStrategy:'EXPLICIT'|'RESOURCE_REFERENCE';tiltDeg:string|null;azimuthDeg:string;
 groundAlbedoRatio:string;referenceIrradianceKwPerM2:string;dcAcRatio:string|null;firstYearLidRatio:string|null;baselineIncludesFirstYearLid:true;inverterClippingRule:'PRODUCT_LIMIT';
 annualDegradationRatio?:string;confidenceRatio?:string;operatingYears?:number;
}
export interface PresetRelease{
 objectId:string;releaseId:string;version:number;countryCode:string;category:PresetCategory;presetKey:string;status:'PUBLISHED'|'INACTIVE';contentSha256:string;updatedBy:string;publishedBy?:string;
 configuration:{category:PresetCategory;countryCode:string;presetKey:string;name:string;projectTypes:ProjectType[];contractVersion:'1.0.0'|'1.1.0'|'1.2.0';methodVersion:FormalOperation;
 sourceRefs:{sourceId:string;sourceTypeCode:string;locator:string;version:string|null;sha256:string|null}[];parameters:Record<string,unknown>};
}
export interface PresetSnapshot extends PresetScope{revision:number;status:'PUBLISHED'|'MISSING'|'STOPPED';items:PresetRelease[]}
export interface CoupledParameters{
 operatingYears:number;discountRate:string;sourceAllocation:'WIND_FIRST'|'PV_FIRST'|'BALANCED';financeMethodVersion:'MODEL_FINANCIAL_STATEMENTS_V1';
 cashTurnoverDays:string|null;receivableTurnoverDays:string|null;inventoryTurnoverDays:string|null;payableTurnoverDays:string|null;workingCapitalDaysPerYear:string|null;
}
export interface FormalSimulationPort{
 current(scope:PresetScope,refresh:boolean):Promise<PresetSnapshot>;
 history(scope:PresetScope,releaseId:string):Promise<PresetRelease>;
 calculate<T>(operation:FormalOperation,requestId:string,payload:Record<string,unknown>,financialBinding?:import('./financialCapability').FinancialBinding):Promise<T>;
 cancel(requestId:string):Promise<void>;
}
export const presetProjectTypes=[['RESIDENTIAL','户用'],['COMMERCIAL_INDUSTRIAL','工商业'],['UTILITY_SCALE','集中式']] as const;
export const isUuid=(value:unknown):value is string=>typeof value==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
const hash=(v:unknown)=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
export const copyFormal=<T>(value:T):T=>JSON.parse(JSON.stringify(value)) as T;
function object(value:unknown):value is Record<string,unknown>{return !!value&&typeof value==='object'&&!Array.isArray(value);}
function exact(value:Record<string,unknown>,names:string){const keys=names.split(' ');return Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key));}
function fail():never{throw Error('FORMAL_PRESET_RESPONSE_INVALID');}
export function validatePresetScope(scope:PresetScope){
 if(!/^[A-Z]{2}$/.test(scope.countryCode)||!['CABLE_LOSS_PROFILE','PV_FORMAL_DEFAULTS','COUPLED_SIMULATION_PROFILE'].includes(scope.category)||!presetProjectTypes.some(([type])=>type===scope.projectType))fail();
}
const cableFields='currentKind phase connectionClass operatingVoltageV referenceInputKw referenceCurrentMode referenceCurrentA powerFactor material sectionMm2 resistanceOhmPerKm resistanceBasis parallelCount oneWayLengthM productReferences';
const pvFields='baselineEfficiencyRatio baselineDcProfileReleaseId baselineAcProfileReleaseId baselineDcLossRatio baselineAcLossRatio includedCableSegments installationType tiltStrategy tiltDeg azimuthDeg groundAlbedoRatio referenceIrradianceKwPerM2 dcAcRatio firstYearLidRatio baselineIncludesFirstYearLid inverterClippingRule';
const coupledFields='operatingYears discountRate sourceAllocation financeMethodVersion cashTurnoverDays receivableTurnoverDays inventoryTurnoverDays payableTurnoverDays workingCapitalDaysPerYear';
const presetMethods={CABLE_LOSS_PROFILE:'CABLE_LOSS_REFERENCE_V1',PV_FORMAL_DEFAULTS:'PV_FORMAL_FIRST_YEAR_V1',COUPLED_SIMULATION_PROFILE:'COUPLED_FORMAL_FIRST_YEAR_V1'} as const;
export function parsePresetRelease(value:unknown,scope:PresetScope,historical=false):PresetRelease{
 validatePresetScope(scope);
 if(!object(value)||!exact(value,'objectId releaseId version countryCode category presetKey status contentSha256 updatedBy'+(Object.hasOwn(value,'publishedBy')?' publishedBy':'')+' configuration')
  ||!isUuid(value.objectId)||!isUuid(value.releaseId)||!isUuid(value.updatedBy)||value.publishedBy!==undefined&&!isUuid(value.publishedBy)
  ||!Number.isSafeInteger(value.version)||Number(value.version)<1||value.countryCode!==scope.countryCode||value.category!==scope.category
  ||!(historical?['PUBLISHED','INACTIVE']:['PUBLISHED']).includes(String(value.status))||!hash(value.contentSha256)||typeof value.presetKey!=='string'||!value.presetKey.trim())fail();
 const body=value.configuration;
 if(!object(body)||!exact(body,'category countryCode presetKey name projectTypes contractVersion methodVersion sourceRefs parameters')
  ||body.countryCode!==scope.countryCode||body.category!==scope.category||body.presetKey!==value.presetKey||typeof body.name!=='string'||!body.name.trim()
  ||!(body.contractVersion==='1.0.0'||scope.category==='PV_FORMAL_DEFAULTS'&&['1.1.0','1.2.0'].includes(String(body.contractVersion)))||body.methodVersion!==presetMethods[scope.category]
  ||!Array.isArray(body.projectTypes)||!body.projectTypes.includes(scope.projectType)||body.projectTypes.some(type=>!presetProjectTypes.some(([id])=>id===type))
  ||new Set(body.projectTypes).size!==body.projectTypes.length||!Array.isArray(body.sourceRefs)||!body.sourceRefs.length
  ||!object(body.parameters)||!exact(body.parameters,scope.category==='CABLE_LOSS_PROFILE'?cableFields:scope.category==='COUPLED_SIMULATION_PROFILE'?coupledFields:pvFields+(body.contractVersion!=='1.0.0'?' annualDegradationRatio confidenceRatio':'')+(body.contractVersion==='1.2.0'?' operatingYears':'')))fail();
 if(body.contractVersion==='1.2.0'&&(!Number.isSafeInteger(body.parameters.operatingYears)||Number(body.parameters.operatingYears)<1))fail();
 if(scope.category==='COUPLED_SIMULATION_PROFILE'){
  const p=body.parameters;
  if(!Number.isSafeInteger(p.operatingYears)||Number(p.operatingYears)<1||!['WIND_FIRST','PV_FIRST','BALANCED'].includes(String(p.sourceAllocation))
   ||p.financeMethodVersion!=='MODEL_FINANCIAL_STATEMENTS_V1')fail();
  for(const key of ['discountRate','cashTurnoverDays','receivableTurnoverDays','inventoryTurnoverDays','payableTurnoverDays','workingCapitalDaysPerYear']){
   const item=p[key];if(item===null&&key!=='discountRate')continue;
   if(typeof item!=='string'||!/^(?:0|[1-9][0-9]{0,29})(?:\.[0-9]{1,12})?$/.test(item)
    ||key==='discountRate'&&Number(item)>1||key==='workingCapitalDaysPerYear'&&Number(item)<=0)fail();
  }
 }
 for(const source of body.sourceRefs){
  if(!object(source)||!exact(source,'sourceId sourceTypeCode locator version sha256')||!isUuid(source.sourceId)||typeof source.sourceTypeCode!=='string'
   ||typeof source.locator!=='string'||!source.locator.trim()||source.version!==null&&(typeof source.version!=='string'||!source.version.trim())||source.sha256!==null&&!hash(source.sha256))fail();
 }
 // Content hashes and professional completeness are verified again against
 // exact installed bodies by Native before execution, not entrusted to UI.
 return copyFormal(value) as unknown as PresetRelease;
}
export function parsePresetSnapshot(value:unknown,scope:PresetScope):PresetSnapshot{
 validatePresetScope(scope);
 if(!object(value)||!exact(value,'countryCode category projectType revision status items')||Object.entries(scope).some(([key,v])=>value[key]!==v)
  ||!Number.isSafeInteger(value.revision)||Number(value.revision)<0||!['PUBLISHED','MISSING','STOPPED'].includes(String(value.status))||!Array.isArray(value.items))fail();
 const items=value.items.map(row=>parsePresetRelease(row,scope));
 if(new Set(items.map(row=>row.releaseId)).size!==items.length||new Set(items.map(row=>row.presetKey)).size!==items.length||(value.status==='PUBLISHED')!==(items.length>0))fail();
 return {...scope,revision:Number(value.revision),status:value.status as PresetSnapshot['status'],items};
}
export const cableParameters=(record:PresetRelease):CableParameters=>{
 if(record.category!=='CABLE_LOSS_PROFILE')fail();return record.configuration.parameters as unknown as CableParameters;
};
export const pvParameters=(record:PresetRelease):PvParameters=>{
 if(record.category!=='PV_FORMAL_DEFAULTS')fail();return record.configuration.parameters as unknown as PvParameters;
};
export const coupledParameters=(record:PresetRelease):CoupledParameters=>{
 if(record.category!=='COUPLED_SIMULATION_PROFILE')fail();return record.configuration.parameters as unknown as CoupledParameters;
};
export function selectPreset(rows:PresetRelease[],releaseId:string):PresetRelease|null{
 const matches=releaseId?rows.filter(row=>row.releaseId===releaseId):rows.length===1?rows:[];
 return matches.length===1?copyFormal(matches[0]!):null;
}
/** Refresh may advance the selected business key, never substitute another key. */
export function selectPresetForKey(rows:PresetRelease[],presetKey:string|null):PresetRelease|null{
 const matches=presetKey===null?rows.length===1?rows:[]:rows.filter(row=>row.presetKey===presetKey);
 return matches.length===1?copyFormal(matches[0]!):null;
}
function decimalParts(value:string,places:number){
 if(!new RegExp('^(?:0|[1-9][0-9]{0,29})(?:\\.[0-9]{1,'+places+'})?$').test(value))throw Error('FORMAL_NUMBER_INVALID');
 const [whole,fraction='']=value.split('.');return {whole:whole!,fraction};
}
function shifted(value:string,places:number,inputPlaces=4){
 const {whole,fraction}=decimalParts(value,inputPlaces),digits=whole+fraction,point=whole.length+places;
 const raw=point<=0?'0.'+'0'.repeat(-point)+digits:point>=digits.length?digits+'0'.repeat(point-digits.length):digits.slice(0,point)+'.'+digits.slice(point);
 const [integer='',tail='']=raw.split('.'),suffix=tail.replace(/0+$/,'');return integer.replace(/^0+(?=\d)/,'')+(suffix?'.'+suffix:'');
}
export function percentToRatio(value:string){const result=shifted(value,-2);if(Number(result)>1)throw Error('FORMAL_PERCENT_INVALID');return result;}
// Source projection only; manual percentage parsing above remains four places.
export function ratioToPercent(value:string){if(Number(value)>1)throw Error('FORMAL_PERCENT_INVALID');return shifted(value,2,12);}
export function lengthToMetres(value:string,unit:'m'|'km'){if(!['m','km'].includes(unit))throw Error('FORMAL_UNIT_INVALID');return shifted(value,unit==='km'?3:0);}
export function voltageToVolts(value:string,unit:'V'|'kV'){if(!['V','kV'].includes(unit))throw Error('FORMAL_UNIT_INVALID');return shifted(value,unit==='kV'?3:0);}
export const metresToLength=(value:string,unit:'m'|'km')=>shifted(value,unit==='km'?-3:0,12);
export const voltsToVoltage=(value:string,unit:'V'|'kV')=>shifted(value,unit==='kV'?-3:0,12);
export const displayLossPercent=(value:string|null)=>value===null?'-':displayDecimal(shifted(value,2,36),4);
export function formalMessage(error:unknown):string{
 const code=String(error);
 if(/CANCELLED|STALE_OPERATION/.test(code))return '输入已变化，请等待当前测算。';
 if(/AUTH|CREDENTIAL|HTTP_401|HTTP_403/.test(code))return '请检查网络和登录状态。';
 if(/RUNTIME|METHOD.*UNSUPPORTED/.test(code))return '暂时无法测算，请更新软件后重试。';
 if(/PROJECT_SOURCE/.test(code))return '请重新打开当前项目，核对已保存参数。';
 if(/REFERENCE_APPLICABILITY/.test(code))return '所选逆变器的选型与项目工况不符，建议更换逆变器';
 if(/TILT|INSTALLATION/.test(code))return '请补齐安装倾角，或重新选择该地区的资源。';
 if(/CAPACITY/.test(code))return '装机容量须对应整数块所选组件。';
 if(/OPERATING_YEARS/.test(code))return '请输入运营年限（正整数）。';
 if(/EQUIPMENT|PROJECT_SELECTION/.test(code))return '请先在当前项目选择光伏组件、逆变器和地区资源。';
 if(/PRESET|BASELINE|REFERENCE/.test(code))return '适用参数暂不可用，请更新参数后重新选择。';
 if(/NUMBER|PERCENT|INPUT|OVERRIDE/.test(code))return '请填写有效数值，手动输入最多4位小数。';
 return '测算暂未完成，请检查输入与连接后重试。';
}
export function displayDecimal(value:string|null|undefined,places:2|4):string{
 if(value==null)return '-';const negative=value.startsWith('-'),raw=negative?value.slice(1):value,{whole,fraction}=decimalParts(raw,36);
 const scale=10n**BigInt(places);let amount=BigInt(whole)*scale+BigInt((fraction.slice(0,places)).padEnd(places,'0'));
 if(Number(fraction[places]??'0')>=5)amount++;const suffix=(amount%scale).toString().padStart(places,'0').replace(/0+$/,'');
 return (negative&&amount!==0n?'-':'')+(amount/scale).toString()+(suffix?'.'+suffix:'');
}
