import {describe,it,expect,vi} from 'vitest';
import {mount,flushPromises} from '@vue/test-utils';
import TemporaryProjects from './TemporaryProjects.vue';
const row={projectId:'project',versionId:'version',sha256:'a'.repeat(64),expiresAt:'2026-12-15T00:00:00Z',status:'ACTIVE' as const,visualSha256:null};
const state={limit:10,used:1,uploadedProjectIds:['project'],temporaryRelayEnabled:true,serverTime:'2026-11-30T00:00:00Z',temporaryProjects:[row]};
describe('temporary project confirmation',()=>{
 it('receives visuals only on explicit action and keeps receipt as a separate action',async()=>{
  const receive=vi.fn().mockResolvedValue(undefined),confirm=vi.fn().mockResolvedValue(undefined);
  const entry={...row,visualSha256:'b'.repeat(64)};
  const view=mount(TemporaryProjects,{props:{state:{...state,temporaryProjects:[entry]},receive,confirm}});
  expect(receive).not.toHaveBeenCalled();expect(confirm).not.toHaveBeenCalled();
  await view.get('[data-temporary-receive]').trigger('click');await flushPromises();
  expect(receive).toHaveBeenCalledWith(entry);expect(confirm).not.toHaveBeenCalled();
  await view.get('[data-temporary-confirm]').trigger('click');await flushPromises();
  expect(confirm).toHaveBeenCalledWith(entry);view.unmount();
 });
 it('keeps the same-account in-flight ticket across a fresh list object and shows completion',async()=>{
  let complete!:()=>void;const confirm=vi.fn(()=>new Promise<void>(resolve=>{complete=resolve;}));
  const view=mount(TemporaryProjects,{props:{state,confirm}});
  await view.get('button').trigger('click');
  await view.setProps({state:{...state,temporaryProjects:[{...row}]}});
  expect(view.get('button').attributes('disabled')).toBeDefined();
  complete();await flushPromises();
  expect(view.text()).toContain('已确认项目完整保存到这台电脑');expect(confirm).toHaveBeenCalledTimes(1);view.unmount();
 });
 it('does not describe a missing list as a loaded empty list',()=>{
  const {temporaryProjects:_,...missingList}=state;
  const view=mount(TemporaryProjects,{props:{state:missingList}});
  expect(view.emitted('pending-count')?.at(-1)).toEqual([null]);
  expect(view.text()).toContain('还没有读取到');expect(view.text()).not.toContain('暂无待保存');view.unmount();
 });
 it('does not display a completed previous-account request after the account epoch changes',async()=>{
  let complete!:()=>void;const confirm=vi.fn(()=>new Promise<void>(resolve=>{complete=resolve;}));
  const view=mount(TemporaryProjects,{props:{state,confirm,accountEpoch:1}});
  await view.get('button').trigger('click');
  await view.setProps({accountEpoch:2,state:{...state,temporaryProjects:[]}});
  complete();await flushPromises();
  expect(view.text()).not.toContain('已确认项目完整保存到这台电脑');expect(view.text()).toContain('暂无待保存');view.unmount();
 });
 it('never confirms on mount and requires an explicit user action',async()=>{
  const confirm=vi.fn().mockResolvedValue(undefined);const view=mount(TemporaryProjects,{props:{state,confirm}});
  expect(view.text()).toContain('15');expect(confirm).not.toHaveBeenCalled();
  await view.get('button').trigger('click');await flushPromises();expect(confirm).toHaveBeenCalledWith(row);view.unmount();
 });
 it('keeps incomplete visual and expired transfers unconfirmed',()=>{
  const confirm=vi.fn();const view=mount(TemporaryProjects,{props:{state:{...state,temporaryProjects:[{...row,visualSha256:'b'.repeat(64)},{...row,versionId:'expired',expiresAt:state.serverTime}]},confirm}});
  expect(view.findAll('button').every(button=>button.attributes('disabled')!==undefined)).toBe(true);
  expect(view.text()).toContain('场地');expect(confirm).not.toHaveBeenCalled();view.unmount();
 });
});
