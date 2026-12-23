import {catalogFetch} from '../lib/acceptanceSession';

export type PresetCategory='CABLE_LOSS_PROFILE'|'PV_FORMAL_DEFAULTS'|'COUPLED_SIMULATION_PROFILE';
export const projectTypes=[['RESIDENTIAL','户用'],['COMMERCIAL_INDUSTRIAL','工商业'],['UTILITY_SCALE','集中式']] as const;
export interface PresetConfiguration {
 category:PresetCategory;countryCode:string;presetKey:string;name:string;projectTypes:string[];
 contractVersion:'1.0.0'|'1.1.0'|'1.2.0';methodVersion:'CABLE_LOSS_REFERENCE_V1'|'PV_FORMAL_FIRST_YEAR_V1'|'COUPLED_FORMAL_FIRST_YEAR_V1';
 sourceRefs:unknown[];parameters:Record<string,unknown>;
}
export interface PresetRelease {
 objectId:string;releaseId:string;version:number;countryCode:string;category:PresetCategory;presetKey:string;
 status:'DRAFT'|'PUBLISHED'|'INACTIVE';configuration:PresetConfiguration;contentSha256:string;updatedBy:string;publishedBy?:string;
}
export interface PresetState {
 countryCode:string;category:PresetCategory;presetKey:string;objectId:string|null;revision:number;
 status:'MISSING'|'DRAFT'|'PUBLISHED'|'STOPPED';draft:PresetRelease|null;current:PresetRelease|null;
}
export type PresetField={key:string;label:string;unit?:string;type?:'text'|'decimal'|'count'|'boolean'|'json'|'segments';options?:readonly string[]};
// UI labels and input projections only. Publication completeness belongs to the workflow.
export const presetFields:Record<PresetCategory,readonly PresetField[]>={
 CABLE_LOSS_PROFILE:[
  {key:'currentKind',label:'电流类型',options:['DC','AC']},
  {key:'phase',label:'相制',options:['DC','SINGLE_PHASE','THREE_PHASE_BALANCED']},
  {key:'connectionClass',label:'接入分类',options:['LOW_VOLTAGE','KV_10','KV_35_110']},
  {key:'operatingVoltageV',label:'工作电压',unit:'V',type:'decimal'},
  {key:'referenceInputKw',label:'参考输入有功功率',unit:'kW',type:'decimal'},
  {key:'referenceCurrentMode',label:'参考电流方式',options:['POWER_DERIVED','DIRECT']},
  {key:'referenceCurrentA',label:'参考电流',unit:'A',type:'decimal'},
  {key:'powerFactor',label:'功率因数',type:'decimal'},
  {key:'material',label:'导体材质'}, {key:'sectionMm2',label:'计算截面积',unit:'mm²',type:'decimal'},
  {key:'resistanceOhmPerKm',label:'参考电阻',unit:'Ω/km',type:'decimal'},
  {key:'resistanceBasis',label:'电阻数据来源'}, {key:'parallelCount',label:'额外并联回路数',type:'count'},
  {key:'oneWayLengthM',label:'默认单程长度',unit:'m',type:'decimal'},
  {key:'productReferences',label:'产品型号和所用参数',type:'json'},
 ],
 PV_FORMAL_DEFAULTS:[
  {key:'baselineEfficiencyRatio',label:'基准综合效率',unit:'%',type:'decimal'},
  {key:'baselineDcProfileReleaseId',label:'基准直流线损参数'},
  {key:'baselineAcProfileReleaseId',label:'基准交流线损参数'},
  {key:'baselineDcLossRatio',label:'基准直流损耗',unit:'%',type:'decimal'},
  {key:'baselineAcLossRatio',label:'基准交流损耗',unit:'%',type:'decimal'},
  {key:'includedCableSegments',label:'综合效率已包含的线缆段',type:'segments'},
  {key:'installationType',label:'安装方式'}, {key:'tiltStrategy',label:'倾角策略',options:['EXPLICIT','RESOURCE_REFERENCE']},
  {key:'tiltDeg',label:'倾角',unit:'°',type:'decimal'}, {key:'azimuthDeg',label:'方位角（正南 0°）',unit:'°',type:'decimal'},
  {key:'groundAlbedoRatio',label:'地面反射率',unit:'%',type:'decimal'},
  {key:'referenceIrradianceKwPerM2',label:'参考辐照',unit:'kW/m²',type:'decimal'},
  {key:'dcAcRatio',label:'容配比（可留空）',type:'decimal'},
  {key:'firstYearLidRatio',label:'基准已含首年衰减',unit:'%',type:'decimal'},
  {key:'annualDegradationRatio',label:'后续年度衰减',unit:'%',type:'decimal'},
  {key:'confidenceRatio',label:'置信水平',unit:'%',type:'decimal'},
  {key:'operatingYears',label:'运营年限',unit:'年',type:'count'},
  {key:'baselineIncludesFirstYearLid',label:'综合效率是否已含首年衰减',type:'boolean'},
  {key:'inverterClippingRule',label:'逆变器限功率规则',options:['PRODUCT_LIMIT']},
 ],
 COUPLED_SIMULATION_PROFILE:[
  {key:'operatingYears',label:'测算年限',unit:'年',type:'count'},
  {key:'discountRate',label:'折现率',unit:'%',type:'decimal'},
  {key:'sourceAllocation',label:'风光供能优先方式',options:['WIND_FIRST','PV_FIRST','BALANCED']},
  {key:'financeMethodVersion',label:'财务核算方式'},
  {key:'cashTurnoverDays',label:'现金周转天数',unit:'天',type:'decimal'},
  {key:'receivableTurnoverDays',label:'应收账款周转天数',unit:'天',type:'decimal'},
  {key:'inventoryTurnoverDays',label:'存货周转天数',unit:'天',type:'decimal'},
  {key:'payableTurnoverDays',label:'应付账款周转天数',unit:'天',type:'decimal'},
  {key:'workingCapitalDaysPerYear',label:'营运资本年度日数基准',unit:'天',type:'decimal'},
 ],
};
const presetMethods={CABLE_LOSS_PROFILE:'CABLE_LOSS_REFERENCE_V1',PV_FORMAL_DEFAULTS:'PV_FORMAL_FIRST_YEAR_V1',COUPLED_SIMULATION_PROFILE:'COUPLED_FORMAL_FIRST_YEAR_V1'} as const;
export const presetOptionLabels:Record<string,string>={DC:'直流',AC:'交流',SINGLE_PHASE:'单相',THREE_PHASE_BALANCED:'三相平衡',
 LOW_VOLTAGE:'低压',KV_10:'10kV',KV_35_110:'35–110kV',POWER_DERIVED:'按功率、电压及相制推算',DIRECT:'明确参考电流',PRODUCT_LIMIT:'按产品有功功率限额',EXPLICIT:'固定倾角',RESOURCE_REFERENCE:'地区资源参考倾角（项目参数优先）',WIND_FIRST:'风电优先',PV_FIRST:'光伏优先',BALANCED:'风光均衡'};
export function emptyPreset(country:string,category:PresetCategory,key:string):PresetConfiguration {
 return {countryCode:country,category,presetKey:key,name:'',projectTypes:[],contractVersion:category==='PV_FORMAL_DEFAULTS'?'1.1.0':'1.0.0',
  methodVersion:presetMethods[category],sourceRefs:[],
  parameters:category==='PV_FORMAL_DEFAULTS'?{baselineEfficiencyRatio:'0.82',baselineIncludesFirstYearLid:true}:{}};
}
export const referenceLossFields=['baselineDcLossRatio','baselineAcLossRatio'] as const;
export const presetPercentFields=[...referenceLossFields,'baselineEfficiencyRatio','groundAlbedoRatio','firstYearLidRatio','annualDegradationRatio','confidenceRatio','discountRate'] as const;
export function referenceLossPercentToRatio(value:string,allowOne=false):string|null {
 if(value==='')return null;
 const error='请填写0至100之间、最多4位小数的百分数。';
 if(!/^(?:0|[1-9][0-9]?|100)(?:\.[0-9]{1,4})?$/.test(value))throw Error(error);
 const [whole,fraction='']=value.split('.'),scaled=BigInt(whole!)*10000n+BigInt(fraction.padEnd(4,'0'));
 if(scaled>1000000n||!allowOne&&scaled===1000000n)throw Error(error);
 const tail=(scaled%1000000n).toString().padStart(6,'0').replace(/0+$/,'');
 return (scaled/1000000n).toString()+(tail?'.'+tail:'');
}
export function referenceLossRatioToPercent(value:unknown,allowOne=false):string {
 if(value===null||value===undefined)return '';
 if(typeof value!=='string'||!(allowOne?/^(?:0|1)(?:\.[0-9]{1,12})?$/:/^0(?:\.[0-9]{1,6})?$/).test(value))throw Error('参考损耗响应未按已确认百分比4位口径提供，请重新读取。');
 const [whole,fraction='']=value.split('.'),denominator=10n**BigInt(fraction.length),numerator=BigInt(whole!)*denominator+BigInt(fraction||'0');
 if(numerator>denominator||!allowOne&&numerator===denominator)throw Error('百分比来源超出有效范围。');
 // Display HALF_UP only. The form retains unedited source strings, never
 // reconstructs them from this four-place percentage projection.
 const scaled=(numerator*1000000n+denominator/2n)/denominator;
 const tail=(scaled%10000n).toString().padStart(4,'0').replace(/0+$/,'');
 return (scaled/10000n).toString()+(tail?'.'+tail:'');
}
function object(value:unknown):value is Record<string,unknown>{return !!value&&typeof value==='object'&&!Array.isArray(value);}
function invalid():never{throw Error('参数响应不一致，请重新读取。');}
function configuration(value:unknown,country:string,category:PresetCategory,key:string):value is PresetConfiguration {
 if(!object(value)||value.countryCode!==country||value.category!==category||value.presetKey!==key||typeof value.name!=='string'
  ||!Array.isArray(value.projectTypes)||!value.projectTypes.length||value.projectTypes.some(p=>!projectTypes.some(([id])=>id===p))
  ||new Set(value.projectTypes).size!==value.projectTypes.length||!(value.contractVersion==='1.0.0'||category==='PV_FORMAL_DEFAULTS'&&['1.1.0','1.2.0'].includes(String(value.contractVersion)))
  ||value.methodVersion!==presetMethods[category]
  ||!Array.isArray(value.sourceRefs)||!object(value.parameters))return false;
 const parameters=value.parameters;
 if(value.contractVersion==='1.0.0'&&['annualDegradationRatio','confidenceRatio'].some(key=>Object.hasOwn(parameters,key)))return false;
 if(category==='PV_FORMAL_DEFAULTS'&&(value.contractVersion!=='1.2.0'&&Object.hasOwn(parameters,'operatingYears')||value.contractVersion==='1.2.0'&&parameters.operatingYears!==null&&(!Number.isSafeInteger(parameters.operatingYears)||Number(parameters.operatingYears)<1)))return false;
 if(category==='COUPLED_SIMULATION_PROFILE'){
  for(const [key,item] of Object.entries(parameters)){
   if(item===null)continue;
   if(key==='operatingYears'){if(!Number.isSafeInteger(item)||Number(item)<1)return false;}
   else if(key==='sourceAllocation'){if(!['WIND_FIRST','PV_FIRST','BALANCED'].includes(String(item)))return false;}
   else if(key==='financeMethodVersion'){if(item!=='MODEL_FINANCIAL_STATEMENTS_V1')return false;}
   else if(typeof item!=='string'||!/^(?:0|[1-9][0-9]{0,29})(?:\.[0-9]{1,12})?$/.test(item)
    ||key==='discountRate'&&Number(item)>1||key==='workingCapitalDaysPerYear'&&Number(item)<=0)return false;
  }
 }
 return Object.keys(parameters).every(key=>presetFields[category].some(field=>field.key===key)
  &&(!referenceLossFields.some(field=>field===key)||parameters[key]===null
   ||typeof parameters[key]==='string'&&/^0(?:\.[0-9]{1,6})?$/.test(parameters[key] as string)));
}
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
function record(value:unknown,country:string,category:PresetCategory,key:string,status:readonly string[]):value is PresetRelease {
 return object(value)&&value.countryCode===country&&value.category===category&&value.presetKey===key
  &&typeof value.objectId==='string'&&uuid.test(value.objectId)&&typeof value.releaseId==='string'&&uuid.test(value.releaseId)
  &&Number.isSafeInteger(value.version)&&Number(value.version)>0&&status.includes(String(value.status))
  &&typeof value.contentSha256==='string'&&/^[a-f0-9]{64}$/.test(value.contentSha256)
  &&typeof value.updatedBy==='string'&&uuid.test(value.updatedBy)&&configuration(value.configuration,country,category,key);
}
function state(value:unknown,country:string,category:PresetCategory,key?:string):PresetState {
 if(!object(value)||value.countryCode!==country||value.category!==category||typeof value.presetKey!=='string'
  ||!value.presetKey.trim()||key!==undefined&&value.presetKey!==key||!Number.isSafeInteger(value.revision)||Number(value.revision)<0
  ||!['MISSING','DRAFT','PUBLISHED','STOPPED'].includes(String(value.status))
  ||value.objectId!==null&&(typeof value.objectId!=='string'||!uuid.test(value.objectId))
  ||value.draft!==null&&!record(value.draft,country,category,value.presetKey,['DRAFT'])
  ||value.current!==null&&!record(value.current,country,category,value.presetKey,['PUBLISHED','INACTIVE']))invalid();
 if((value.status==='MISSING')!==(value.objectId===null)||value.draft!==null&&value.draft.objectId!==value.objectId
  ||value.current!==null&&value.current.objectId!==value.objectId
  ||value.status==='PUBLISHED'&&(value.current===null||value.current.status!=='PUBLISHED')
  ||value.status==='STOPPED'&&(value.current===null||value.current.status!=='INACTIVE'))invalid();
 return structuredClone(value) as unknown as PresetState;
}
function fieldLabel(path:string):string {
 const key=path.replace(/^parameters\./,'');
 return Object.values(presetFields).flat().find(field=>field.key===key)?.label??(path==='sourceRefs'?'数据来源':path);
}
function mutation(value:unknown,country:string,category:PresetCategory,key:string,expected:number,action:'save'|'publish'|'stop'){
 const result=state(value,country,category,key);
 if(result.revision!==expected+1||action==='save'&&result.draft===null
  ||action==='publish'&&(result.status!=='PUBLISHED'||result.draft!==null)
  ||action==='stop'&&result.status!=='STOPPED')invalid();
 return result;
}
export function simulationPresetsApi(country:string,category:PresetCategory){
 if(!/^[A-Z]{2}$/.test(country)||!Object.hasOwn(presetFields,category))throw Error('请选择国家和参数类别。');
 const root='/api/v2/admin/system/simulation-presets';
 function path(key:string){if(!key.trim()||key.length>160)throw Error('请填写编号。');return root+'/'+category+'/'+encodeURIComponent(key);}
 async function call(url:string,method='GET',body?:unknown){
  const response=await catalogFetch(url+(url.includes('?')?'&':'?')+new URLSearchParams({countryCode:country}),
   {method,...(body===undefined?{}:{headers:{'content-type':'application/json'},body:JSON.stringify(body)})});
  if(!response.ok){
   let fields:string[]=[],code='';if(response.status===422){try{const data:unknown=await response.json();if(object(data)){if(typeof data.detail==='string')code=data.detail;if(object(data.detail)&&Array.isArray(data.detail.missingFields))fields=data.detail.missingFields.filter((v):v is string=>typeof v==='string');}}catch{/* No raw server body is displayed. */}}
   throw Error(response.status===401||response.status===403?'请检查总后台登录与维护权限。':response.status===409?'参数已变化，请重新读取后再操作。'
    :response.status===422?(code==='SIMULATION_PRESET_LID_POLICY_MISMATCH'?'本轮综合效率已包含首年衰减，请采用已确认口径后发布。':fields.length?'发布前请补齐：'+fields.map(fieldLabel).join('、'):'请核对参数类型、数值和适用条件。'):'参数暂时无法处理，请重试。');
  }
  return await response.json() as unknown;
 }
 return {
  async list(limit=50,offset=0){
   if(!Number.isSafeInteger(limit)||limit<1||limit>200||!Number.isSafeInteger(offset)||offset<0||offset>10000)invalid();
   const value=await call(root+'?'+new URLSearchParams({category,limit:String(limit),offset:String(offset)}));
   if(!object(value)||value.countryCode!==country||value.category!==category||!Number.isSafeInteger(value.total)||Number(value.total)<0||!Array.isArray(value.items)||value.items.length>limit)invalid();
   const items=value.items.map(row=>state(row,country,category));if(new Set(items.map(row=>row.presetKey)).size!==items.length)invalid();
   return {total:Number(value.total),items};
  },
  async read(key:string){return state(await call(path(key)),country,category,key);},
  async save(key:string,expectedRevision:number,value:PresetConfiguration){
   if(!configuration(value,country,category,key)||!Number.isSafeInteger(expectedRevision)||expectedRevision<0)invalid();
   return mutation(await call(path(key),'PUT',{expectedRevision,configuration:value}),country,category,key,expectedRevision,'save');
  },
  async publish(key:string,expectedRevision:number){if(!Number.isSafeInteger(expectedRevision)||expectedRevision<0)invalid();return mutation(await call(path(key)+'/publish','POST',{expectedRevision}),country,category,key,expectedRevision,'publish');},
  async stop(key:string,expectedRevision:number){if(!Number.isSafeInteger(expectedRevision)||expectedRevision<0)invalid();return mutation(await call(path(key)+'/stop','POST',{expectedRevision}),country,category,key,expectedRevision,'stop');},
 };
}
