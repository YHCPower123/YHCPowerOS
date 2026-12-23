import {flushPromises,mount} from '@vue/test-utils';
import {defineComponent,h,onBeforeUnmount,onMounted} from 'vue';
import {expect,it,vi} from 'vitest';
import CouplingWorkspace from './CouplingWorkspace.vue';
import CouplingAssumptions from './CouplingAssumptions.vue';
import WorkspacePreviewDialog from '../../components/WorkspacePreviewDialog.vue';
import cases from '../../../../../../contracts/project-workspace/v1/golden-cases.json';
import {createCouplingWorkspacePorts,type CouplingWorkspacePreparation} from '../../application/couplingCatalog';
import {pvInstallationFields} from '../../application/projectParameterEdit';

async function fixture(assistantH5:boolean){
 const workspace=structuredClone(cases.cases[0]!.value) as any;
 workspace.input.models=['PV'];workspace.input.modelInputs={PV:{capacityKw:'100',tiltDeg:'0'}};
 workspace.input.evaluation={operatingYears:25,discountRate:'0.04'};
 const preparation:CouplingWorkspacePreparation={regions:[],modelInputs:workspace.input.modelInputs,economicProfiles:{},physicalFields:{PV:[...pvInstallationFields]},referenceFields:{},references:{},physicalReferenceKeys:{},tariffOptions:{voltageLevel:[],userCategory:[],userType:[],billingMode:[]},spotNodes:[],loadPolicy:null,climate:{},readyToRun:true};
 workspace.adopted={preparation,catalog:{countryCode:'CN',projectType:'COMMERCIAL_INDUSTRIAL',profile:null,profileStatus:'PUBLISHED',snapshots:{},defaults:{},unavailable:[]},sources:null};
 const ports=createCouplingWorkspacePorts({formal:null,defaults:{},readers:()=>({})});const prepare=vi.spyOn(ports,'prepare');
 const mounted=vi.fn(),unmounted=vi.fn(),saveSettings=vi.fn(),afterRun=vi.fn();
 const savedOutput=defineComponent({name:'SavedH5ReadOwner',setup(){onMounted(mounted);onBeforeUnmount(unmounted);return ()=>h('div',{'data-same-saved-h5':''},'原已保存H5');}});
 const w=mount(CouplingWorkspace,{props:{countryCode:'CN',countries:[],contextKey:'r11-existing-h5-preview',ports,assistant:true,assistantH5,proposalEnabled:true,activePage:'PROPOSAL',project:{id:'r11-synthetic-existing-h5',name:'合成已保存方案',workspace,restoreOnly:true,saveSettings,afterRun}},slots:{proposal:()=>h(savedOutput)},global:{stubs:{SavedH5ReadOwner:false,CouplingAssumptions:false,WorkspacePanel:false,WorkspaceSectionPreview:false,WorkspacePreviewDialog:false}}});await flushPromises();
 return {w,mounted,unmounted,prepare,saveSettings,afterRun};
}
it.each([true,false])('renders actual assumptions and report sections with saved H5 active=%s without remounting or writing',async enabled=>{
 const f=await fixture(enabled);const {w}=f;try{
  const before=structuredClone(w.vm.exportProject()),owner=w.get('[data-same-saved-h5]').element;
  await w.setProps({activePage:'ASSUMPTIONS',assistantPreview:'model-assumptions'});await flushPromises();
  expect(w.findComponent(CouplingAssumptions).exists()).toBe(true);expect(w.findAllComponents(WorkspacePreviewDialog).some(c=>c.props('open'))).toBe(true);expect(w.text()).toContain('光伏测算参数假设');
  if(enabled){expect(w.get('[data-same-saved-h5]').element).toBe(owner);expect(f.mounted).toHaveBeenCalledOnce();expect(f.unmounted).not.toHaveBeenCalled();}
  await w.setProps({activePage:'FINANCE',assistantPreview:'investment-metrics'});await flushPromises();expect(w.findComponent({name:'CouplingFinance'}).exists()).toBe(true);
  await w.setProps({activePage:'ANALYSIS',assistantPreview:'first-year-monthly'});await flushPromises();expect(w.findComponent({name:'CouplingAnalysis'}).exists()).toBe(true);
  await w.setProps({activePage:'PROPOSAL',assistantPreview:null});await flushPromises();if(enabled){expect(w.get('[data-same-saved-h5]').element).toBe(owner);expect(f.mounted).toHaveBeenCalledOnce();expect(f.unmounted).not.toHaveBeenCalled();}
  expect(w.vm.exportProject()).toEqual(before);expect(f.prepare).not.toHaveBeenCalled();expect(f.saveSettings).not.toHaveBeenCalled();expect(f.afterRun).not.toHaveBeenCalled();
 }finally{w.unmount();}
});
