import {mount} from '@vue/test-utils';
import {expect,it} from 'vitest';
import AiPvIntakeCard from './AiPvIntakeCard.vue';
import type {PvProjectIntake} from '../application/pvAssistantIntake';
const intake:PvProjectIntake={location:{provinceObjectId:'p',cityObjectId:'c',countyObjectId:null},models:['PV','STORAGE'],energy:{kwh:'150000',period:'MONTHLY'}};
function card(facts:any={PV:{ratedModuleWp:'650'},STORAGE:{ratedStorageKwh:'261',storageModel:'本次设备'}}){return mount(AiPvIntakeCard,{props:{cardId:'quantity-case',intake,resolved:true,phase:'CAPACITY',state:{busy:false,ready:true,defaultValues:[],capacitySizing:facts,capacityGroups:[{model:'PV',selected:'A',options:[{value:'A',label:'80%消纳',available:true}]},{model:'STORAGE',selected:'S',options:[{value:'S',label:'本次默认',available:true},{value:'NO',label:'不可用',available:false}]}]} as never}});}
async function custom(w:ReturnType<typeof card>,model:string){await w.get('select[data-field='+model+']').setValue('OTHER');}
it.each(['764','765'])('R12 keeps exact %s kWh when the displayed two-decimal count is identical',async(capacity)=>{
 const w=card();await custom(w,'STORAGE');await w.get('[data-field=STORAGE-manual]').setValue(capacity);
 expect(w.get<HTMLInputElement>('[data-field=STORAGE-quantity]').element.value).toBe('2.93');expect(w.emitted('confirm')).toBeUndefined();
 await w.get('select[data-field=STORAGE]').setValue('S');await custom(w,'STORAGE');expect(w.get<HTMLInputElement>('[data-field=STORAGE-manual]').element.value).toBe(capacity);
 await w.get('form').trigger('submit');expect(w.emitted('confirm')).toEqual([[{PV:'A'},{STORAGE:capacity}]]);w.unmount();
});
it('R12 only reverses from an explicit unit-count edit and uses the current device',async()=>{
 const w=card({PV:{ratedModuleWp:'650'},STORAGE:{ratedStorageKwh:'233'}});await custom(w,'STORAGE');await w.get('[data-field=STORAGE-manual]').setValue('765');
 expect(w.get<HTMLInputElement>('[data-field=STORAGE-quantity]').element.value).toBe('3.28');await w.get('[data-field=STORAGE-quantity]').setValue('2.93');
 expect(w.get<HTMLInputElement>('[data-field=STORAGE-manual]').element.value).toBe('682.69');await w.get('form').trigger('submit');expect(w.emitted('confirm')).toEqual([[{PV:'A'},{STORAGE:'682.69'}]]);w.unmount();
});
it('R12 links integer PV modules through the expert sizing and never rounds a capacity silently',async()=>{
 const w=card();await custom(w,'PV');await w.get('[data-field=PV-manual]').setValue('123.45');
 expect(w.get<HTMLInputElement>('[data-field=PV-quantity]').element.value).toBe('');expect(w.text()).toContain('189.9231');
 await w.get('[data-field=PV-quantity]').setValue('1000');expect(w.get<HTMLInputElement>('[data-field=PV-manual]').element.value).toBe('650');
 await w.get('form').trigger('submit');expect(w.emitted('confirm')).toEqual([[{STORAGE:'S'},{PV:'650'}]]);w.unmount();
});
it('R12 rejects a fractional PV count without adopting a previously valid capacity',async()=>{
 const w=card();await custom(w,'PV');await w.get('[data-field=PV-manual]').setValue('650');await w.get('[data-field=PV-quantity]').setValue('1.5');await w.get('form').trigger('submit');
 expect(w.emitted('confirm')).toBeUndefined();expect(w.text()).toContain('整数');w.unmount();
});
it('R12 has no fabricated count for missing/zero product facts and keeps the capacity usable',async()=>{
 const w=card({PV:{ratedModuleWp:'0'},STORAGE:{ratedStorageKwh:null}});await custom(w,'PV');await custom(w,'STORAGE');
 await w.get('[data-field=PV-manual]').setValue('123.45');await w.get('[data-field=STORAGE-manual]').setValue('765');
 for(const model of ['PV','STORAGE'])expect(w.get('[data-field='+model+'-quantity]').attributes('disabled')).toBeDefined();
 await w.get('form').trigger('submit');expect(w.emitted('confirm')).toEqual([[{},{PV:'123.45',STORAGE:'765'}]]);w.unmount();
});
it('R12 refreshes only count presentation when equipment facts change, never capacity',async()=>{
 const w=card();await custom(w,'STORAGE');await w.get('[data-field=STORAGE-manual]').setValue('765');
 const next={...(w.props('state') as any),capacitySizing:{STORAGE:{ratedStorageKwh:'233'},PV:{ratedModuleWp:'500'}}};await w.setProps({state:next});
 expect(w.get<HTMLInputElement>('[data-field=STORAGE-quantity]').element.value).toBe('3.28');expect(w.get<HTMLInputElement>('[data-field=STORAGE-manual]').element.value).toBe('765');expect(w.emitted('confirm')).toBeUndefined();w.unmount();
});
it.each(['0','-1','1.12345','abc'])('R12 blocks invalid storage count %s without submitting stale capacity',async(value)=>{
 const w=card();await custom(w,'STORAGE');await w.get('[data-field=STORAGE-manual]').setValue('765');await w.get('[data-field=STORAGE-quantity]').setValue(value);await w.get('form').trigger('submit');expect(w.emitted('confirm')).toBeUndefined();
 await w.get('select[data-field=STORAGE]').setValue('S');await custom(w,'STORAGE');expect(w.get<HTMLInputElement>('[data-field=STORAGE-quantity]').element.value).toBe(value);await w.get('form').trigger('submit');expect(w.emitted('confirm')).toBeUndefined();w.unmount();
});
it('R12 clearing a count clears only its capacity; returning to capacity input releases invalid count drafts',async()=>{
 const w=card();await custom(w,'PV');await custom(w,'STORAGE');await w.get('[data-field=PV-manual]').setValue('650');await w.get('[data-field=STORAGE-manual]').setValue('765');
 await w.get('[data-field=STORAGE-quantity]').setValue('');expect(w.get<HTMLInputElement>('[data-field=STORAGE-manual]').element.value).toBe('');expect(w.get<HTMLInputElement>('[data-field=PV-manual]').element.value).toBe('650');await w.get('form').trigger('submit');expect(w.emitted('confirm')).toBeUndefined();
 await w.get('[data-field=STORAGE-manual]').setValue('765');await w.get('form').trigger('submit');expect(w.emitted('confirm')).toEqual([[{},{PV:'650',STORAGE:'765'}]]);w.unmount();
});
it('R12 changing card identity removes prior quantity drafts and does not leak another project values',async()=>{
 const w=card();await custom(w,'STORAGE');await w.get('[data-field=STORAGE-manual]').setValue('765');await w.get('[data-field=STORAGE-quantity]').setValue('abc');await w.setProps({cardId:'different-project'});
 expect(w.find('[data-manual-capacity=STORAGE]').isVisible()).toBe(false);await custom(w,'STORAGE');expect(w.get<HTMLInputElement>('[data-field=STORAGE-manual]').element.value).toBe('');expect(w.get<HTMLInputElement>('[data-field=STORAGE-quantity]').element.value).toBe('');expect(w.text()).not.toContain('765');w.unmount();
});
