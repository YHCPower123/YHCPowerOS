import {readPvAssessmentEnergy} from './consumptionIntake';
import type {SemanticInput} from './semanticIntake';
import {assistantBoundary} from './assistantIntent';
import {capacityFields,readCapacityInputs,validManualCapacity,manualAreaConflict,type CapacityValues} from './intakeCapacity';
import {assistantProjectName} from './assistantProjectName';
import {assistantProjectGoal,nonActionableProposal,hypotheticalProjectRequest,refusesProposal} from './assistantProjectFlow';
import { Exact } from './economicDecimal';
import { projectAiSeed,resolveProjectAiRegion,projectChargingFacilities } from './projectAi';
import type { BusinessLocation, CouplingCommon, ModelCode } from './couplingTypes';
import type { ProjectAiCapacityGroup, ProjectAiState } from './projectAi';
import type { WeatherRegion } from './weatherResourceWorkflow';
import {initialChargingEquipmentCount} from './projectParameterEdit';

export type AssessmentPeriod = 'MONTHLY' | 'ANNUAL';
export type PvAssessmentEnergy = { period: AssessmentPeriod | null; kwh: string };
export type PvIntakeSettings=Pick<import('./projectAi').ProjectAiSeed,'name'|'businessMonth'|'transformerKva'|'meteringPoint'|'modelInputs'>;
export type ProjectIntakeModel=Exclude<ModelCode,'DIESEL'>;
export type PvTrialInput = { countryCode: string; location: BusinessLocation; projectAddress?: string; locationLabel?: string; models?:ProjectIntakeModel[]; settings?:PvIntakeSettings; energy: PvAssessmentEnergy & { period: AssessmentPeriod } };
export interface PvProjectIntake {capacityQuestions?:('PV'|'STORAGE')[];models:ProjectIntakeModel[];energy:PvAssessmentEnergy|null;settings?:PvIntakeSettings;locationText?:string;location?:BusinessLocation;projectAddress?:string}
export type PvIntakeState=Pick<ProjectAiState,'defaultValues'|'capacityGroups'|'capacitySizing'|'busy'|'ready'|'status'|'recommendation'|'issues'>&{capacityChoiceReady?:boolean;requiredPvTilt?:boolean;preparedNonCapacityModels?:readonly ModelCode[]};

/** Candidate extraction only. Capacity, assumptions and execution stay in the existing workspace. */
export interface AiMaterialProject {id:string;name:string;region:string;createdAt:string;address?:string;meterNumber?:string}
export function projectMaterialScope(text:string):'CURRENT'|'NEW'|'ASK'|null {
  const boundary=assistantBoundary(text);
  if(boundary.readOnly||boundary.exportOnly)return null;
  if(boundary.target==='NEW'||boundary.target==='CURRENT')return boundary.target;
  if(readOnlyOrNegative.test(text)||nonActionableProposal(text))return null;
  const newProject=/另一个项目|新建(?:一个)?(?:光伏|光储|光储充|风光储充)?项目|新的项目|独立项目/u.exec(text);
  if(newProject&&!/(?:不(?:再|想|打算|是)?|别|无需|无须)\s*$/u.test(text.slice(0,newProject.index)))return 'NEW';
  const material=!!readPvAssessmentEnergy(text)||/模拟.*(?:负荷|用电)|项目(?:地址|地点)|(?:想装|安装).*光伏|光储/u.test(text);
  if(!material)return null;
  return /当前项目|本项目|这个项目|补录|补充/u.test(text)?'CURRENT':'ASK';
}
export function currentMaterialCommand(text:string):string|null {
  const energy=readPvAssessmentEnergy(text);
  if(!energy?.period)return null;
  return (energy.period==='MONTHLY'?'典型月用电量':'年用电量')+'改为'+energy.kwh+' kWh';
}
/** Explicit project names only. City, energy or model alone never establish ownership. */
export function materialProjectMatches(text:string,projects:readonly AiMaterialProject[]):string[] {
  const explicit=/(?:项目名称|项目名)\s*(?:为|是|叫|[:：])?\s*[「“"]([^」”"，,。；;\n]+)[」”"]/u.exec(text)?.[1]?.trim()
    ?? /(?:给|补充|补录|用于)\s*[「“"]([^」”"，,。；;\n]+)[」”"]\s*项目/u.exec(text)?.[1]?.trim();
  const meter=/(?:表计|计量点)(?:资产)?编号\s*[:：]?\s*([^，,。；;\s]{4,160})/u.exec(text)?.[1];
  const address=[...text.matchAll(projectAddressPattern)].map(match=>match[1]!.trim()).filter(value=>value.length>=6&&/路|号|街道|园区|工业园|大道/u.test(value));
  return projects.filter(p=>explicit&&p.name===explicit||meter&&p.meterNumber===meter||p.address&&address.includes(p.address)).map(p=>p.id);
}
/** 「惠州市，年用电118万，做光伏储能项目」 states a project; a question about doing one does not. */
function statesProjectBrief(text:string):boolean {
  const {readOnly,exportOnly,refused}=assistantBoundary(text);
  return !readOnly&&!exportOnly&&!refused&&!!readPvAssessmentEnergy(text)&&!/[？?吗呢]|什么|怎么|怎样|如何|是否|能否|多少|哪些|注意/u.test(text)
    &&/(?:^|[，,。；;、\s])(?:我们?|客户|业主)?(?:要|准备|打算|计划|需要)?(?:做|上|建|装)(?:一?[个套])?(?:工商业|工厂|厂房|屋顶|分布式|户用|家用)*(?:光伏|光储|风光|储能|光\+储)/u.test(text);
}
export function readPvProjectIntake(text:string, previous?:PvProjectIntake,confirmedNew=false,semantic?:SemanticInput|null):PvProjectIntake|null {
  if(assistantBoundary(text).knowledge||readOnlyOrNegative.test(text)||hypotheticalProjectRequest(text)||/柴油/u.test(text)||refusesProposal(text)||nonActionableProposal(text)&&!isPvAssessmentRequest(text))return null;
  if(previous&&/^重试[。！!]?$/u.test(text))return {...previous,models:[...previous.models]};
  const quantities={...semantic?.inputs,...readCapacityInputs(text)};
  const seed=projectAiSeed(text,previous?.settings??{});
  const mentioned=seed.models??[];
  const capacityAnswer=!!previous&&Object.keys(quantities).length>0&&mentioned.every(m=>m!=='DIESEL'&&previous.models.includes(m));
  const modelMention=mentioned.length>0;
  const chargingFacilities=projectChargingFacilities(text);
  const chargingAnswer=!!previous?.models.includes('CHARGING')&&initialChargingEquipmentCount(text)!==undefined&&mentioned.every(model=>model==='CHARGING');
  // Only the four approved routes. Never remove a requested model to fit a simpler route.
  if(!capacityAnswer&&!chargingAnswer&&modelMention&&chargingFacilities!=='CONFLICT'&&(!mentioned.includes('PV')||mentioned.includes('CHARGING')&&!mentioned.includes('STORAGE')||mentioned.includes('WIND')&&!(mentioned.includes('STORAGE')&&mentioned.includes('CHARGING'))))return null;
  const start=confirmedNew||semantic?.goal==='PROPOSAL'||modelMention&&(assistantProjectGoal(text)==='PROPOSAL'||/想装|想做|安装|建设|规划|能装|装多|配多|初测|估算|测算|算一下|算一算|帮我算/u.test(text)||statesProjectBrief(text)||!!previous&&!previous.models.length);
  const bare=/^\s*\d+(?:\.\d{1,4})?\s*万?\s*(?:度|kWh|MWh|千瓦时|兆瓦时)\s*[。！!]?$/iu.test(text);
  const fields=semantic?.fields;
  if(fields?.AREA_M2&&seed.modelInputs?.PV?.availableAreaM2===undefined)seed.modelInputs={...seed.modelInputs,PV:{...seed.modelInputs?.PV,availableAreaM2:fields.AREA_M2}};
  if(fields?.TRANSFORMER_KVA&&!seed.transformerKva)seed.transformerKva=fields.TRANSFORMER_KVA;
  const candidate:PvAssessmentEnergy|null=fields?.ANNUAL_KWH?{period:'ANNUAL',kwh:fields.ANNUAL_KWH}:
    fields?.MONTHLY_KWH?{period:'MONTHLY',kwh:fields.MONTHLY_KWH}:null;
  const energy=readPvAssessmentEnergy(text)??candidate??(previous&&bare?readPvAssessmentEnergy('用电'+text):null);
  const period=readAssessmentPeriodReply(text);
  if(!start&&!capacityAnswer&&!chargingAnswer&&(!previous||!energy&&!period&&!looksLikePvLocationReply(text)))return null;
  const models=chargingAnswer||capacityAnswer?[...previous!.models]:chargingFacilities==='CONFLICT'?[]:modelMention?mentioned as ProjectIntakeModel[]:[...previous?.models??[]];
  const capacityQuestions=new Set(previous?.capacityQuestions);
  for(const model of ['PV','STORAGE'] as const){
    if(!models.includes(model)){capacityQuestions.delete(model);continue;}
    const value=quantities[model];
    if(value===undefined)continue;
    if(value===null){capacityQuestions.add(model);continue;}
    capacityQuestions.delete(model);
    seed.modelInputs={...seed.modelInputs,[model]:{...seed.modelInputs?.[model],[capacityFields[model].key]:value}};
  }
  const settings:PvIntakeSettings={...(seed.name?{name:seed.name}:{}),...(seed.businessMonth?{businessMonth:seed.businessMonth}:{}),...(seed.transformerKva?{transformerKva:seed.transformerKva}:{}),...(seed.meteringPoint?{meteringPoint:seed.meteringPoint}:{}),...(seed.modelInputs?{modelInputs:seed.modelInputs}:{})};
  const modelAnswer=!!previous?.locationText&&/^(?:想装)?(?:光伏(?:和储能)?|光储充|风光储充)[。！!]?$/u.test(text.trim());
  return {...(Object.keys(settings).length?{settings}:{}),models,...(capacityQuestions.size?{capacityQuestions:[...capacityQuestions]}:{}),
    energy:energy??(period&&previous?.energy?{...previous.energy,period}:previous?.energy??null),
    ...(!modelAnswer&&(start||needsPvLocationClarification(text)||!period&&!energy&&looksLikePvLocationReply(text))?{locationText:text}:previous?.locationText?{locationText:previous.locationText,...(previous.location?{location:previous.location}:{}),...(previous.projectAddress?{projectAddress:previous.projectAddress}:{})}:{})};
}
export function needsChargingCount(value:PvProjectIntake):boolean{
  const input=value.settings?.modelInputs?.CHARGING;
  if(!value.models.includes('CHARGING')||!input||!Object.hasOwn(input,'count'))return false;
  const count=input.count;
  return !((typeof count==='number'||typeof count==='string')&&/^\d+$/u.test(String(count))&&Number.isSafeInteger(Number(count)));
}
export function pvProjectQuestion(value:PvProjectIntake):{field:'MODEL'|'ENERGY'|'PERIOD'|'LOCATION'|'CHARGING_COUNT';text:string} {
  if(!value.models.length)return {field:'MODEL',text:'这个新项目采用哪种配置？'};
  if(!value.energy)return {field:'ENERGY',text:'请提供年用电量或典型月用电量（含单位）。'};
  if(!value.energy.period)return {field:'PERIOD',text:'这笔电量是全年用电量，还是典型月用电量？'};
  if(needsChargingCount(value))return {field:'CHARGING_COUNT',text:'请确认充电设备数量，填写非负整数台数。'};
  return {field:'LOCATION',text:'项目在哪个省、市？'};
}
export function canConfirmPvProject(models:readonly ModelCode[],groups:readonly ProjectAiCapacityGroup[],choices:Partial<Record<ModelCode,string>>,manual:Partial<Record<ModelCode,string>>={},preparedNonCapacityModels:readonly ModelCode[]=[]) {
  if(manualAreaConflict(groups,manual)||pvRecommendedAreaConflict(groups,choices,manual))return false;
  return models.length>0&&models.every(model=>{
    if(model==='CHARGING')return preparedNonCapacityModels.includes(model)&&choices[model]===undefined&&manual[model]===undefined;
    const group=groups.find(item=>item.model===model);
    if(manual[model]!==undefined)return !!group&&group.options.some(option=>option.available)&&choices[model]===undefined&&validManualCapacity(manual[model]!);
    return !!group&&group.options.some(option=>option.available&&option.fitsAvailableArea!==false&&option.value===(choices[model]??group.selected));
  });
}

/** After confirming a roof area, keep the explicit tier or the original default when it fits.
 * A displayed equal area is not authority to override the expert fit flag. */
export function pvAutomaticChoices(models:readonly ModelCode[],groups:readonly ProjectAiCapacityGroup[],areaConfirmed:boolean,preparedNonCapacityModels:readonly ModelCode[]=[],requestedPvTier?:string,manual:CapacityValues={}):Partial<Record<ModelCode,string>>|null{
 const requested=groups.find(group=>group.model==='PV')?.options.find(option=>option.value===requestedPvTier);
 if(requestedPvTier&&!requested?.available)return null;
 const preferred=requestedPvTier?{PV:requestedPvTier}:{};
 if(canConfirmPvProject(models,groups,preferred,manual,preparedNonCapacityModels))return preferred;
 if(requestedPvTier&&requested?.fitsAvailableArea!==false)return null;
 const area=groups.find(group=>group.model==='PV')?.options.find(option=>option.value==='AREA');
 const choices={PV:'AREA'};
 return areaConfirmed&&area?.available&&area.fitsAvailableArea===true&&canConfirmPvProject(models,groups,choices,manual,preparedNonCapacityModels)?choices:null;
}

export function pvRecommendedAreaConflict(groups:readonly ProjectAiCapacityGroup[],choices:Partial<Record<ModelCode,string>>,manual:Partial<Record<ModelCode,string>>={}){
 if(manual.PV!==undefined)return null;
 const group=groups.find(g=>g.model==='PV'),option=group?.options.find(o=>o.value===(choices.PV??group.selected));
 if(!option?.available||option.fitsAvailableArea!==false||!group?.availableAreaM2||!option.requiredAreaM2)return null;
 try{
  const available=Exact.of(group.availableAreaM2),required=Exact.of(option.requiredAreaM2);
  if(available.compare('0')<=0||required.compare(available)<=0)return null;
  return {availableAreaM2:group.availableAreaM2,requiredAreaM2:option.requiredAreaM2,differenceM2:required.sub(available).text()};
 }catch{return null;}
}

const readOnlyOrNegative = /上次|历史|已保存|原理|怎么|怎样|如何|为什么|不要|不用|别算|先别|不算|举例|假如|比如|只想了解|不需要|测试样例/u;
const otherModel = /储能|光储|风电|风光|柴油|充电桩/u;

export function isPvAssessmentRequest(text: string) {
  return /光伏/u.test(text) && /能装多大|能装多少|装多少|装多大|配多大|初测|估算|测算|算一下|算一算|帮我算/u.test(text)
    && !readOnlyOrNegative.test(text) && !otherModel.test(text)
    && !/^(?:看看?|查看|解释|了解)/u.test(text.trim());
}

export {readPvAssessmentEnergy} from './consumptionIntake';

const projectAddressPattern = /项目(?:地址|地点|所在地)?\s*(?:位于|在|是|为|[:：])\s*([^，,。；;？！!?\r\n]+)/gu;
const companyAddressPattern = /(?:公司|企业|总部)(?:注册地|所在地|地址|总部)?\s*(?:位于|在|是|为|[:：])/u;
const detailedAddress = /(?:街道|乡|镇|村|园区|开发区|路|号)(?=$|[，,。；;？！!?\s])/u;

export function looksLikePvLocationReply(text: string): boolean {
  return /^(?:在|位于)?[\p{Script=Han}·\s]{2,24}[。]?$/u.test(text)
    || [...text.matchAll(projectAddressPattern)].length > 0 || companyAddressPattern.test(text);
}

export function resolvePvTrialLocation(text: string, regions: readonly WeatherRegion[]) {
  const explicit = [...new Set([...text.matchAll(projectAddressPattern)].map(match => match[1]!.trim()))];
  if (explicit.length > 1 || (!explicit.length && companyAddressPattern.test(text))) return null;
  const address = explicit[0] ?? text;
  // Identical city/county labels cannot identify two levels from the same words.
  // Keep the explicit city; a county needs a distinguishable name or the existing picker.
  const byId=new Map(regions.map(region=>[region.regionObjectId,region]));
  const identifiable=regions.filter(region=>region.level!=='COUNTY'||byId.get(region.parentRegionObjectId??'')?.displayName!==region.displayName);
  const location = resolveProjectAiRegion(address, identifiable);
  if (!location?.cityObjectId) return null;
  const projectAddress = explicit[0] ?? (looksLikePvLocationReply(address) && detailedAddress.test(address) ? address.replace(/[。]$/u, '').trim() : undefined);
  return { location, ...(projectAddress ? {projectAddress} : {}) };
}

export function needsPvLocationClarification(text: string): boolean {
  return detailedAddress.test(text) || companyAddressPattern.test(text) || [...text.matchAll(projectAddressPattern)].length > 0;
}

export function pvAssessmentQuestion(energy: PvAssessmentEnergy | null): string {
  if (!energy) return '要做光伏初测，请提供年用电量或典型月用电量。';
  if (!energy.period) return '这笔电量是全年用电量，还是可用于初测的典型月用电量？';
  return (energy.period === 'MONTHLY'
    ? `已记下典型月用电 ${Exact.of(energy.kwh).div('10000').text()} 万度，测算时按各月用电权重推算全年。 `
    : '') + '项目在哪个市？我可以先做光伏初测，不用先建项目。';
}

export function readAssessmentPeriodReply(text: string): AssessmentPeriod | null {
  if (/^(?:按|是|就是)?\s*(?:年|全年|每年)(?:度|用电量|用电|计算)?[。！]?$/u.test(text)) return 'ANNUAL';
  if (/^(?:按|是|就是)?\s*(?:每月|月均|典型月|代表月)(?:用电量|用电|计算)?[。！]?$/u.test(text)) return 'MONTHLY';
  return null;
}

export function trialCommon(common: CouplingCommon, trial: PvTrialInput): CouplingCommon {
  const monthly = trial.energy.period === 'MONTHLY';
  return {
    ...common, ...trial.location, countryCode: trial.countryCode, projectName: assistantProjectName({
      explicit:trial.settings?.name,location:trial.locationLabel,energy:trial.locationLabel?trial.energy:null,
      fallback:trial.models?.includes('WIND')?'风光储充项目':trial.models?.includes('CHARGING')?'光储充项目':trial.models?.includes('STORAGE')?'光储项目':'光伏项目',
    }).name,
    ...(trial.settings?.businessMonth?{businessMonth:trial.settings.businessMonth}:{}),
    ...(trial.settings?.transformerKva?{transformerCapacityKva:trial.settings.transformerKva}:{}),
    ...(trial.settings?.meteringPoint?{meteringPoint:trial.settings.meteringPoint}:{}),
    energyInputMode: monthly ? 'MONTHLY_ENERGY' : 'ANNUAL_ENERGY',
    annualEnergyKwh: monthly ? null : trial.energy.kwh,
    monthlyReferenceEnergyKwh: monthly ? trial.energy.kwh : null,
  };
}
/** Read-only intake readiness; TOTAL remains unavailable for parameter writes and calculations. */
export function canReadProjectMaterial(state:{busy:boolean}|null|undefined,meter:{scope:string;busy:boolean}|null|undefined,hasFiles:boolean,siteImage:boolean):boolean{
  if(!meter?.scope||meter.busy)return false;
  if(meter.scope==='TOTAL')return hasFiles&&!siteImage;
  return !!state&&!state.busy;
}
