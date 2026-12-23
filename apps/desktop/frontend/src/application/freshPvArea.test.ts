import {it,expect} from 'vitest';
import {pvRequiredArea,pvAreaSizing} from '../../../../../packages/domain/src/sceneSizing';
import {pvRecommendedAreaConflict} from './pvAssistantIntake';
import {selectCouplingPvTier} from './couplingPvCapacity';
import {freshPvArea,fitImplicitPvTier,pvAreaForCapacity,pvAreaShortfall,pvTiersForArea} from './freshPvArea';
import type {ScenePvTier} from '../infrastructure/scenePreviewBridge';
import type {ProjectAiCapacityGroup} from './projectAi';

const facts={lengthMm:'2382',widthMm:'1134',ratedPowerWp:'650',projectionFactor:'1',areaUtilizationRatio:'0.9'};
function previewTier(count:number,rounded:string):ScenePvTier {
 const {capacityKw}=pvRequiredArea({...facts,count});
 return {kind:'CONSUMPTION_80',status:'SUCCESS',moduleCount:count,consumptionTarget:'0.8',
   capacityKw,installedCapacityKw:capacityKw,actualConsumptionRatio:null,generationKwh:null,
   requiredAreaM2:rounded,fitsAvailableArea:false};
}
it.each([[1526,'4580.01','4580.02'],[1550,'4652.05','4652.05'],[1543,'4631.04','4631.04'],[250,'750.33','750.33']] as const)('area offered for %i panels must fit the same count', (count,rounded,expected)=>{
 const frozen=Object.freeze(previewTier(count,rounded));
 const next=freshPvArea(frozen,facts);
 const {selected,options}=selectCouplingPvTier({tiers:[next]},'CONSUMPTION_80',{availableAreaM2:'500'});
 const groups:ProjectAiCapacityGroup[]=[{model:'PV',selected:selected!.kind,availableAreaM2:'500',options:[{...options[0]!,...selected,available:true}]}];
 const prompt=pvRecommendedAreaConflict(groups,{});
 expect(pvAreaSizing({...facts,areaM2:prompt!.requiredAreaM2}).count).toBe(count);
 expect(prompt?.requiredAreaM2).toBe(expected);
 expect(options[0]!.label).toContain('需 '+expected+' m²');
 expect(frozen.requiredAreaM2).toBe(rounded);
 expect(pvRecommendedAreaConflict(groups,{}, {PV:'900.1234'})).toBeNull();
});
it('manual area is not enlarged and already fitted preview is immutable',()=>{
 expect(pvRequiredArea({...facts,count:1526})).toMatchObject({capacityKw:'991.9',requiredAreaM2:'4580.01432'});
 expect(pvAreaSizing({...facts,areaM2:'4580.01'})).toMatchObject({count:1525,capacityKw:'991.25'});
 const row={...previewTier(1526,'4580.01'),fitsAvailableArea:true};
 expect(freshPvArea(row,facts)).toBe(row);
 const failed:ScenePvTier={...row,status:'TARGET_NOT_REACHABLE',fitsAvailableArea:false};
 expect(freshPvArea(failed,facts)).toBe(failed);
});
it('round-trips every suggested count from 1 to 2000 for the frozen module without changing a fitted row',()=>{
 let previouslyShort=0;
 for(let count=1;count<=2000;count++){
  const scaled=BigInt(count)*300132n;
  const preview=Number((scaled+500n)/1000n)/100;
  const row=previewTier(count,String(preview));
  const offered=freshPvArea(row,facts);
  if(pvAreaSizing({...facts,areaM2:row.requiredAreaM2!}).count<count)previouslyShort++;
  expect(pvAreaSizing({...facts,areaM2:offered.requiredAreaM2!}).count).toBe(count);
 }
 expect(previouslyShort).toBe(992);
});

it.each([['1000.01','216.45','216.4501'],['2908.27','629.2','629.85'],['2908.28','629.85','629.8501'],['4580.01','991.25','991.9'],['4580.02','991.9','991.9001']])('reminds about a short area exactly beyond its whole modules at %s', (area,allowed,over)=>{
 expect(pvAreaShortfall(facts,area,allowed)).toBeNull();
 expect(pvAreaShortfall(facts,area,'190.1234')).toBeNull();
 const short=pvAreaShortfall(facts,area,over)!;
 expect(pvAreaShortfall(facts,short.requiredAreaM2,over)).toBeNull();
 expect(Number(area)+Number(short.shortfallM2)).toBeCloseTo(Number(short.requiredAreaM2),6);
});
it('derives an area that holds the entered capacity and stays silent without an area or a capacity',()=>{
 expect(pvAreaForCapacity(facts,'872.3')).toBe('4027.78');
 for(const kw of ['0.65','216.45','872.95','5000'])expect(pvAreaShortfall(facts,pvAreaForCapacity(facts,kw),kw)).toBeNull();
 expect(pvAreaForCapacity(facts,null)).toBeNull();expect(pvAreaForCapacity(facts,'0')).toBeNull();
 expect(pvAreaShortfall(facts,null,'872.3')).toBeNull();expect(pvAreaShortfall(facts,'',  '872.3')).toBeNull();
});
it('moves only the area choice when the area changes',()=>{
 const target=previewTier(1342,'4027.77'),stale={...previewTier(333,'999.44'),kind:'AREA' as const,fitsAvailableArea:true};
 const label=(area:string|null)=>selectCouplingPvTier({tiers:[target,stale]},null,{availableAreaM2:area,facts}).options.map(o=>o.label);
 expect(label('8000')).toEqual(['80%消纳 · 872.3 kW（需 4027.77 m² 的面积）','可用面积 · 1732.25 kW（当前面积 8000 m²）']);
 expect(label('1000')[1]).toBe('可用面积 · 216.45 kW（当前面积 1000 m²）');
 expect(label(null)[1]).toBe('可用面积 · 填写面积后可选');
 expect(label('1')[1]).toContain('暂不可用');
 const [kept,area]=pvTiersForArea([target,stale],facts,'8000');
 expect(kept).toMatchObject({installedCapacityKw:'872.3',fitsAvailableArea:true});
 expect(area).toMatchObject({status:'SUCCESS',moduleCount:2665,installedCapacityKw:'1732.25',fitsAvailableArea:true});
 expect(pvTiersForArea([target,stale],facts,'1000')[1]).toBe(stale);
});

it('does not persist an oversized intermediate recommendation during tilt or roof preparation',()=>{
 const recommended=previewTier(969,'2908.28');
 const area={...previewTier(333,'999.44'),kind:'AREA' as const,fitsAvailableArea:true};
 expect(fitImplicitPvTier(recommended,area)).toBe(area);
 expect(fitImplicitPvTier(recommended,null)).toBeNull();
 expect(fitImplicitPvTier(recommended,{...area,fitsAvailableArea:null})).toBeNull();
 const fits={...recommended,fitsAvailableArea:true};
 expect(fitImplicitPvTier(fits,area)).toBe(fits);
 expect(fitImplicitPvTier(null,area)).toBeNull();
});
