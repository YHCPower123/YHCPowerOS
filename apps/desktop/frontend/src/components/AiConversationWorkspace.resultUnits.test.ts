import {mount} from '@vue/test-utils';
import {expect,it} from 'vitest';
import AiConversationWorkspace from './AiConversationWorkspace.vue';
import type {ProjectAiStep} from '../application/projectAi';
const defaults={objective:'',draftAvailable:true,draftBusy:false,conversation:[],conversationBusy:false,sending:false,conversationMessage:'',aiAvailable:true,projectSuggestion:null,retryTurn:null};
function render(rows:[string,string][],version='saved-new'){
 const projectSteps:ProjectAiStep[]=[{id:version,after:null,label:'已保存测算结果',resultVersion:version,rows,
  installations:[{model:'PV',capacityKw:'1305.2',capacityKwh:null,unitInvestment:'2.2595'},{model:'STORAGE',capacityKw:'343.08',capacityKwh:'761.31',unitInvestment:'1'}]}];
 return mount(AiConversationWorkspace,{props:{...defaults,projectSteps}});
}
it('scales the screenshot financial and annual-energy rows without altering installation units or source rows',()=>{
 const rows:[string,string][]=[['总投资','3766836.66 元'],['项目净现值','4047700.76 元'],['首年发电量','1447840.30 kWh'],['首年储能充电量','401024.09 kWh'],['首年储能放电量','353770.84 kWh']];
 const before=JSON.stringify(rows),w=render(rows);
 try{const text=w.get('[data-ai-saved-result]').text();for(const v of ['376.68 万元','404.77 万元','144.78 万kWh','40.10 万kWh','35.38 万kWh'])expect(text).toContain(v);
  expect(w.get('[data-ai-installations]').text()).toContain('761.31 kWh');expect(w.get('[data-ai-installations]').text()).toContain('2.2595元/Wp');expect(JSON.stringify(rows)).toBe(before);
 }finally{w.unmount();}
});
it.each([
 ['9999.99 元','9999.99 元'],['10000 元','1.00 万元'],['10000.01 元','1.00 万元'],['99999999.99 元','10,000.00 万元'],['100000000 元','1.000 亿元'],['100000000.01 元','1.000 亿元'],
 ['-4047700.76 元','-404.77 万元'],['−100000000 元','-1.000 亿元'],['0 元','0 元'],
])('uses existing exact money thresholds and precision for %s',(value,display)=>{
 const w=render([['项目净现值',value]]);try{expect(w.get('[data-ai-saved-result]').text()).toContain(display);}finally{w.unmount();}
});
it.each([
 ['9999.99 kWh','9999.99 kWh'],['10000 kWh','1.00 万kWh'],['10000.01 kWh','1.00 万kWh'],['99999999.99 kWh','10,000.00 万kWh'],['100000000 kWh','1.000 亿kWh'],['100000000.01 kWh','1.000 亿kWh'],['0 kWh','0 kWh'],['123450.00 kWh','12.34 万kWh'],['123550.00 kWh','12.36 万kWh'],
])('retains existing half-even precision and energy magnitude for %s',(value,display)=>{
 const w=render([['首年发电量',value]]);try{expect(w.get('[data-ai-saved-result]').text()).toContain(display);}finally{w.unmount();}
});
it('renders current and restored rows consistently while retaining missing, scaled, price and capacity values',()=>{
 const rows:[string,string][]=[['总投资','10000 元'],['项目净现值','—'],['首年发电量',''],['首年储能充电量','待补'],['首年储能放电量','35.38 万kWh'],['储能容量','30000 kWh'],['光伏装机容量','10000 kWp'],['投资单价','2.2595 元/Wp'],['项目净现值','不适用']];
 const before=JSON.stringify(rows);const w=mount(AiConversationWorkspace,{props:{...defaults,projectSteps:[{id:'old',after:null,label:'已保存测算结果',resultVersion:'old',rows},{id:'new',after:null,label:'已保存测算结果',resultVersion:'new',rows}]}});
 try{const cards=w.findAll('[data-ai-saved-result]');expect(cards).toHaveLength(2);expect(cards[0]!.text()).toBe(cards[1]!.text());
  for(const card of cards){expect(card.text()).toContain('1.00 万元');for(const v of ['—','待补','35.38 万kWh','30000 kWh','10000 kWp','2.2595 元/Wp','不适用'])expect(card.text()).toContain(v);}
  expect(JSON.stringify(rows)).toBe(before);expect(w.emitted('send')).toBeUndefined();expect(w.emitted('showOutput')).toBeUndefined();
 }finally{w.unmount();}
});

it('limits the adapter to saved result cards and leaves other timeline steps untouched',()=>{
 const w=mount(AiConversationWorkspace,{props:{...defaults,projectSteps:[{id:'non-result',after:null,label:'资料已采用',rows:[['总投资','10000 元'],['首年发电量','100000000 kWh']]}]}});
 try{expect(w.text()).toContain('总投资10000 元');expect(w.text()).toContain('首年发电量100000000 kWh');expect(w.text()).not.toContain('万元');}finally{w.unmount();}
});
