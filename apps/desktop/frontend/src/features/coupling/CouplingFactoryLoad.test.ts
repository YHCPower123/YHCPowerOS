import {shallowMount,flushPromises} from '@vue/test-utils';
import {expect,it,vi} from 'vitest';
import CouplingWorkspace from './CouplingWorkspace.vue';
import {createCouplingWorkspacePorts,type CouplingWorkspacePreparation} from '../../application/couplingCatalog';
import {emptyBill} from '../../application/couplingProjection';
import {parseHourlyRows} from '../../application/couplingImports';
import {pvClassificationAxis} from '../../application/pvGenerationClassification';
import {couplingPeriods} from '../../application/couplingPeriods';
import type {FactoryLoadMaterial} from '../../application/factoryLoadMaterial';
import {parseProjectWorkspace,readOnlyProjectWorkspace} from '../../application/projectCouplingContract';
import cases from '../../../../../../contracts/project-workspace/v1/golden-cases.json';

const material=(hours:number):FactoryLoadMaterial=>({load:parseHourlyRows(pvClassificationAxis(couplingPeriods('2026-11').history).slice(0,hours).map((t,i)=>[t,i===7?'0':String(30+i%67)]),['load_kw'],'LOAD',couplingPeriods('2026-11').history),coveredMeterNumbers:['SYN-A','SYN-B','SYN-C'],sources:[{fileName:'synthetic.xlsx',sheet:'load',fileSha256:'a'.repeat(64),headerRow:1,startRow:2,endRow:hours+1}],measuredHours:hours,missingHours:8760-hours});
async function fixture(blankRegion=false,boundMeter?:string){
 const workspace=JSON.parse(JSON.stringify(cases.cases[0]!.value));
 workspace.input.common.businessMonth='2026-11';delete workspace.input.common.meteringPoint;
 if(boundMeter)workspace.input.common.meteringPoint={name:'计量点2',number:boundMeter};
 if(blankRegion){workspace.input.common.provinceObjectId=null;workspace.input.common.cityObjectId=null;workspace.input.common.countyObjectId=null;}
 workspace.input.common.gridExportLimitKw='0';workspace.input.models=['PV','STORAGE'];workspace.input.load=null;workspace.input.bill=emptyBill('2026-11');
 if(boundMeter){
  const {provinceObjectId,cityObjectId,countyObjectId}=workspace.input.common;
  workspace.input.bill.touPlan={schemaVersion:1,context:{countryCode:'CN',businessMonth:'2026-11',provinceObjectId,cityObjectId,countyObjectId},source:null,
   overrides:{'2026-10':Object.fromEntries(Array.from({length:24},(_,hour)=>[hour,'FLAT']))}};
  workspace.input.modelInputs.PV={tiltDeg:'20.76'};
 }
 const prepared:CouplingWorkspacePreparation={regions:[],modelInputs:workspace.input.modelInputs,economicProfiles:{},physicalFields:{},referenceFields:{},references:{},physicalReferenceKeys:{},tariffOptions:{voltageLevel:[],userCategory:[],userType:[],billingMode:[]},spotNodes:[],loadPolicy:null,climate:{},readyToRun:false};
 workspace.adopted={preparation:prepared,catalog:{countryCode:'CN',projectType:workspace.input.common.projectType,profile:null,profileStatus:'PUBLISHED',snapshots:{},defaults:{},unavailable:[]},sources:null};
 const ports=createCouplingWorkspacePorts({formal:null,defaults:{},readers:()=>({})});
 ports.prepareBasics=vi.fn(async()=>prepared);ports.prepare=vi.fn(async()=>prepared);
 const wrapper=shallowMount(CouplingWorkspace,{props:{countryCode:'CN',countries:[],contextKey:'factory',factoryScope:true,assistant:true,ports,project:{id:'factory',name:'Synthetic factory',workspace,restoreOnly:true}},global:{stubs:{Teleport:true,CouplingOptimization:{template:'<div/>',methods:{assistantProgress:()=>undefined}}}}});
 await flushPromises();vi.mocked(ports.prepareBasics).mockClear();vi.mocked(ports.prepare).mockClear();
 return {wrapper,ports};
}
it('saves partial factory evidence while calling no preparation or simulation, even after connection confirmation',async()=>{
 const {wrapper:w,ports}=await fixture();const m=material(7296);
 try{
  await w.vm.applyAssistantFactoryLoad(m,emptyBill('2026-11'));
  expect(ports.prepareBasics).not.toHaveBeenCalled();expect(ports.prepare).not.toHaveBeenCalled();
  expect(w.vm.assistantStatus().ready).toBe(false);expect(w.vm.assistantStatus().issues.join(' ')).toContain('1464');
  expect(await w.vm.confirmFactoryConnection(['SYN-A','SYN-B','SYN-C'])).toBe(true);
  expect(ports.prepareBasics).not.toHaveBeenCalled();
  const saved=w.vm.exportProject().workspace;
  expect(saved.input.load).toEqual(m.load);expect(saved.editor.factoryLoad?.missingHours).toBe(1464);
  expect(parseProjectWorkspace(saved).editor.factoryLoad).toEqual(saved.editor.factoryLoad);
 }finally{w.unmount();}
});
it('passes the identical complete imported curve to the original preparation only after explicit same-scope consent',async()=>{
 const {wrapper:w,ports}=await fixture();const m=material(8760);
 try{
  await w.vm.applyAssistantFactoryLoad(m,emptyBill('2026-11'));expect(ports.prepareBasics).not.toHaveBeenCalled();
  await w.vm.confirmFactoryConnection(['SYN-A']);expect(ports.prepareBasics).not.toHaveBeenCalled();
  await w.vm.confirmFactoryConnection(['SYN-C','SYN-A','SYN-B']);
  expect(ports.prepareBasics).toHaveBeenCalledOnce();
  const sent=vi.mocked(ports.prepareBasics!).mock.calls[0]![0];expect(sent.load).toEqual(m.load);
  expect(sent.load!.series.load_kw![7]).toBe('0');expect(sent.load!.origin).not.toBe('GENERATED');
  expect(w.vm.exportProject().workspace.editor.factoryLoad?.connectedMeterNumbers).toEqual(['SYN-C','SYN-A','SYN-B']);
 }finally{w.unmount();}
});

it('rejects a normal meter import replacing the full factory curve or its evidence',async()=>{
 const {wrapper:w}=await fixture();const m=material(8760);
 try{
  await w.vm.applyAssistantFactoryLoad(m,emptyBill('2026-11'));
  const before=w.vm.exportProject().workspace;
  const changed=structuredClone(m.load);changed.series.load_kw![0]='999';
  await w.setProps({assistant:false});
  w.findComponent({name:'LoadInputDialog'}).vm.$emit('confirm',changed,true);await flushPromises();
  const after=w.vm.exportProject().workspace;expect(after.input.load).toEqual(before.input.load);expect(after.editor.factoryLoad).toEqual(before.editor.factoryLoad);
 }finally{w.unmount();}
});

it('keeps a reopened unchanged factory input as the exact saved owner for result restoration',async()=>{
 const first=await fixture();await first.wrapper.vm.applyAssistantFactoryLoad(material(8760),emptyBill('2026-11'));
 const saved=readOnlyProjectWorkspace(first.wrapper.vm.exportProject().workspace);
 const props={...first.wrapper.props(),project:{...first.wrapper.props('project')!,workspace:saved,restoreOnly:true}};
 first.wrapper.unmount();
 const reopened=shallowMount(CouplingWorkspace,{props,global:{stubs:{Teleport:true,CouplingOptimization:{template:'<div/>',methods:{assistantProgress:()=>undefined}}}}});
 try{await flushPromises();expect(reopened.vm.exportProject().workspace).toBe(saved);}finally{reopened.unmount();}
});

it('retains the saved input owner for an ordinary project without factory metadata',async()=>{
 const first=await fixture();const saved=readOnlyProjectWorkspace(first.wrapper.vm.exportProject().workspace);
 const props={...first.wrapper.props(),factoryScope:false,project:{...first.wrapper.props('project')!,workspace:saved,restoreOnly:true}};
 first.wrapper.unmount();const reopened=shallowMount(CouplingWorkspace,{props,global:{stubs:{Teleport:true,CouplingOptimization:{template:'<div/>',methods:{assistantProgress:()=>undefined}}}}});
 try{await flushPromises();expect(reopened.vm.exportProject().workspace).toBe(saved);}finally{reopened.unmount();}
});

it('uses the existing region reader for a first bill when this blank project has no prepared regions',async()=>{
 const {wrapper:w,ports}=await fixture(true);await w.setProps({factoryScope:false});
 const regions=[{regionObjectId:'province',displayName:'广东省',level:'PROVINCE' as const,parentRegionObjectId:null},
  {regionObjectId:'city',displayName:'东莞市',level:'CITY' as const,parentRegionObjectId:'province'}];
 const read=vi.fn(async()=>regions);ports.readProjectRegions=read;
 const row={ordinal:1,year:'2026',meter:{key:'synthetic',number:'SYN-REGION',suffix:'GION',months:[{month:'2026-10',totalKwh:'100',bandKwh:[null,null,null,null,null],bandPrices:[null,null,null,null,null],sources:[]}]},settings:{name:'Synthetic region',businessMonth:'2026-11',locationText:'广东省东莞市',models:['PV','STORAGE'] as ('PV'|'STORAGE')[]}};
 try{expect(await w.vm.applyAssistantBillSettings(row,true)).toBe('');expect(read).toHaveBeenCalledWith('CN','2026-11');
  expect(w.vm.exportProject().workspace.input.common).toMatchObject({provinceObjectId:'province',cityObjectId:'city'});
 }finally{w.unmount();}
});

it('does not apply a delayed first-bill region after the project work was cancelled',async()=>{
 const {wrapper:w,ports}=await fixture(true);await w.setProps({factoryScope:false});
 let finish!:(rows:import('../../application/weatherResourceWorkflow').WeatherRegion[])=>void;
 ports.readProjectRegions=vi.fn(()=>new Promise<import('../../application/weatherResourceWorkflow').WeatherRegion[]>(resolve=>{finish=resolve;}));
 const before=w.vm.exportProject().workspace;
 const pending=w.vm.applyAssistantBillSettings({ordinal:1,year:'2026',meter:{key:'synthetic',number:'SYN-REGION',suffix:'GION',months:[]},settings:{businessMonth:'2026-11',locationText:'广东省东莞市',models:['PV']}},true);
 w.vm.cancelProjectWork();finish([{regionObjectId:'province',displayName:'广东省',level:'PROVINCE',parentRegionObjectId:null}]);
 try{expect(await pending).toContain('项目资料已变化');expect(w.vm.exportProject().workspace).toBe(before);}finally{w.unmount();}
});

it('keeps a first-bill input unchanged when the normal region reader fails',async()=>{
 const {wrapper:w,ports}=await fixture(true);await w.setProps({factoryScope:false});
 ports.readProjectRegions=vi.fn(async()=>{throw Error('offline');});
 const before=w.vm.exportProject().workspace;
 try{expect(await w.vm.applyAssistantBillSettings({ordinal:1,year:'2026',meter:{key:'synthetic',number:'SYN-REGION',suffix:'GION',months:[]},settings:{businessMonth:'2026-11',locationText:'广东省东莞市',models:['PV']}},true)).toContain('地区读取未完成');
  expect(w.vm.exportProject().workspace).toBe(before);
 }finally{w.unmount();}
});

it('preserves explicit horizontal installation through single-meter billing and factory adoption',async()=>{
 const single=await fixture();const factory=await fixture();
 const seed={models:['PV','STORAGE'] as ('PV'|'STORAGE')[],locationText:'广东省',modelInputs:{PV:{tiltDeg:'0',azimuthDeg:'0'}}};
 single.ports.readProjectRegions=async()=>[{regionObjectId:'province',displayName:'广东省',level:'PROVINCE',parentRegionObjectId:null}];
 try{
  await single.wrapper.setProps({factoryScope:false});
  expect(await single.wrapper.vm.applyAssistantBillSettings({ordinal:1,year:'2026',meter:{key:'single',number:'SYN-A',suffix:'YN-A',months:[]},settings:seed},true)).toBe('');
  const own=single.wrapper.vm.exportProject().workspace;
  expect(own.input.modelInputs.PV).toMatchObject({tiltDeg:'0',azimuthDeg:'0'});
  expect(own.editor.session.models.PV).toEqual(expect.arrayContaining(['tiltDeg','azimuthDeg']));
  await factory.wrapper.vm.applyAssistantFactoryLoad(material(8760),emptyBill('2026-11'),seed);
  await factory.wrapper.vm.confirmFactoryConnection(['SYN-A','SYN-B','SYN-C']);
  const sent=vi.mocked(factory.ports.prepareBasics!).mock.calls[0]![0];
  expect(sent.modelInputs.PV).toMatchObject({tiltDeg:'0',azimuthDeg:'0'});
  expect(factory.wrapper.vm.exportProject().workspace.input.modelInputs.PV).toMatchObject({tiltDeg:'0',azimuthDeg:'0'});
 }finally{single.wrapper.unmount();factory.wrapper.unmount();}
});

it('saves explicit PV settings on a new batch child without changing its identity or defaulting missing inputs',async()=>{
 const {wrapper:w}=await fixture(false,'SYN-B');
 const row={ordinal:2,year:'2026',meter:{key:'batch-child',number:'SYN-B',suffix:'YN-B',months:[{month:'2026-10',totalKwh:'100',bandKwh:[],bandPrices:[],sources:[]}]},
   settings:{name:'不能覆盖子计量点原设置',models:['PV','STORAGE'] as ('PV'|'STORAGE')[],modelInputs:{PV:{tiltDeg:'0'}}}};
 try{
  await w.setProps({factoryScope:false});
  const before=w.vm.exportProject();
  expect(before.workspace.input.modelInputs.PV?.tiltDeg).toBe('20.76');
  expect(await w.vm.applyAssistantBillSettings(row,false,true)).toBe('');
  const after=w.vm.exportProject();
  expect(after.name).toBe(before.name);
  expect(after.workspace.input.common.meteringPoint).toEqual(before.workspace.input.common.meteringPoint);
  expect(after.workspace.input.modelInputs.PV?.tiltDeg).toBe('0');
  expect(after.workspace.input.modelInputs.PV?.azimuthDeg).toBe(before.workspace.input.modelInputs.PV?.azimuthDeg);
  expect(after.workspace.editor.session.models.PV).toContain('tiltDeg');
 }finally{w.unmount();}
});

it('takes the settings of a conversation like the settings dialog, without a run',async()=>{
 const {wrapper:w,ports}=await fixture(true);await w.setProps({factoryScope:false});
 ports.readProjectRegions=vi.fn(async()=>[{regionObjectId:'province',displayName:'广东省',level:'PROVINCE' as const,parentRegionObjectId:null}]);
 try{
  expect(await w.vm.applyAssistantProjectSettings({name:'对话里的项目',businessMonth:'2026-11',locationText:'广东省',models:['PV'],annualKwh:'1200000',transformerKva:'1000'},'SYN-CHAT')).toBe('');
  const saved=w.vm.exportProject().workspace.input;
  expect(w.vm.exportProject().name).toBe('对话里的项目');
  expect(saved.models).toEqual(['PV']);
  expect(saved.common).toMatchObject({provinceObjectId:'province',energyInputMode:'ANNUAL_ENERGY',annualEnergyKwh:'1200000',transformerCapacityKva:'1000',meteringPoint:{number:'SYN-CHAT'}});
  expect(w.vm.assistantStatus().ready).toBe(false);
  await w.vm.prepareAssistantRun();
  expect(w.vm.exportProject().workspace.input.common).toEqual(saved.common);
 }finally{w.unmount();}
});

it('changes nothing for a conversation that names an unknown place',async()=>{
 const {wrapper:w,ports}=await fixture(true);await w.setProps({factoryScope:false});
 ports.readProjectRegions=vi.fn(async()=>[{regionObjectId:'province',displayName:'广东省',level:'PROVINCE' as const,parentRegionObjectId:null}]);
 const before=w.vm.exportProject().workspace;
 try{
  expect(await w.vm.applyAssistantProjectSettings({name:'不该写入',locationText:'不存在的地方',models:['PV']})).toContain('未能匹配项目地区');
  expect(w.vm.exportProject().workspace).toBe(before);
 }finally{w.unmount();}
});

it('reads afresh when a conversation goes on and data was missing, and uses what is here when that fails',async()=>{
 const {wrapper:w,ports}=await fixture();await w.setProps({factoryScope:false});
 const basics=vi.mocked(ports.prepareBasics!),whole=(await (ports.prepareBasics as unknown as ()=>Promise<CouplingWorkspacePreparation>)());
 const missing={...whole,inputIssues:[{model:'PV' as const,field:'capacityTier',reason:'SOURCE' as const}]};
 const refreshed=()=>[...basics.mock.calls,...vi.mocked(ports.prepare).mock.calls].map(call=>(call as unknown[]).includes(true));
 try{
  basics.mockResolvedValue(missing);vi.mocked(ports.prepare).mockResolvedValue(missing);await w.vm.prepareAssistantRun();await flushPromises();
  basics.mockClear();vi.mocked(ports.prepare).mockClear();await w.vm.prepareAssistantRun();await flushPromises();
  expect(refreshed()[0]).toBe(true);
  // No connection: the forced reading fails, the plain one does.
  basics.mockClear();vi.mocked(ports.prepare).mockClear();
  basics.mockRejectedValueOnce(Error('HTTP_503')).mockResolvedValue(whole);vi.mocked(ports.prepare).mockResolvedValue(whole);
  await w.vm.prepareAssistantRun();await flushPromises();
  expect(refreshed()[0]).toBe(true);expect(refreshed().at(-1)).toBe(false);expect(basics.mock.calls.length).toBeGreaterThan(1);
 }finally{w.unmount();}
});
