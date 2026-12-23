import { flushPromises, mount } from '@vue/test-utils';
import { expect, it, vi } from 'vitest';
import type { CouplingWorkspacePorts } from '../../application/couplingCatalog';
import { CouplingSession } from '../../application/couplingSession';
import { emptyBill } from '../../application/couplingProjection';
import { couplingPeriods } from '../../application/couplingPeriods';
import { pvClassificationAxis } from '../../application/pvGenerationClassification';
import * as desktopBridge from '../../infrastructure/desktopBridge';
import ProjectMeterWorkspace from './ProjectMeterWorkspace.vue';
import ProjectWorkspace from './ProjectWorkspace.vue';

it('reserves the gallery while the desktop is reading project meter scopes', () => {
  const native = vi.spyOn(desktopBridge, 'isNativeDesktop').mockReturnValue(true);
  const command = vi.spyOn(desktopBridge, 'invokeDesktopCommand').mockReturnValue(new Promise(() => {}));
  const wrapper = mount(ProjectMeterWorkspace, {
    props: { projectId: 'pending-project', contextKey: 'local', countries: [], ports: {} as CouplingWorkspacePorts },
  });
  try {
    expect(wrapper.find('.project-rooftop-visual [data-gallery-placeholder]').exists()).toBe(true);
    expect(wrapper.findComponent(ProjectWorkspace).exists()).toBe(false);
  } finally {
    wrapper.unmount();
    command.mockRestore();
    native.mockRestore();
  }
});

it('forwards the bundled sample scope to the project workspace', () => {
  const projectId = '50c36a00-5b7e-4185-a619-afab7afe5a9d';
  const wrapper = mount(ProjectMeterWorkspace, {
    props: { projectId, contextKey: 'guest', countries: [], ports: {} as CouplingWorkspacePorts, bundledSample: true },
    global: { stubs: { ProjectWorkspace: true } },
  });
  try {
    expect(wrapper.getComponent(ProjectWorkspace).props('bundledSample')).toBe(true);
  } finally {
    wrapper.unmount();
  }
});

it('forwards the signed-in account epoch for project AI visuals', () => {
  const wrapper = mount(ProjectMeterWorkspace, {
    props: { projectId: '50c36a00-5b7e-4185-a619-afab7afe5a9d', contextKey: '7:true', countries: [], ports: {} as CouplingWorkspacePorts },
    attrs: { 'visual-account-epoch': 7 },
    global: { stubs: { ProjectWorkspace: true } },
  });
  try {
    expect(wrapper.getComponent(ProjectWorkspace).props('visualAccountEpoch')).toBe(7);
  } finally {
    wrapper.unmount();
  }
});

it('forwards the basic data export to the selected meter workspace', () => {
  const inputExport = vi.fn().mockResolvedValue(true);
  const wrapper = mount(ProjectMeterWorkspace, {
    props: { projectId: '50c36a00-5b7e-4185-a619-afab7afe5a9d', contextKey: 'local', countries: [], ports: {} as CouplingWorkspacePorts },
    attrs: { 'input-export': inputExport },
    global: { stubs: { ProjectWorkspace: true } },
  });
  try {
    expect(wrapper.getComponent(ProjectWorkspace).props('inputExport')).toBe(inputExport);
  } finally {
    wrapper.unmount();
  }
});

it('shows the full saved number and a disabled delete action for the project default meter', async () => {
  const native = vi.spyOn(desktopBridge, 'isNativeDesktop').mockReturnValue(true);
  const command = vi.spyOn(desktopBridge, 'invokeDesktopCommand').mockImplementation(async name => {
    if (name === 'list_project_meter_scopes') return [{ workspaceId: 'root', ordinal: 1, number: null }];
    if (name === 'read_project_meter_scope') return { common: { meteringPoint: { number: '990000000020' } } };
    if(name==='read_project_factory_scope')return null;throw Error(name);
  });
  const wrapper = mount(ProjectMeterWorkspace, {
    props: { projectId: 'root', contextKey: 'local', countries: [], ports: {} as CouplingWorkspacePorts },
    global: { stubs: { ProjectWorkspace: { inheritAttrs: false, template: '<div><slot name="meter-bar" /><slot name="meter-management" /></div>' }, Teleport: true } },
  });
  try {
    await flushPromises();
    const manager = wrapper.get<HTMLDialogElement>('.meter-manager');
    manager.element.showModal = () => { manager.element.open = true; };
    await wrapper.get('.bill-meter-management').trigger('click');
    await flushPromises();
    expect(command).toHaveBeenCalledWith('read_project_meter_scope', { projectId: 'root', workspaceId: 'root', page: 'SETTINGS' });
    expect(wrapper.get('.meter-manager').text()).toContain('990000000020');
    expect(manager.get<HTMLButtonElement>('button[aria-label="删除计量点1"]').element.disabled).toBe(true);
  } finally {
    wrapper.unmount();
    command.mockRestore();
    native.mockRestore();
  }
});

it('offers one aggregate and each individual meter in the same export dialog',async()=>{
  const native=vi.spyOn(desktopBridge,'isNativeDesktop').mockReturnValue(true);
  const points=[{workspaceId:'root',ordinal:1,number:'000001'},{workspaceId:'second',ordinal:2,number:'000002'}];
  const command=vi.spyOn(desktopBridge,'invokeDesktopCommand').mockImplementation(async name=>{
   if(name==='list_project_meter_scopes')return points;
   if(name==='list_project_meter_proposals')return [];
   if(name==='read_project_meter_scope')return {projectName:'合成验收',common:new CouplingSession('CN').common,models:[],revision:1,regionLabels:['广东省','东莞市']};
   if(name==='read_project_factory_scope')return null;throw Error(name);
  });
  const inputExport=vi.fn().mockResolvedValue({saved:true,weatherIncluded:false});
  const wrapper=mount(ProjectMeterWorkspace,{
   props:{projectId:'root',contextKey:'local',countries:[],ports:{} as CouplingWorkspacePorts,inputExport},
   global:{stubs:{ProjectMeterTotals:{inheritAttrs:false,template:'<div><slot name="input-export" /></div>'},Teleport:true}},
  });
  try{
   await flushPromises();
   await wrapper.get('[data-export-inputs]').trigger('click');
   const dialog=wrapper.get('dialog.workspace-preview[open]');
   expect(dialog.find('select').exists()).toBe(false);
   expect(dialog.findAll('.export-list li > span').map(item=>item.text())).toEqual([
    '计量点合计','计量点1（0001）','计量点2（0002）','风光资源数据',
   ]);
   await vi.waitFor(()=>expect(dialog.get('.export-list li:last-child small').text()).toContain('（广东省 / 东莞市）全年总辐射、散射辐射、风速、温度、湿度'));
   await dialog.get('.input-export-action').trigger('click');
   expect(inputExport).not.toHaveBeenCalled();
   await dialog.get('[data-confirm-input-export]').trigger('click');
   await flushPromises();
   expect(command.mock.calls.filter(([,args])=>args&&'page' in args&&args.page==='EXPORT')).toEqual([
    ['read_project_meter_scope',{projectId:'root',workspaceId:'root',page:'EXPORT'}],
    ['read_project_meter_scope',{projectId:'root',workspaceId:'second',page:'EXPORT'}],
   ]);
   expect(inputExport.mock.calls[0]?.[0].meters.map((meter:{identity:{meterNumber:string}})=>meter.identity.meterNumber))
    .toEqual(['000001、000002','000001','000002']);
  }finally{wrapper.unmount();command.mockRestore();native.mockRestore();}
});

it.each([false,true])('keeps the existing input-data export separate from the financial total (delay finance %s)',async delayed=>{
 let release!:()=>void;
 const financeReady=new Promise<void>(resolve=>{release=resolve;});
 const native=vi.spyOn(desktopBridge,'isNativeDesktop').mockReturnValue(true);
 const points=[{workspaceId:'root',ordinal:1,number:'000001'},{workspaceId:'second',ordinal:2,number:'000002'}];
 const common={...new CouplingSession('CN').common,businessMonth:'2026-12',basicChargeMethod:'DEMAND' as const};
 const timestamps=pvClassificationAxis(couplingPeriods(common.businessMonth).history);
 const november=timestamps.findIndex(time=>time.startsWith('2026-11'));
 const load={timestamps,series:{load_kw:timestamps.map(()=> '2' as string|null)},missingIndexes:{load_kw:[]},
  requiresConfirmation:false,droppedLeapRows:0,sourceRows:8760};
 const missing={...load,series:{load_kw:load.series.load_kw.map((v,i)=>i===november?null:v)},
  missingIndexes:{load_kw:[november]},requiresConfirmation:true};
 const complete=emptyBill(common.businessMonth);
 complete.months=complete.months.map(row=>({...row,totalKwh:'1000',bandKwh:['0','1000','0','0','0']}));
 const partial={...complete,months:complete.months.map(row=>
  row.month==='2026-11'?{...row,totalKwh:null,bandKwh:[null,null,null,null,null]}:
  row.month==='2026-05'?{...row,reportedTotalKwh:'1000',bandKwh:['0',null,'0','0','0']}:row)};
 const simulated={...complete,months:complete.months.map(row=>({...row,
  totalKwh:row.month==='2026-11'?'1440':'9999',
  bandKwh:['0','1440','0','0','0'],
  origins:{totalKwh:'SIMULATED' as const,bandKwh:[null,'SIMULATED' as const,null,null,null],bandPrices:[null,null,null,null,null]}}))};
 const billed={...simulated,months:simulated.months.map(row=>row.month==='2026-05'
  ?{...row,totalKwh:'1000',bandKwh:['0','1000','0','0','0']}:row)};
 const prepareBasics=vi.fn().mockImplementation(async input=>({load:{...load,origin:'GENERATED'},
  bill:input.load?simulated:billed,regions:[]}));
 const command=vi.spyOn(desktopBridge,'invokeDesktopCommand').mockImplementation(async(name,args)=>{
  if(name==='list_project_meter_scopes')return points;
  if(name==='list_project_meter_proposals')return [];
  if(name==='read_project_meter_scope'){
   if(delayed&&args&&'page' in args&&args.page==='FINANCE')await financeReady;
   const root=args!=null&&'workspaceId' in args&&args.workspaceId==='root';
   return {projectName:'合成五点回归',countryCode:'CN',common,models:['STORAGE'],revision:1,
    load:root?missing:load,hasInputLoad:true,bill:root?partial:complete,billEnergyEntered:true};
  }
  if(name==='read_project_factory_scope')return null;throw Error(name);
 });
 const inputExport=vi.fn().mockResolvedValue({saved:true,weatherIncluded:false});
 const wrapper=mount(ProjectMeterWorkspace,{
  props:{projectId:'root',contextKey:'local',countries:[],ports:{prepareBasics} as unknown as CouplingWorkspacePorts,inputExport},
  global:{stubs:{HourlySeriesViews:true,Teleport:true}},
 });
 try{
  await vi.waitFor(()=>expect(wrapper.text()).toContain('财务报表合计'));
  expect(wrapper.text()).not.toContain('2,440');
  expect(command.mock.calls.some(([name,args])=>name==='read_project_meter_scope'&&!!args&&'page' in args&&args.page==='ANALYSIS')).toBe(false);
  await wrapper.get('[data-export-inputs]').trigger('click');
  await wrapper.get('.input-export-action').trigger('click');
  await wrapper.get('[data-confirm-input-export]').trigger('click');
  await vi.waitFor(()=>expect(inputExport).toHaveBeenCalledTimes(1));
  const [rollup,meter]=inputExport.mock.calls[0]![0].meters;
  expect(rollup.bill).toContainEqual(expect.objectContaining({month:'2026-11',band:'合计',energyKwh:'2440',energyOrigin:'模拟'}));
  expect(rollup.bill).toContainEqual(expect.objectContaining({month:'2026-05',band:'峰',energyKwh:'2000',energyOrigin:'模拟'}));
  expect(meter.load[november]).toMatchObject({kw:'2',origin:'补齐'});
  expect(meter.load[november+1]).toMatchObject({kw:'2',origin:'导入（来源待核对）'});
  release();
  await vi.waitFor(()=>expect(command.mock.calls.filter(([name,args])=>name==='read_project_meter_scope'&&args&&'page' in args&&args.page==='BASICS')).toHaveLength(2));
  await flushPromises();
  expect(prepareBasics).toHaveBeenCalledTimes(2);
 }finally{release();wrapper.unmount();command.mockRestore();native.mockRestore();}
});

it.each([['基础信息','BASICS'],['模拟假设','ASSUMPTIONS']] as const)('opens a detail row on the matching %s page, without creating or running a project',async(label,page)=>{
 const native=vi.spyOn(desktopBridge,'isNativeDesktop').mockReturnValue(true);
 const points=[{workspaceId:'root',ordinal:1,number:'4401'},{workspaceId:'second',ordinal:2,number:'4402'}];
 const invoke=vi.spyOn(desktopBridge,'invokeDesktopCommand').mockImplementation(async(command,args:any)=>{
  if(command==='list_project_meter_scopes')return points;
  if(command==='list_project_meter_proposals')return [];
  if(command==='read_project_meter_scope'){
   const index=args.workspaceId==='second'?1:0;
   return {projectName:'合成企业',countryCode:'CN',revision:3,common:{...new CouplingSession('CN').common,
    annualEnergyKwh:index?'200000':'100000',transformerCapacityKva:index?'500':'315'},models:['PV'],modelInputs:{PV:{capacityKw:index?'75':'50'}}};
  }
  throw Error(command);
 });
 const w=mount(ProjectMeterWorkspace,{props:{projectId:'root',contextKey:'test',countries:[],ports:{} as CouplingWorkspacePorts},
  global:{stubs:{ProjectWorkspace:true,Teleport:true}}});
 try{
  await flushPromises();
  const tab=w.findAll('[role=tab]').find(t=>t.text()===label)!;await tab.trigger('click');await flushPromises();
  if(page==='BASICS'){
   await vi.waitFor(()=>expect(w.get('[data-meter-total-energy]').text()).toContain('300,000'));
   expect(w.get('[data-meter-total-transformer]').text()).toContain('815');
  }else await vi.waitFor(()=>expect(w.get('[role=tabpanel]').text()).toContain('光伏装机合计125.00 kW'));
  const meter=w.findAll('.meter-detail-link').find(link=>link.text().includes('4402'))!;await meter.trigger('click');await flushPromises();
  expect(w.getComponent(ProjectWorkspace).props()).toMatchObject({projectId:'second',meterPage:page});
  expect(invoke.mock.calls.every(([command])=>['list_project_meter_scopes','list_project_meter_proposals','read_project_meter_scope'].includes(command))).toBe(true);
 }finally{w.unmount();invoke.mockRestore();native.mockRestore();}
});

it('R13 locates the explicitly bound second meter input without a change or calculation',async()=>{
 const native=vi.spyOn(desktopBridge,'isNativeDesktop').mockReturnValue(true);
 const points=[{workspaceId:'root',ordinal:1,number:'4401'},{workspaceId:'second',ordinal:2,number:'4402'}];
 const invoke=vi.spyOn(desktopBridge,'invokeDesktopCommand').mockImplementation(async name=>{
  if(name==='list_project_meter_scopes')return points;
  if(name==='list_project_meter_proposals')return [];
  if(name==='read_project_meter_scope')return {common:new CouplingSession('CN').common,models:['PV'],revision:3};
  throw Error(name);
 });
 const focus=vi.fn().mockReturnValue(true);
 const child={props:['projectId','meterPage'],methods:{canLeave:async()=>true,openChangedParameter:focus},template:'<section data-real-meter-router />'};
 const entry={projectId:'root',workspaceId:'second',projectVersionId:'frozen-second',proposalId:'saved-second',archiveSha256:'a'.repeat(64),draftRevision:3,parameterKey:'physical.PV.availableAreaM2' as const};
 const w=mount(ProjectMeterWorkspace,{props:{projectId:'root',contextKey:'test',countries:[],ports:{} as CouplingWorkspacePorts,parameterEntry:entry},global:{stubs:{ProjectWorkspace:child,Teleport:true}}});
 try{
  await flushPromises();await flushPromises();
  expect(w.getComponent(ProjectWorkspace).props()).toMatchObject({projectId:'second',meterPage:'ASSUMPTIONS'});
  expect(focus).toHaveBeenCalledWith('physical.PV.availableAreaM2');expect(w.emitted('parameterOpened')).toHaveLength(1);
  expect(invoke.mock.calls.every(([name])=>['list_project_meter_scopes','list_project_meter_proposals','read_project_meter_scope'].includes(name))).toBe(true);
 }finally{w.unmount();invoke.mockRestore();native.mockRestore();}
});

it('never prepares a simulated load for hidden assistant totals while reading recorded bills',async()=>{
 const native=vi.spyOn(desktopBridge,'isNativeDesktop').mockReturnValue(true);
 const points=['root','second'].map((workspaceId,i)=>({workspaceId,ordinal:i+1,number:'M'+i}));
 const common={...new CouplingSession('CN').common,businessMonth:'2026-11'};
 const bill=emptyBill(common.businessMonth);
 bill.months[0]!.reportedTotalKwh='100';
 bill.userEnergyEntered=true;
 const prepareBasics=vi.fn().mockResolvedValue({bill,regions:[]});
 const invoke=vi.spyOn(desktopBridge,'invokeDesktopCommand').mockImplementation(async name=>{
  if(name==='list_project_meter_scopes')return points;
  if(name==='list_project_meter_proposals')return [];
  if(name==='read_project_meter_scope')return {projectName:'合成',countryCode:'CN',common,models:['PV','STORAGE'],revision:1,bill,load:null};
  throw Error(name);
 });
 const w=mount(ProjectMeterWorkspace,{props:{projectId:'root',assistant:true,contextKey:'local',countries:[],ports:{prepareBasics} as unknown as CouplingWorkspacePorts}});
 try{
  await vi.waitFor(()=>expect(invoke.mock.calls.filter(([name,args])=>name==='read_project_meter_scope'&&args&&'page' in args&&args.page==='BASICS')).toHaveLength(2));
  await flushPromises();expect(prepareBasics).not.toHaveBeenCalled();
 }finally{w.unmount();invoke.mockRestore();native.mockRestore();}
});
