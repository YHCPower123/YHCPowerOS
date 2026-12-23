import { mount,flushPromises } from '@vue/test-utils';
import { beforeEach,describe,expect,it,vi } from 'vitest';
import Panel from './ResidentialImportPanel.vue';
import * as api from '../api/residentialImport';
vi.mock('../api/residentialImport',()=>({downloadResidentialTemplate:vi.fn(),previewResidentialWorkbook:vi.fn(),listResidentialImports:vi.fn(),getResidentialImport:vi.fn(),confirmResidentialImport:vi.fn()}));
const item=(id:string,action:string)=>({groupId:id,action,status:action==='HOLD'?'HOLD':'PENDING',region:'浙江省',scheme:'普通居民',fromMonth:'2023-01',toMonthExclusive:null,
 issues:action==='HOLD'?[{sheet:'居民电价',row:6,column:'谷价',message:'空白不能表示0'}]:[],changes:action==='UPDATE'?[{fieldPath:'/0/seasons/0/tiers/0/prices/PEAK/value',before:'0.5',after:'0'}]:[],proposed:{},current:[],rows:[3],fieldOrigins:{},releaseId:null,error:null});
const preview=()=>({batchId:'batch-1',countryCode:'CN',createdAt:'2026-10-05',fileSha256:'a'.repeat(64),previewSha256:'b'.repeat(64),status:'PREVIEW',counts:{ADD:1,UPDATE:1,SKIP:0,HOLD:1},items:[item('add','ADD'),item('update','UPDATE'),item('hold','HOLD')],confirmation:null});
beforeEach(()=>{vi.clearAllMocks();vi.mocked(api.listResidentialImports).mockResolvedValue([]);vi.mocked(api.previewResidentialWorkbook).mockResolvedValue(preview() as any);});
async function upload(w:ReturnType<typeof mount>){const input=w.get('input[type=file]');Object.defineProperty(input.element,'files',{value:[new File(['SYNTHETIC'],'居民.xlsx',{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'})],configurable:true});await input.trigger('change');await flushPromises();}
describe('resident Excel import in the logged-in page',()=>{
 it('previews without publication and requires update acknowledgement',async()=>{
  const w=mount(Panel,{props:{countryCode:'CN'}});await flushPromises();await upload(w);
  expect(w.text()).toContain('居民电价 第6行 谷价');expect(w.text()).toContain('0.5');expect(api.confirmResidentialImport).not.toHaveBeenCalled();
  await w.get('[data-select="update"]').setValue(true);expect(w.get('[data-confirm-import]').attributes('disabled')).toBeDefined();
  await w.get('[data-ack="update"]').setValue(true);
  vi.mocked(api.confirmResidentialImport).mockResolvedValue({...preview(),status:'COMPLETED',items:preview().items.map(i=>({...i,status:i.action==='HOLD'?'HOLD':'VERIFIED'}))} as any);
  await w.get('[data-confirm-import]').trigger('click');await flushPromises();
  expect(api.confirmResidentialImport).toHaveBeenCalledWith('CN','batch-1',{previewSha256:'b'.repeat(64),groupIds:['add','update'],updateGroupIds:['update']});
  expect(w.emitted('imported')).toHaveLength(1);w.unmount();
 });
 it('keeps partial receipt and resumes the server-confirmed selection',async()=>{
  const partial={...preview(),status:'PARTIAL',confirmation:{previewSha256:'b'.repeat(64),groupIds:['add'],updateGroupIds:[]}};
  vi.mocked(api.listResidentialImports).mockResolvedValue([partial] as any);vi.mocked(api.getResidentialImport).mockResolvedValue(partial as any);
  const w=mount(Panel,{props:{countryCode:'CN'}});await flushPromises();await w.get('[data-resume="batch-1"]').trigger('click');await flushPromises();
  vi.mocked(api.confirmResidentialImport).mockResolvedValue({...partial,status:'COMPLETED'} as any);
  await w.get('[data-confirm-import]').trigger('click');await flushPromises();expect(api.confirmResidentialImport).toHaveBeenCalledWith('CN','batch-1',partial.confirmation);w.unmount();
 });
 it('does not adopt a late CN preview after switching to VN',async()=>{
  let finish!:(v:any)=>void;vi.mocked(api.previewResidentialWorkbook).mockReturnValue(new Promise(resolve=>finish=resolve));
  const w=mount(Panel,{props:{countryCode:'CN'}});await flushPromises();await upload(w);await w.setProps({countryCode:'VN'});finish(preview());await flushPromises();
  expect(w.find('[data-confirm-import]').exists()).toBe(false);expect(api.confirmResidentialImport).not.toHaveBeenCalled();w.unmount();
 });
 it('rejects JSON, oversized uploads and unsaved editor changes before upload',async()=>{
  const w=mount(Panel,{props:{countryCode:'CN',blocked:true}});expect(w.get('input[type=file]').attributes('disabled')).toBeDefined();await w.setProps({blocked:false});
  const input=w.get('input[type=file]');Object.defineProperty(input.element,'files',{value:[new File(['{}'],'data.json')],configurable:true});await input.trigger('change');await flushPromises();expect(api.previewResidentialWorkbook).not.toHaveBeenCalled();expect(w.text()).toContain('.xlsx');w.unmount();
 });
 it('refreshes the table when a lost response is recovered as completed',async()=>{
  const p={...preview(),status:'COMPLETED',items:preview().items.map(i=>({...i,status:i.action==='ADD'?'VERIFIED':i.status}))};
  vi.mocked(api.listResidentialImports).mockResolvedValue([p] as any);vi.mocked(api.getResidentialImport).mockResolvedValue(p as any);
  const w=mount(Panel,{props:{countryCode:'CN'}});await flushPromises();await w.get('[data-resume="batch-1"]').trigger('click');await flushPromises();expect(w.emitted('imported')).toHaveLength(1);w.unmount();
 });
 it('refreshes already published rows even when a later group fails',async()=>{
  const p=preview();p.items[1]=item('add2','ADD');p.counts={ADD:2,UPDATE:0,SKIP:0,HOLD:1};vi.mocked(api.previewResidentialWorkbook).mockResolvedValue(p as any);
  const progress={...p,confirmation:{previewSha256:p.previewSha256,groupIds:['add','add2'],updateGroupIds:[]},items:p.items.map(i=>({...i,status:i.groupId==='add'?'VERIFIED':i.status}))};
  vi.mocked(api.confirmResidentialImport).mockResolvedValueOnce({...progress,status:'RUNNING'} as any).mockResolvedValueOnce({...progress,status:'PARTIAL'} as any);
  const w=mount(Panel,{props:{countryCode:'CN'}});await flushPromises();await upload(w);await w.get('[data-confirm-import]').trigger('click');await flushPromises();expect(w.emitted('imported')).toHaveLength(1);w.unmount();
 });
});

it('keeps technical reference IDs out of a scope-only update preview',async()=>{
 const p=preview();p.items=[{...item('update','UPDATE'),changes:[{fieldPath:'/0/priceAreaReferences/1/priceAreaReleaseId',before:'PRIVATE-OLD-REFERENCE',after:'PRIVATE-NEW-REFERENCE'}]}];
 vi.mocked(api.previewResidentialWorkbook).mockResolvedValue(p as any);const w=mount(Panel,{props:{countryCode:'CN'}});await flushPromises();await upload(w);
 expect(w.text()).toContain('价区关联已更新，居民价格和政策月份不变');expect(w.text()).not.toContain('PRIVATE-');
 expect(w.text()).not.toContain('priceAreaReferences');await w.get('[data-select="update"]').setValue(true);expect(w.get('[data-confirm-import]').attributes('disabled')).toBeDefined();w.unmount();
});
