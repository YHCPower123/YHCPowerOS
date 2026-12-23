import {Exact} from './economicDecimal';
import {sha256Data} from './projectWorkflow';
import {couplingLoadForSimulation} from './couplingPeriods';
import {futureScenePeriod} from './scenePreviewWorkflow';
import {monthlyImportLimits,simulatedMonthlyPeaks,importLimitsForAxis} from './couplingBill';
import {readCouplingValuation} from './couplingAdapters';
import {couplingSelectedProduct,type CouplingPreparedSources,type CouplingWorkspaceInput,type CouplingWorkspacePreparation} from './couplingCatalog';
import type {SceneStorageEstimateTier} from '../infrastructure/scenePreviewBridge';
export interface CouplingStorageTierPlan {version:'STORAGE_TIERS_PROJECT_V1';dependencySha256:string;tiers:SceneStorageEstimateTier[]}
export function savedCouplingStorageTier(plan:CouplingStorageTierPlan|undefined,selection:unknown){
 if(!plan||plan.version!=='STORAGE_TIERS_PROJECT_V1'||!/^[a-f0-9]{64}$/.test(plan.dependencySha256)||!Array.isArray(plan.tiers)||!plan.tiers.length||plan.tiers.length>100||new Set(plan.tiers.map(t=>t?.tierIndex)).size!==plan.tiers.length||plan.tiers.some(t=>!t||!Number.isSafeInteger(t.tierIndex)||t.tierIndex<0||typeof t.cycleTarget!=='string'||!/^\d+(?:\.\d+)?$/.test(t.cycleTarget)||!['REACHABLE','UNREACHABLE','NOT_APPLICABLE'].includes(t.status)||t.capacityKwh!==null&&(typeof t.capacityKwh!=='string'||!/^\d+(?:\.\d+)?$/.test(t.capacityKwh))))return null;
 const available=(t:SceneStorageEstimateTier)=>t.status==='REACHABLE'&&typeof t.capacityKwh==='string'&&Exact.of(t.capacityKwh).compare('0')>0;
 return {selected:(selection==null?plan.tiers.slice(1).find(available):plan.tiers.find(t=>String(t.tierIndex)===selection&&available(t)))??null,options:plan.tiers.map(t=>({value:String(t.tierIndex),label:t.cycleTarget+' 次/日 · '+(available(t)?t.capacityKwh+' kWh':'暂不可用')}))};
}
const cache=new WeakMap<object,Map<string,Promise<CouplingStorageTierPlan>>>();
/** Calls the existing single-model regional window estimator. No coupled dispatch or sizing formula here. */
export async function prepareCouplingStorageCapacity(input:CouplingWorkspaceInput,prepared:CouplingWorkspacePreparation,s:CouplingPreparedSources,values:Record<string,unknown>){
 const professional=s.readers.professional;if(!professional?.storageEstimate||!input.load)return null;
 const load=couplingLoadForSimulation(input.load,input.common.businessMonth),record=couplingSelectedProduct(s,'STORAGE',values,'productId','STORAGE');if(!load||record?.draft.parameters.kind!=='STORAGE')return null;
 const pricing=await readCouplingValuation(input,prepared,s);if(!pricing||pricing.dispatch.some(p=>p===null))return null;
 const value=(key:string)=>{const v=values[key];if(typeof v!=='string'||!/^\d+(?:\.\d{1,4})?$/.test(v))throw Error('COUPLING_STORAGE_INPUT_INVALID');return v;};
 const physics={minSoc:value('minSoc'),maxSoc:value('maxSoc'),initialSoc:value('initialSoc'),soh:value('soh'),chargeEfficiency:value('chargeEfficiency'),dischargeEfficiency:value('dischargeEfficiency')};
 const c=input.common,monthly=monthlyImportLimits(c,input.bill,()=>simulatedMonthlyPeaks(input.load!.timestamps,input.load!.series.load_kw??[]),load.timestamps),imports=importLimitsForAxis({gridImportLimitKw:c.gridImportLimitKw!,monthlyGridImportLimitKw:monthly??undefined,timestamps:load.timestamps});
 const request={schemaVersion:1 as const,operation:'STORAGE_WINDOW_BUDGET_ESTIMATE' as const,loadAlgorithmVersion:'5.0.0',period:futureScenePeriod(c.businessMonth),timestamps:load.timestamps,loadKwh:load.series.load_kw!.map(v=>v??'0'),gridChargeHeadroomKwh:load.series.load_kw!.map((v,i)=>Exact.of(imports[i]!).sub(v??'0').max('0').text()),product:{productId:record.productId,configurationVersion:record.configurationVersion,ratedEnergyKwh:record.draft.parameters.ratedEnergyKwh!,ratedChargePowerKw:value('chargePowerKw'),ratedDischargePowerKw:value('dischargePowerKw')},physics,minimumSpread:value('minimumSpreadCnyPerKwh'),dischargeLoadReserveKw:value('dischargeLoadReserveKw'),regionalPriceInput:{kind:pricing.kind,sourceIdentity:pricing.sourceIdentity,priceCnyPerKwh:pricing.dispatch as string[]}};
 const dependencySha256=await sha256Data(request);if(s.storageCapacityPlan?.dependencySha256===dependencySha256)return savedCouplingStorageTier(s.storageCapacityPlan,values.capacityTier);
 let owner=cache.get(professional);if(!owner){owner=new Map();cache.set(professional,owner);}let pending=owner.get(dependencySha256);
 if(!pending){pending=professional.storageEstimate(request).then(r=>({version:'STORAGE_TIERS_PROJECT_V1' as const,dependencySha256,tiers:r.tiers}));owner.set(dependencySha256,pending);const own=pending;void pending.catch(()=>{if(owner!.get(dependencySha256)===own)owner!.delete(dependencySha256);});if(owner.size>8)owner.delete(owner.keys().next().value!);}
 s.storageCapacityPlan=await pending;return savedCouplingStorageTier(s.storageCapacityPlan,values.capacityTier);
}
