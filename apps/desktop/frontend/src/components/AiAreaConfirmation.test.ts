import {mount,flushPromises} from '@vue/test-utils';
import {it,expect} from 'vitest';
import AiConversationWorkspace from './AiConversationWorkspace.vue';
import type {ConfirmationSnapshot} from '../application/aiConfirmationPresentation';
it('journals the actual area card before adoption and permits both journal and business failure retries',async()=>{
 let done:((ok:boolean)=>void)|undefined,apply:((ok:boolean)=>void)|undefined;let snapshot:ConfirmationSnapshot|undefined;
 const state={busy:false,ready:true,defaultValues:[],capacityGroups:[{model:'PV',selected:'TARGET',availableAreaM2:'1000',options:[{value:'AREA',label:'当前面积',available:true,fitsAvailableArea:true},{value:'TARGET',label:'80%消纳',available:true,fitsAvailableArea:false,requiredAreaM2:'3000'}]}]};
 const w=mount(AiConversationWorkspace,{props:{objective:'未发送草稿',draftAvailable:true,draftBusy:false,conversation:[],conversationBusy:false,sending:false,conversationMessage:'',aiAvailable:true,projectSuggestion:null,retryTurn:null,pvIntake:{models:['PV'],energy:{kwh:'150000',period:'MONTHLY'}},pvResolved:true,pvPhase:'CAPACITY',pvState:state as never,onRecordConfirmation:(s,ack)=>{snapshot=s;done=ack;},onPvArea:(_value,ack)=>{apply=ack;}}});
 try{
  await flushPromises();await w.get('[data-pv-intake-card] form').trigger('submit');
  await w.get('input[value="CUSTOM_AREA"]').setValue(true);await w.get('[data-field="areaM2"]').setValue('2000');await w.get('[data-pv-intake-card] form').trigger('submit');await flushPromises();
  expect(w.emitted('pvArea')).toBeUndefined();expect(JSON.stringify(snapshot)).toContain('面积需要核对');expect(JSON.stringify(snapshot)).toContain('3000');
  done!(false);await flushPromises();expect((w.get('[data-field="areaM2"]').element as HTMLInputElement).value).toBe('2000');
  await w.get('[data-pv-intake-card] form').trigger('submit');await flushPromises();done!(true);await flushPromises();const originalReceipt=JSON.stringify(snapshot);apply!(false);await flushPromises();
  expect(w.emitted('pvArea')).toHaveLength(1);expect(w.text()).toContain('面积需要核对');
  await w.get('[data-pv-intake-card] form').trigger('submit');await flushPromises();expect(JSON.stringify(snapshot)).toBe(originalReceipt);done!(true);await flushPromises();apply!(true);await flushPromises();
  expect(w.emitted('pvArea')).toHaveLength(2);expect(w.emitted('pvConfirm')).toEqual([[{PV:'AREA'},{}]]);expect(w.text()).not.toContain('面积需要核对');
 }finally{w.unmount();}
});
