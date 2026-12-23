import {mount} from '@vue/test-utils';
import {expect,it} from 'vitest';
import AiProjectParameterQuestion from './AiProjectParameterQuestion.vue';
it('offers real product choices and submits only the selected value on explicit submit',async()=>{
 const w=mount(AiProjectParameterQuestion,{props:{question:{key:'physical.PV.moduleId',label:'光伏组件',current:'合成组件 A650',field:{key:'moduleId',label:'光伏组件',kind:'enum',unit:'',options:[{value:'a',label:'合成组件 A650'},{value:'b',label:'合成组件 B700'}]}}}});
 try{
  expect(w.text()).toContain('当前：合成组件 A650');
  await w.get('input[value="b"]').setValue(true);
  expect(w.emitted('answer')).toBeUndefined();
  await w.get('form').trigger('submit');
  expect(w.emitted('answer')).toEqual([[{key:'physical.PV.moduleId',inputText:'b'}]]);
  expect(w.text()).not.toContain('physical.PV.moduleId');
 }finally{w.unmount();}
});
it('keeps zero as a custom angle and has no implicit write on typing or cancel',async()=>{
 const w=mount(AiProjectParameterQuestion,{props:{question:{key:'physical.PV.tiltDeg',label:'光伏倾角',current:'10 °',recommendations:[{value:'20.85',label:'采用当地最佳倾角 20.85°'}],field:{key:'tiltDeg',label:'倾角',kind:'amount',unit:'°',min:'0',max:'180'}}}});
 try{
  await w.get('[data-field="parameterValue-manual"]').setValue('0');
  expect(w.emitted('answer')).toBeUndefined();
  await w.get('form').trigger('submit');
  expect(w.emitted('answer')).toEqual([[{key:'physical.PV.tiltDeg',inputText:'0'}]]);
 }finally{w.unmount();}
});
it('previews a bounded annual edit and preserves following years before one explicit submit',async()=>{
 const profile={income:{settlementMode:'FIXED_PRICE',fixedPriceCnyPerKwh:'0.5',annualAdjustments:[{fromYear:6,values:{fixedPriceCnyPerKwh:'0.7'}}]}};
 const w=mount(AiProjectParameterQuestion,{props:{question:{key:'annual.PV',label:'光伏逐年调整',current:'1–5年 0.5元/kWh；6–10年 0.7元/kWh',field:{key:'annualAdjustments',label:'逐年调整',kind:'text',unit:''},annual:{model:'PV',profile,years:10,fields:[{key:'fixedPriceCnyPerKwh',label:'合同结算单价',unit:'元/kWh'}]}} as never}});
 try{
  await w.get('[data-annual-from]').setValue('3');await w.get('[data-annual-to]').setValue('4');await w.get('[data-annual-input]').setValue('0.8');
  expect(w.get('[data-annual-preview]').text()).toContain('第3年');expect(w.get('[data-annual-preview]').text()).toContain('第4年');
  expect(w.get('[data-annual-preview]').text()).not.toContain('第5年');expect(w.emitted('answer')).toBeUndefined();
  await w.get('form').trigger('submit');
  const answer=(w.emitted('answer')![0]![0] as {key:string;inputText:string});
  expect(JSON.parse(answer.inputText)).toEqual({key:'fixedPriceCnyPerKwh',fromYear:3,toYear:4,input:'0.8'});
  expect(profile.income.annualAdjustments).toEqual([{fromYear:6,values:{fixedPriceCnyPerKwh:'0.7'}}]);
 }finally{w.unmount();}
});
