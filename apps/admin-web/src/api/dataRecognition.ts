import Ajv2020 from 'ajv/dist/2020';
import schema from '../../../../contracts/data-recognition/v1/schema.json';
type LoadColumnMapping={format:"WIDE"|"LONG";headerRow:number;roles:string[]};
type LoadIntervalOptions={dataType:"CUMULATIVE"|"POWER"|"ENERGY";unit:"kWh"|"kW"|"MWh";minutes:15|30|60;multiplier:string};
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
export interface RecognitionSource{kind:'FILE'|'MANUAL';fileName:string|null;fileSha256:string|null;sheetName:string|null;settings:(LoadColumnMapping&LoadIntervalOptions&{period:{start:string;endExclusive:string}})|null}
export interface RecognitionReceipt{schemaVersion:1;capability:RecognitionCapability;reference:RecognitionReference;method:'LOAD_IMPORT_HOURLY_V1'|'BILL_ENTRY_NORMALIZATION_V1';appliedAt:string;source:RecognitionSource;outputSha256:string}
export interface RecognitionPort{current(country:string,project:string,refresh:boolean):Promise<RecognitionCurrent>;history(country:string,release:string):Promise<RecognitionRelease>}

import {catalogFetch} from '../lib/acceptanceSession';
export interface RecognitionState{countryCode:string;category:typeof recognitionCategory;presetKey:typeof recognitionKey;objectId:string|null;revision:number;status:'MISSING'|'DRAFT'|'PUBLISHED'|'STOPPED'|'REMOVED';draft:RecognitionRelease|null;current:RecognitionRelease|null;template?:RecognitionConfiguration|null;removedAt?:string}
const valid=new Ajv2020({strict:true,allErrors:true}).compile({...schema,$ref:'#/$defs/Configuration'});
export function recognitionApi(country:string){
 if(!/^[A-Z]{2}$/.test(country))throw Error('请选择国家/地区。');
 const root='/api/v2/admin/system/data-recognition-plugins',query='?countryCode='+country,path=root+'/'+recognitionKey;
 async function call(url:string,method='GET',body?:unknown){const r=await catalogFetch(url+query,{method,...(body===undefined?{}:{headers:{'content-type':'application/json'},body:JSON.stringify(body)})});if(!r.ok){const conflict=r.status===409;throw Error(conflict?'其他人刚刚改过，请重新读取。':r.status===403?'当前账号无维护权限。':r.status===422?'请核对参数和来源后重试。':'读取或保存未完成，请稍后重试。');}return r.json();}
 function state(v:RecognitionState):RecognitionState{if(!v||v.countryCode!==country||v.category!==recognitionCategory||v.presetKey!==recognitionKey||!Number.isSafeInteger(v.revision)||v.revision<0||!['MISSING','DRAFT','PUBLISHED','STOPPED','REMOVED'].includes(v.status))throw Error('能力包状态不一致。');for(const row of [v.draft,v.current])if(row&&(!valid(row.configuration)||row.countryCode!==country||row.presetKey!==recognitionKey))throw Error('能力包内容不兼容。');if(v.template&&!valid(v.template))throw Error('新建内容不可读取。');return structuredClone(v);}
 return {async list(){const v=await call(root);if(!v||!Array.isArray(v.items))throw Error('能力包列表不可读取。');return v.items.map(state) as RecognitionState[];},async read(){return state(await call(path));},
  async save(expectedRevision:number,configuration:RecognitionConfiguration){if(!valid(configuration)||configuration.countryCode!==country)throw Error('请核对规则和来源。');return state(await call(path,'PUT',{expectedRevision,configuration}));},
  async validate(expectedRevision:number){const r=await call(path+'/validate','POST',{expectedRevision});if(r.revision!==expectedRevision||!/^[a-f0-9]{64}$/.test(r.validationFingerprint))throw Error('内容刚刚有变化，请重新核对。');return r.validationFingerprint as string;},
  async publish(expectedRevision:number,validationFingerprint:string){return state(await call(path+'/publish','POST',{expectedRevision,validationFingerprint}));},
  async stop(expectedRevision:number,expectedReleaseId:string|null){return state(await call(path+'/stop','POST',{expectedRevision,expectedReleaseId}));},
  async remove(expectedRevision:number,expectedReleaseId:string|null){return state(await call(path+'/remove','POST',{expectedRevision,expectedReleaseId}));},
  async history(releaseId:string){if(!/^[a-f0-9-]{36}$/.test(releaseId))throw Error('历史记录无效。');const r=await catalogFetch('/api/v2/system/data-recognition-plugin/releases/'+releaseId+query);if(!r.ok)throw Error('历史记录暂不可读取。');const v=await r.json();if(!valid(v.configuration)||v.releaseId!==releaseId||v.countryCode!==country)throw Error('历史记录不一致。');return v as RecognitionRelease;}
 };
}
