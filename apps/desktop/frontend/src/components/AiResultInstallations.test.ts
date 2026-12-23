import {mount} from '@vue/test-utils';
import {expect,it} from 'vitest';
import AiConversationWorkspace from './AiConversationWorkspace.vue';
const defaults={objective:'',draftAvailable:true,draftBusy:false,conversation:[],conversationBusy:false,sending:false,conversationMessage:'',aiAvailable:true,projectSuggestion:null,retryTurn:null};
it('renders frozen per-result installations before metrics and never takes values from current state',async()=>{
 const step={id:'a',after:null,label:'已保存测算结果',resultVersion:'a',rows:[['净现值','100 元']] as const,installations:[
 {model:'PV',capacityKw:'321.5',capacityKwh:null,unitInvestment:'2.2593'},
 {model:'STORAGE',capacityKw:'123',capacityKwh:'456',unitInvestment:'0'}]};
 const w=mount(AiConversationWorkspace,{props:{...defaults,projectSteps:[step] as never}});try{
  const strip=w.get('[data-ai-installations]');expect(strip.text()).toContain('321.50');expect(strip.text()).toContain('kWp');expect(strip.text()).toContain('2.2593');expect(strip.text()).toContain('元/Wp');
  expect(strip.text()).toContain('123.00');expect(strip.text()).toContain('456.00');expect(strip.text()).toContain('元/Wh');expect(strip.text()).toContain('0.0000');
  expect(strip.element.compareDocumentPosition(w.get('[data-ai-saved-result] dl').element)&Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  await w.setProps({projectState:{models:['光伏'],pvCapacityKw:'9999',defaultValues:[['投资单价','999']],result:{version:'b',metrics:[]}} as never});
  expect(w.get('[data-ai-installations]').text()).not.toContain('999');expect(w.get('[data-ai-installations]').text()).toContain('321.50');
 }finally{w.unmount();}
});
it('labels missing archived investment as unrecorded rather than zero',()=>{
 const w=mount(AiConversationWorkspace,{props:{...defaults,projectSteps:[{id:'a',after:null,label:'已保存测算结果',resultVersion:'a',rows:[],installations:[{model:'PV',capacityKw:'0',capacityKwh:null,unitInvestment:null}]}] as never}});try{
  expect(w.get('[data-ai-installations]').text()).toContain('未记录');expect(w.get('[data-ai-installations]').text()).toContain('0.00');
 }finally{w.unmount();}
});
