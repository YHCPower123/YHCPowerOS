import {catalogFetch} from '../lib/acceptanceSession';
export type WindParameterKind='REGIONAL'|'PROFILE'|'CURVE';
export interface WindParameterConfiguration {kind:WindParameterKind;sourceRef:string;sourceSha256:string;[key:string]:unknown}
export interface PublishedWindParameter {countryCode:string;parameterId:string;revision:number;status:'PUBLISHED';configurationVersion:string;contentSha256:string;configuration:WindParameterConfiguration}
export interface WindParameterState {countryCode:string;parameterId:string;revision:number;draft:WindParameterConfiguration|null;current:PublishedWindParameter|null}
export interface WindDeletePreview {countryCode:string;parameterId:string;expectedRevision:number;fingerprint:string}
function object(v:unknown):v is Record<string,unknown>{return !!v&&typeof v==='object'&&!Array.isArray(v);}
function invalid():never{throw Error('风电参数响应不一致，请重新读取。');}
function configuration(v:unknown):v is WindParameterConfiguration{return object(v)&&['REGIONAL','PROFILE','CURVE'].includes(String(v.kind))&&typeof v.sourceRef==='string'&&typeof v.sourceSha256==='string'&&/^[a-f0-9]{64}$/.test(v.sourceSha256);}
function published(v:unknown,country:string):v is PublishedWindParameter{return object(v)&&v.countryCode===country&&typeof v.parameterId==='string'&&Number.isSafeInteger(v.revision)&&Number(v.revision)>0&&v.status==='PUBLISHED'&&typeof v.configurationVersion==='string'&&typeof v.contentSha256==='string'&&/^[a-f0-9]{64}$/.test(v.contentSha256)&&configuration(v.configuration);}
function state(v:unknown,country:string,id?:string):WindParameterState{
 if(!object(v)||Object.keys(v).length!==5||v.countryCode!==country||typeof v.parameterId!=='string'||id!==undefined&&v.parameterId!==id||!Number.isSafeInteger(v.revision)||Number(v.revision)<0||v.draft!==null&&!configuration(v.draft)||v.current!==null&&(!published(v.current,country)||v.current.parameterId!==v.parameterId))invalid();
 return structuredClone(v) as unknown as WindParameterState;
}
export function windParametersApi(country:'CN'|'VN'){
 if(!['CN','VN'].includes(country))throw Error('请选择国家。');
 const path=(id?:string)=>'/api/v2/admin/wind-parameters'+(id===undefined?'':'/'+encodeURIComponent(id));
 async function call(url:string,method='GET',body?:unknown){
  const response=await catalogFetch(url+(url.includes('?')?'&':'?')+new URLSearchParams({countryCode:country}),{method,...(body===undefined?{}:{headers:{'content-type':'application/json'},body:JSON.stringify(body)})});
  if(!response.ok)throw Error(response.status===401||response.status===403?'请检查总后台登录与维护权限。':response.status===409?'风电参数已变化或存在相同适用项，请重新读取。':response.status===422?'请核对地区、机型和参数数值。':'风电参数暂时无法处理，请重试。');
  return await response.json() as unknown;
 }
 return {
  async list(kind:WindParameterKind,limit=50,offset=0){const value=await call(path()+'?'+new URLSearchParams({kind,limit:String(limit),offset:String(offset)}));
   if(!object(value)||value.countryCode!==country||!Number.isSafeInteger(value.total)||Number(value.total)<0||!Array.isArray(value.items)||value.items.length>limit)invalid();
   return {countryCode:country,total:Number(value.total),items:value.items.map(v=>state(v,country))};},
  async read(id:string){return state(await call(path(id)),country,id);},
  async save(id:string,expectedRevision:number,value:WindParameterConfiguration){const c=structuredClone(value);delete c.calculationCoefficient;return state(await call(path(id),'PUT',{expectedRevision,configuration:c}),country,id);},
  async publish(id:string,expectedRevision:number){return state(await call(path(id)+'/publish','POST',{expectedRevision}),country,id);},
  async stop(id:string,expectedRevision:number){return state(await call(path(id)+'/stop','POST',{expectedRevision}),country,id);},
  async previewDelete(id:string):Promise<WindDeletePreview>{const value=await call(path(id)+'/delete-preview');
   if(!object(value)||value.countryCode!==country||value.parameterId!==id||!Number.isSafeInteger(value.expectedRevision)||Number(value.expectedRevision)<1||typeof value.fingerprint!=='string'||!/^[a-f0-9]{64}$/.test(value.fingerprint))invalid();return structuredClone(value) as unknown as WindDeletePreview;},
  async delete(id:string,c:WindDeletePreview){if(c.countryCode!==country||c.parameterId!==id)invalid();const value=await call(path(id),'DELETE',{expectedRevision:c.expectedRevision,fingerprint:c.fingerprint});if(!object(value)||value.deleted!==true)invalid();},
  async published():Promise<PublishedWindParameter[]>{
   const root='/api/v2/catalog/wind-parameters',head=await call(root+'/head');
   if(!object(head)||head.countryCode!==country||!Number.isSafeInteger(head.windRevision)||Number(head.windRevision)<0)invalid();
   const end=Number(head.windRevision),rows:PublishedWindParameter[]=[];let after=0;const seen=new Set<string>();
   while(after<end){const page=await call(root+'/changes?'+new URLSearchParams({afterRevision:String(after),throughRevision:String(end),limit:'200'}));
    if(!object(page)||page.countryCode!==country||page.revision!==end||!Array.isArray(page.items)||page.items.length>200||!Number.isSafeInteger(page.nextRevision)||Number(page.nextRevision)<=after||Number(page.nextRevision)>end||page.hasMore!==(Number(page.nextRevision)<end))invalid();
    let last=after;for(const item of page.items){if(!object(item)||typeof item.parameterId!=='string'||seen.has(item.parameterId)||!Number.isSafeInteger(item.revision)||Number(item.revision)<=last||Number(item.revision)>Number(page.nextRevision)||item.record!==null&&(!published(item.record,country)||item.record.parameterId!==item.parameterId))invalid();
     seen.add(item.parameterId);last=Number(item.revision);if(item.record!==null)rows.push(structuredClone(item.record) as PublishedWindParameter);}
    if(last!==page.nextRevision||seen.size>10000)invalid();after=Number(page.nextRevision);
   }
   const current=await call(root+'/head');if(!object(current)||current.countryCode!==country||current.windRevision!==end)throw Error('风电参数已变化，请重新读取。');return rows;
  },
 };
}
