import {catalogFetch} from '../lib/acceptanceSession';
export type ProductCategory='PV_MODULE'|'PV_INVERTER'|'WIND'|'STORAGE'|'CHARGING'|'DIESEL'|'TRANSFORMER'|'MATERIAL';
export const categories:readonly [ProductCategory,string][]=[['PV_MODULE','光伏组件'],['PV_INVERTER','光伏逆变器'],['WIND','风电设备'],['STORAGE','储能设备'],['CHARGING','充电设备'],['DIESEL','柴油发电机'],['TRANSFORMER','箱变'],['MATERIAL','物料']];
export type Fact=string|number|boolean|null|string[]|{powerKw:string;condition:string}[];
export interface ProductDraft{name:string;category:ProductCategory;subcategory:string;brand:string;model:string;description:string;parameters:Record<string,Fact>;dimensions:Record<string,string|null>;weight:Record<string,string|null>;price:{currency:string;unitPrice:string|null;totalPrice:string|null;basisQuantity:string|null;basisUnit:string|null;condition?:string|null;taxNote:string;scopeNote:string;quoteDate?:string|null}}
export interface ProductRecord{productId:string;revision:number;status:'DRAFT'|'PUBLISHED'|'STOPPED';draft:ProductDraft;configurationVersion:string;priceVersion:string}
export interface SceneAssociation{sceneId:string;name:string;modelCode:string;primaryClass:'户用'|'工商业'|'集中式'|null;order:number|null;sourceVersion:string;sourceSha256:string;pluginReleaseId:null;roles:Record<string,string[]>;manualOnlyProductIds:string[];conditions:string}
export interface SceneRecord{sceneId:string;revision:number;status:'DRAFT'|'PUBLISHED';association:SceneAssociation;ruleVersion:string}
export interface SceneEntry{reference:SceneAssociation;draft:SceneRecord|null;current:SceneRecord|null}
// This full-source Admin projection does not extend the legacy project association DTO.
export interface SceneFullReference extends SceneAssociation{taxonomyVersion:string|null;taxonomySha256:string|null;taxonomyDocumentId:string|null;mappingDocumentId:string|null;taxonomyLine:number|null;mappingLine:number|null}
export interface SceneIdentityReference{productId:string;ownership:'PLATFORM'|'PERSONAL';ownerUserId:string|null}
export interface SceneConfigurationDraft{baseSceneId:string;roles:Record<string,SceneIdentityReference[]>}
export interface SceneConfigurationRecord extends SceneConfigurationDraft{configurationId:string;ownership:'PLATFORM';ownerUserId:null;reference:SceneFullReference;revision:number;status:'DRAFT'|'PUBLISHED'|'STOPPED';ruleVersion:string;updatedBy:string}
export interface SceneProductSummary extends SceneIdentityReference{name:string|null;model:string|null;availability:'AVAILABLE'|'STOPPED'|'NOT_FOUND'}
export interface SceneAdminRow{configurationId:string;ownership:'PLATFORM'|'PERSONAL';ownerUserId:string|null;revision:number;status:'DRAFT'|'PUBLISHED'|'STOPPED'|null;baseSceneId:string;reference:SceneFullReference;roles:Record<string,SceneIdentityReference[]>;account:{userId:string;loginName:string;displayName:string}|null;productSummary?:SceneProductSummary[]}
export interface SceneConfigurationList{items:SceneAdminRow[];total:number}
export interface SceneEditorConfiguration{configurationId:string;ownership:'PLATFORM'|'PERSONAL';ownerUserId:string|null;revision:number;baseSceneId:string;reference:SceneFullReference;roles:Record<string,SceneIdentityReference[]>}
export interface SceneEditorDraft extends SceneConfigurationDraft{reference:SceneFullReference}
export interface ScenePrivateRecord{configurationId:string;ownerUserId:string;revision:number;syncRevision:number;draft:SceneEditorDraft|null;deleted:boolean}
export interface SceneDeletePreview{configurationId:string;ownerUserId?:string;revision:number;previewDigest:string}
export interface SceneReferenceList{items:SceneFullReference[];total:number;revision:number}
export interface ProductAdminRow extends ProductRecord{currentStatus:'PUBLISHED'|'STOPPED'|null;currentRevision:number|null}
export interface ProductList{items:ProductAdminRow[];total:number}
export interface DeletePreview{productId:string;revision:number;sceneIds:string[];previewDigest:string}
export interface AccountPublicRow{userId:string;loginName:string;displayName:string;status:'PENDING_ACTIVATION'|'ACTIVE';brand:'源和储';expiresAt:null;registeredAt?:string|null;phone?:string|null}
export interface AccountPublicList{items:AccountPublicRow[];total:number}
export function newDraft(category:ProductCategory):ProductDraft{return{name:'',category,subcategory:'',brand:'',model:'',description:'',parameters:{kind:category},dimensions:{},weight:{},price:{currency:'CNY',unitPrice:null,totalPrice:null,basisQuantity:null,basisUnit:null,taxNote:'',scopeNote:''}};}
// Admin-specific view definitions. No Desktop UI imports, computed defaults,
// quantity rules or independent business authority live in this adapter.
export type ParameterField=readonly [key:string,label:string,unit:string,type?:'integer'|'boolean'|'text'|'strings'|'conditions',choices?:readonly string[]];
export const fields:Record<ProductCategory,readonly ParameterField[]>={
 PV_MODULE:[['ratedPowerWp','实际额定功率','Wp'],['businessPowerWp','业务档位','Wp'],['vocV','开路电压','V'],['iscA','短路电流','A'],['vmpV','最大功率点电压','V'],['impA','最大功率点电流','A'],['efficiencyPercent','组件效率','%'],['gammaPmaxPercentPerC','功率温度系数','%/℃'],['betaVocPercentPerC','电压温度系数','%/℃'],['alphaIscPercentPerC','电流温度系数','%/℃'],['nmotC','额定运行温度','℃'],['maximumSystemVoltageV','最大系统电压','V'],['bifacialityPercent','双面率','%'],['faceType','单双面','','text'],['encapsulation','封装','','text']],
 PV_INVERTER:[['maximumInputStringCount','最大输入组串数','串','integer'],['businessPowerKw','业务档位','kW'],['ratedPowerKw','实际额定功率','kW'],['ratedPowerConditions','温度条件额定功率','kW','conditions'],['maximumActivePowerKw','最大有功功率','kW'],['maximumApparentPowerKva','最大视在功率','kVA'],['role','类型','','text',['GRID','HYBRID','OFFGRID']],['phase','相数','','text',['SINGLE','THREE']],['voltageAcV','交流电压','V'],['voltageAcOptionsV','支持的交流电压','V','strings'],['voltageAcDefaultV','默认交流电压','V'],['maximumVoltageDcV','最大直流电压','V'],['mpptMinimumV','MPPT最低电压','V'],['mpptMaximumV','MPPT最高电压','V'],['mpptCount','MPPT数量','','integer'],['inputCountPerMppt','每路MPPT输入数','','integer'],['maximumCurrentPerMpptA','MPPT最大电流','A'],['shortCircuitCurrentPerMpptA','MPPT短路电流','A'],['batteryMinimumV','电池最低电压','V'],['batteryMaximumV','电池最高电压','V'],['batteryChargePowerKw','电池充电功率','kW'],['batteryDischargePowerKw','电池放电功率','kW'],['backupRatedPowerKw','备电额定功率','kW'],['maximumEfficiencyPercent','最高效率','%'],['bmsProtocols','BMS协议','','strings']],
 WIND:[['ratedPowerKw','额定功率','kW'],['rotorDiameterM','风轮直径','m'],['hubHeightM','轮毂高度','m'],['cutInSpeedMps','切入风速','m/s'],['ratedSpeedMps','额定风速','m/s'],['cutOutSpeedMps','切出风速','m/s'],['voltageOutputV','输出电压','V'],['powerCurveReference','功率曲线引用','','text']],
 STORAGE:[['simulationCycleLifeCount','全周期循环次数','次','integer'],['cyclesPerOnePercentSohLoss','等效循环次数1%','次','integer'],['businessEnergyKwh','业务容量档位','kWh'],['ratedEnergyKwh','实际额定容量','kWh'],['ratedChargePowerKw','额定充电功率','kW'],['ratedDischargePowerKw','额定放电功率','kW'],['ratedOutputPowerKw','额定输出功率','kW'],['continuousChargePowerKw','持续充电功率','kW'],['continuousDischargePowerKw','持续放电功率','kW'],['pcsRatedPowerKw','PCS额定功率','kW'],['usableEnergyKwh','可用容量','kWh'],['socMinimumPercent','最低SOC','%'],['socMaximumPercent','最高SOC','%'],['dodPercent','放电深度','%'],['chargeEfficiencyPercent','充电效率','%'],['dischargeEfficiencyPercent','放电效率','%'],['includesPcs','包含PCS','','boolean'],['minimumVoltageV','最低电压','V'],['maximumVoltageV','最高电压','V'],['form','形态','','text'],['bmsProtocols','BMS协议','','strings']],
 CHARGING:[['technology','充电类型','','text',['AC','DC']],['ratedInputPowerKw','额定输入功率','kW'],['ratedOutputPowerKw','额定输出功率','kW'],['hostPowerKw','主机功率池','kW'],['perGunPowerKw','单枪功率','kW'],['connectorCount','枪口数','','integer'],['inputPhase','输入相数','','text',['SINGLE','THREE']],['inputVoltageV','输入电压','V'],['outputMinimumV','最低输出电压','V'],['outputMaximumV','最高输出电压','V'],['maximumOutputCurrentA','最大输出电流','A'],['ratedEfficiencyPercent','额定效率','%'],['standbyPowerW','待机功率','W'],['powerAllocation','功率分配','','text']],
 DIESEL:[['businessPowerKw','业务档位','kW'],['continuousPowerKw','持续功率','kW'],['primePowerKw','常用功率','kW'],['standbyPowerKw','备用功率','kW'],['ratedApparentPowerKva','额定视在功率','kVA'],['frequencyHz','频率','Hz'],['outputVoltageV','输出电压','V'],['powerFactor','功率因数',''],['ratedFuelLitersPerHour','额定耗油量','L/h'],['displacementLiters','排量','L'],['cylinderCount','缸数','','integer'],['ratedSpeedRpm','额定转速','rpm']],
 TRANSFORMER:[['ratedCapacityKva','额定容量','kVA'],['role','用途','','text',['STEP_UP','STEP_DOWN']],['highVoltageKv','高压侧电压','kV'],['lowVoltageKv','低压侧电压','kV'],['noLoadLossKw','空载损耗','kW'],['loadLossKw','负载损耗','kW'],['noLoadCurrentPercent','空载电流','%'],['shortCircuitImpedancePercent','短路阻抗','%'],['connectionGroup','联结组别','','text']],
 MATERIAL:[['specification','规格','','text'],['material','材质','','text'],['ratedVoltageText','额定电压说明','','text'],['nominalSectionText','截面说明','','text'],['soilCurrentA','埋地载流量','A'],['airCurrentA','空气载流量','A'],['resistanceOhmPerKm','电阻','Ω/km'],['reactanceOhmPerKm','电抗','Ω/km'],['outerDiameterMm','外径','mm']],
};
// Admin's independent projection for this field, never a product-value rewrite.
function pvVoltageDecimal(value:unknown):string{
 if(typeof value!=='string'||value.length>80||!/^(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(value))return '';
 const [coefficient,exponentText]=value.toLowerCase().split('e'),exponent=Number(exponentText??0);
 if(!Number.isSafeInteger(exponent)||Math.abs(exponent)>1000)return '';
 const parts=coefficient!.split('.'),raw=parts.join(''),point=parts[0]!.length+exponent;
 const plain=point<=0?'0.'+'0'.repeat(-point)+raw:point>=raw.length?raw+'0'.repeat(point-raw.length):raw.slice(0,point)+'.'+raw.slice(point);
 const [whole,fraction='']=plain.split('.'),normalized=(whole!.replace(/^0+(?=\d)/,'')||'0')+(fraction.replace(/0+$/,'')?'.'+fraction.replace(/0+$/,''):'');
 return normalized==='0'?'':normalized;
}
export function pvVoltageChoices(record:ProductRecord|null|undefined):string[]{
 const p=record?.draft.parameters;if(p?.kind!=='PV_INVERTER')return [];
 const options=p.voltageAcOptionsV,values=Array.isArray(options)&&options.length?options:typeof p.voltageAcV==='string'?[p.voltageAcV]:[];
 return values.map(pvVoltageDecimal).filter(Boolean);
}
export function pvVoltageDefault(record:ProductRecord|null|undefined):string{
 const p=record?.draft.parameters;if(p?.kind!=='PV_INVERTER')return '';
 const options=pvVoltageChoices(record),wanted=pvVoltageDecimal(p.voltageAcDefaultV);
 return p.voltageAcDefaultV!=null?options.find(v=>v===wanted)??'':options.length===1?options[0]!:'';
}
export function productApi(country:'CN'|'VN'){
 async function request<T>(path:string,method='GET',body?:unknown,query:Record<string,string|number|undefined>={}):Promise<T>{const parameters=new URLSearchParams({countryCode:country});for(const [key,value]of Object.entries(query))if(value!==undefined&&value!=='')parameters.set(key,String(value));const response=await catalogFetch(`${path}?${parameters}`,{method,...(body===undefined?{}:{headers:{'content-type':'application/json'},body:JSON.stringify(body)})});if(!response.ok)throw new Error(response.status===409?'内容已发生变化或账号已存在，请重新查看后操作。':response.status===401||response.status===403?'请检查当前登录和产品管理权限。':response.status===422?'请检查填写的产品参数和价格。':'暂时无法完成，请重试。');return response.json() as Promise<T>;}
 const path=(id:string)=>`/api/v2/admin/products/${encodeURIComponent(id)}`;
 const accounts=(query:Record<string,string|number|undefined>={})=>request<AccountPublicList>('/api/v2/admin/product-accounts','GET',undefined,{limit:50,offset:0,...query});
 const sceneReferences=(query:Record<string,string|number|undefined>={})=>request<SceneReferenceList>('/api/v2/admin/product-scenes','GET',undefined,{projection:'reference',limit:200,offset:0,...query});
 const sceneConfigurations=(query:Record<string,string|number|undefined>={})=>request<SceneConfigurationList>('/api/v2/admin/product-scenes','GET',undefined,{projection:'configuration',limit:50,offset:0,...query});
 const configurationPath=(id:string)=>`/api/v2/admin/product-scenes/configurations/${encodeURIComponent(id)}`;
 const privateScenePath=(owner:string,id:string)=>`/api/v2/admin/product-scenes/private/${encodeURIComponent(owner)}/${encodeURIComponent(id)}`;
 const sceneActions={
  sceneConfiguration:(id:string)=>request<{draft:SceneConfigurationRecord;current:SceneConfigurationRecord|null}>(configurationPath(id)),
  saveSceneConfiguration:(draft:SceneConfigurationDraft,record:{configurationId:string;revision:number}|null)=>request<SceneConfigurationRecord>(record?configurationPath(record.configurationId):'/api/v2/admin/product-scenes/configurations',record?'PUT':'POST',record?{expectedRevision:record.revision,draft}:{draft}),
  publishSceneConfiguration:(id:string,revision:number)=>request<SceneConfigurationRecord>(configurationPath(id)+'/publish','POST',{expectedRevision:revision}),
  stopSceneConfiguration:(id:string,revision:number)=>request<SceneConfigurationRecord>(configurationPath(id)+'/stop','POST',{expectedRevision:revision}),
  previewSceneConfiguration:(id:string)=>request<SceneDeletePreview>(configurationPath(id)+'/delete-preview','POST'),
  removeSceneConfiguration:(id:string,digest:string)=>request<{configurationId:string;deleted:true}>(configurationPath(id),'DELETE',{previewDigest:digest,confirmed:true}),
  privateSceneConfiguration:(owner:string,id:string)=>request<ScenePrivateRecord>(privateScenePath(owner,id)),
  savePrivateSceneConfiguration:(owner:string,id:string,revision:number,draft:SceneEditorDraft)=>request<ScenePrivateRecord>(privateScenePath(owner,id),'PUT',{expectedRevision:revision,draft}),
  previewPrivateSceneConfiguration:(owner:string,id:string)=>request<SceneDeletePreview>(privateScenePath(owner,id)+'/delete-preview','POST'),
  removePrivateSceneConfiguration:(owner:string,id:string,digest:string)=>request<ScenePrivateRecord>(privateScenePath(owner,id),'DELETE',{previewDigest:digest,confirmed:true}),
 };
 return {...sceneActions,accounts,sceneReferences,sceneConfigurations,list:(query:Record<string,string|number|undefined>)=>request<ProductList>('/api/v2/admin/products','GET',undefined,{limit:50,offset:0,...query}),details:(id:string)=>request<{draft:ProductRecord;current:ProductRecord|null;source:unknown}>(path(id)),save:(draft:ProductDraft,record:ProductRecord|null)=>request<ProductRecord>(record?path(record.productId):'/api/v2/admin/products',record?'PUT':'POST',record?{expectedRevision:record.revision,draft}:draft),publish:(id:string,revision:number)=>request<ProductRecord>(path(id)+'/publish','POST',{expectedRevision:revision}),stop:(id:string,revision:number)=>request<ProductRecord>(path(id)+'/stop','POST',{expectedRevision:revision}),preview:(id:string)=>request<DeletePreview>(path(id)+'/delete-preview','POST'),remove:(id:string,digest:string)=>request<{deleted:boolean}>(path(id),'DELETE',{previewDigest:digest,confirmed:true}),scenes:()=>request<SceneEntry[]>('/api/v2/admin/product-scenes'),saveScene:(association:SceneAssociation,revision:number|null)=>request<SceneRecord>(`/api/v2/admin/product-scenes/${encodeURIComponent(association.sceneId)}`,'PUT',{association,expectedRevision:revision}),publishScene:(id:string,revision:number)=>request<SceneRecord>(`/api/v2/admin/product-scenes/${encodeURIComponent(id)}/publish`,'POST',{expectedRevision:revision}),provision:(loginName:string,displayName:string)=>request<{user:{userId:string;loginName:string;displayName:string};activationToken:string}>('/api/v2/admin/product-accounts','POST',{loginName,displayName})};
}
