import {flushPromises,shallowMount} from '@vue/test-utils';
import {describe,expect,it,vi} from 'vitest';
import CouplingWorkspace from './CouplingWorkspace.vue';
import {emptyBill} from '../../application/couplingProjection';
import type {CouplingWorkspacePreparation,CouplingWorkspacePorts} from '../../application/couplingCatalog';
it('offers the existing annual editor and applies one bounded profile edit without changing other parameters',async()=>{
 const {default:cases}=await import('../../../../../../contracts/project-workspace/v1/golden-cases.json');
 const {createCouplingWorkspacePorts}=await import('../../application/couplingCatalog');
 const workspace=JSON.parse(JSON.stringify(cases.cases[0]!.value));workspace.input.models=['PV'];workspace.input.evaluation={operatingYears:10,discountRate:'0.04'};
 workspace.input.economicProfiles={PV:{income:{settlementMode:'FIXED_PRICE',fixedPriceCnyPerKwh:'0.5'},financing:{loanRatio:'0.3'}}};
 const preparation:CouplingWorkspacePreparation={regions:[],modelInputs:{PV:{}},economicProfiles:workspace.input.economicProfiles,physicalFields:{PV:[]},referenceFields:{},references:{},physicalReferenceKeys:{},tariffOptions:{voltageLevel:[],userCategory:[],userType:[],billingMode:[]},spotNodes:[],loadPolicy:null,climate:{},readyToRun:true};
 workspace.adopted={preparation,catalog:{countryCode:'CN',projectType:workspace.input.common.projectType,profile:null,profileStatus:'PUBLISHED',snapshots:{},defaults:{},unavailable:[]},sources:null};
 const ports=createCouplingWorkspacePorts({formal:null,defaults:{},readers:()=>({})});
 const w=shallowMount(CouplingWorkspace,{props:{countryCode:'CN',countries:[],contextKey:'annual-original-editor',ports,assistant:true,project:{id:'annual-synthetic',name:'合成年条款',workspace,restoreOnly:true}}});
 try{
  await flushPromises();const before=w.vm.exportProject();
  const question=w.vm.assistantParameterEdit('修改光伏逐年调整');expect(question).toMatchObject({question:{annual:{model:'PV',years:10}}});
  const key=(question as any).question.key;
  const review=w.vm.prepareAssistantParameterValue(key,JSON.stringify({key:'fixedPriceCnyPerKwh',fromYear:3,toYear:4,input:'0.8'}));
  expect(review).toMatchObject({change:{affectedYears:[{year:3},{year:4}]}});
  expect(await w.vm.applyAssistantParameterEdit('',(review as any).change)).toBe(true);
  const after=w.vm.exportProject();expect(after.workspace.input.economicProfiles.PV?.financing).toEqual(before.workspace.input.economicProfiles.PV?.financing);
  expect(after.workspace.input.evaluation).toEqual(before.workspace.input.evaluation);expect(after.workspace.input.modelInputs).toEqual(before.workspace.input.modelInputs);
 }finally{w.unmount();}
});

it('cannot adopt old area capacity after a failed reread, and retries the same area through the original preparation path',async()=>{
 const {default:cases}=await import('../../../../../../contracts/project-workspace/v1/golden-cases.json');
 const {createCouplingWorkspacePorts}=await import('../../application/couplingCatalog');
 const workspace=JSON.parse(JSON.stringify(cases.cases[0]!.value));
 Object.assign(workspace.input.common,{provinceObjectId:'20000000-0000-4000-8000-000000000001',cityObjectId:'20000000-0000-4000-8000-000000000002',annualEnergyKwh:'876000',transformerCapacityKva:'315',transformerSafetyRatio:'0.9',gridImportLimitKw:'283.5',gridExportLimitKw:'0'});
 workspace.input.models=['PV'];workspace.input.evaluation={operatingYears:25,discountRate:'0.04'};
 workspace.input.modelInputs={PV:{availableAreaM2:'1000',capacityTier:'AREA',capacityKw:'100'}};
 workspace.input.load={origin:'GENERATED',requiresConfirmation:false,missingIndexes:{},droppedLeapRows:0,sourceRows:8760,timestamps:Array.from({length:8760},(_,i)=>new Date(Date.UTC(2025,9,1,i)).toISOString().slice(0,16)),series:{load_kw:Array(8760).fill('100')}};
 const preparation:CouplingWorkspacePreparation={regions:[],modelInputs:workspace.input.modelInputs,economicProfiles:{},physicalFields:{PV:[]},referenceFields:{},references:{},physicalReferenceKeys:{},tariffOptions:{voltageLevel:[],userCategory:[],userType:[],billingMode:[]},spotNodes:[],loadPolicy:null,climate:{},readyToRun:true};
 workspace.adopted={preparation,catalog:{countryCode:'CN',projectType:'COMMERCIAL_INDUSTRIAL',profile:null,profileStatus:'PUBLISHED',snapshots:{},defaults:{},unavailable:[]},sources:null};
 const ports=createCouplingWorkspacePorts({formal:{cancel:vi.fn()} as never,defaults:{},readers:()=>({})});
 ports.selectPvCapacity=(_p)=>({selected:{kind:'AREA',installedCapacityKw:'100'} as never,options:[{value:'AREA',label:'当前面积',available:true}],missingRadiationHours:0});
 let fail=true;ports.preparePvParameters=vi.fn(async(input:any)=>{if(fail)throw Error('SYNTHETIC_READ_FAILED');return {...preparation,modelInputs:{PV:{...input.modelInputs.PV,capacityKw:'300'}}};});
 const w=shallowMount(CouplingWorkspace,{props:{countryCode:'CN',countries:[],contextKey:'area-retry',ports,assistant:true,intakeOnly:true,intakeModels:true,project:{id:'area-synthetic',name:'合成面积失败恢复',workspace,restoreOnly:true}}});
 try{
  await flushPromises();expect(w.vm.assistantStatus().ready).toBe(true);
  expect(await w.vm.updateIntakeArea('3000')).toBe(false);
  expect(w.vm.assistantStatus().ready).toBe(false);expect(w.vm.assistantStatus().capacityChoiceReady).toBe(false);
  expect(await w.vm.prepareIntakeProject({PV:'AREA'})).toBeNull();expect(w.vm.exportProject().workspace.input.modelInputs.PV?.availableAreaM2).toBe('3000');
  fail=false;expect(await w.vm.updateIntakeArea('3000')).toBe(true);
  expect(w.vm.assistantStatus().ready).toBe(true);expect(w.vm.exportProject().workspace.input.modelInputs.PV?.capacityKw).toBe('300');
  expect(ports.preparePvParameters).toHaveBeenCalledTimes(2);
 }finally{w.unmount();}
});

describe('unassigned intake reuses the expert preparation without eager capacity work',()=>{
 it('delivers explicit zero tilt to the original expert preparation before recommendations',async()=>{
  const basic:CouplingWorkspacePreparation={regions:[],modelInputs:{},economicProfiles:{},physicalFields:{},referenceFields:{},references:{},physicalReferenceKeys:{},tariffOptions:{voltageLevel:[],userCategory:[],userType:[],billingMode:[]},spotNodes:[],loadPolicy:null,climate:{},readyToRun:false};
  const prepare=vi.fn<CouplingWorkspacePorts['prepare']>(async input=>({...basic,modelInputs:input.modelInputs}));
  const ports={formal:null,defaults:{},prepareBasics:async()=>basic,prepare} as unknown as CouplingWorkspacePorts;
  const w=shallowMount(CouplingWorkspace,{props:{ports,countryCode:'CN',contextKey:'explicit-zero-original-preparation',countries:[],intakeOnly:true,intakeModels:false,assistant:true,newlyCreated:true,trialInput:{countryCode:'CN',location:{provinceObjectId:'p',cityObjectId:'c',countyObjectId:null},models:['PV'],settings:{modelInputs:{PV:{tiltDeg:'0'}}},energy:{period:'MONTHLY',kwh:'150000'}} as never}});
  try{
   await flushPromises();await w.setProps({intakeModels:true});await flushPromises();
   await vi.waitFor(()=>expect(prepare).toHaveBeenCalled());
   expect(prepare.mock.calls[0]![0].modelInputs.PV?.tiltDeg).toBe('0');
   expect(w.vm.exportProject().workspace.input.modelInputs.PV?.tiltDeg).toBe('0');
  }finally{w.unmount();}
 });
 it('reads basics with new-project semantics, does no model work until CREATE, keeps the adopted month price',async()=>{
  const bill=emptyBill('2026-12');bill.months[0]!.bandPrices[1]='0.7777';
  const basic:CouplingWorkspacePreparation={regions:[],modelInputs:{},economicProfiles:{},physicalFields:{},referenceFields:{},references:{},physicalReferenceKeys:{},tariffOptions:{voltageLevel:[],userCategory:[],userType:[],billingMode:[]},spotNodes:[],loadPolicy:null,climate:{},readyToRun:false,bill};
  const prepareBasics=vi.fn<NonNullable<CouplingWorkspacePorts['prepareBasics']>>(async()=>basic),prepare=vi.fn<CouplingWorkspacePorts['prepare']>(async()=>({...basic,modelInputs:{PV:{capacityKw:null},STORAGE:{capacityKwh:null}}})),recommend=vi.fn(),assemble=vi.fn();
  const ports={formal:{current:vi.fn().mockRejectedValue('NOT_USED')},defaults:{},prepareBasics,prepare,assemble,prepareCapacityRecommendations:recommend} as unknown as CouplingWorkspacePorts;
  const w=shallowMount(CouplingWorkspace,{props:{ports,countryCode:'CN',contextKey:'test',countries:[],intakeOnly:true,intakeModels:false,assistant:true,newlyCreated:true,trialInput:{countryCode:'CN',location:{provinceObjectId:'p',cityObjectId:'c',countyObjectId:null},models:['PV','STORAGE'],energy:{period:'MONTHLY',kwh:'150000'}}}});
  try{
   await flushPromises();await new Promise(r=>setTimeout(r,5));await flushPromises();
   expect(prepareBasics).toHaveBeenCalledTimes(1);
   expect(prepareBasics.mock.calls[0]?.[5]).toEqual({newProject:true});
   expect(prepare).not.toHaveBeenCalled();expect(recommend).not.toHaveBeenCalled();expect(assemble).not.toHaveBeenCalled();
   await w.setProps({intakeModels:true});await flushPromises();await new Promise(r=>setTimeout(r,5));await flushPromises();
   expect(prepare).toHaveBeenCalledTimes(1);
   expect(prepare.mock.calls[0]![0].bill.months[0]!.bandPrices[1]).toBe('0.7777');
   expect(prepareBasics).toHaveBeenCalledTimes(1);
   expect(assemble).not.toHaveBeenCalled();
  }finally{w.unmount();}
 });
});


it('keeps the original workspace sources and adopts only an explicitly supplied missing tilt through the expert edit path',async()=>{
 const {default:cases}=await import('../../../../../../contracts/project-workspace/v1/golden-cases.json');
 const {createCouplingWorkspacePorts}=await import('../../application/couplingCatalog');
 const workspace=JSON.parse(JSON.stringify(cases.cases[0]!.value));workspace.input.models=['PV'];workspace.input.modelInputs={PV:{tiltDeg:null}};
 const preparation:CouplingWorkspacePreparation={regions:[],modelInputs:{PV:{tiltDeg:null}},economicProfiles:{},physicalFields:{PV:[]},referenceFields:{},references:{},physicalReferenceKeys:{},tariffOptions:{voltageLevel:[],userCategory:[],userType:[],billingMode:[]},spotNodes:[],loadPolicy:null,climate:{},readyToRun:true};
 workspace.adopted={preparation,catalog:{countryCode:'CN',projectType:workspace.input.common.projectType,profile:null,profileStatus:'PUBLISHED',snapshots:{},defaults:{},unavailable:[]},sources:null};
 const ports=createCouplingWorkspacePorts({formal:null,defaults:{},readers:()=>({})});
 ports.prepareCapacityRecommendations=vi.fn().mockRejectedValue(Error('PV_FORMAL_REFERENCE_TILT_REQUIRED'));
 ports.preparePvParameters=vi.fn(async(input:any)=>({...preparation,modelInputs:input.modelInputs}));
 const w=shallowMount(CouplingWorkspace,{props:{countryCode:'CN',countries:[],contextKey:'synthetic-required-tilt',ports,intakeOnly:true,intakeModels:true,assistant:true,project:{id:'synthetic',name:'合成倾角',workspace,restoreOnly:true}}});
 try{
  await flushPromises();await vi.waitFor(()=>expect(w.vm.assistantStatus().requiredPvTilt).toBe(true));
  expect(w.vm.assistantStatus().recommendation?.message).toContain('PV_FORMAL_REFERENCE_TILT_REQUIRED');
  expect(w.vm.completeIntakeInputs('181')).toBe(false);expect(ports.preparePvParameters).not.toHaveBeenCalled();
  const before=w.vm.exportProject().workspace.input.climate;
  expect(w.vm.completeIntakeInputs('10')).toBe(true);await flushPromises();
  expect(ports.preparePvParameters).toHaveBeenCalledOnce();
  expect((ports.preparePvParameters as any).mock.calls[0][0].modelInputs.PV.tiltDeg).toBe('10');
  expect(w.vm.exportProject().workspace.input.modelInputs.PV?.tiltDeg).toBe('10');
  expect(w.vm.exportProject().workspace.input.climate).toEqual(before);
 }finally{w.unmount();}
});

it('shows the expert required-area labels in AI capacity rows without changing adopted capacity or inputs',async()=>{
 const {default:cases}=await import('../../../../../../contracts/project-workspace/v1/golden-cases.json');
 const {createCouplingWorkspacePorts}=await import('../../application/couplingCatalog');
 const {selectCouplingPvTier}=await import('../../application/couplingPvCapacity');
 const workspace=JSON.parse(JSON.stringify(cases.cases[0]!.value));
 workspace.input.models=['PV'];workspace.input.modelInputs={PV:{availableAreaM2:'1000',capacityTier:'AREA',capacityKw:'216.45'}};
 const preparation:CouplingWorkspacePreparation={regions:[],modelInputs:workspace.input.modelInputs,economicProfiles:{},physicalFields:{PV:[]},referenceFields:{},references:{},physicalReferenceKeys:{},tariffOptions:{voltageLevel:[],userCategory:[],userType:[],billingMode:[]},spotNodes:[],loadPolicy:null,climate:{},readyToRun:true};
 workspace.adopted={preparation,catalog:{countryCode:'CN',projectType:workspace.input.common.projectType,profile:null,profileStatus:'PUBLISHED',snapshots:{},defaults:{},unavailable:[]},sources:null};
 const base={status:'SUCCESS' as const,consumptionTarget:null,capacityKw:'605.8',moduleCount:932,installedCapacityKw:'605.8',actualConsumptionRatio:null,generationKwh:null};
 const tiers={tiers:[{...base,kind:'CONSUMPTION_90' as const,requiredAreaM2:'2798.4',fitsAvailableArea:false},{...base,kind:'AREA' as const,installedCapacityKw:'216.45',fitsAvailableArea:true}]};
 const ports=createCouplingWorkspacePorts({formal:null,defaults:{},readers:()=>({})});
 ports.selectPvCapacity=vi.fn<NonNullable<CouplingWorkspacePorts['selectPvCapacity']>>((_,selection,area)=>({...selectCouplingPvTier(tiers,selection,area),missingRadiationHours:0}));
 const w=shallowMount(CouplingWorkspace,{props:{countryCode:'CN',countries:[],contextKey:'synthetic-ai-area',ports,assistant:true,intakeOnly:true,intakeModels:true,project:{id:'synthetic-area',name:'合成面积',workspace,restoreOnly:true}}});
 try{
  await flushPromises();const before=w.vm.exportProject();
  const group=w.vm.assistantStatus().capacityGroups[0]!;
  expect(group.options.map(option=>option.label)).toEqual([
   '90%消纳 · 605.8 kW（需 2798.4 m² 的面积）','可用面积 · 216.45 kW（当前面积 1000 m²）',
  ]);
  expect(group.selected).toBe('AREA');
  expect(w.vm.exportProject()).toEqual(before);
 }finally{w.unmount();}
});
