import {mount} from '@vue/test-utils';
import {describe,expect,it} from 'vitest';
import AiWorkflowQuestionCard from './AiWorkflowQuestionCard.vue';
describe('shared structured question above the conversation composer',()=>{
 it('keeps drafts on validation failure, combines options and input in one explicit submission',async()=>{
  const w=mount(AiWorkflowQuestionCard,{props:{cardId:'one',title:'资料确认',mode:'single',options:[{value:'MONTHLY',label:'典型月'}],fields:[{id:'energy',label:'电量',required:true,kind:'decimal'}],allowOther:true}});
  await w.get('input[value="MONTHLY"]').setValue(true);
  await w.get('form').trigger('submit');expect(w.emitted('submit')).toBeUndefined();expect(w.text()).toContain('请填写');
  await w.get('input[data-field="energy"]').setValue('15');await w.get('textarea').setValue('本月仅作典型月估算');
  expect(w.emitted('submit')).toBeUndefined();await w.get('form').trigger('submit');
  expect(w.emitted('submit')?.[0]?.[0]).toMatchObject({choice:'MONTHLY',values:{energy:'15'},comment:'本月仅作典型月估算'});
 });
 it('supports multiple choices and cancellation without an implicit answer',async()=>{
  const w=mount(AiWorkflowQuestionCard,{props:{cardId:'multi',title:'采用模型',mode:'multiple',options:[{value:'PV',label:'光伏'},{value:'STORAGE',label:'储能'}]}});
  await w.get('input[value="PV"]').setValue(true);await w.get('input[value="STORAGE"]').setValue(true);
  expect(w.emitted('submit')).toBeUndefined();await w.get('[data-card-cancel]').trigger('click');
  expect(w.emitted('cancel')).toHaveLength(1);expect(w.emitted('submit')).toBeUndefined();
 });
 it('preserves an input draft before blur when recommendations refresh',async()=>{
  const w=mount(AiWorkflowQuestionCard,{props:{cardId:'draft',title:'电量',mode:'form',fields:[{id:'energy',label:'电量',kind:'decimal',value:'10'}]}});
  const input=w.get<HTMLInputElement>('input');input.element.value='15';await input.trigger('input');
  await w.setProps({fields:[{id:'energy',label:'电量',kind:'decimal',value:'99'}]});expect(input.element.value).toBe('15');
 });
 it('can render pure actions without adding input fields',async()=>{
  const w=mount(AiWorkflowQuestionCard,{props:{cardId:'actions',title:'下一步',mode:'actions',options:[{value:'EXPORT',label:'导出基础数据'},{value:'CREATE',label:'按默认推荐容量创建项目'}]}});
  expect(w.findAll('input')).toHaveLength(0);await w.get('button[data-option="EXPORT"]').trigger('click');
  expect(w.emitted('submit')?.[0]?.[0]).toMatchObject({choice:'EXPORT'});
 });
 it('does not submit while Enter is accepting an IME composition',async()=>{
  const w=mount(AiWorkflowQuestionCard,{props:{cardId:'ime',title:'项目搜索',mode:'form',fields:[{id:'search',label:'项目名或地址',kind:'text'}]}});
  await w.get('input').trigger('compositionstart');await w.get('input').setValue('东莞南城');
  await w.get('input').trigger('keydown',{key:'Enter',keyCode:229,isComposing:true});await w.get('form').trigger('submit');
  expect(w.emitted('submit')).toBeUndefined();
  await w.get('input').trigger('compositionend');await w.get('form').trigger('submit');expect(w.emitted('submit')).toBeUndefined();
  await w.get('input').trigger('keyup',{key:'Enter'});await w.get('form').trigger('submit');expect(w.emitted('submit')).toHaveLength(1);
 });
});
