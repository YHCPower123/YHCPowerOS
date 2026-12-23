import { flushPromises, mount } from '@vue/test-utils';
import { expect, it, vi } from 'vitest';
import StorageOfficialProposal from './StorageOfficialProposal.vue';
import { proposalPort } from './proposalModels';
import { renderProposalDocx } from './proposalDocx';

vi.mock('../../infrastructure/projectVisuals',()=>({ visualScope:()=> 'local-synthetic',
  readProposalVisualSnapshot:async()=>({investor:{name:'合成企业',introduction:'AI 数字底座',cases:[]}}),
  pinProposalVisualSnapshot:vi.fn() }));
vi.mock('./storageProposalMedia',()=>({readStorageProposalMedia:async()=>({})}));
vi.mock('./storageOfficialProposal',()=>({defaultStorageProposalOrder:[],storageProposalModules:[],
  validStorageProposalOrder:()=>true, makeStorageSnapshotV1:()=>({projectName:'已保存合成项目'}),
  storageProposalDocument:()=>({title:'已保存合成项目',versionLabel:'原结果',branding:{name:'合成企业'},sections:[]}),
  storageProposalWorkbook:vi.fn() }));
vi.mock('./proposalEquipment',()=>({loadProposalEquipmentImages:async(value:unknown)=>value}));
vi.mock('./proposalDocx',()=>({renderProposalDocx:vi.fn(async()=>new Blob(['editable-docx']))}));
vi.mock('../../application/aiPresentationPreference',async()=>{
  const {ref}=await import('vue');
  return {usePresentationPreference:()=>({active:ref(null),temporary:ref(null),available:ref(false),state:ref(''),suggestion:ref(null),key:ref('local'),recordAdoption:vi.fn()})};
});

it('exports Word from the normal saved-report path using the same document and issuer checks',async()=>{
  const verifyIssuer=vi.fn(async()=>{}),save=vi.spyOn(proposalPort,'saveExport').mockResolvedValue('D:/synthetic.docx');
  const wrapper=mount(StorageOfficialProposal,{props:{opened:{proposal:{proposalId:'saved',archiveSha256:'abc',number:1},archive:{projectId:'synthetic'}} as never,
    result:{actual:{models:[]}} as never,issuerLoading:false,verifyIssuer,projectCompany:{owner:'',introduction:''}}});
  try{
    await flushPromises();
    expect(wrapper.get('[data-proposal-format]').findAll('option').map(option=>option.attributes('value'))).toContain('WORD');
    await wrapper.get('[data-proposal-format]').setValue('WORD');
    await wrapper.get('[data-proposal-export="WORD"]').trigger('click');
    await flushPromises();
    expect(verifyIssuer).toHaveBeenCalledTimes(2);
    expect(renderProposalDocx).toHaveBeenCalledWith(expect.objectContaining({title:'已保存合成项目',branding:{name:'合成企业'}}));
    expect(save).toHaveBeenCalledWith('已保存合成项目-方案1-项目方案.docx',expect.any(Blob));
    expect(wrapper.text()).toContain('D:/synthetic.docx');
  }finally{wrapper.unmount();save.mockRestore();}
});

it('exposes the same complete H5 document and protected save to the AI consumer',async()=>{
 const verifyIssuer=vi.fn(async()=>{}),save=vi.spyOn(proposalPort,'saveExport').mockResolvedValue('E:/synthetic.html');
 const w=mount(StorageOfficialProposal,{props:{opened:{proposal:{proposalId:'saved',archiveSha256:'abc',number:1},archive:{projectId:'synthetic'}} as never,
  result:{actual:{models:[]}} as never,issuerLoading:false,verifyIssuer,projectCompany:{owner:'',introduction:''}}});
 try{
  await flushPromises();const state=w.vm.assistantH5State();expect(state.canExport).toBe(true);expect(state.html).toContain('已保存合成项目');
  await w.vm.saveH5();expect(save).toHaveBeenCalledWith('已保存合成项目-方案1-项目方案.html',expect.any(Blob));
  const blob=save.mock.calls[0]![1];const text=await new Promise<string>((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(String(r.result));r.onerror=reject;r.readAsText(blob);});
  expect(text).toBe(state.html);expect(verifyIssuer).toHaveBeenCalledTimes(2);
 }finally{w.unmount();save.mockRestore();}
});
