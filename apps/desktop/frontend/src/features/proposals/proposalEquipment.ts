import type { DraftContentV4 } from '../../application/workingDraft';
import { productSummary, type ProductCategory, type ProductRecord } from '../../application/productCatalog';
import { couplingProductKey } from '../../application/couplingCatalog';
import { Exact } from '../../application/economicDecimal';
import { savedCouplingPvTier } from '../../application/couplingPvCapacity';
import type { ModelCode, CoupledRequest } from '../../application/couplingTypes';
import type { ProposalEquipment, ProposalSection } from './proposalRender';

const labels = { STORAGE: '储能设备', PV: '光伏组件', WIND: '风电设备', CHARGING: '充电设备', DIESEL: '柴油发电机' };
const modelNames = { STORAGE: '储能模型', PV: '光伏模型', WIND: '风电模型', CHARGING: '充电模型', DIESEL: '柴油模型' };
type Model = { modelCode: ModelCode; physical: { capacityKw?: string | null; capacityKwh?: string | null } };
const capacity = (value: string | null | undefined, unit: string) => value == null ? '—' : value + ' ' + unit;
const count = (value: unknown, unit: string) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value + ' ' + unit : '—';
const supplied = (value: string | undefined) => value && !/^(待补|未测算)/.test(value) ? value : '—';

/** Charging physical.capacityKw is the observed operating peak. Installation
 * facts belong to the frozen equipment input, never to that operating result. */
function chargingConfiguration(content:DraftContentV4,request?:Partial<CoupledRequest>){
  const input=content.couplingWorkspace?.input.modelInputs.CHARGING??{};
  const quantity=typeof input.count==='number'&&Number.isSafeInteger(input.count)&&input.count>=0?input.count:undefined;
  const rated=typeof input.ratedPowerKw==='string'&&/^\d{1,30}(?:\.\d{1,24})?$/u.test(input.ratedPowerKw)&&Exact.of(input.ratedPowerKw).compare('0')>0?input.ratedPowerKw:null;
  const unknown={quantity:undefined,rated:null,total:null,productValid:false};
  let productValid=true;
  if(request){
    const models=request.models?.filter(row=>row.modelCode==='CHARGING');
    const model=models?.length===1?models[0]:undefined;
    if(model?.modelCode!=='CHARGING'||!Array.isArray(model.input.equipment)||!model.input.equipment.length||quantity===undefined||rated===null)return unknown;
    let totalCount=0;
    const first=model.input.equipment[0]!;
    const selected=content.couplingWorkspace?.adopted?.sources?.products?.filter(record=>record.draft.category==='CHARGING'&&couplingProductKey(record)===input.productId)??[];
    if(selected.length===1&&(first.productId!==selected[0]!.productId||first.configurationVersion!==selected[0]!.configurationVersion))return unknown;
    productValid=!!first.productId&&!!first.configurationVersion&&selected.length===1;
    for(const equipment of model.input.equipment){
      if(equipment.productId!==first.productId||equipment.configurationVersion!==first.configurationVersion)return unknown;
      if(!Number.isSafeInteger(equipment.count)||equipment.count<0||typeof equipment.ratedPowerKw!=='string'||!/^\d{1,30}(?:\.\d{1,24})?$/u.test(equipment.ratedPowerKw)||Exact.of(equipment.ratedPowerKw).compare(rated)!==0)return unknown;
      totalCount+=equipment.count;
    }
    if(!Number.isSafeInteger(totalCount)||totalCount!==quantity)return unknown;
  }
  return {quantity,rated,total:quantity!==undefined&&rated!==null?Exact.of(rated).mul(String(quantity)).text():null,productValid};
}

/** Presentation-only projection shared by cover, equipment and investment
 * configuration. The archived calculation and financial results are untouched. */
export function proposalConfigurationModels(content:DraftContentV4,models:readonly Model[],request?:Partial<CoupledRequest>):Model[]{
  return models.map(model=>model.modelCode==='CHARGING'?{...model,physical:{...model.physical,capacityKw:chargingConfiguration(content,request).total}}:model);
}

/** Exact saved selection, not the first catalog candidate or a freshly read product. */
export function proposalEquipmentSection(content: DraftContentV4, models: readonly Model[], prices: Record<string, string> = {}, scope?: string, totals: Record<string, string> = {}, frozenRequest?: Partial<CoupledRequest>): ProposalSection {
  const workspace = content.couplingWorkspace;
  const records = workspace?.adopted?.sources?.products ?? [];
  const equipment: ProposalEquipment[] = [];
  const configured=proposalConfigurationModels(content,models,frozenRequest);
  for (const model of configured) {
    const code = model.modelCode, input = workspace?.input.modelInputs?.[code] ?? {};
    const choices: [string, ProductCategory, string][] = code === 'PV'
      ? [['moduleId', 'PV_MODULE', '光伏组件'], ...('inverterId' in input ? [['inverterId', 'PV_INVERTER', '光伏逆变器'] as [string, ProductCategory, string]] : [])]
      : [['productId', code, labels[code]]];
    for (const [key, category, label] of choices) {
      const matches = records.filter(record => record.draft.category === category && couplingProductKey(record) === input[key]);
      const charging=code==='CHARGING'?chargingConfiguration(content,frozenRequest):undefined;
      const selected: ProductRecord | undefined = charging?.productValid===false?undefined:matches.length === 1 ? matches[0] : undefined;
      const legacy = charging?.productValid!==false&&!selected && input[key] != null ? workspace?.adopted?.preparation?.physicalFields?.[code]?.find(field => field.key === key)
        ?.options?.filter(option => option.value === input[key]) : undefined;
      const savedLabel = legacy?.length === 1 ? legacy[0]!.label : undefined;
      const unit = category === 'PV_MODULE' ? '块' : '台';
      // A layout/sizing result can explicitly own a count. Never divide a capacity to invent it.
      let moduleCount: number | undefined;
      if(category==='PV_MODULE' && selected?.draft.parameters.kind==='PV_MODULE' && workspace?.editor?.pvManualCapacity===false && input.capacityTier!=null){
        const tier=savedCouplingPvTier(workspace.adopted?.sources?.pvCapacityPlan,input.capacityTier)?.selected;
        const pv=frozenRequest?.models?.find(model=>model.modelCode==='PV');
        const saved=pv?.modelCode==='PV'?pv.input.equipment?.module:undefined;
        if(tier && tier.moduleCount!=null && Number.isSafeInteger(tier.moduleCount) && tier.moduleCount>0 && saved?.productId===selected.productId
          && saved.configurationVersion===selected.configurationVersion && saved.ratedPowerWp===selected.draft.parameters.ratedPowerWp
          && tier.installedCapacityKw!=null && typeof input.capacityKw==='string' && model.physical.capacityKw!=null
          && Exact.of(tier.installedCapacityKw).compare(input.capacityKw)===0 && Exact.of(input.capacityKw).compare(model.physical.capacityKw)===0
          && pv?.modelCode==='PV' && Exact.of(pv.input.installedCapacityKw).compare(input.capacityKw)===0)moduleCount=tier.moduleCount;
      }
      const inverterRated = selected?.draft.parameters.kind === 'PV_INVERTER' ? selected.draft.parameters.ratedPowerKw : undefined;
      const physicalPv=frozenRequest?.models?.find(model=>model.modelCode==='PV');
      const pinnedInverter=physicalPv?.modelCode==='PV'?physicalPv.input.equipment?.inverter:undefined;
      const inverterConflict=category==='PV_INVERTER' && pinnedInverter && (pinnedInverter.quantity!==input.inverterQuantity
        || pinnedInverter.productId!==selected?.productId || pinnedInverter.configurationVersion!==selected?.configurationVersion || pinnedInverter.ratedAcKw!==inverterRated);
      const inverterCount = inverterConflict ? undefined : input.inverterQuantity;
      const inverterTotal = inverterRated != null && typeof inverterCount === 'number' && Number.isSafeInteger(inverterCount) && inverterCount >= 0
        ? Exact.of(inverterRated).mul(String(inverterCount)).text() : undefined;
      equipment.push({ category, name: selected?.draft.name || savedLabel || label, brand: selected?.draft.brand || '—', model: selected?.draft.model || '—',
        specification: charging?.rated!=null?'单台总功率 '+charging.rated+' kW':selected ? productSummary(selected.draft) : '—',
        quantity: count(category === 'PV_MODULE' ? moduleCount : category === 'PV_INVERTER' ? inverterCount : code === 'CHARGING' ? charging?.quantity : code === 'DIESEL' ? input.count : undefined, unit),
        totalPower: category === 'PV_INVERTER' ? capacity(inverterTotal, 'kW') : capacity(model.physical?.capacityKw, code === 'PV' ? 'kWp' : 'kW'),
        totalCapacity: code === 'STORAGE' ? capacity(model.physical?.capacityKwh, 'kWh') : '',
        investmentPrice: category === 'PV_INVERTER' ? '' : supplied(prices[code]), investmentScope: modelNames[code], ...(scope ? { scope } : {}),
        ...(totals[code] && category !== 'PV_INVERTER' ? { investmentTotal: supplied(totals[code]) } : {}),
        ...(selected ? { media: { productId: selected.productId, configurationVersion: selected.configurationVersion, ownership: selected.ownership } } : {}),
      });
    }
  }
  return { title: '设备选型与装机配置', equipment,
    paragraphs:configured.some(model=>model.physical?.capacityKw!=null) ? [configured.filter(model=>model.physical?.capacityKw!=null).map(model=>modelNames[model.modelCode].replace('模型','')+'装机 '+capacity(model.physical?.capacityKw,model.modelCode==='PV'?'kWp':'kW')+
      (model.modelCode==='STORAGE'&&model.physical?.capacityKwh!=null?' / '+capacity(model.physical.capacityKwh,'kWh'):'')).join('；')+'。'] : [] };
}
