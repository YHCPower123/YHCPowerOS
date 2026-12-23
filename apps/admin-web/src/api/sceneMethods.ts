import {catalogFetch} from '../lib/acceptanceSession';
export interface PvGenerationParameters {systemEfficiencyRatio:string;firstYearLidRatio:string;dcAcRatio:string;balancedTiltDeg:string;roofTiltDeg:string}
export interface MethodConfiguration {methods:Array<{methodId:'PV_AREA';parameters:{areaUtilizationRatio:string;projectionFactor:string}}>;pvGeneration?:PvGenerationParameters;pvTier?:{totalEfficiencyRatio:string}}
export interface PublishedMethods {sceneId:string;countryCode:string;revision:number;configurationVersion:string;configuration:MethodConfiguration}
export interface MethodState {countryCode:string;sceneId:string;revision:number;draft:MethodConfiguration|null;current:PublishedMethods|null;pvGenerationDefaults?:PvGenerationParameters;pvTierDefaults?:{totalEfficiencyRatio:string}}
export function sceneMethodsApi(country:'CN'|'VN'){
  async function request(id:string,method:string,body?:unknown,publish=false):Promise<MethodState>{
    const path=`/api/v2/admin/product-scenes/${encodeURIComponent(id)}/methods${publish?'/publish':''}`;
    const response=await catalogFetch(`${path}?${new URLSearchParams({countryCode:country})}`,{
      method,...(body===undefined?{}:{headers:{'content-type':'application/json'},body:JSON.stringify(body)})});
    if(!response.ok)throw new Error(response.status===409?'内容已发生变化，请重新读取后再操作。':
      response.status===401||response.status===403?'请检查当前登录和场景管理权限。':
      response.status===422?'请检查填写的计算参数。':'暂时无法完成，请重试。');
    const value=await response.json() as MethodState;
    if(!value||value.countryCode!==country||value.sceneId!==id)throw new Error('返回的场景与当前选择不一致，请重新读取。');
    return value;
  }
  return {read:(id:string)=>request(id,'GET'),
    save:(id:string,configuration:MethodConfiguration,expectedRevision:number|null)=>request(id,'PUT',{expectedRevision,configuration}),
    publish:(id:string,expectedRevision:number)=>request(id,'POST',{expectedRevision},true)};
}
