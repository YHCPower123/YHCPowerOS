import {shallowMount,mount,flushPromises} from '@vue/test-utils';
import {it,expect,vi} from 'vitest';
import CouplingAssumptions from './CouplingAssumptions.vue';
import CouplingWorkspace from './CouplingWorkspace.vue';
import ModelParametersEditor from './ModelParametersEditor.vue';
import {createCouplingWorkspacePorts,type CouplingWorkspacePreparation} from '../../application/couplingCatalog';
import cases from '../../../../../../contracts/project-workspace/v1/golden-cases.json';

async function open(pv:Record<string,unknown>,edited:string[]){
 const workspace=structuredClone(cases.cases[0]!.value) as any;
 workspace.input.models=['PV'];workspace.input.evaluation={operatingYears:25,discountRate:'0.04'};workspace.input.modelInputs={PV:pv};
 workspace.editor.session={models:{PV:edited},evaluation:[]};workspace.editor.pvManualCapacity=true;
 const preparation:CouplingWorkspacePreparation={regions:[],modelInputs:{PV:pv},economicProfiles:{},physicalFields:{PV:[]},referenceFields:{},references:{},physicalReferenceKeys:{},tariffOptions:{voltageLevel:[],userCategory:[],userType:[],billingMode:[]},spotNodes:[],loadPolicy:null,climate:{},readyToRun:true};
 workspace.adopted={preparation,catalog:{countryCode:'CN',projectType:'COMMERCIAL_INDUSTRIAL',profile:null,profileStatus:'PUBLISHED',snapshots:{},defaults:{},unavailable:[]},sources:null};
 const ports=createCouplingWorkspacePorts({formal:{cancel:vi.fn()} as never,defaults:{},readers:()=>({})});
 Object.assign(ports,{assemble:vi.fn(()=>new Promise<never>(()=>{})),sizingFacts:()=>({inverterRatedPowerKw:'110'})});
 const w=shallowMount(CouplingWorkspace,{props:{countryCode:'CN',countries:[],contextKey:'synthetic-inverter',ports,activePage:'ASSUMPTIONS',
  project:{id:'synthetic-inverter',name:'合成光伏',workspace,restoreOnly:true}}});
 await flushPromises();
 const page=()=>w.getComponent(CouplingAssumptions);
 return {w,edit:(key:string,value:unknown)=>page().vm.$emit('physical-change','PV',key,value),
  count:()=>w.vm.exportProject().workspace.input.modelInputs.PV!.inverterQuantity,notice:()=>page().props('inverterNotice') as unknown};
}

it('reminds only when a count entered by the user no longer covers the capacity',async()=>{
 const t=await open({capacityKw:'550',inverterQuantity:5},['capacityKw','inverterQuantity']);
 try{
  expect(t.notice()).toBeNull();
  t.edit('capacityKw','872.3');await flushPromises();
  expect(t.count()).toBe(5);expect(t.notice()).toEqual({required:8,shortfall:3});
  t.edit('inverterQuantity',8);await flushPromises();expect(t.notice()).toBeNull();
 }finally{t.w.unmount();}
});
it('matches the count to the capacity until the user enters one, and again after it is cleared',async()=>{
 const t=await open({capacityKw:'550',inverterQuantity:5},['capacityKw']);
 try{
  t.edit('capacityKw','872.3');await flushPromises();expect(t.count()).toBe(8);expect(t.notice()).toBeNull();
  t.edit('inverterQuantity',null);await flushPromises();
  expect(t.count()).toBeNull();expect(t.notice()).toEqual({required:8,shortfall:null});
  t.edit('capacityKw','1100');await flushPromises();expect(t.count()).toBe(10);expect(t.notice()).toBeNull();
 }finally{t.w.unmount();}
});
it('shows the reminder on the count itself',()=>{
 const editor=(inverterNotice:{required:number;shortfall:number|null}|null)=>mount(ModelParametersEditor,{props:{model:'PV',projectType:'COMMERCIAL_INDUSTRIAL',physical:{inverterQuantity:5},
  physicalFields:[{key:'inverterQuantity',label:'逆变器数量',unit:'台',kind:'integer'}],economic:{} as never,inverterNotice}});
 const short=editor({required:8,shortfall:3}),blank=editor({required:8,shortfall:null}),enough=editor(null);
 expect(short.get('.input-short [data-inverter-notice]').text()).toBe('逆变器数量不足：当前容量需 8 台，还差 3 台');
 expect(blank.get('[data-inverter-notice]').text()).toBe('逆变器数量未填写：当前容量需 8 台');
 expect(enough.find('.input-short').exists()).toBe(false);
 for(const w of [short,blank,enough])w.unmount();
});
