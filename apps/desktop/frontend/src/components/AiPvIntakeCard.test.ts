import {mount} from '@vue/test-utils';
import {describe,expect,it} from 'vitest';
import AiPvIntakeCard from './AiPvIntakeCard.vue';
import {readPvProjectIntake} from '../application/pvAssistantIntake';

const intake={models:['PV'] as ['PV'],energy:{kwh:'150000',period:'MONTHLY' as const}};
describe('PV intake above the composer',()=>{
 it('asks only for an invalid explicit charging count, keeps the draft and submits no creation',async()=>{
  const value={models:['PV','STORAGE','CHARGING'],energy:{kwh:'150000',period:'MONTHLY'},location:{provinceObjectId:'p',cityObjectId:'c',countyObjectId:null},settings:{modelInputs:{CHARGING:{count:'2.5'}}}};
  const w=mount(AiPvIntakeCard,{props:{intake:value as never,resolved:false,phase:'CHOICE'}});
  expect(w.findAll('[data-field]')).toHaveLength(1);
  await w.get('[data-field="chargingCount"]').setValue('2');
  expect(w.emitted('answer')).toBeUndefined();await w.get('form').trigger('submit');
  expect(w.emitted('answer')).toEqual([['充电设备数量为2台']]);
  expect(w.emitted('confirm')).toBeUndefined();w.unmount();
 });
 it('lets a missing-model answer select the four-model route as explicit radio rows',async()=>{
  const value={models:[],energy:{kwh:'150000',period:'MONTHLY'},location:{provinceObjectId:'p',cityObjectId:'c',countyObjectId:null}};
  const w=mount(AiPvIntakeCard,{props:{intake:value as never,resolved:false,phase:'CHOICE'}});
  await w.get('input[data-field="model"][value="WIND_PV_STORAGE_CHARGING"]').setValue(true);
  expect(w.emitted('answer')).toBeUndefined();await w.get('form').trigger('submit');
  const text=w.emitted('answer')![0]![0] as string;
  expect(readPvProjectIntake(text)?.models).toEqual(['WIND','PV','STORAGE','CHARGING']);
  expect(w.emitted('confirm')).toBeUndefined();w.unmount();
 });
 it('shows adopted charging assumptions without inventing a charging capacity tier',async()=>{
  const value={models:['PV','STORAGE','CHARGING'],energy:{kwh:'150000',period:'MONTHLY'}};
  const state={busy:false,ready:true,preparedNonCapacityModels:['CHARGING'],defaultValues:[['充电桩·设备台数','2 台'],['充电桩·单台总功率','120 kW']],capacityGroups:[{model:'PV',selected:'AREA',options:[{value:'AREA',label:'实际面积100kW',available:true}]},{model:'STORAGE',selected:'0',options:[{value:'0',label:'233kWh',available:true}]}]};
  const w=mount(AiPvIntakeCard,{props:{intake:value as never,resolved:true,phase:'CAPACITY',state:state as never}});
  expect(w.find('[data-field="CHARGING-manual"]').exists()).toBe(false);
  expect(w.text()).toContain('充电桩·设备台数');expect(w.text()).toContain('120 kW');
  expect(w.get('[data-card-submit]').attributes('disabled')).toBeUndefined();
  await w.get('form').trigger('submit');expect(w.emitted('confirm')).toEqual([[{PV:'AREA',STORAGE:'0'},{}]]);
  w.unmount();
 });
 it('keeps the two business branches and offers an explicit read-only capacity review',async()=>{
  const w=mount(AiPvIntakeCard,{props:{intake,resolved:true,phase:'CHOICE'}});
  expect(w.findAll('footer button').map(b=>b.text())).toEqual(['导出基础数据','按默认推荐容量创建项目']);
  await w.get('[data-review-pv-capacity]').trigger('click');expect(w.emitted('review')).toEqual([[]]);expect(w.emitted('branch')).toBeUndefined();
  expect(w.emitted('confirm')).toBeUndefined();
  await w.get('[data-option=EXPORT]').trigger('click');
  expect(w.emitted('branch')).toEqual([['EXPORT']]);
  expect(w.emitted('confirm')).toBeUndefined();
 });
 it('asks the missing field and sends only on explicit action',async()=>{
  const w=mount(AiPvIntakeCard,{props:{intake,resolved:false,phase:'CHOICE'}});
  expect(w.text()).toContain('项目省、市／区');
  await w.get('input').setValue('广东东莞市');
  expect(w.emitted('answer')).toBeUndefined();
  await w.get('form').trigger('submit');
  expect(w.emitted('answer')).toEqual([['项目在广东东莞市']]);
 });
 it('never offers confirmation for absent or unavailable recommendations',()=>{
  const w=mount(AiPvIntakeCard,{props:{intake,resolved:true,phase:'CAPACITY',state:{busy:false,ready:true,capacityGroups:[]} as never}});
  expect(w.get('[data-card-submit]').attributes('disabled')).toBeDefined();
 });
 it('permits an actual selected area tier to repair only the pending capacity choice',async()=>{
  const w=mount(AiPvIntakeCard,{props:{intake,resolved:true,phase:'CAPACITY',state:{busy:false,ready:false,capacityChoiceReady:true,issues:['请选择容量'],capacityGroups:[{model:'PV',selected:null,options:[{value:'AREA',label:'实际可用面积档',available:true}]}]} as never}});
  await w.get('select[data-field=PV]').setValue('AREA');
  expect(w.get('[data-card-submit]').attributes('disabled')).toBeUndefined();
 });
});

const capacityState={busy:false,ready:true,defaultValues:[],capacityGroups:[{model:'PV',selected:'AREA',options:[{value:'AREA',label:'可用面积 · 216.45 kW',available:true},{value:'TARGET',label:'80%消纳 · 721.5 kW',available:true}]}]} as never;
it.each([['REQUIRED','3000'],['KEEP','1000'],['CUSTOM_AREA','2000']])('asks once about a real area conflict and changes only the confirmed area: %s',async(choice,area)=>{
 const state={busy:false,ready:true,defaultValues:[],capacityGroups:[{model:'PV',selected:'TARGET',availableAreaM2:'1000',options:[{value:'AREA',label:'可用面积 · 216.45 kW',available:true,fitsAvailableArea:true},{value:'TARGET',label:'80%消纳 · 721.5 kW',available:true,fitsAvailableArea:false,requiredAreaM2:'3000'}]}]};
 const w=mount(AiPvIntakeCard,{props:{intake,resolved:true,phase:'CAPACITY',state:state as never}});
 await w.get('form').trigger('submit');
 expect(w.emitted('confirm')).toBeUndefined();
 expect(w.text()).toContain('面积需要核对');expect(w.text()).toContain('1000');expect(w.text()).toContain('3000');expect(w.text()).toContain('2000');
 await w.get(`input[value="${choice}"]`).setValue(true);
 if(choice==='CUSTOM_AREA')await w.get('[data-field="areaM2"]').setValue(area);
 expect(w.emitted('area')).toBeUndefined();await w.get('form').trigger('submit');
 expect(w.emitted('area')).toEqual([[area,expect.any(Function),'TARGET']]);expect(w.emitted('confirm')).toBeUndefined();
 (w.emitted('area')![0]![1] as (ok:boolean)=>void)(true);await w.vm.$nextTick();
 expect(w.text()).not.toContain('面积需要核对');
 expect(w.emitted('confirm')).toEqual([[{PV:'AREA'},{},true]]);
});
it('shows recommendations in a select and accepts a custom capacity without early actions',async()=>{
 const w=mount(AiPvIntakeCard,{props:{intake,resolved:true,phase:'CAPACITY',state:capacityState}});
 expect(w.findAll('select')).toHaveLength(1);
 expect(w.findAll('input[type=radio]')).toHaveLength(0);
 await w.get('select[data-field=PV]').setValue('OTHER');
 await w.get('[data-field="PV-manual"]').setValue('100.1');
 expect(w.emitted('confirm')).toBeUndefined();
 await w.get('form').trigger('submit');
 expect(w.emitted('confirm')).toEqual([[{}, {PV:'100.1'}]]);
});
it('keeps invalid custom input visible and never submits zero, negatives or a fabricated tier',async()=>{
 const w=mount(AiPvIntakeCard,{props:{intake,resolved:true,phase:'CAPACITY',state:capacityState}});
 await w.get('select[data-field=PV]').setValue('OTHER');
 for(const value of ['0','-2','abc']){
  await w.get('[data-field="PV-manual"]').setValue(value);await w.get('form').trigger('submit');
  expect(w.emitted('confirm')).toBeUndefined();
  expect((w.get('[data-field="PV-manual"]').element as HTMLInputElement).value).toBe(value);
 }
 await w.get('select[data-field=PV]').setValue('AREA');await w.get('form').trigger('submit');
 expect(w.emitted('confirm')).toEqual([[{PV:'AREA'},{}]]);
});

it('does not repeat the old prepared capacity below a changed selection',()=>{
 const state={...capacityState as any,defaultValues:[['光伏装机容量','721.5 kW'],['储能容量','261 kWh'],['折现率','4%']]};
 const w=mount(AiPvIntakeCard,{props:{intake,resolved:true,phase:'CAPACITY',state}});
 expect(w.find('dl').text()).not.toContain('721.5');expect(w.find('dl').text()).not.toContain('261');expect(w.find('dl').text()).toContain('4%');
});


it('asks explicitly for a missing resource reference tilt and never invents capacity or creates while typing',async()=>{
 const w=mount(AiPvIntakeCard,{props:{intake,resolved:true,phase:'CAPACITY',state:{busy:false,ready:false,requiredPvTilt:true,capacityGroups:[],issues:[]} as never}});
 try{
  expect(w.text()).toContain('光伏倾角');
  await w.get('[data-field="pvTiltDeg"]').setValue('181');await w.get('form').trigger('submit');
  expect(w.emitted('prerequisite')).toBeUndefined();
  await w.get('[data-field="pvTiltDeg"]').setValue('0');
  expect(w.emitted('prerequisite')).toBeUndefined();expect(w.emitted('confirm')).toBeUndefined();
  await w.get('form').trigger('submit');expect(w.emitted('prerequisite')).toEqual([['0']]);
  expect(w.emitted('confirm')).toBeUndefined();
 }finally{w.unmount();}
});

it('shows progress instead of a sign-off for an explicit proposal with usable assumptions',()=>{
 const w=mount(AiPvIntakeCard,{props:{intake,resolved:true,phase:'CAPACITY',auto:'PROPOSAL',state:capacityState}});
 try{
  expect(w.find('[data-card-submit]').exists()).toBe(false);
  expect(w.text()).toContain('正在准备测算和方案');
 }finally{w.unmount();}
});
it('stops prompting after the allowed business rounds',()=>{
 const w=mount(AiPvIntakeCard,{props:{intake,resolved:false,phase:'CHOICE',limit:true}});
 try{
  expect(w.find('[data-ai-question-card]').exists()).toBe(false);
  expect(w.text()).toContain('资料暂不足');
 }finally{w.unmount();}
});

it('does not ask for the region again after the directory fails',async()=>{
 const w=mount(AiPvIntakeCard,{props:{intake:{models:['PV'],energy:{period:'MONTHLY',kwh:'150000'},locationText:'东莞市'},resolved:false,phase:'CHOICE',directoryUnavailable:true}});
 try{
  expect(w.find('[data-ai-question-card]').exists()).toBe(false);
  await w.get('[data-retry-region]').trigger('click');
  expect(w.emitted('retry')).toHaveLength(1);
  expect(w.emitted('answer')).toBeUndefined();
 }finally{w.unmount();}
});

it('R11 renders independent compact capacity selects and retains a manual draft across tier changes',async()=>{
 const value={models:['PV','STORAGE'],energy:{kwh:'150000',period:'MONTHLY'}};
 const state={busy:false,ready:true,defaultValues:[],capacityGroups:[{model:'PV',selected:'A',options:[{value:'A',label:'80%消纳 · 100kW',available:true},{value:'B',label:'不可用档',available:false}]},{model:'STORAGE',selected:'S',options:[{value:'DISABLED',label:'1.9次/日 · 暂不可用',available:false},{value:'S',label:'1.8次/日 · 原推荐233kWh',available:true},{value:'T',label:'原推荐466kWh',available:true}]}]};
 const w=mount(AiPvIntakeCard,{props:{intake:value as never,resolved:true,phase:'CAPACITY',state:state as never}});try{
  expect(w.findAll('select')).toHaveLength(2);expect(w.findAll('input[type=radio]')).toHaveLength(0);
  const pv=w.get<HTMLSelectElement>('select[data-field=PV]'),storage=w.get<HTMLSelectElement>('select[data-field=STORAGE]');
  expect(pv.element.value).toBe('A');expect(storage.element.value).toBe('S');expect(storage.get('option[value=DISABLED]').attributes('disabled')).toBeDefined();expect(storage.get('option[value=DISABLED]').text()).toContain('暂不可用');
  expect(pv.get('option[value=B]').attributes('disabled')).toBeDefined();
  await pv.setValue('OTHER');await w.get('input[data-field=PV-manual]').setValue('90');
  await pv.setValue('A');await pv.setValue('OTHER');expect(w.get<HTMLInputElement>('input[data-field=PV-manual]').element.value).toBe('90');
  await storage.setValue('T');expect(pv.element.value).toBe('OTHER');expect(w.emitted('confirm')).toBeUndefined();
  await w.get('form').trigger('submit');expect(w.emitted('confirm')).toEqual([[{STORAGE:'T'},{PV:'90'}]]);
 }finally{w.unmount();}
});

it('asks only for the ambiguous dimension and returns a labelled correction',async()=>{
 const value=readPvProjectIntake('广州市，年用电量300万度，光伏500kW，储能容量1200kW，做光伏配储项目')!;
 const w=mount(AiPvIntakeCard,{props:{intake:{...value,location:{provinceObjectId:'p',cityObjectId:'c',countyObjectId:null}},resolved:false,phase:'CHOICE'}});
 try{
  expect(w.findAll('[data-field]')).toHaveLength(1);
  await w.get('[data-field="capacityKwh"]').setValue('1200.5678');
  await w.get('form').trigger('submit');
  expect(w.emitted('answer')).toEqual([['储能容量1200.5678kWh']]);
 }finally{w.unmount();}
});
it('checks an explicit PV value against the expert area tier without silently replacing it',async()=>{
 const value=readPvProjectIntake('广州市，年用电量300万度，可用屋顶面积1000平方米，光伏500kW，做光伏项目')!;
 const state={busy:false,ready:true,status:'',issues:[],defaultValues:[],capacityGroups:[{model:'PV' as const,selected:'AREA',availableAreaM2:'1000',options:[{value:'AREA',label:'面积档',available:true,fitsAvailableArea:true,installedCapacityKw:'216.45'}]}]};
 const w=mount(AiPvIntakeCard,{props:{intake:value,resolved:true,phase:'CAPACITY',auto:'PROPOSAL',state}});
 try{
  expect(w.text()).toContain('216.45');
  expect((w.get('[data-field="PV-manual"]').element as HTMLInputElement).value).toBe('500');
  await w.get('form').trigger('submit');expect(w.emitted('confirm')).toBeUndefined();
  await w.get('[data-field="PV-manual"]').setValue('216.1234');await w.get('form').trigger('submit');
  expect(w.emitted('confirm')).toEqual([[{},{PV:'216.1234'}]]);
 }finally{w.unmount();}
});
