import {flushPromises,shallowMount} from '@vue/test-utils';
import {expect,it,vi} from 'vitest';
import CouplingWorkspace from './CouplingWorkspace.vue';
import {createCouplingWorkspacePorts,type CouplingWorkspacePreparation} from '../../application/couplingCatalog';
import type {ExcelContentCandidate} from '../../application/excelWorkbookContent';
import {emptyBill} from '../../application/couplingProjection';
const {receipt}=vi.hoisted(()=>({receipt:vi.fn(async()=>undefined)}));
vi.mock('../../application/dataRecognitionPlugin',async original=>({...await original<typeof import('../../application/dataRecognitionPlugin')>(),openRecognitionSession:async()=>({receipt,cancel:vi.fn()})}));
async function setup(){
 const {default:cases}=await import('../../../../../../contracts/project-workspace/v1/golden-cases.json');
 const workspace=JSON.parse(JSON.stringify(cases.cases[0]!.value));
 workspace.input.common.businessMonth='2026-12';workspace.input.common.meteringPoint={name:'计量点1',number:'SYN-METER-1'};
 workspace.input.bill=emptyBill('2026-12');workspace.input.bill.months[0].bandPrices[1]='0.8';
 workspace.input.bill.months[0].origins={totalKwh:null,bandKwh:Array(5).fill(null),bandPrices:[null,'USER',null,null,null]};
 const preparation:CouplingWorkspacePreparation={regions:[],modelInputs:workspace.input.modelInputs,economicProfiles:{},physicalFields:{},referenceFields:{},references:{},physicalReferenceKeys:{},tariffOptions:{voltageLevel:[],userCategory:[],userType:[],billingMode:[]},spotNodes:[],loadPolicy:null,climate:{},readyToRun:false};
 workspace.adopted={preparation,catalog:{countryCode:'CN',projectType:workspace.input.common.projectType,profile:null,profileStatus:'PUBLISHED',snapshots:{},defaults:{},unavailable:[]},sources:null};
 const ports=createCouplingWorkspacePorts({formal:null,defaults:{},readers:()=>({})});
 const w=shallowMount(CouplingWorkspace,{props:{countryCode:'CN',countries:[],contextKey:'account-A/project-A',ports,assistant:true,project:{id:'synthetic-project-A',name:'合成项目A',workspace,restoreOnly:true}}});
 await flushPromises();
 const c:ExcelContentCandidate={id:'price',kind:'PRICE',identity:{projectNames:['合成项目A'],customerNames:[],customerCodes:[],meterNumbers:['SYN-METER-1']},source:{fileName:'合成.xlsx',sheet:'电价',headerRow:1,startRow:2,endRow:2,headers:[]},issues:[],overlaps:[],samples:[],rows:[{month:workspace.input.bill.months[0].month,totalKwh:null,bandKwh:Array(5).fill(null),bandPrices:[null,'1.1',null,'0',null],cost:null,row:2}]};
 return {w,c,ports,preparation};
}
it('reviews without writes, requires confirmation of existing values and refuses repeated apply',async()=>{
 const {w,c}=await setup();try{
  const before=JSON.stringify(w.vm.exportProject());const review=w.vm.reviewAssistantWorkbook(c);
  expect(review.edits.some(e=>e.status==='CONFLICT')).toBe(true);expect(JSON.stringify(w.vm.exportProject())).toBe(before);
  await expect(w.vm.applyAssistantWorkbook(review.token,false)).rejects.toThrow('确认');
  const result=await w.vm.applyAssistantWorkbook(review.token,true);expect(result.changed).toBe(true);
  expect(w.vm.exportProject().workspace.input.bill.months[0]!.bandPrices).toEqual([null,'1.1',null,'0',null]);
  await expect(w.vm.applyAssistantWorkbook(review.token,true)).rejects.toThrow('变化');
 }finally{w.unmount();}
});
it('rejects changed accounts or inputs while receipt lookup is delayed, and never writes project B',async()=>{
 const {w,c}=await setup();try{
  const review=w.vm.reviewAssistantWorkbook(c),before=JSON.stringify(w.vm.exportProject());
  let release!:()=>void;receipt.mockImplementationOnce(()=>new Promise(resolve=>{release=()=>resolve(undefined);}));
  const pending=w.vm.applyAssistantWorkbook(review.token,true);await flushPromises();
  const duplicate=w.vm.applyAssistantWorkbook(review.token,true);await expect(duplicate).rejects.toThrow('变化');
  await w.setProps({contextKey:'account-A/project-B'});release();await expect(pending).rejects.toThrow('变化');
  expect(JSON.stringify(w.vm.exportProject())).toBe(before);
 }finally{w.unmount();}
});
it('same business values do not generate a receipt or project change',async()=>{
 const {w,c}=await setup();try{
  c.rows[0]!.bandPrices=[null,'0.80',null,null,null];const review=w.vm.reviewAssistantWorkbook(c),calls=receipt.mock.calls.length;
  expect(review.status).toBe('UNCHANGED');const before=w.emitted('projectChange')?.length??0;
  expect((await w.vm.applyAssistantWorkbook(review.token,false)).changed).toBe(false);
  expect(receipt.mock.calls.length).toBe(calls);expect(w.emitted('projectChange')?.length??0).toBe(before);
 }finally{w.unmount();}
});
it('waits for its ordinary price preparation before reporting a stable saved-input guard',async()=>{
 const {w,c,ports,preparation}=await setup();let release!:()=>void;
 try{
  const gate=new Promise<void>(resolve=>{release=resolve;});
  ports.prepareBasics=vi.fn(async()=>{await gate;return preparation;});
  ports.prepare=vi.fn(async()=>preparation);
  const review=w.vm.reviewAssistantWorkbook(c);let completed=false;
  const task=w.vm.applyAssistantWorkbook(review.token,true).then(value=>{completed=true;return value;});
  await flushPromises();expect(ports.prepareBasics).toHaveBeenCalled();expect(completed).toBe(false);
  release();const result=await task;await flushPromises();expect(result.current()).toBe(true);
 }finally{release?.();w.unmount();}
});
it.each(['context','cancel'])('rejects a receipt if its own delayed preparation is retired by %s',async mode=>{
 const {w,c,ports,preparation}=await setup();let release!:()=>void;
 try{
  const gate=new Promise<void>(resolve=>{release=resolve;});ports.prepareBasics=vi.fn(async()=>{await gate;return preparation;});ports.prepare=vi.fn(async()=>preparation);
  const review=w.vm.reviewAssistantWorkbook(c),task=w.vm.applyAssistantWorkbook(review.token,true);await flushPromises();
  if(mode==='context')await w.setProps({contextKey:'account-B/project-B'});else w.vm.cancelProjectWork();
  release();await expect(task).rejects.toThrow('变化');
 }finally{release?.();w.unmount();}
});
