import {flushPromises, mount} from '@vue/test-utils';
import {expect, it, vi} from 'vitest';
import type {EnergyBillInput} from '../../application/couplingTypes';
import EnergyBillDialog from './EnergyBillDialog.vue';
import AiBillRecognition from './AiBillRecognition.vue';
import {billSimulationInput} from '../../application/couplingBill';

vi.mock('../../application/dataRecognitionPlugin',()=>({
  openRecognitionSession:async()=>({cancel:()=>{},receipt:async()=>undefined}),
}));

it('previews ZIP bill data with the active meter checked by default and lets the user opt out', async () => {
 const value:EnergyBillInput={
  tariffScope:{userCategory:'',userType:'',billingMode:'',voltageLevel:'',taxIncluded:'true'},
  spotNodeId:null,loadPolicy:null,
  months:Array.from({length:12},(_,i)=>({month:'2025-'+String(i+1).padStart(2,'0'),
   totalKwh:null,bandKwh:Array(5).fill(null),bandPrices:Array(5).fill(null),
   ...(i===1?{billing:{basicChargeMethod:'CAPACITY' as const}}:{})})),
 };
 const wrapper=mount(EnergyBillDialog,{props:{open:true,value,meteringPoint:{name:'计量点1',number:'12348023'},
  tariffOptions:{voltageLevel:[],userCategory:[],userType:[],billingMode:[]},spotNodes:[],
  zipDraft:{key:'test',number:'12348023',suffix:'8023',months:[{
   month:'2025-01',totalKwh:'100',bandKwh:['0','20','30','50',null],bandPrices:[null,'0.8','0.5','0.2',null],sources:[],
   maxDemandKw:'1480.00',basicChargeMethod:'DEMAND',
  }]}}});
 try {
  await flushPromises();
  expect(wrapper.text()).toContain('已预填尾号 8023');
  expect(wrapper.text()).not.toContain('测算计量点');
  expect(wrapper.get<HTMLSelectElement>('[data-basic-charge]').element.value).toBe('DEMAND');
  expect(wrapper.get<HTMLSelectElement>('[data-bill-method="0"]').element.value).toBe('DEMAND');
  expect(wrapper.get<HTMLInputElement>('[data-bill-safety="0"]').element.value).toBe('1,480.00');
  expect(wrapper.get<HTMLSelectElement>('[data-bill-method="1"]').element.value).toBe('CAPACITY');
  const meter=wrapper.get<HTMLInputElement>('[data-bill-meter-confirm]');
  expect(meter.element.checked).toBe(true);
  await meter.setValue(false);
  await wrapper.get('form').trigger('submit');
  expect(wrapper.emitted('confirm')).toBeUndefined();
  expect(value.months[0]?.totalKwh).toBeNull();
  await wrapper.setProps({open:false});
  await wrapper.setProps({open:true});
  await flushPromises();
  expect(wrapper.get<HTMLInputElement>('[data-bill-meter-confirm]').element.checked).toBe(true);
  await wrapper.get('form').trigger('submit');
  await flushPromises();
  expect(wrapper.emitted('confirm')?.[0]?.[1]).toMatchObject({basicChargeMethod:'DEMAND'});
  expect(wrapper.emitted('confirm')?.[0]?.[0]).toMatchObject({userEnergyEntered:true,
   months:expect.arrayContaining([expect.objectContaining({
    month:'2025-01',reportedTotalKwh:'100',bandKwh:['0','20','30','50',null],
    bandPrices:[null,'0.8','0.5','0.2',null],
    billing:{basicChargeMethod:'DEMAND',maximumDemandKw:'1480.00'},
   })])});
 } finally {wrapper.unmount();}
});

it('selects demand billing for a full confirmed year and preserves each month’s demand', async () => {
 const months = Array.from({length:12}, (_,i) => ({
  month:'2025-'+String(i+1).padStart(2,'0'),totalKwh:'100',bandKwh:[null,'20','30','50',null],
  bandPrices:Array(5).fill(null),maxDemandKw:String(1400+i),sources:[],
 }));
 const value:EnergyBillInput={
  tariffScope:{userCategory:'',userType:'',billingMode:'',voltageLevel:'',taxIncluded:'true'},
  spotNodeId:null,loadPolicy:null,
  months:months.map(({month})=>({month,totalKwh:null,bandKwh:Array(5).fill(null),bandPrices:Array(5).fill(null)})),
 };
 const wrapper=mount(EnergyBillDialog,{props:{open:true,value,
  tariffOptions:{voltageLevel:[],userCategory:[],userType:[],billingMode:[]},spotNodes:[],
  zipDraft:{key:'test',number:'12348023',suffix:'8023',months}}});
 try{
  await flushPromises();
  expect(wrapper.get<HTMLSelectElement>('[data-basic-charge]').element.value).toBe('DEMAND');
  await wrapper.get('form').trigger('submit');
  await flushPromises();
  const [adopted,settings]=wrapper.emitted('confirm')?.[0]??[];
  expect(settings).toMatchObject({basicChargeMethod:'DEMAND'});
  expect((adopted as EnergyBillInput).months.map(row=>row.billing?.maximumDemandKw))
   .toEqual(months.map(row=>row.maxDemandKw));
  expect(value.months.every(row=>row.billing==null)).toBe(true);
 }finally{wrapper.unmount();}
});

it('passes billed transformer kVA when the bill for the active meter is adopted', async () => {
 const row={month:'2026-09',totalKwh:'100',bandKwh:['0','20','30','50',null],bandPrices:Array(5).fill(null)};
 const value:EnergyBillInput={
  tariffScope:{userCategory:'',userType:'',billingMode:'',voltageLevel:'',taxIncluded:'true'},
  spotNodeId:null,loadPolicy:null,months:Array.from({length:12},(_,i)=>({
   month:'2026-'+String(i+1).padStart(2,'0'),totalKwh:null,bandKwh:Array(5).fill(null),bandPrices:Array(5).fill(null),
  })),
 };
 const wrapper=mount(EnergyBillDialog,{props:{open:true,value,meteringPoint:{name:'计量点1',number:'12346891'},
  tariffOptions:{voltageLevel:[],userCategory:[],userType:[],billingMode:[]},spotNodes:[],
  zipDraft:{key:'meter',number:'12346891',suffix:'6891',months:[{
   ...row,sources:[],basicChargeMethod:'CAPACITY',billingCapacityKva:'1250.00',maxDemandKw:'950.55',
  }]}}});
 try {
  await flushPromises();
  expect(wrapper.text()).toContain('计费容量 1,250.00 kVA');
  await wrapper.get('form').trigger('submit');
  await flushPromises();
  expect(wrapper.emitted('confirm')?.[0]?.[1]).toMatchObject({
   basicChargeMethod:'CAPACITY',billingCapacityKva:'1250',contractDemandKw:null,
  });
 } finally {wrapper.unmount();}
});

it('sends the first meter number together with the bill only when settings are adopted', async () => {
 const value:EnergyBillInput={
  tariffScope:{userCategory:'',userType:'',billingMode:'',voltageLevel:'',taxIncluded:'true'},spotNodeId:null,loadPolicy:null,
  months:Array.from({length:12},(_,i)=>({month:'2026-'+String(i+1).padStart(2,'0'),
   totalKwh:null,bandKwh:Array(5).fill(null),bandPrices:Array(5).fill(null)})),
 };
 const wrapper=mount(EnergyBillDialog,{props:{open:true,value,allowFirstMeter:true,
  tariffOptions:{voltageLevel:[],userCategory:[],userType:[],billingMode:[]},spotNodes:[]}});
 try{
  await flushPromises();
  await wrapper.get('[data-entry-ai]').trigger('click');
  wrapper.getComponent(AiBillRecognition).vm.$emit('apply',{key:'0020',number:'00020',suffix:'0020',months:[{
   month:'2026-10',totalKwh:'83500',bandKwh:[null,'30000','35000','18500',null],
   bandPrices:Array(5).fill(null),sources:[],
  }]});
  await flushPromises();
  expect(wrapper.text()).toContain('00020（采用后绑定）');
  expect(wrapper.emitted('confirm')).toBeUndefined();
  await wrapper.get('form').trigger('submit');
  await flushPromises();
  expect(wrapper.emitted('confirm')?.[0]?.[3]).toBe('00020');
  expect(wrapper.emitted('confirm')?.[0]?.[0]).toMatchObject({months:expect.arrayContaining([
   expect.objectContaining({month:'2026-10',reportedTotalKwh:'83500'}),
  ])});
 }finally{wrapper.unmount();}
});

it('displays simulated bands for a total-only bill and saves without treating them as entered energy',async()=>{
 const value:EnergyBillInput={
  tariffScope:{userCategory:'',userType:'',billingMode:'',voltageLevel:'',taxIncluded:'true'},spotNodeId:null,loadPolicy:null,
  months:Array.from({length:12},(_,i)=>({month:'2026-'+String(i+1).padStart(2,'0'),
   totalKwh:i===0?'100':null,bandKwh:Array(5).fill(null),bandPrices:Array(5).fill(null),
   ...(i===0?{reportedTotalKwh:'100'}:{})})),
 };
 Object.assign(value.months[1]!,{totalKwh:'180',bandKwh:['0','70','70','40','0'],
  origins:{totalKwh:'SIMULATED',bandKwh:Array(5).fill('SIMULATED'),bandPrices:Array(5).fill(null)}});
 const energyPreview=value.months.slice(0,2).map(row=>({...row,totalKwh:'110',bandKwh:['0','20','60','30','0'],
  origins:{totalKwh:'SIMULATED' as const,bandKwh:Array(5).fill('SIMULATED'),bandPrices:Array(5).fill(null)}}));
 const wrapper=mount(EnergyBillDialog,{props:{open:true,value,energyPreview,meteringPoint:{name:'二号配电房',number:'00017'},
  tariffOptions:{voltageLevel:[],userCategory:[],userType:[],billingMode:[]},spotNodes:[]}});
 try{
  await flushPromises();
  const total=wrapper.get<HTMLInputElement>('[data-bill-total="0"]');
  const peak=wrapper.get<HTMLInputElement>('[data-bill-band="0-1"]');
  expect(total.element.value).toBe('100.00');
  expect(total.attributes('data-value-origin')).toBe('USER');
  expect(peak.element.value).toBe('20.00');
  expect(peak.attributes('data-value-origin')).toBe('SIMULATED');
  expect(wrapper.get<HTMLInputElement>('[data-bill-total="1"]').element.value).toBe('110.00');
  expect(wrapper.get<HTMLInputElement>('[data-bill-band="1-1"]').element.value).toBe('20.00');
  await wrapper.get('form').trigger('submit');
  await flushPromises();
  expect(wrapper.emitted('confirm')?.[0]?.[0]).toEqual(value);
 }finally{wrapper.unmount();}
});

it('shows late regional bill data in an open dialog without replacing manually typed cells',async()=>{
 const value:EnergyBillInput={
  tariffScope:{userCategory:'',userType:'',billingMode:'',voltageLevel:'',taxIncluded:'true'},spotNodeId:null,loadPolicy:null,
  months:Array.from({length:12},(_,i)=>({month:'2026-'+String(i+1).padStart(2,'0'),totalKwh:null,bandKwh:Array(5).fill(null),bandPrices:Array(5).fill(null)})),
 };
 const wrapper=mount(EnergyBillDialog,{props:{open:true,value,sourcesLoading:true,tariffOptions:{voltageLevel:[],userCategory:[],userType:[],billingMode:[]},spotNodes:[]}});
 try{
  await flushPromises();
  const band=wrapper.get<HTMLInputElement>('[data-bill-band="8-1"]');
  await band.setValue('54080');
  await wrapper.get('form').trigger('submit');
  expect(wrapper.emitted('confirm')).toBeUndefined();
  const incoming=structuredClone(value);
  incoming.touPlan={schemaVersion:1,context:{countryCode:'CN',businessMonth:'2027-01',provinceObjectId:null,cityObjectId:null,countyObjectId:null},
   source:null,overrides:{'2026-09':Object.fromEntries(Array.from({length:24},(_,h)=>[String(h),h<8?'VALLEY':h<17?'FLAT':'PEAK']))}};
  Object.assign(incoming.months[7]!,{totalKwh:'120000',bandKwh:[null,'42000','50000','28000',null],origins:{totalKwh:'SIMULATED',bandKwh:[null,'SIMULATED','SIMULATED','SIMULATED',null],bandPrices:Array(5).fill(null)}});
  incoming.months[8]!.bandPrices=[null,'0.91','0.63','0.33',null];
  await wrapper.setProps({value:incoming,sourcesLoading:false});
  expect(band.element.value).toBe('54,080.00');
  expect(wrapper.get<HTMLInputElement>('[data-bill-total="7"]').element.value).toBe('120,000.00');
  await wrapper.get('[data-bill-band="8-2"]').setValue('89850');
  await wrapper.get('[data-bill-band="8-3"]').setValue('55400');
  await wrapper.get('form').trigger('submit');
  await flushPromises();
  const saved=wrapper.emitted('confirm')?.[0]?.[0] as EnergyBillInput;
  expect(saved.months[8]).toMatchObject({totalKwh:'199330',bandPrices:[null,'0.91','0.63','0.33',null]});
 }finally{wrapper.unmount();}
});

it('keeps energy keystrokes intact, then formats two decimals and accepts the bill',async()=>{
  const value:EnergyBillInput={
    tariffScope:{userCategory:'',userType:'',billingMode:'',voltageLevel:'',taxIncluded:'true'},
    spotNodeId:null,loadPolicy:null,
    months:Array.from({length:12},(_,i)=>({
      month:'2026-'+String(i+1).padStart(2,'0'),totalKwh:null,
      ...(i===0?{reportedTotalKwh:'50000'}:{}),
      bandKwh:[null,null,null,null,null],bandPrices:[null,null,null,null,null],
    })),
  };
  const wrapper=mount(EnergyBillDialog,{attachTo:document.body,props:{
    open:true,value,tariffOptions:{voltageLevel:[],userCategory:[],userType:[],billingMode:[]},spotNodes:[],
  }});
  try{
    await flushPromises();
    const band=wrapper.get<HTMLInputElement>('[data-bill-band="0-1"]');
    band.element.focus();
    for(const raw of ['5','54','540','5400','54000','54000.','54000.1','54000.1256']){
      band.element.value=raw;
      band.element.setSelectionRange(raw.length,raw.length);
      await band.trigger('input');
      expect(band.element.value).toBe(raw);
      expect(band.element.selectionStart).toBe(raw.length);
    }
    band.element.blur();
    await flushPromises();
    expect(band.element.value).toBe('54,000.13');
    band.element.focus();
    await flushPromises();
    expect(band.element.value).toBe('54000.13');
    const total=wrapper.get<HTMLInputElement>('[data-bill-total="0"]');
    total.element.focus();
    total.element.value='54,000.1256';
    await total.trigger('input');
    total.element.blur();
    await flushPromises();
    expect(total.element.value).toBe('54,000.13');
    expect(wrapper.find('[role=alert]').exists()).toBe(false);
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(wrapper.emitted('confirm')?.[0]?.[0]).toMatchObject({months:expect.arrayContaining([
      expect.objectContaining({month:'2026-01',reportedTotalKwh:'54000.1256',bandKwh:[null,'54000.13',null,null,null]}),
    ])});
  }finally{wrapper.unmount();}
});

it('keeps two decimals on energy focus and preserves untouched input precision',async()=>{
 const value:EnergyBillInput={
  tariffScope:{userCategory:'',userType:'',billingMode:'',voltageLevel:'',taxIncluded:'true'},
  spotNodeId:null,loadPolicy:null,
  months:Array.from({length:12},(_,i)=>({month:'2026-'+String(i+1).padStart(2,'0'),totalKwh:null,
   bandKwh:i===0?[null,'14387.317956405',null,null,null]:Array(5).fill(null),bandPrices:Array(5).fill(null)})),
 };
 const w=mount(EnergyBillDialog,{props:{open:true,value,
  tariffOptions:{voltageLevel:[],userCategory:[],userType:[],billingMode:[]},spotNodes:[]}});
 try{
  await flushPromises();
  const field=w.get<HTMLInputElement>('[data-bill-band="0-1"]');
  expect(field.element.value).toBe('14,387.32');
  await field.trigger('focus');
  expect(field.element.value).toBe('14387.32');
  await field.trigger('blur');
  await w.get('form').trigger('submit');
  await flushPromises();
  const saved=w.emitted('confirm')?.[0]?.[0] as EnergyBillInput;
  expect(saved.months[0]?.bandKwh[1]).toBe('14387.317956405');
 }finally{w.unmount();}
});

it.each([false,true])('checks the adopted September bands before saving (sharp active: %s)',async sharp=>{
 const value:EnergyBillInput={
  tariffScope:{userCategory:'',userType:'',billingMode:'',voltageLevel:'',taxIncluded:'true'},
  spotNodeId:null,loadPolicy:null,
  touPlan:{schemaVersion:1,context:{countryCode:'CN',businessMonth:'2027-01',provinceObjectId:null,cityObjectId:null,countyObjectId:null},
   source:null,overrides:{'2026-09':Object.fromEntries(Array.from({length:24},(_,h)=>[String(h),h<8?'VALLEY':h<17?'FLAT':h===18&&sharp?'SHARP':'PEAK']))}},
  months:Array.from({length:12},(_,i)=>({month:'2026-'+String(i+1).padStart(2,'0'),totalKwh:null,
   bandKwh:[null,null,null,null,null],bandPrices:[null,null,null,null,null]})),
 };
 Object.assign(value.months[8]!,{bandKwh:[sharp?'2000':null,'40000','60000','50000',null],
  origins:{totalKwh:null,bandKwh:[sharp?'SIMULATED':null,'SIMULATED','SIMULATED','SIMULATED',null],bandPrices:Array(5).fill(null)}});
 const wrapper=mount(EnergyBillDialog,{props:{open:true,value,meteringPoint:{name:'二号配电房',number:'00017'},
  tariffOptions:{voltageLevel:[],userCategory:[],userType:[],billingMode:[]},spotNodes:[]}});
 try{
  await flushPromises();
  expect(wrapper.get<HTMLInputElement>('[data-bill-meter-confirm]').element.checked).toBe(true);
  for(const [band,amount] of [[1,'54080'],[2,'89850'],[3,'55400']] as const)await wrapper.get(`[data-bill-band="8-${band}"]`).setValue(amount);
  if(sharp){
   expect(wrapper.get('[data-bill-band-hints]').text()).toContain('2026-09：请补录尖段电量');
   expect(wrapper.get('[data-bill-band="8-0"]').attributes('title')).toContain('模拟参考');
   expect(wrapper.get('[data-bill-total="8"]').attributes('title')).toContain('补齐后显示合计');
  }else expect(wrapper.find('[data-bill-band-hints]').exists()).toBe(false);
  await wrapper.get('form').trigger('submit');
  await flushPromises();
  if(sharp){
   expect(wrapper.get('[role=alert]').text()).toContain('2026-09：请补录尖段电量');
   expect(wrapper.emitted('confirm')).toBeUndefined();
   await wrapper.get('[data-bill-band="8-0"]').setValue('0');
   await wrapper.get('form').trigger('submit');
   await flushPromises();
  }
  const saved=wrapper.emitted('confirm')?.[0]?.[0] as EnergyBillInput;
  expect(saved.months[8]).toMatchObject({totalKwh:'199330',bandKwh:[sharp?'0':null,'54080','89850','55400',null]});
  expect(billSimulationInput(saved)).toMatchObject({
   billingMonth:'2026-09',energy:'199330',monthlyTargets:{'2026-09':'199330'},
   bandTargets:{'2026-09':{...(sharp?{SHARP:'0'}:{}),PEAK:'54080',FLAT:'89850',VALLEY:'55400'}},
  });
 }finally{wrapper.unmount();}
});
