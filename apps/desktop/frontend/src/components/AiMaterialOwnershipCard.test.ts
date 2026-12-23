import {mount} from '@vue/test-utils';
import {describe,expect,it} from 'vitest';
import AiMaterialOwnershipCard from './AiMaterialOwnershipCard.vue';
const projects=[{id:'A',name:'合成项目A',region:'广东深圳',createdAt:'2026-12-01'},{id:'B',name:'南城合成企业',region:'广东东莞南城',createdAt:'2026-12-01'},{id:'C',name:'南城合成企业',region:'广东东莞南城',createdAt:'2026-12-02'}];
describe('material destination is confirmed, never guessed',()=>{
 it('requires an actual B/C selection after searching, and combines it into one answer',async()=>{
  const w=mount(AiMaterialOwnershipCard,{props:{cardId:'x',source:projects[0]!,projects,text:'每月15万度'}});
  await w.get('input[value="EXISTING"]').setValue(true);await w.get('input[data-field="search"]').setValue('东莞南城');
  await w.get('form').trigger('submit');expect(w.emitted('confirm')).toBeUndefined();
  expect(w.findAll('[data-material-target]')).toHaveLength(2);
  await w.get('[data-material-target="B"]').setValue(true);expect(w.emitted('confirm')).toBeUndefined();
  await w.get('form').trigger('submit');expect(w.emitted('confirm')).toEqual([[{kind:'EXISTING',projectId:'B'}]]);
 });
 it('omits current-project option at home and cancellation never chooses a destination',async()=>{
  const w=mount(AiMaterialOwnershipCard,{props:{cardId:'home',source:null,projects,text:'想装光伏'}});
  expect(w.find('input[value="CURRENT"]').exists()).toBe(false);
  await w.get('[data-card-cancel]').trigger('click');expect(w.emitted('cancel')).toHaveLength(1);expect(w.emitted('confirm')).toBeUndefined();
 });
});
