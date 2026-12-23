import {mount,flushPromises} from '@vue/test-utils';
import {expect,it} from 'vitest';
import CouplingAssumptions from './CouplingAssumptions.vue';
import {pvInstallationFields} from '../../application/projectParameterEdit';
it('R13 focuses existing expert area, tilt and discount inputs without emitting a write',async()=>{
 const props={models:['STORAGE','PV'] as any,projectType:'COMMERCIAL_INDUSTRIAL' as const,modelInputs:{PV:{availableAreaM2:'7437.27',tiltDeg:'0',capacityKw:'100'},STORAGE:{capacityKwh:'200'}},physicalFields:{PV:[...pvInstallationFields,{key:"availableAreaM2",label:"可用面积",kind:"amount" as const,unit:"m²"}]},economicProfiles:{},timestamps:[],load:[],climate:{},metrics:null,evaluation:{operatingYears:20,discountRate:'0.08'}};
 const w=mount(CouplingAssumptions,{props,attachTo:document.body});try{
  for(const [key,selector,value] of [['physical.PV.availableAreaM2','[data-physical="availableAreaM2"]','7437.27'],['physical.PV.tiltDeg','[data-physical="tiltDeg"]','0'],['evaluation.discountRate','[data-evaluation="discountRate"]','8']]){
   expect(await w.vm.focusParameter(key!),key).toBe(true);await flushPromises();const field=w.get<HTMLInputElement>(selector!);expect(field.element.value).toBe(value);expect(document.activeElement).toBe(field.element);
  }
  expect(await w.vm.focusParameter('unmapped')).toBe(false);
  expect(Object.keys(w.emitted()).some(key=>/change|update/.test(key))).toBe(false);
  await w.setProps({models:['STORAGE']});expect(await w.vm.focusParameter('physical.PV.tiltDeg')).toBe(false);
 }finally{w.unmount();}
});
