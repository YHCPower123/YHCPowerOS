import {mount,flushPromises} from '@vue/test-utils';
import {it,expect,vi,afterEach} from 'vitest';
import {newDevice,bookKey,freshBook,readBook} from './deviceAccess';
import App from '../../App.vue';

afterEach(()=>{localStorage.clear();vi.restoreAllMocks()});
it("saves a non-binding purchase plan above five packs and restores local-only without changing the device book",async()=>{
 const a=freshBook();
 const d=newDevice(0);d.host='192.168.20.32';d.name='仿真变电房';a.devices=[d];
 localStorage.setItem(bookKey,JSON.stringify(a));
 const s=vi.spyOn(globalThis,'fetch');
 const w=mount(App);
 const open=async()=>{
  await w.get('.admin-entry').trigger('click');
  await w.get('[data-category="sync"]').trigger('click');await flushPromises();
 };
 const click=async(text:string)=>{
   const button=w.findAll('[aria-label="云端同步策略"] button').find(x=>x.text()===text);
   expect(button).toBeDefined();
   await button!.trigger('click');
 };
 try{
  await open();await click('配置本机 + 云端方案');
  const fields=w.findAll('[aria-label="云端同步策略"] input[type=checkbox]');
  await fields[0]!.setValue(true);
  await w.get('[data-pack-count]').setValue(6);
  const screen=()=>w.get('[aria-label="云端同步策略"]').text();
  expect(screen()).toContain('600 点');expect(screen()).toContain('¥ 594');
  await w.get('[data-save-nav]').trigger('click');
  expect(readBook().plannedPacks).toBe(6);
  await w.get('[data-return-desktop]').trigger('click');await open();
  expect(screen()).toContain('600 点');
  await w.get('[data-pack-count]').setValue(11);expect(screen()).toContain('¥ 1089');
  await click('仅本机');await w.get('[data-save-nav]').trigger('click');
  expect(readBook()).toEqual(a);
  expect(s.mock.calls.filter(x=>/energy-sync|payment/.test(String(x[0])))).toHaveLength(0);
 }finally{w.unmount()}
});
it("keeps new local settings untouched when a saved book is unreadable",async()=>{
 localStorage.setItem(bookKey,'{broken');
 const w=mount(App);
 try{
  await w.get('[data-screen="iot-operations"]').trigger('click');await flushPromises();
  await w.get('[data-create-own]').trigger('click');
  await w.get('[aria-label="项目名称"]').setValue('计量验收企业');
  await w.get('[data-create-form]').trigger('submit');await flushPromises();
   expect(w.text()).toContain('原资料没有改动');
   expect(w.get('[data-add-link]').attributes('disabled')).toBeDefined();
   expect(localStorage.getItem(bookKey)).toBe('{broken');
 }finally{w.unmount()}
});
