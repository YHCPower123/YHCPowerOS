import {fitImplicitPvTier} from './freshPvArea';
import type {ProjectAiCapacityGroup,ProjectAiSeed} from './projectAi';

export function firstProposalDefaults(
 groups:readonly ProjectAiCapacityGroup[],explicit:ProjectAiSeed['modelInputs'],
):{PV?:string;STORAGE?:string}|null {
 const tiers:{PV?:string;STORAGE?:string}={};
 for(const model of ['PV','STORAGE'] as const){
  const values=explicit?.[model]??{};
  const key=model==='PV'?'capacityKw':'capacityKwh';
  if(Object.hasOwn(values,key)||Object.hasOwn(values,'capacityTier'))continue;
  const group=groups.find(item=>item.model===model);
  const selected=group?.options.find(item=>item.value===group.selected&&item.available);
  // Only an implicit non-fitting PV target can yield to the expert's physical limit.
  const option=model==='PV'
    ? fitImplicitPvTier(selected??null,group?.options.find(item=>item.value==='AREA'&&item.available)??null)
    : selected;
  if(!option||option.fitsAvailableArea===false)return null;
  tiers[model]=option.value;
 }
 return tiers;
}
