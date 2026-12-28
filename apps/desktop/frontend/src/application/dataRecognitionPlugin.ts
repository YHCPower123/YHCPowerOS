import Ajv2020 from 'ajv/dist/2020';
import schema from '../../../../../contracts/data-recognition/v1/schema.json';
import type {LoadColumnMapping} from './loadWorkbookImport';
import type {LoadIntervalOptions} from './loadIntervalConversion';
export const recognitionCategory='DATA_RECOGNITION_PLUGIN' as const;
export const recognitionKey='LOAD_BILL_RECOGNITION' as const;
export type RecognitionCapability='LOAD'|'BILL';
export interface RecognitionField{key:string;label:string;aliases:string[];required:boolean}
export interface RecognitionLoadRules{
 enabled:boolean;method:'LOAD_IMPORT_HOURLY_V1';inputTypes:('CUMULATIVE'|'POWER'|'ENERGY')[];formats:('WIDE'|'LONG')[];intervals:(15|30|60)[];
 defaultType:'CUMULATIVE'|'POWER'|'ENERGY';defaultFormat:'WIDE'|'LONG';defaultInterval:15|30|60;
 maxFileBytes:number;maxRows:number;maxColumns:number;maxCells:number;maxExpandedBytes:number;previewRows:50;fields:RecognitionField[];
}
export interface RecognitionConfiguration{
 category:typeof recognitionCategory;countryCode:string;presetKey:typeof recognitionKey;name:string;projectTypes:string[];
 contractVersion:'1.0.0';methodVersion:'DATA_RECOGNITION_V1';sourceRefs:unknown[];
 parameters:{pluginCode:typeof recognitionKey;load:RecognitionLoadRules;bill:{enabled:boolean;method:'BILL_ENTRY_NORMALIZATION_V1';fields:RecognitionField[]};ai:{state:'DISCONNECTED';stages:{role:'VISION'|'STRUCTURE';provider:'QWEN'|'DEEPSEEK';modelVersion:string|null}[];loadPrompt:string|null;billPrompt:string|null;candidateVersion:'1.0.0';requireConfirmation:true}};
}
export interface RecognitionReference{objectId:string;releaseId:string;version:number;countryCode:string;presetKey:typeof recognitionKey;contractVersion:'1.0.0';methodVersion:'DATA_RECOGNITION_V1';contentSha256:string}
export interface RecognitionRelease{objectId:string;releaseId:string;version:number;countryCode:string;category:typeof recognitionCategory;presetKey:typeof recognitionKey;status:'PUBLISHED'|'INACTIVE'|'DRAFT';configuration:RecognitionConfiguration;contentSha256:string;updatedBy:string;publishedBy?:string}
export interface RecognitionCurrent{countryCode:string;category:typeof recognitionCategory;projectType:string;revision:number;status:'PUBLISHED'|'MISSING'|'STOPPED'|'REMOVED';items:RecognitionRelease[]}
export interface RecognitionSource{kind:'FILE'|'MANUAL';fileName:string|null;fileSha256:string|null;sheetName:string|null;settings:RecognitionSettings|null}
export interface RecognitionReceipt{schemaVersion:1;capability:RecognitionCapability;reference:RecognitionReference;method:'LOAD_IMPORT_HOURLY_V1'|'BILL_ENTRY_NORMALIZATION_V1';appliedAt:string;source:RecognitionSource;outputSha256:string}
export interface RecognitionPort{current(country:string,project:string,refresh:boolean):Promise<RecognitionCurrent>;history(country:string,release:string):Promise<RecognitionRelease>}
const validators=new Map<string,ReturnType<Ajv2020['compile']>>();
function check(kind:string,value:unknown){let validator=validators.get(kind);if(!validator){validator=new Ajv2020({strict:true,allErrors:true}).compile({...schema,$ref:'#/$defs/'+kind});validators.set(kind,validator);}if(!validator(value))throw Error('资料识别需要更新，请更新数据后重试。');}
function sameSet(fields:RecognitionField[],keys:string[]){return fields.length===keys.length&&new Set(fields.map(f=>f.key)).size===keys.length&&fields.every(f=>keys.includes(f.key));}
export function parseRecognitionConfiguration(value:unknown):RecognitionConfiguration{
 check('Configuration',value);const c=value as RecognitionConfiguration,l=c.parameters.load,a=c.parameters.ai;
 if(!l.inputTypes.includes(l.defaultType)||!l.formats.includes(l.defaultFormat)||!l.intervals.includes(l.defaultInterval)
  ||!sameSet(l.fields,['DATETIME','DATE','TIME','DATA'])||!sameSet(c.parameters.bill.fields,['month','totalKwh','bandKwh','bandPrices','basicChargeMethod','maximumDemandKw','tariffScope','loadPolicy','spotNodeId','touPlan'])
  ||a.stages[0]?.role!=='VISION'||a.stages[0]?.provider!=='QWEN'||a.stages[1]?.role!=='STRUCTURE'||a.stages[1]?.provider!=='DEEPSEEK')throw Error('资料识别需要更新，请更新数据后重试。');
 const seen=new Map<string,string>();for(const f of l.fields)for(const alias of f.aliases){const key=alias.trim().toLowerCase().replaceAll(' ','');if(seen.has(key)&&seen.get(key)!==f.key)throw Error('资料识别设置有误，请联系客服。');seen.set(key,f.key);}
 return structuredClone(c);
}
function canonical(value:unknown):string{
 if(value===null||typeof value==='string'||typeof value==='boolean')return JSON.stringify(value);
 if(typeof value==='number'&&Number.isFinite(value)&&(!Number.isInteger(value)||Number.isSafeInteger(value)))return JSON.stringify(value);
 if(Array.isArray(value))return '['+value.map(canonical).join(',')+']';
 if(value&&typeof value==='object')return '{'+Object.keys(value).sort().map(k=>{if(['__proto__','constructor','prototype'].includes(k))throw Error('资料包含不支持字段。');return JSON.stringify(k)+':'+canonical((value as Record<string,unknown>)[k]);}).join(',')+'}';
 throw Error('资料格式无效。');
}
export async function recognitionDigest(value:unknown):Promise<string>{const bytes=new TextEncoder().encode(canonical(value));return [...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(v=>v.toString(16).padStart(2,'0')).join('');}
export async function recognitionFileDigest(bytes:ArrayBuffer):Promise<string>{return [...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(v=>v.toString(16).padStart(2,'0')).join('');}
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
export async function parseRecognitionRelease(raw:unknown,country:string,history=false):Promise<RecognitionRelease>{
 const r=raw as RecognitionRelease,names=['objectId','releaseId','version','countryCode','category','presetKey','status','configuration','contentSha256','updatedBy'];
 if(!r||typeof r!=='object'||names.some(k=>!Object.hasOwn(r,k))||Object.keys(r).some(k=>!names.includes(k)&&k!=='publishedBy')||!uuid.test(r.objectId)||!uuid.test(r.releaseId)||!uuid.test(r.updatedBy)||r.publishedBy!==undefined&&!uuid.test(r.publishedBy)||!Number.isSafeInteger(r.version)||r.version<1||r.countryCode!==country||r.category!==recognitionCategory||r.presetKey!==recognitionKey||!(r.status==='PUBLISHED'||history&&r.status==='INACTIVE'))throw Error('资料识别需要更新，请更新数据后重试。');
 const c=parseRecognitionConfiguration(r.configuration);if(c.countryCode!==country||!c.sourceRefs.length||await recognitionDigest(c)!==r.contentSha256)throw Error('资料识别需要更新，请更新数据后重试。');return structuredClone(r);
}
export async function parseRecognitionCurrent(raw:unknown,country:string,project:string):Promise<RecognitionCurrent>{
 const v=raw as RecognitionCurrent,names=['countryCode','category','projectType','revision','status','items'];
 if(!v||typeof v!=='object'||Object.keys(v).length!==names.length||names.some(k=>!Object.hasOwn(v,k))||v.countryCode!==country||v.category!==recognitionCategory||v.projectType!==project||!['RESIDENTIAL','COMMERCIAL_INDUSTRIAL','UTILITY_SCALE'].includes(project)||!Number.isSafeInteger(v.revision)||v.revision<0||!['PUBLISHED','MISSING','STOPPED','REMOVED'].includes(v.status)||!Array.isArray(v.items)||v.items.length!==(v.status==='PUBLISHED'?1:0))throw Error('识别能力状态不一致。');
 for(const item of v.items){await parseRecognitionRelease(item,country);if(!item.configuration.projectTypes.includes(project))throw Error('识别能力不适用于当前项目。');}return structuredClone(v);
}
/** 5, 10 and 20 minutes come with 15: published rules can only list 15, 30 and 60, and installed versions reject others. */
export const intervalEnabled=(rules:RecognitionLoadRules,minutes:LoadIntervalOptions['minutes'])=>
 (rules.intervals as number[]).includes(minutes===5||minutes===10||minutes===20?15:minutes);
export type RecognitionSettings=LoadColumnMapping&LoadIntervalOptions&{period:{start:string;endExclusive:string}};
/** The receipt keeps the settings in the form every installed version can read; newer forms keep the file and its digest only. */
export function receiptSettings(settings:RecognitionSettings):RecognitionSettings|null{
 return [15,30,60].includes(settings.minutes)&&settings.unit!=='MW'&&settings.roles.length<=128?settings:null;
}
export function validateRecognitionLoad(rules:RecognitionLoadRules,mapping?:LoadColumnMapping,options?:LoadIntervalOptions){
 check('LoadRules',rules);if(!rules.enabled||mapping&&!rules.formats.includes(mapping.format)||options&&(!rules.inputTypes.includes(options.dataType)||!intervalEnabled(rules,options.minutes)))throw Error('暂不支持所选的转换方式。');
}
export const recognitionStatus=(s:string)=>({PUBLISHED:'可以使用',MISSING:'尚未发布',STOPPED:'已停用',REMOVED:'已移除'}[s]??'暂不可用');
export function parseRecognitionReceipt(value:unknown):RecognitionReceipt{check('ImportReceipt',value);return structuredClone(value) as RecognitionReceipt;}
export class RecognitionSession{
 private active=true;
 constructor(readonly record:RecognitionRelease,readonly capability:RecognitionCapability,private port:RecognitionPort,private project:string){}
 cancel(){this.active=false;}
 async receipt(output:unknown,source:RecognitionSource):Promise<RecognitionReceipt>{
  if(!this.active)throw Error('本次录入已取消。');
  const c=await this.port.current(this.record.countryCode,this.project,true);
  if(!this.active)throw Error('本次录入已取消。');
  const current=await parseRecognitionCurrent(c,this.record.countryCode,this.project),r=current.items[0];
  if(!r||r.releaseId!==this.record.releaseId||r.contentSha256!==this.record.contentSha256)throw Error('识别能力已更新或停用；当前输入已保留，请重新打开录入。');
  const {objectId,releaseId,version,countryCode,presetKey,contentSha256}=r;
  const receipt=parseRecognitionReceipt({schemaVersion:1,capability:this.capability,reference:{objectId,releaseId,version,countryCode,presetKey,contractVersion:'1.0.0',methodVersion:'DATA_RECOGNITION_V1',contentSha256},method:this.capability==='LOAD'?'LOAD_IMPORT_HOURLY_V1':'BILL_ENTRY_NORMALIZATION_V1',appliedAt:new Date().toISOString(),source,outputSha256:await recognitionDigest(output)});
  if(!this.active)throw Error('本次录入已取消。');return receipt;
 }
}
export async function openRecognitionSession(port:RecognitionPort|undefined,country:string,project:string,capability:RecognitionCapability){
 if(!port)throw Error('暂时无法识别资料，请登录并联网后重试。');
 const current=await parseRecognitionCurrent(await port.current(country,project,true),country,project),r=current.items[0];
 if(!r)throw Error('识别能力'+recognitionStatus(current.status)+'，请联系客服。');
 if(!(capability==='LOAD'?r.configuration.parameters.load:r.configuration.parameters.bill).enabled)throw Error('所选识别能力已停用。');
 return new RecognitionSession(r,capability,port,project);
}
