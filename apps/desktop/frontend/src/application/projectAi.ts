import {capacityText,type GridCapacityWording} from './gridCapacity';
import {readCapacityInputs,capacityFields} from './intakeCapacity';
import {readPvAssessmentEnergy} from './consumptionIntake';
import {assistantBoundary} from './assistantIntent';
import type { CoupledKeyMetrics, ModelCode, WorkspacePage } from './couplingTypes';
import { billCellOrigin, businessValue, fixedMetric, metricValue, projectBillPrices, projectMetricDefinitions, projectMetricKeys, scaledMetric } from './couplingProjection';
import { Exact } from './economicDecimal';
import { excludesStorageFromPvProject, mentionsPvWithStorage } from './assistantProjectFlow';
import { requestsNewEnergyProject } from './homeConversation';
import { clarifyProjectAiQuestion, priorityProjectAiCard } from './projectAiPriority';
import type { EnergyBillInput } from './couplingTypes';
import type { ProjectProgress } from './projectProgress';
import {initialPvInstallation,initialChargingEquipmentCount} from './projectParameterEdit';

export type ProjectAiIntent = {kind:'CREATE'|'RESULT'|'PARAMETERS'|'EXPORT'|'BILL'|'CAPACITY_UNIT'}
  | {kind:'CAPACITY'; capacityKw:string};

export interface ProjectAiSeed {
  intakeOperationId?:string;
  modelInputs?: Partial<Record<ModelCode,Record<string,unknown>>>;
  assessment?: import('./storageAssessment').StorageAssessmentInputs;
  confirmSettingsInChat?: boolean;
  temporaryName?: boolean;
  name?: string;
  locationText?: string;
  models?: ModelCode[];
  businessMonth?: string;
  transformerKva?: string;
  annualKwh?: string;
  /** One usual month instead of the year; the calculation spreads it by the month weights. */ monthlyKwh?: string;
  meteringPoint?: NonNullable<import('./couplingTypes').CouplingCommon['meteringPoint']>;
}

export function resolveProjectAiRegion(location: string, regions: readonly import('./weatherResourceWorkflow').WeatherRegion[]) {
  const matches = (region: typeof regions[number]) => {
    const label = region.displayName, short = label.replace(/(?:省|市)$/u, '');
    return location.includes(label) || (short.length >= 2 && location.includes(short));
  };
  const provinces = regions.filter(region => region.level === 'PROVINCE' && matches(region));
  const cities = regions.filter(region => region.level === 'CITY' && matches(region) &&
    (!provinces.length || provinces.some(parent => parent.regionObjectId === region.parentRegionObjectId)));
  const city = cities.length === 1 ? cities[0] : undefined;
  const province = provinces.length === 1 ? provinces[0]?.regionObjectId : city?.parentRegionObjectId;
  const counties = city ? regions.filter(region=>region.level==='COUNTY'&&region.parentRegionObjectId===city.regionObjectId&&matches(region)) : [];
  return province && provinces.length <= 1 && cities.length <= 1 ? {
    provinceObjectId: province, cityObjectId: city?.parentRegionObjectId === province ? city.regionObjectId : null,
    countyObjectId: counties.length===1 ? counties[0]!.regionObjectId : null,
  } : null;
}

export interface ProjectAiCapacityGroup {
  model: ModelCode;
  selected: string | null;
  storageEquipment?: {model: string; ratedKwh: string | null};
  availableAreaM2?:string|null;
  options: { value: string; label: string; available: boolean;requiredAreaM2?:string|null;fitsAvailableArea?:boolean|null;installedCapacityKw?:string|null;consumptionTarget?:string|null;actualConsumptionRatio?:string|null }[];
}

export function storageEquipmentLabel(equipment: ProjectAiCapacityGroup['storageEquipment']): string {
  if (!equipment) return '';
  return '型号 '+equipment.model+(equipment.ratedKwh?' · 单台 '+equipment.ratedKwh+' kWh':'');
}

export interface ProjectAiStep {
  id: string;
  after: number | null;
  order?: number;
  label: string;
  detail?: string;
  rows: readonly (readonly [string, string])[];
  resultVersion?: string;
  storageMetrics?: boolean;
  installations?: readonly import('./projectResultInstallations').ProjectResultInstallation[];
  h5Html?: string;
  proposal?: import('./projectResultHistory').ProjectResultReference;
  modificationTurnId?:number;
}

export interface ProjectAiState {
  factoryLoad?:import('./factoryLoadEvidence').FactoryLoadEvidence|undefined;
  requiredWindMechanism?: import('./projectWindMechanism').WindMechanismQuestion|null;
  name: string;
  projectType: string;
  regions: readonly string[];
  models: string[];
  modelCodes?: readonly ModelCode[];
  transformerKva: string | null;
  transformerEstimated?: boolean;
  /** How this project class names its supply capacity; a transformer when absent. */
  capacityWording?: GridCapacityWording;
  businessMonth: string;
  loadOrigin: string | null;
  billMonths: string[];
  defaultValues: [string, string][];
  pvCapacityKw?: string | null;
  revision: number | null;
  busy: boolean;
  progress?: readonly ProjectProgress[];
  optimizationStatus?: 'running' | 'ready' | undefined;
  issues: string[];
  ready: boolean;
  status: string;
  failure?: string;
  meterNumber?: string | null;
  capacityGroups?: ProjectAiCapacityGroup[];
  capacitySizing?: Partial<Record<ModelCode,import('./couplingSizing').CouplingSizingFacts>>;
  requiredPvTilt?:boolean;
  recommendation?: {message:string; busy:boolean};
  proposalCount?: number;
  resume?: {
    draftSaved: boolean;
    latestCalculation: string | null;
    usesCurrentInput: boolean;
    currentProposal: number | null;
    latestProposal: number | null;
    proposalsLoaded: boolean;
  };
  details?: {
    models: readonly ModelCode[];
    tariffs: ProjectAiTariff[];
    tiers: Partial<Record<ModelCode, {selected: string | null; options: string[]; installed?:string}>>;
    facts: ProjectAiFact[];
    loading?: boolean;
  };
  result: {version:string; metrics:[string,string][]; installations?:readonly import('./projectResultInstallations').ProjectResultInstallation[]} | null;
}

/** Shared business facts for desktop interaction and local transport adapters.
 * A saved version is not proof it belongs to the current input. Authorization,
 * explicit confirmation and fresh native receipt checks remain with their owners. */
export function projectAiExecutionState(state:ProjectAiState|null|undefined) {
  return {busy:!!state?.busy,ready:!!state?.ready,issues:[...(state?.issues??[])],
    phases:state?.progress?.map(row=>row.phase)??[],failed:!!state?.failure,
    currentVersion:state?.result?.version??null,usesCurrentInput:state?.resume?.usesCurrentInput===true};
}

export const projectAiPages = [
  ['BASICS','基础信息'], ['ASSUMPTIONS','模拟假设'], ['ANALYSIS','仿真分析'], ['FINANCE','财务分析'],
  ['OPTIMIZATION','寻优分析'], ['PROPOSAL','方案输出'],
] as const satisfies readonly (readonly [WorkspacePage, string])[];

export type ProjectAiPage = typeof projectAiPages[number][0];

export interface ProjectAiCard {
  page: ProjectAiPage;
  label: string;
  status: string;
  rows: readonly [string, string][];
}

export interface ProjectAiFact {
  page: ProjectAiPage;
  label: string;
  value: string;
  model?: ModelCode;
  period?: string;
  basis?: 'INVESTOR'|'MARKET';
  scope?: 'INDEPENDENT';
  parameterKey?: string;
}

export function projectAiNumber(value:string,places=2):string {
  const display=businessValue(value,places);
  return display==='-'?(places?'0.'+'0'.repeat(places):'0'):display;
}

interface ProjectAiTariff {
  month: string;
  peak: string | null;
  valley: string | null;
  peakSource: string;
  valleySource: string;
  rows: [string,string][];
}

export function projectAiTariffs(bill: EnergyBillInput): ProjectAiTariff[] {
  const labels = ['尖段','峰段','平段','谷段','深谷段'];
  return bill.months.map(row => {
    const prices = projectBillPrices(row,bill.touPlan);
    const source = (i: number) => {
      const origin = billCellOrigin(row,'bandPrices',i);
      return origin === 'USER' ? '用户数据' : origin === 'PLATFORM' ? '平台数据' : origin === 'SIMULATED' ? '模拟数据' : '';
    };
    return {month:row.month, peak:row.bandPrices[1]??null, valley:row.bandPrices[3]??null,
      peakSource:source(1), valleySource:source(3), rows:labels.flatMap((label,i)=>{
        const value=row.bandPrices[i];
        return value==null || prices[i]==null ? [] : [[label,projectAiNumber(value,4)+' 元/kWh'+(source(i)?' · '+source(i):'')]];
      })};
  });
}

const modelTerms: readonly (readonly [ModelCode, RegExp])[] = [
  ['STORAGE', /储能|电池/u], ['WIND', /风电|风机/u], ['CHARGING', /充电桩|充电站/u],
  ['DIESEL', /柴油/u], ['PV', /光伏|逆变器|组件/u],
];

const modelNames: Record<ModelCode,string> = {PV:'光伏',WIND:'风电',STORAGE:'储能',CHARGING:'充电桩',DIESEL:'柴油发电'};
export const projectAiOwnerRatioKey = 'income.emcOwnerRatio';
const ownerRatioQuestion = /业主(?:方)?(?:的)?\s*(?:分成|分红|分配比例|收益比例|比例)|给业主(?:方)?(?:分(?:成|多少|几成)|几成)/u;
const pageGuides:Record<ProjectAiPage,string> = {
  BASICS:'可在「基础信息」核对项目地区、业务月份、电费单和负荷。',
  ASSUMPTIONS:'可在「模拟假设」核对所选模型、装机推荐和更多参数。',
  ANALYSIS:'可在「仿真分析」核对耦合或单模型的运行结果。',
  FINANCE:'可在「财务分析」核对资方或市场口径及相应报表。',
  OPTIMIZATION:'可在「寻优分析」选择模型、指标和变量档位。',
  PROPOSAL:'可在「方案输出」核对已保存方案和可用导出格式。',
};

export function projectAiLookup(text:string, state:ProjectAiState|null, currentMonth:string): {card?:ProjectAiCard;guide?:string} {
  const details = state?.details;
  const model = modelTerms.find(([, term])=>term.test(text))?.[0];
  const requestedModels = modelTerms.filter(([,term])=>term.test(text)).map(([code])=>code);
  const card = (page:ProjectAiPage,label:string,status:string,rows:[string,string][]) => ({card:{page,label,status,rows}});
  const explicitMonth = text.match(/(20\d{2})(?:年\s*|-)(0?[1-9]|1[0-2])(?:月|(?!\d))/u);
  const calendarMonth = text.match(/(?<!\d)(0?[1-9]|1[0-2])月/u)?.[1]?.padStart(2,'0');
  const year = text.match(/第\s*(\d{1,2})\s*年/u)?.[1];
  const timeSeries=/分时时段|(?:峰|谷|尖|平)段时段|几点.*(?:峰|谷)|生产排班|生产天数|休息天数|负荷加权天数|有效负荷天数|数据复核|实时电价|现货电价|月用电量|月度用电|最大负荷|最大需量|票面总电量/u.test(text);
  const period = explicitMonth?.[1] && explicitMonth[2] ? explicitMonth[1]+'-'+explicitMonth[2].padStart(2,'0') :
    calendarMonth ?? (/本月|当前月份/u.test(text)?currentMonth : year ? 'Y'+Number(year) : timeSeries?currentMonth:undefined);
  const market = /市场(?:算法|口径|版|.*(?:IRR|回收期|收益率))/iu.test(text);
  const independent = /独立运行|独立基准|单独运行|纯光伏|纯风电/u.test(text);

  if (ownerRatioQuestion.test(text) && !/第三方/u.test(text)) {
    const answer = (status:string, rows:[string,string][] = []) => card('ASSUMPTIONS','业主分成',status,rows);
    if (/金额|多少钱|多少元|几万元/u.test(text)) return answer('金额请查财务分析的业主收益，并指定月份或运营年度');
    if (/方案\s*\d+|已保存方案|历史方案/u.test(text)) return answer('请打开指定方案核对其保存的参数');
    if (period || /首年|第一年|运营期|历年|\d{4}年/u.test(text)) return answer('指定年份的比例请在模拟假设的逐年调整中核对');
    if (!details) return answer('正在读取项目资料');

    const requestedModels = modelTerms.map(([code, term])=>({code, position:text.search(term)}))
      .filter(({position})=>position>=0).sort((a,b)=>a.position-b.position).map(({code})=>code);
    const ratios = new Map(details.facts.filter(f=>f.parameterKey===projectAiOwnerRatioKey).map(f=>[f.model,f.value]));
    const models = requestedModels.length ? requestedModels : details.models.filter(code=>ratios.has(code));
    if (!models.length) return answer(details.loading ? '正在读取项目资料' : '当前项目未采用设有 EMC 业主比例的模型');
    if (models.length===1 && !details.models.includes(models[0]!)) return answer('当前项目未采用'+modelNames[models[0]!]);
    return answer('模拟假设 · 当前项目参数',models.map(code=>[modelNames[code],
      !details.models.includes(code) ? '当前项目未采用' : ratios.get(code) ?? '不适用']));
  }

  if (!/寻优|敏感性/u.test(text) && /推荐.*(?:档位|容量|装机|规模)|(?:装机|容量).*推荐|(?:可用|有哪些).*档位/u.test(text)) {
    const candidates = details?.models.filter(code=>details.tiers[code]?.options.some(option=>!option.endsWith('暂不可用')))??[];
    const scope = requestedModels.length===1?model:requestedModels.length===0&&candidates.length===1?candidates[0]:undefined;
    const label = (scope ? modelNames[scope] : '')+'装机推荐';
    const tier = scope ? details?.tiers[scope] : undefined;
    if (/方案|历史|上次|第\s*\d+\s*年/u.test(text))return card('ASSUMPTIONS',label,'指定时期或方案请核对对应保存的资料',[]);
    if (!scope && (requestedModels.length>1 || candidates.length>1))return {card:clarifyProjectAiQuestion('ASSUMPTIONS',label,text,'请指定要查的一个模型：'+(requestedModels.length>1?requestedModels:candidates).map(code=>modelNames[code]).join('、')+'。')};
    if (!tier?.options.some(option=>!option.endsWith('暂不可用'))) return card('ASSUMPTIONS',label,
      !state||details?.loading?'正在读取项目资料':scope&&!details?.models.includes(scope)?'当前项目未采用该模型':'暂无可用推荐档位',[]);
    return card('ASSUMPTIONS',label,'模拟假设 · 已有项目推荐',[
      ...(tier.installed ? [['当前项目装机',tier.installed] as [string,string]] : []),
      ['所选档位 · 推荐值',tier.selected??'未选择推荐档位'],
      ...tier.options.slice(0,12).map((option):[string,string]=>{
        const [name,value] = option.split(' · ',2);
        return [name??'档位',value??option];
      }),
    ]);
  }

  const priority=priorityProjectAiCard(text,state,currentMonth,requestedModels,independent);
  if(priority)return {card:priority};

  const facts:ProjectAiFact[] = [...(details?.facts??[])];
  if (state) {
    facts.push(
      {page:'BASICS',label:'项目地区',value:state.regions.join(' / ')},
      {page:'BASICS',label:'项目名称',value:state.name},
      {page:'BASICS',label:'项目分类',value:state.projectType},
      {page:'BASICS',label:'采用模型',value:state.models.join('、')},
      {page:'BASICS',label:'业务起点',value:state.businessMonth},
      {page:'BASICS',label:state.capacityWording?.size??'变压器容量',value:state.transformerKva ? capacityText(state.transformerKva,state.capacityWording) : ''},
      {page:'BASICS',label:'电费单月份',value:state.billMonths.join('、')},
      {page:'BASICS',label:'负荷来源',value:state.loadOrigin==='GENERATED'?'按已采用用能资料及排班模拟':state.loadOrigin?'已采用小时负荷':''},
      ...state.defaultValues.map(([label,value]):ProjectAiFact=>({page:/年用电量|购电功率上限/u.test(label)?'BASICS':'ASSUMPTIONS',label,value})),
    );
    if (!model && !market && !independent && !period) {
      for (const [label,value] of state.result?.metrics??[]) facts.push({page:/投资|收益率|回收期|净现值/u.test(label)?'FINANCE':'ANALYSIS',label,value});
    }
    if (state.proposalCount!==undefined) facts.push({page:'PROPOSAL',label:'已保存方案',value:state.proposalCount+' 份'});
  }
  const aliases: [RegExp, string[]][] = [
    [/项目地址|项目位置|项目在哪|什么地方/u,['项目地区','详细地址']], [/(?:变压器|受电上限|升压站)(?:有|是)?(?:多大|多少)/u,[state?.capacityWording?.size??'变压器容量']],
    [/负荷.*(?:哪|怎么来|依据)|用电曲线.*来源/u,['负荷来源']],
    [/(?:有哪些|有没有|多少).*电费单|电费单.*(?:哪些|几月|几份|多少)/u,['电费单月份']],
    [/光伏.*装机(?:多少|多大)|光伏.*容量(?:多少|多大)/u,['光伏装机容量']],
    [/储能.*(?:多大|容量多少)/u,['储能容量']], [/几份方案|方案数量|保存了.*方案/u,['已保存方案']],
    [/IRR|内部收益率|投资收益率/iu,[/资本金/u.test(text)?market?'资本金收益率':'资本金动态收益率':market?'全投资收益率':'全投资动态收益率']],
    [/回本|多久回收|回收期/u,[/资本金/u.test(text)?market?'资本金回收期':'资本金动态回收期':market?'全投资回收期':'全投资动态回收期']],
    [/NPV|净现值/iu,['项目净现值','全投资净现值']], [/一年.*发电|发多少电/u,[period?'发电量':'首年发电量']],
    [/年耗电|一年.*用电/u,['年用电量']], [/峰值负荷|最大负荷/u,['最大负荷']],
    [/用电量|耗电量|^(?:项目)?电量.*多少/u,[period?'月用电量':'年用电量']],
    [/几块板|板子.*多少/u,['组件数量']], [/逆变器.*几台/u,['逆变器数量']],
    [/方案.*(?:几份|哪些)|(?:哪些|列出).*方案/u,['已保存方案']],
    [/寻优|敏感性/u,['寻优范围','寻优指标','容量步长','负荷步长','投资步长','当前选中结果']],
    [/生产排班/u,['生产天数','休息天数','负荷加权天数','有效负荷天数']],
    [/分时时段|几点.*(?:峰|谷)/u,['尖段时段','峰段时段','平段时段','谷段时段','深谷段时段']],
    [/实时电价|现货电价/u,['实时电价最高价档','实时电价高价档','实时电价中间价档','实时电价低价档','实时电价最低价档']],
    [/月度用电/u,['月用电量']],
    [/发电量|发了多少电/u,[period?'发电量':'首年发电量']],
    [/置信容量|有效出力/u,['置信出力']],
    [/业主收益|业主.*赚多少/u,[period?'业主收益':/运营期|全周期/u.test(text)?'运营期业主收益':'首年业主收益']],
  ];
  const wanted = new Set(aliases.flatMap(([pattern,labels])=>pattern.test(text)?labels:[]));
  const normalized=(value:string)=>value.replace(/[（）()\s]/gu,'').toLocaleLowerCase();
  const query=normalized(text);
  const queryWithoutModel=query.replace(/风电|光伏|储能|充电桩|柴油发电/u,'');
  const match=(label:string)=>text.includes(label)||wanted.has(label)||query.includes(normalized(label))||
    (model!==undefined&&queryWithoutModel.includes(normalized(label)))||
    (/方案\s*\d+/u.test(text)&&/^方案 \d+$/u.test(label)&&query===normalized(label));
  const available = facts.filter(f=>f.value && !['待补','未设置','未计算','—','-','待分析','待采用'].includes(f.value) &&
    match(f.label) && (!f.model||!model||f.model===model) &&
    (!f.basis || f.basis===(market?'MARKET':'INVESTOR')) &&
    (f.page!=='ANALYSIS'&&f.page!=='FINANCE' || (f.scope==='INDEPENDENT')===independent) &&
    (f.page!=='FINANCE' || f.model===model) &&
    (f.page!=='ANALYSIS' || !model || f.model===model) &&
    (period ? f.period===period || (period.length===2&&f.period?.slice(5)===period) :
      !f.period));
  const hits = available.filter(f=>!available.some(other=>other!==f&&other.label.length>f.label.length&&other.label.includes(f.label)));
  const unique = [...new Map(hits.map(f=>[[f.model,f.label,f.period,f.page].join(':'),f])).values()];
  const selected = model && unique.some(f=>f.model===model) ? unique.filter(f=>f.model===model) : unique;
  if (selected.length) {
    const first = selected[0]!;
    const status=projectAiPages.find(([p])=>p===first.page)![1]+
      (first.page==='FINANCE'?' · 已保存测算结果 · '+(market?'市场口径':'资方口径'):
        first.page==='ANALYSIS'?' · 已保存测算结果':first.page==='PROPOSAL'?' · 已保存方案':
        first.page==='BASICS'&&first.period?' · 已采用资料':' · 当前项目参数')+(independent?' · 独立运行':'');
    return card(first.page, selected.length===1 ? first.label : '本项目数据', status,
      selected.slice(0,16).map(f=>[[f.period?.startsWith('Y')?'第 '+f.period.slice(1)+' 年':f.period,
        f.model&&selected.length>1?modelNames[f.model]:null,f.label].filter(Boolean).join(' · '),f.value]));
  }
  const hint = /寻优|敏感性|最优/u.test(text)?'OPTIMIZATION':/方案|导出/u.test(text)?'PROPOSAL':
    /财务|收益|回收|投资|现金|净利润|IRR|NPV/iu.test(text)?'FINANCE':
    /仿真|发电|充放|置信|消纳/u.test(text)?'ANALYSIS':
    /装机|容量|设备|组件|逆变器|参数|效率|模型/u.test(text)?'ASSUMPTIONS':'BASICS';
  return {guide:(timeSeries||facts.some(f=>match(f.label))?'本项目暂未取得符合所问时点或口径的数据。':'')+pageGuides[hint]};
}

export function requestsProjectResume(text: string): boolean {
  return /继续(?:做|推进|这个项目|本项目|上次)|接着(?:做|上次|推进)|从哪里继续|做到哪|进展如何|还有哪些.*(?:待补|资料|待办)|(?:当前|本项目|上次).*(?:方案和待办|完成到)/u.test(text);
}

export function projectResumeCard(state: ProjectAiState | null): ProjectAiCard {
  const resume = state?.resume;
  if (!state || !resume || state.busy) {
    return { page: 'BASICS', label: '继续当前项目', status: '正在读取项目资料', rows: [] };
  }
  const authenticatedFacts: [string, string][] = resume.draftSaved ? [
    ['地区', state.regions.join(' / ') || '待确认'],
    ['业务起点', state.businessMonth || '待确认'],
    ['模型', state.models.join('、') || '待选择'],
    [state.capacityWording?.name??'变压器', state.transformerKva ? capacityText(state.transformerKva,state.capacityWording) +
      (state.transformerEstimated ? '（系统预估，待核实）' : '') : '待确认'],
    ...state.defaultValues.filter(([name]) => name === '年用电量' || name === '模拟年用电量'),
  ] : [['项目资料', '有未保存的修改，请保存后重新查看参数。']];
  return {
    page: 'PROPOSAL', label: '继续当前项目', status: '依据本项目记录',
    rows: [
      ['项目', state.name || '未命名项目'], ...authenticatedFacts,
      ['当前方案', !resume.proposalsLoaded ? '正在读取或暂不可用' :
        resume.currentProposal !== null ? '方案 ' + resume.currentProposal :
        resume.latestProposal !== null ? '当前输入暂无方案。最近保存的是方案 ' + resume.latestProposal : '暂无已保存方案'],
      ['最近测算', resume.latestCalculation ?
        resume.usesCurrentInput ? '当前参数的结果' : '修改参数前的历史结果' : '暂无已保存结果'],
      ['待办', [state.transformerEstimated ? '核实'+(state.capacityWording?.size??'变压器容量') : '',
        ...state.issues, !resume.usesCurrentInput && state.issues.length === 0 ? '核对参数后测算并保存' : '',
        resume.usesCurrentInput && resume.proposalsLoaded && resume.currentProposal === null ? '保存方案' : ''
      ].filter(Boolean).join('；').slice(0, 900) || '暂无待补资料'],
    ],
  };
}

export function projectAiCards(state: ProjectAiState): ProjectAiCard[] {
  const metrics = new Map(state.result?.metrics);
  const savedMetrics = (labels: string[]): [string, string][] =>
    labels.flatMap(label => metrics.has(label) ? [[label, metrics.get(label)!]] : []);
  const resultStatus = state.result ? '已保存' : state.resume?.usesCurrentInput
    ? state.failure ? '已保存，暂无法打开' : '正在打开已保存结果' : '暂无已保存结果';
  return projectAiPages.map(([page,label]) => {
    switch(page) {
      case 'BASICS': return {page, label, status: state.regions.length && state.transformerKva ? '项目资料' : '待补资料', rows:[
        ['地区',state.regions.join(' / ')||'待确认'], ['业务起点',state.businessMonth||'待确认'],
        [state.capacityWording?.name??'变压器',state.transformerKva ? capacityText(state.transformerKva,state.capacityWording) : '待补'],
        ['电费单',state.billMonths.length ? state.billMonths.length+' 个月' : '暂无'],
      ]};
      case 'ASSUMPTIONS': return {page, label, status: state.models.length ? '当前参数' : '待选模型', rows:[
        ['模型',state.models.join('、')||'待选择'],
        ...state.defaultValues.filter(([key])=>['光伏装机容量','储能容量','测算年限','折现率'].includes(key)),
      ]};
      case 'ANALYSIS': return {page, label, status:resultStatus, rows:savedMetrics(['首年发电量','首年充电量','首年放电量','首年储能充电量','首年储能放电量','置信出力'])};
      case 'FINANCE': return {page, label, status:resultStatus, rows:savedMetrics(['总投资','全投资动态收益率','全投资动态回收期'])};
      case 'OPTIMIZATION': return {page,label,status:'装机与收益敏感性',rows:state.details?.facts.filter(f=>f.page==='OPTIMIZATION').map(f=>[f.label,f.value])??[]};
      case 'PROPOSAL': return {page, label, status:state.result ? '可生成方案' : state.resume?.usesCurrentInput ? resultStatus : '待保存测算结果', rows:[
        ...(state.proposalCount === undefined ? [] : [['已保存方案',state.proposalCount+' 份'] as [string,string]]),
        ...(state.result ? [['可输出','一页 PNG'] as [string,string]] : []),
      ]};
    }
  });
}

function isProjectQuestion(message: string): boolean {
  return /^(?:怎么|怎样|如何|能否|能不能|可以|请问|什么|为什么|是否)|[？?]$|(?:要?如何|怎么样|怎么做|怎样做|能装多大|装多少|能不能|好不好)/u.test(message);
}

export function isProjectConsultation(message: string): boolean {
  return /新能源|综合能源|光伏|风电|储能|充电桩|柴油发电|光储/u.test(message)
    && /项目|方案|投资|装机|测算|能装|收益/u.test(message);
}

export function projectAiIntent(text: string, inProject: boolean): ProjectAiIntent | null {
  const message = text.trim();
  const boundary=assistantBoundary(message,inProject?'PROJECT':'DAILY');
  if(boundary.goal==='CREATE')return {kind:'CREATE'};
  if(boundary.knowledge||boundary.exportOnly||boundary.reported||boundary.refused)return null;
  const actionRequest = !boundary.readOnly && !isProjectQuestion(message) && !/(?:怎么|怎样|如何|不要|不用|别再|先别)/u.test(message);
  if ((!boundary.readOnly && requestsNewEnergyProject(message)) || (actionRequest && /^(?:请|帮我|我(?:想|要|需要)|正式|现在|在|新建|创建|建立|建一个)/u.test(message)
    && /(?:新建|创建|建立|建一个|做一个)[\s\S]{0,48}(?:项目|光储)/u.test(message))) return {kind:'CREATE'};
  if (!inProject) {
    if (!actionRequest || !isProjectConsultation(message) || /例如|比如|假设|举例|示例|别建|不建|不创建|不打算|不准备/u.test(message)) return null;
    const {annualKwh, transformerKva, models} = projectAiSeed(message);
    return annualKwh && transformerKva && models?.length ? {kind:'CREATE'} : null;
  }
  const capacity = message.match(/(?:把|将)?光伏(?:装机)?容量(?:调整|改|设)(?:为|成|到)?\s*(\d+(?:\.\d{1,4})?)\s*(MW|kW|兆瓦|千瓦)?/iu);
  if (actionRequest && capacity?.[1]) {
    if (!capacity[2]) return {kind:'CAPACITY_UNIT'};
    const value = Exact.of(capacity[1]);
    if (value.compare('0') <= 0) return {kind:'CAPACITY_UNIT'};
    return {kind:'CAPACITY', capacityKw:/^(?:mw|兆瓦)$/iu.test(capacity[2]) ? value.mul('1000').text() : value.text()};
  }
  if (actionRequest && /^(?:(?:请|帮我|现在|给我|我(?:要|想))\s*)*(?:生成|导出|输出|保存)\s*.*?(?:方案|PNG|图片)/iu.test(message)) return {kind:'EXPORT'};
  if (actionRequest && /^(?:(?:请|帮我|我(?:要|想))\s*)*(?:添加|录入|上传|识别|补充).*?电费单/u.test(message)) return {kind:'BILL'};
  if (/(?:上次|已保存|当前项目|本项目).*(?:测算|结果|收益|发电量|回收期|投资|置信)|^(?:查看|解释|看看)(?:本次|上次|已保存)?(?:测算)?结果/u.test(message)) return {kind:'RESULT'};
  if (/(?:当前项目|本项目|这个项目|已保存).*(?:参数|模型|装机|容量|业务起点|用电|设置|变压器)|^(?:查看|看看)(?:当前|本项目)?(?:项目)?参数/u.test(message)) return {kind:'PARAMETERS'};
  return null;
}

/** Facilities are distinct from storage charging behavior. Conflicts need a model answer. */
export function projectChargingFacilities(text:string):'YES'|'NO'|'CONFLICT'|null{
 const excluded=/(?:不含|不配置|不安装|不建设|不设|不装|不要|不需要)\s*(?:任何)?\s*(?:充电桩|充电站|充电设备)/gu;
 const negative=excluded.test(text);excluded.lastIndex=0;
 const positive=/光储充|充电桩|充电站|充电设备/u.test(text.replace(excluded,''));
 return negative?positive?'CONFLICT':'NO':positive?'YES':null;
}
export function projectAiSeed(text: string, previous: ProjectAiSeed = {}): ProjectAiSeed {
  const seed = {...previous, locationText:`${previous.locationText ?? ''} ${text}`.trim().slice(-2000)};
  const installation=initialPvInstallation(text);
  if(Object.keys(installation).length)seed.modelInputs={...previous.modelInputs,PV:{...previous.modelInputs?.PV,...installation}};
  if(!assistantBoundary(text).readOnly){
    const quantities=readCapacityInputs(text);
    for(const model of ['PV','STORAGE'] as const){
      const value=quantities[model];
      if(value)seed.modelInputs={...seed.modelInputs,[model]:{...seed.modelInputs?.[model],[capacityFields[model].key]:value}};
    }
  }
  const chargingCount=initialChargingEquipmentCount(text);
  if(chargingCount!==undefined)seed.modelInputs={...seed.modelInputs,CHARGING:{...seed.modelInputs?.CHARGING,count:chargingCount}};
  const name = text.match(/(?:(?:项目名称|项目名|项目叫|名称)(?:为|叫|是|[:：])\s*|项目名(?:称)?\s+)[「“]?([^」”\r\n，。；、]{1,100})/u)?.[1]?.trim();
  if (name) seed.name = name;
  const month = text.match(/\b(20\d{2})(?:年\s*|-)(0?[1-9]|1[0-2])(?:月|\b)/u);
  if (month?.[1] && month[2]) seed.businessMonth = `${month[1]}-${month[2].padStart(2,'0')}`;
  const transformer = text.match(/变压器(?:总)?(?:容量)?\s*[为是:：]?\s*(\d+(?:\.\d{1,4})?)\s*(kVA|MVA|千伏安|兆伏安)?(?=\s*(?:[，,。；;、！!）)]|$))/iu);
  if (transformer?.[1] && Exact.of(transformer[1]).compare('0') > 0) {
    seed.transformerKva = Exact.of(transformer[1]).mul(/^(?:MVA|兆伏安)$/iu.test(transformer[2]??'') ? '1000' : '1').text();
  }
  const energy=readPvAssessmentEnergy(text);
  if(energy?.period==='ANNUAL')seed.annualKwh=energy.kwh;
  const models: ModelCode[] = [];
  if (/风电|风光/u.test(text)) models.push('WIND');
  if (/光伏|光储|风光/u.test(text)) models.push('PV');
  if ((/储能|光储|风光储/u.test(text)||mentionsPvWithStorage(text)) &&
    !(models.includes('PV')&&excludesStorageFromPvProject(text))) models.push('STORAGE');
  if (projectChargingFacilities(text)==='YES') models.push('CHARGING');
  if (models.length) seed.models = models;
  return seed;
}

export function projectAiMetrics(metrics: CoupledKeyMetrics, models:readonly ModelCode[]=[]): [string,string][] {
  if(models.length===1&&models[0]==='STORAGE'){
    return projectMetricKeys(models).map(key=>{
      const {label,unit}=projectMetricDefinitions[key], datum=metrics.values[key];
      if(!datum||datum.status==='NOT_CALCULATED')return [label,'未计算'];
      if(datum.value===null)return [label,metricValue({value:datum.value,status:datum.status})];
      if(unit==='%')return [label,metricValue({value:datum.value,status:datum.status},true)+'%'];
      if(unit==='元'||unit==='kWh'){
        const scaled=scaledMetric(datum.value,unit);
        return [label,scaled.text+' '+scaled.unit];
      }
      return [label,fixedMetric(datum.value,2)+' '+unit];
    });
  }
  const keys = [
    ['totalInvestmentCny','总投资','元'], ['firstGenerationKwh','首年发电量','kWh'],
    ['storageChargeKwh','首年储能充电量','kWh'], ['storageDischargeKwh','首年储能放电量','kWh'],
    ['confidenceRatio','置信出力','%'], ['projectIrr','全投资动态收益率','%'],
    ['pvConsumptionRatio','光伏消纳率','%'], ['dailyCycles','日均充放次数','次/日'],
    ['equityIrr','资本金内部收益率','%'], ['projectNpv','项目净现值','元'],
    ['projectDynamicPayback','全投资动态回收期','年'],
  ] as const;
  return keys.map(([key,label,unit]) => {
    const datum = metrics.values[key];
    if (!datum || datum.status === 'NOT_CALCULATED') return [label,'未计算'];
    const value = metricValue({value:datum.value,status:datum.status}, unit === '%');
    if (datum.value === null) return [label,value];
    return [label, (value === '-' ? '0.00' : value.replace(/^-/u,'−')) + (unit === '%' ? unit : ` ${unit}`)];
  });
}

// Result-card presentation only. Saved rows and frozen calculation values stay intact.
const resultDisplayUnits=new Map(Object.values(projectMetricDefinitions).map(({label,unit})=>[label,unit]));
resultDisplayUnits.set('项目净现值',projectMetricDefinitions.projectNpv.unit);
resultDisplayUnits.set('首年储能充电量',projectMetricDefinitions.storageChargeKwh.unit);
resultDisplayUnits.set('首年储能放电量',projectMetricDefinitions.storageDischargeKwh.unit);
export function projectAiResultDisplay(label:string,value:string):string{
  const unit=resultDisplayUnits.get(label);
  if(unit!=='元'&&unit!=='kWh')return value;
  const match=/^([+−-]?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?)\s*(元|kWh)$/u.exec(value.trim());
  if(!match||match[2]!==unit)return value;
  try{const scaled=scaledMetric(match[1]!.replaceAll(',','').replace('−','-'),unit);return scaled.unit===unit?value:scaled.text+' '+scaled.unit;}
  catch{return value;}
}

export function projectAiAnswer(intent: ProjectAiIntent, state: ProjectAiState | null): string | null {
  if (intent.kind === 'CAPACITY_UNIT') return '请给出大于零的光伏容量和单位，例如 50 kW 或 0.05 MW。';
  if (intent.kind !== 'RESULT' && intent.kind !== 'PARAMETERS') return null;
  if (!state) return '项目资料正在读取，请稍后重试。';
  if (intent.kind === 'RESULT') return state.result
    ? `「${state.name}」已保存测算 · 资方口径\n${state.result.metrics.map(([label,value])=>`${label} ${value}`).join('\n')}`
    : '当前参数还没有保存过测算结果。';
  return [`「${state.name}」${state.regions.join(' / ')}`, `采用模型：${state.models.join('、') || '待选择'}`,
    `业务起点：${state.businessMonth}`, `${state.capacityWording?.name??'变压器'}：${state.transformerKva ? capacityText(state.transformerKva,state.capacityWording) : '待补'}`,
    ...state.defaultValues.map(([label,value])=>`${label} ${value}`)].join('\n');
}
