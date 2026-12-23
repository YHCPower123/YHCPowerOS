import {mount} from '@vue/test-utils';
import {expect,it} from 'vitest';
import AiPvIntakeCard from './AiPvIntakeCard.vue';
const state={busy:false,ready:true,capacityGroups:[{model:'PV',selected:'C80',availableAreaM2:'1000',options:[
 {value:'C80',label:'80%消纳',available:true,consumptionTarget:'0.8',actualConsumptionRatio:'0.812',installedCapacityKw:'600',requiredAreaM2:'3000',fitsAvailableArea:false},
 {value:'C70',label:'70%消纳',available:true,consumptionTarget:'0.7',actualConsumptionRatio:'0.712',installedCapacityKw:'900',requiredAreaM2:'4500',fitsAvailableArea:false},
 {value:'AREA',label:'可用面积',available:true,consumptionTarget:null,actualConsumptionRatio:'0.98',installedCapacityKw:'200',requiredAreaM2:'990',fitsAvailableArea:true},
 {value:'BAD',label:'暂无结果',available:false}]}]};
function card(){return mount(AiPvIntakeCard,{props:{cardId:'same-round',intake:{models:['PV'],energy:{kwh:'1000000',period:'ANNUAL'}},resolved:true,phase:'CAPACITY',auto:'PROPOSAL',state:structuredClone(state) as never}});}
it('shows expert target and actual facts and links a tier change to its area in the same confirmation',async()=>{
 const w=card();try{
  expect(w.get('[data-pv-area-tier]').element.tagName).toBe('SELECT');
  expect(w.get('[data-pv-area-tier-facts]').text()).toContain('600');expect(w.get('[data-pv-area-tier-facts]').text()).toContain('80%');
  await w.get('[data-pv-area-tier]').setValue('C70');
  expect(w.get('[data-pv-area-tier-facts]').text()).toContain('900');expect(w.get('[data-pv-area-tier-facts]').text()).toContain('70%');
  expect(w.get('input[value="REQUIRED"]').element.parentElement?.textContent).toContain('4500');
  expect(w.emitted('area')).toBeUndefined();expect(w.emitted('confirm')).toBeUndefined();
  await w.get('input[value="REQUIRED"]').setValue(true);await w.get('form').trigger('submit');
  expect(w.emitted('area')).toEqual([['4500',expect.any(Function),'C70']]);
 }finally{w.unmount();}
});
it('keeps custom area while changing tier, does not invent a target for AREA, and still asks once',async()=>{
 const w=card();try{
  await w.get('input[value="CUSTOM_AREA"]').setValue(true);await w.get('[data-field="areaM2"]').setValue('1234.5');
  await w.get('[data-pv-area-tier]').setValue('AREA');
  expect((w.get('[data-field="areaM2"]').element as HTMLInputElement).value).toBe('1234.5');
  expect(w.get('[data-pv-area-tier-facts]').text()).not.toContain('80%');expect(w.get('[data-pv-area-tier-facts]').text()).toContain('98%');
  expect(w.findAll('[data-ai-question-card]')).toHaveLength(1);expect(w.find('option[value="BAD"]').attributes('disabled')).toBeDefined();
  await w.get('form').trigger('submit');expect(w.emitted('area')).toEqual([['1234.5',expect.any(Function),'AREA']]);
 }finally{w.unmount();}
});
it('continues the explicit capacity route after the same area submit without asking for capacity again',async()=>{
 const w=mount(AiPvIntakeCard,{props:{intake:{models:['PV'],energy:{kwh:'1000000',period:'ANNUAL'}},resolved:true,phase:'CAPACITY',state:structuredClone(state) as never}});try{
  await w.get('form').trigger('submit');await w.get('[data-pv-area-tier]').setValue('C70');
  await w.get('input[value="REQUIRED"]').setValue(true);await w.get('form').trigger('submit');
  const args=w.emitted('area')![0]!;
  await w.setProps({state:{...state,capacityGroups:[{...state.capacityGroups[0]!,availableAreaM2:'4500',options:state.capacityGroups[0]!.options.map(o=>o.value==='C70'?{...o,fitsAvailableArea:true}:o)}]} as never});
  (args[1] as (ok:boolean)=>void)(true);
  expect(w.emitted('confirm')).toEqual([[{PV:'C70'},{},true]]);
 }finally{w.unmount();}
});
