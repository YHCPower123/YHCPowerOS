import {flushPromises,mount,shallowMount} from '@vue/test-utils';
import {expect,it,vi} from 'vitest';
import release from '../../../../../../tests/fixtures/calculation-rules-current.json';
import {createCouplingWorkspacePorts} from '../../application/couplingCatalog';
import {CouplingSession} from '../../application/couplingSession';
import type {CouplingCommon} from '../../application/couplingTypes';
import {parseCapacityRules} from '../../infrastructure/capacityRuleBridge';
import CouplingWorkspace from './CouplingWorkspace.vue';
import WorkspaceSettingsDialog from './WorkspaceSettingsDialog.vue';

const rule=parseCapacityRules(release,'CN')!;
const common=(patch:Partial<CouplingCommon>={}):CouplingCommon=>({...new CouplingSession('CN').common,projectName:'合成项目',...patch});
const dialog=(props:Record<string,unknown>)=>mount(WorkspaceSettingsDialog,{props:{open:true,common:common(),models:['PV'],countries:[{code:'CN',label:'中国'}],regions:[],...props} as never});
const confirmed=(w:ReturnType<typeof dialog>)=>(w.emitted('confirm')![0]![0] as {common:CouplingCommon}).common;

it('starts a new project with the published rule and follows its class',async()=>{
 const w=dialog({currentRule:rule,freshRule:true});
 await w.get('[data-annual-energy]').setValue('400');
 expect(w.get('[data-transformer-capacity]').attributes('placeholder')).toBe('1600');
 await w.get('[data-project-type]').setValue('RESIDENTIAL');
 expect(w.text()).toContain('受电上限（kW）');expect(w.text()).not.toContain('变压器');
 expect((w.get('[data-transformer-safety]').element as HTMLInputElement).value).toBe('100');
 await w.get('[data-project-type]').setValue('UTILITY_SCALE');
 expect(w.get('[data-transformer-capacity]').attributes('placeholder')).toBe('填写装机容量后推算');
 await w.setProps({installedKw:'120000'} as never);
 expect(w.get('[data-station-voltage]').text()).toBe('接入电压 110 kV，也可用 220 kV');
 await w.get('form').trigger('submit');
 expect(confirmed(w)).toMatchObject({projectType:'UTILITY_SCALE',capacityRule:{revision:1}});
});
it('keeps an existing project on its own rule until the user adopts the new one',async()=>{
 const kept=dialog({currentRule:rule,freshRule:false,common:common({annualEnergyKwh:'4000000'})});
 expect(kept.get('[data-transformer-capacity]').attributes('placeholder')).toBe('2000');
 await kept.get('form').trigger('submit');expect(confirmed(kept)).not.toHaveProperty('capacityRule');
 const changed=dialog({currentRule:rule,freshRule:false,common:common({annualEnergyKwh:'4000000'})});
 await changed.get('[data-adopt-rule]').trigger('click');
 expect(changed.get('[data-transformer-capacity]').attributes('placeholder')).toBe('1600');
 await changed.get('form').trigger('submit');expect(confirmed(changed).capacityRule?.revision).toBe(1);
});
it('attaches the rule when a new workspace takes its first settings, also from the assistant',async()=>{
 const ports=createCouplingWorkspacePorts({capacityRules:vi.fn(async()=>rule),formal:null as never,defaults:{},readers:()=>({})});
 const w=shallowMount(CouplingWorkspace,{global:{stubs:{teleport:{template:'<div><slot/></div>'}}},props:{countryCode:'CN',countries:[],contextKey:'synthetic-rule',ports}});
 try{
  w.getComponent(WorkspaceSettingsDialog).vm.$emit('confirm',{common:common({annualEnergyKwh:'4000000'}),models:['PV']});
  await flushPromises();
  const input=w.vm.exportProject().workspace.input;
  expect(input.common.capacityRule?.revision).toBe(1);
  w.getComponent(WorkspaceSettingsDialog).vm.$emit('confirm',{common:{...common({annualEnergyKwh:'5000000'})},models:['PV']});
  await flushPromises();
  expect(w.getComponent(WorkspaceSettingsDialog).props('freshRule')).toBe(false);
 }finally{w.unmount();}
});
