import { mount } from '@vue/test-utils';
import { expect, it, vi } from 'vitest';
import BillZipReview from './BillZipReview.vue';
import type { BillZipReviewData } from '../application/billZipIntake';
import { transformerCapacityForAnnualEnergy } from '../application/couplingProjection';

const multiBill = (): BillZipReviewData => ({ pdfFiles: 2, duplicates: 0, unreadablePdfs: 0,
  usage: { modelRequests: 0, inputTokens: 0, outputTokens: 0, providerCostCny: '0', wallSeconds: 0, parserCpuSeconds: 0 },
  meters: ['110001', '220001'].map((number, index) => ({ key: number, number, suffix: '0001',
    customerName: '合成验收企业', locationText: '广东省东莞市', months: [{ month: '2026-10', totalKwh: String(index + 10),
      bandKwh: [], bandPrices: [], sources: [{ pdfSha256: 'bill-'+index, page: 1, start: '2026-10-01', end: '2026-10-31' }] }],
  })),
});

it('exports the reviewed originals without confirming project creation or requiring model selection',async()=>{
 const data=multiBill();const wrapper=mount(BillZipReview,{props:{data,project:false,busy:false,objective:''}});
 try{
  await wrapper.get('input[type="month"]').setValue('2026-11');
  await wrapper.get('[data-material-export]').trigger('click');
  expect(wrapper.emitted('exportBase')?.[0]?.[0]).toMatchObject({meters:expect.arrayContaining([expect.objectContaining({meter:expect.objectContaining({number:'110001'})}),expect.objectContaining({meter:expect.objectContaining({number:'220001'})})]),settings:{businessMonth:'2026-11'}});
  expect(wrapper.emitted('confirm')).toBeUndefined();expect(wrapper.emitted('confirmBatch')).toBeUndefined();
 }finally{wrapper.unmount();}
});

it('shows separate bills, not an unverified parent plus submeter total',()=>{
 const data=multiBill();
 data.meters.forEach((m,i)=>{m.months[0]!.totalKwh=i?'40':'100';});
 const wrapper=mount(BillZipReview,{props:{data,project:false,busy:false,objective:''}});
 try{
  expect(wrapper.text()).toContain('未核实各表是否重叠');
  expect(wrapper.text()).not.toContain('140.00');
  expect(wrapper.get('[data-project-meter-bar]').text()).toContain('计量点合计');
 }finally{wrapper.unmount();}
});

it('defaults the bill intake to the month before creation without changing it when switching meters', async () => {
  vi.useFakeTimers(); vi.setSystemTime(new Date(2026, 11, 2, 12));
  const wrapper = mount(BillZipReview, { props: { data: multiBill(), project: false, busy: false, objective: '' } });
  try {
    expect(wrapper.get<HTMLInputElement>('input[type="month"]').element.value).toBe('2026-11');
    await wrapper.get('input[type="month"]').setValue('2026-12');
    await wrapper.findAll('[data-project-meter-bar] button').at(-1)!.trigger('click');
    expect(wrapper.get<HTMLInputElement>('input[type="month"]').element.value).toBe('2026-12');
  } finally { wrapper.unmount(); vi.useRealTimers(); }
});

it('confirms all distinct full meter numbers once through the existing meter bar', async () => {
  vi.useFakeTimers(); vi.setSystemTime(new Date(2026, 11, 2, 12));
  const wrapper = mount(BillZipReview, { props: { data: multiBill(), project: false, busy: false, objective: '' } });
  try {
    expect(wrapper.get('[data-project-meter-bar]').text()).toContain('2个计量点');
    expect(wrapper.get('[data-project-meter-bar]').text()).toContain('计量点合计');
    await wrapper.get('.zip-review-primary').trigger('click');
    expect(wrapper.emitted('confirmBatch')?.[0]?.[0]).toMatchObject({
      meters: expect.arrayContaining([
        expect.objectContaining({ meter: expect.objectContaining({ number: '110001' }) }),
        expect.objectContaining({ meter: expect.objectContaining({ number: '220001' }) }),
      ]), settings: { businessMonth: '2026-11' },
    });
    expect(wrapper.emitted('confirm')).toBeUndefined();
  } finally { wrapper.unmount(); vi.useRealTimers(); }
});

it('keeps the initially confirmed years and months locked during a partial retry',async()=>{
  const data=multiBill();
  for(const meter of data.meters)meter.months.push({...meter.months[0]!,month:'2025-12',sources:[{pdfSha256:'older',page:1,start:'2025-12-01',end:'2025-12-31'}]});
  const fixed=data.meters.map((meter,index)=>({meter:{...meter,months:meter.months.filter(row=>row.month==='2025-12')},ordinal:index+1,year:'2025'}));
  const wrapper=mount(BillZipReview,{props:{data,project:true,busy:false,objective:'',confirmedMeters:fixed,
    confirmedSettings:{businessMonth:'2026-11',models:['PV'],name:'原确认项目'},adoptedKeys:[data.meters[0]!.key]}});
  try{
    const years=wrapper.get('[aria-label="账单年份"]').findAll('button');
    expect(years.every(button=>button.attributes('disabled')!==undefined)).toBe(true);
    await years.find(button=>button.text()==='2026 年')!.trigger('click');
    await wrapper.get('.zip-review-primary').trigger('click');
    await wrapper.get('.zip-review-primary').trigger('click');
    const emitted=wrapper.emitted('confirmBatch')!;
    expect(emitted).toHaveLength(1);
    expect(emitted[0]![0]).toMatchObject({meters:fixed,settings:{businessMonth:'2026-11'}});
  }finally{wrapper.unmount();}
});

it('keeps an existing PV-storage project model selection when the bill message mentions only PV',()=>{
  const wrapper=mount(BillZipReview,{props:{data:multiBill(),project:true,busy:false,objective:'补录当前光伏项目的电费单',existingModels:['PV','STORAGE']}});
  try{
    const buttons=wrapper.get('[aria-label="测算模型"]').findAll('button');
    expect(buttons.find(button=>button.text()==='光伏')!.attributes('aria-pressed')).toBe('true');
    expect(buttons.find(button=>button.text()==='储能')!.attributes('aria-pressed')).toBe('true');
  }finally{wrapper.unmount();}
});

it('shows factory hourly energy separately from the bill adopted to the selected meter', async () => {
  const source = { pdfSha256: 'bill', page: 1, start: '2026-10-01', end: '2026-10-31' };
  const meters = ['1111', '2222', '3333'].map((number, index) => ({
    key: number, number, suffix: number, months: [{
      month: '2026-10', totalKwh: String(100 + index), bandKwh: [], bandPrices: [], sources: [source],
    }],
  }));
  const data: BillZipReviewData = { pdfFiles: 3, duplicates: 0, unreadablePdfs: 0, meters,
    usage: { modelRequests: 0, inputTokens: 0, outputTokens: 0, providerCostCny: '0', wallSeconds: 0, parserCpuSeconds: 0 },
    attachmentMembers: { workbooks: 10, images: 1, other: 0, workbookArchives: [0] },
    hourlyLoad: { scope: 'FACTORY_AGGREGATE', workbookCount: 10, sourceRows: 7296, totalKwh: '5909145',
      meterCount: 3, firstMonth: '2026-01', lastMonth: '2026-10', matchedMonths: 10, monthCount: 10 },
  };
  const wrapper = mount(BillZipReview, { props: { data, project: true, busy: false, objective: '' } });
  const review = wrapper.get('[aria-label="逐时负荷核对"]').text();
  expect(review).toContain('全厂实测负荷');
  expect(review).toContain('5,909,145');
  expect(review).toContain('10 个月逐月与 3 个计量点账单合计一致');
  expect(review).toContain('只用于核对总电量');
  await wrapper.findAll('[aria-label="计量点"] button').find(button => button.text().includes('3333'))!.trigger('click');
  await wrapper.get('.zip-review-primary').trigger('click');
  const confirmation = wrapper.emitted('confirmBatch')?.[0]?.[0];
  expect(confirmation).toMatchObject({ meters:expect.arrayContaining([expect.objectContaining({meter:expect.objectContaining({number:'3333',months:expect.arrayContaining([expect.objectContaining({totalKwh:'102'})])})})]) });
  expect(confirmation).not.toHaveProperty('hourlyLoad');
});

it('creates a project from a partial bill without putting demand into the capacity field', async () => {
  const source = { pdfSha256: 'bill', page: 1, start: '2026-09-01', end: '2026-09-30' };
  const data: BillZipReviewData = { pdfFiles: 1, duplicates: 0, unreadablePdfs: 0,
    usage: { modelRequests: 0, inputTokens: 0, outputTokens: 0, providerCostCny: '0', wallSeconds: 0, parserCpuSeconds: 0 },
    meters: [{ key: 'meter', number: '12348023', suffix: '8023', locationText: '广东省东莞市', months: [{
      month: '2026-09', totalKwh: '373619', bandKwh: [], bandPrices: [], maxDemandKw: '960.80', sources: [source], demandSources: [source],
    }] }] };
  const wrapper = mount(BillZipReview, { props: { data, project: false, busy: false, objective: '' } });
  await wrapper.get('input[type="month"]').setValue('2026-10');
  expect(wrapper.text()).toContain('模拟全年用电量后自动估算容量');
  expect(wrapper.text()).not.toContain('1,921.60');
  await wrapper.get('.zip-review-primary').trigger('click');
  expect(wrapper.emitted('confirm')?.[0]?.[0]).toMatchObject({ settings: { businessMonth: '2026-10' } });
  expect((wrapper.emitted('confirm')?.[0]?.[0] as { settings: object }).settings).not.toHaveProperty('transformerKva');
  await wrapper.get('input[inputmode="decimal"]').setValue('1600');
  await wrapper.get('.zip-review-primary').trigger('click');
  expect(wrapper.emitted('confirm')?.[1]?.[0]).toMatchObject({ settings: { transformerKva: '1600' } });
});

it('uses the existing standard tiers and rounds values above 3000 kVA to 1000 kVA increments', () => {
  expect(['1000000', '4075800', '10000000'].map(transformerCapacityForAnnualEnergy)).toEqual(['500', '2000', '4000']);
});

it.each([['合成验收企业','合成验收企业',false],['','广东省东莞市 · 年用电120度',true]] as const)('uses a complete single-meter proposal without an additional confirmation (%s)',async(customerName,expected,temporaryName)=>{
 const data=multiBill();data.meters=data.meters.slice(0,1);
 data.meters[0]!.customerName=customerName;
 data.meters[0]!.months=Array.from({length:12},(_,i)=>({...data.meters[0]!.months[0]!,month:'2025-'+String(i+1).padStart(2,'0')}));
 const w=mount(BillZipReview,{props:{data,project:false,busy:false,objective:'出光储方案，业务起点2026-01',automatic:true}});
 try{
  await w.vm.$nextTick();
  expect(w.emitted('autoSingle')).toHaveLength(1);
  expect(w.emitted('autoSingle')?.[0]?.[0]).toMatchObject({settings:{name:expected,temporaryName}});
  expect(w.emitted('confirm')).toBeUndefined();
  expect(w.find('.zip-review-primary').exists()).toBe(false);
  await w.setProps({busy:true});await w.setProps({busy:false});
  expect(w.emitted('autoSingle')).toHaveLength(1);
 }finally{w.unmount();}
});

it('keeps an explicit data-only request out of project creation',async()=>{
 const w=mount(BillZipReview,{props:{data:multiBill(),project:false,busy:false,objective:'只导出基础数据 Excel，业务起点2026-11',automatic:true}});
 try{
  await w.vm.$nextTick();
  expect(w.emitted('exportBase')).toHaveLength(1);
  expect(w.emitted('autoSingle')).toBeUndefined();
  expect(w.emitted('autoBatch')).toBeUndefined();
  expect(w.find('.zip-review-primary').exists()).toBe(false);
 }finally{w.unmount();}
});

it('names a multi-meter project from the common account or the supplied location and electricity usage', async()=>{
 for(const [customers,objective,expected,temporaryName] of [
   [['合成验收企业','合成验收企业'],'','合成验收企业',false],
   [['企业一','企业二'],'每月15万度','广东省东莞市 · 月用电15万度',true],
   [['企业一','企业二'],'项目名：二期','二期',false],
 ] as const){
  const data=multiBill();
  data.meters=data.meters.map((meter,i)=>({...meter,customerName:customers[i]!}));
  const wrapper=mount(BillZipReview,{props:{data,project:false,busy:false,objective}});
  try{
   await wrapper.get('input[type="month"]').setValue('2026-11');
   await wrapper.get('.zip-review-primary').trigger('click');
   expect(wrapper.emitted('confirmBatch')?.[0]?.[0]).toMatchObject({settings:{name:expected,temporaryName}});
  }finally{wrapper.unmount();}
 }
});

it.each(['做光储项目','用这些账单看看光伏加电池值不值'])('auto-adopts complete scope but partial historical bills after LLM classification: %s',async objective=>{
 vi.useFakeTimers();vi.setSystemTime(new Date(2026,11,7,12));
 const w=mount(BillZipReview,{props:{data:multiBill(),project:false,busy:false,automatic:true,objective,archiveIntent:'PRELIMINARY'}});
 try{
  await w.vm.$nextTick();
  expect(w.emitted('autoBatch')).toHaveLength(1);
  expect(w.emitted('autoBatch')?.[0]?.[0]).toMatchObject({settings:{models:['PV','STORAGE']}});
  expect(w.emitted('confirmBatch')).toBeUndefined();
 }finally{w.unmount();vi.useRealTimers();}
});

it('does not auto-adopt a hypothetical request even if an execution enum reaches the review', async () => {
 vi.useFakeTimers();vi.setSystemTime(new Date(2026,11,7,12));
 const w=mount(BillZipReview,{props:{data:multiBill(),project:false,busy:false,automatic:true,
  objective:'假如做光储项目会怎样？',archiveIntent:'PRELIMINARY'}});
 try{
  await w.vm.$nextTick();
  expect(w.emitted('autoBatch')).toBeUndefined();
 }finally{w.unmount();vi.useRealTimers();}
});

it('labels the next step as a preliminary assessment rather than just saving bills',async()=>{
  vi.useFakeTimers();vi.setSystemTime(new Date(2026,11,7,12));
  const wrapper=mount(BillZipReview,{props:{data:multiBill(),project:false,busy:false,
    objective:'做光储项目',archiveIntent:'PRELIMINARY'}});
  try {
    expect(wrapper.get('.zip-review-primary').text()).toBe('确认账单并继续光储初测');
    await wrapper.get('.zip-review-primary').trigger('click');
    expect(wrapper.emitted('confirmBatch')).toHaveLength(1);
  }finally{wrapper.unmount();vi.useRealTimers();}
});

it.each([true,false])('keeps all twelve original months for the same independent archive, proposal=%s',async plan=>{
 vi.useFakeTimers();vi.setSystemTime(new Date(2026,11,7,12));
 const data=multiBill();
 for(const m of data.meters)m.months=Array.from({length:12},(_,i)=>({...m.months[0]!,month:new Date(Date.UTC(2025,10+i,1)).toISOString().slice(0,7)}));
 const w=mount(BillZipReview,{props:{data,project:false,busy:false,automatic:true,
  objective:plan?'这份是另一家厂的，单独做个光储项目，不改当前项目':'只整理导出，不建项目、不测算',
  ...(plan?{archiveIntent:'PRELIMINARY' as const}:{})}});
 try{
  await w.vm.$nextTick();
  const rows=w.emitted(plan?'autoBatch':'exportBase');
  expect(rows).toHaveLength(1);
  expect((rows![0]![0] as {meters:{meter:{months:unknown[]}}[]}).meters.map(r=>r.meter.months.length)).toEqual([12,12]);
  expect(w.emitted(plan?'exportBase':'autoBatch')).toBeUndefined();
 }finally{w.unmount();vi.useRealTimers();}
});

it('keeps the verified measured subset visible during the project handover without auto-adopting again',async()=>{
 const reader=await import('../application/singleMeterArchiveLoad');
 const verified=vi.spyOn(reader,'perMeterArchiveLoads').mockReturnValue({meters:[{number:'110001'}]} as never);
 const w=mount(BillZipReview,{props:{data:multiBill(),project:false,busy:true,automatic:true,objective:'只按独立实测做光储方案',archiveIntent:'MEASURED_ONLY'}});
 try{
  expect(w.text()).toContain('仅测算已核实独立实测');
  await w.setProps({project:true});
  expect(w.text()).toContain('仅测算已核实独立实测');
  expect(w.emitted('autoBatch')).toBeUndefined();
 }finally{w.unmount();verified.mockRestore();}
});
