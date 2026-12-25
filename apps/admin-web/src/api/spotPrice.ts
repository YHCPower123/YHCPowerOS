import {CatalogApiError,fetchPublishedGeoOptions,type PublishedGeoOptions} from './catalog';
import {catalogFetch,acceptanceTransport} from '../lib/acceptanceSession';
import {decodeSpotRecord} from './spotCompact';
export type SpotHour=Readonly<{timestamp:string;priceCnyPerKwh:string|null}>;
export type SpotData=Readonly<{nodeId:string;countryCode:string;regionObjectId:string;displayName:string;sourceKind:'CLEANED_REFERENCE'|'SIMULATED_REFERENCE'|'USER_UPLOADED';billingPeriod:string;hourly?:readonly SpotHour[];summary:Readonly<{sourceHourCount:number;minimumPriceCnyPerKwh:string|null;maximumPriceCnyPerKwh:string|null;bands:readonly Readonly<{band:number;averagePriceCnyPerKwh:string|null}>[]}>}>;
export type SpotRecord=Readonly<{release:Readonly<{releaseId:string;status:string;stoppedFromMonth?:string|null}>;data:SpotData}>;
export type SpotNode=Readonly<{nodeId:string;displayName:string;regionObjectId:string;level:string|null;sourceKind:SpotData['sourceKind'];months:readonly Readonly<{businessMonth:string;releaseId:string;status:string;stoppedFromMonth?:string|null}>[]}>;
export type SpotQuery=Readonly<{countryCode:string;regionObjectId?:string;nodeId?:string}>;
export type SpotCandidate=Pick<SpotNode,'nodeId'|'displayName'|'regionObjectId'|'sourceKind'>;
export type SpotYearMonth=Readonly<{businessMonth:string;record:SpotRecord|null;status?:string;nodes?:readonly SpotCandidate[];source?:Readonly<{displayName:string;level:string;sourceKind:string}>}>;
export type SpotUpload=Readonly<{countryCode:string;provinceObjectId:string;cityObjectId?:string;countyObjectId?:string;nodeId?:string;displayName:string}>;
export type SpotMaintenance=Readonly<{nodeId:string;operation:'STOP'|'DELETE';fromMonth:string|null;targetCount:number;businessMonths?:readonly string[];fingerprint:string}>;
export type AdminSpotPort=Readonly<{
 geo:(country:string)=>Promise<PublishedGeoOptions>;
 /** Provinces alone, so that the page need not wait for every county. */
 provinces?:(country:string)=>Promise<PublishedGeoOptions>;
 /** One province with its cities and counties. */
 province?:(country:string,provinceObjectId:string)=>Promise<PublishedGeoOptions>;
 nodes:(query:SpotQuery,year:number,month?:string)=>Promise<readonly SpotNode[]>;
 year:(query:SpotQuery,year:number)=>Promise<readonly SpotYearMonth[]>;
 month:(query:SpotQuery,month:string)=>Promise<SpotRecord|null>;
 upload:(metadata:SpotUpload,file:File)=>Promise<string>;
 publish:(country:string,node:string)=>Promise<void>;
 preview:(country:string,node:string,operation:'STOP'|'DELETE',fromMonth:string|null)=>Promise<SpotMaintenance>;
 maintain:(country:string,node:string,preview:SpotMaintenance)=>Promise<void>;
}>;
const admin='/api/v2/admin/catalog/realtime-tariffs/nodes',consumer='/api/v2/catalog/realtime-tariffs';
const object=(v:unknown):v is Record<string,unknown>=>typeof v==='object'&&v!==null&&!Array.isArray(v);
function invalid():never{throw new CatalogApiError('INVALID_RESPONSE','实时电价响应与当前查询不一致，请重新查询。',[]);}
function records(value:unknown,country:string,node?:string,month?:string):SpotRecord[]{
 if(!Array.isArray(value))return invalid();
 for(const r of value){if(!object(r)||!object(r.release)||!object(r.data)||r.data.countryCode!==country||typeof r.data.nodeId!=='string'||(node&&r.data.nodeId!==node)||(month&&r.data.billingPeriod!==month)||!object(r.data.summary)||!Array.isArray(r.data.summary.bands))invalid();}
 return value as SpotRecord[];
}
function current(rows:SpotRecord[]):SpotRecord|null{const drafts=rows.filter(r=>r.release.status==='DRAFT');if(drafts.length>1)invalid();if(drafts.length)return drafts[0]!;if(rows.length>1)invalid();return rows[0]??null;}
function params(query:SpotQuery,extra:Record<string,string>){const p=new URLSearchParams({countryCode:query.countryCode,scopeType:'GLOBAL',...extra});for(const key of ['regionObjectId','nodeId'] as const)if(query[key])p.set(key,query[key]!);return p;}
function base64(file:File):Promise<string>{if(!file.size||file.size>64*1024*1024)return Promise.reject(new Error('请选择不超过64MB的节点文件。'));return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>{const value=String(reader.result).split(',')[1];value?resolve(value):reject(new Error('文件无法读取。'));};reader.onerror=()=>reject(new Error('文件无法读取。'));reader.readAsDataURL(file);});}
export function createAdminSpotPort(actorId:string,fetcher:typeof fetch=catalogFetch):AdminSpotPort{
 async function request(url:string,body?:unknown){const headers:Record<string,string>={accept:'application/json','content-type':'application/json','X-YHCPower-Actor-Id':actorId};
 const response=await acceptanceTransport(fetcher)(url,{headers,...(body===undefined?{}:{method:'POST',body:JSON.stringify(body)})});let value:unknown;try{value=await response.json();}catch{return invalid();}if(!response.ok){const error=object(value)?value:{};throw new CatalogApiError(String(error.code??'REQUEST_FAILED'),String(error.message??'实时电价操作失败。'),Array.isArray(error.issues)?error.issues:[]);}
 async function decode(payload:unknown):Promise<unknown>{if(!object(payload))return payload;const result={...payload};if(result.record!=null)result.record=await decodeSpotRecord(result.record);if(Array.isArray(result.months))result.months=await Promise.all(result.months.map(decode));return result;}
 return url.startsWith(consumer)?decode(value):value;
 }
 return {
 geo:country=>fetchPublishedGeoOptions(country,undefined,fetcher),
 provinces:country=>fetchPublishedGeoOptions(country,undefined,fetcher,undefined,{regionScope:'PROVINCES'}),
 province:(country,provinceObjectId)=>fetchPublishedGeoOptions(country,undefined,fetcher,undefined,{provinceObjectId}),
 async nodes(query,year,month){const body=await request(`${admin}?${params(query,{year:String(year),...(month?{businessMonth:month}:{})})}`);if(!object(body)||body.countryCode!==query.countryCode||body.year!==year||!Array.isArray(body.nodes))invalid();return body.nodes as SpotNode[];},
 async year(query,year){const url=query.nodeId?`${admin}/${encodeURIComponent(query.nodeId)}/year`:`${consumer}/year`;if(!query.nodeId&&!query.regionObjectId)return [];
 const body=await request(`${url}?${params(query,{year:String(year)})}`);if(!object(body)||body.countryCode!==query.countryCode||body.year!==year||!Array.isArray(body.months)||body.months.length!==12||(query.nodeId?body.nodeId!==query.nodeId:body.regionObjectId!==query.regionObjectId))invalid();
 return body.months.map((raw,index)=>{if(!object(raw)||raw.businessMonth!==`${year}-${String(index+1).padStart(2,'0')}`)invalid();const month=raw.businessMonth as string;const selected=query.nodeId?current(records(raw.records,query.countryCode,query.nodeId,month)):raw.record==null?null:records([raw.record],query.countryCode,undefined,month)[0]!;return {...raw,businessMonth:month,record:selected} as SpotYearMonth;});},
 async month(query,month){const url=query.nodeId?`${admin}/${encodeURIComponent(query.nodeId)}/month`:`${consumer}/month`;if(!query.nodeId&&!query.regionObjectId)return null;const body=await request(`${url}?${params(query,{businessMonth:month})}`);if(!object(body)||body.businessMonth!==month)invalid();if(query.nodeId){if(body.countryCode!==query.countryCode||body.nodeId!==query.nodeId)invalid();return current(records(body.records,query.countryCode,query.nodeId,month));}return body.record==null?null:records([body.record],query.countryCode,undefined,month)[0]!;},
 async upload(metadata,file){const body=await request(`${admin}/drafts`,{...metadata,fileBase64:await base64(file),scopeType:'GLOBAL',ownerOemId:null});if(!object(body)||typeof body.nodeId!=='string'||metadata.nodeId&&body.nodeId!==metadata.nodeId)invalid();return body.nodeId;},
 async publish(country,node){await request(`${admin}/${encodeURIComponent(node)}/publish`,{countryCode:country,scopeType:'GLOBAL',ownerOemId:null});},
 async preview(country,node,operation,fromMonth){const body=await request(`${admin}/${encodeURIComponent(node)}/maintenance/preview`,{countryCode:country,scopeType:'GLOBAL',ownerOemId:null,operation,fromMonth});if(!object(body)||body.nodeId!==node||body.operation!==operation||body.fromMonth!==fromMonth||typeof body.fingerprint!=='string'||typeof body.targetCount!=='number')invalid();return body as SpotMaintenance;},
 async maintain(country,node,preview){if(preview.nodeId!==node)invalid();await request(`${admin}/${encodeURIComponent(node)}/maintenance`,{countryCode:country,scopeType:'GLOBAL',ownerOemId:null,operation:preview.operation,fromMonth:preview.fromMonth,fingerprint:preview.fingerprint});},
 };
}
