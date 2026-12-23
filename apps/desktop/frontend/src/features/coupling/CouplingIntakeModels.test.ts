import {shallowMount,flushPromises} from '@vue/test-utils';
import {it,expect,vi} from 'vitest';
import CouplingAssumptions from './CouplingAssumptions.vue';
import CouplingWorkspace from './CouplingWorkspace.vue';
import {createCouplingWorkspacePorts,type CouplingWorkspacePreparation} from '../../application/couplingCatalog';
import cases from '../../../../../../contracts/project-workspace/v1/golden-cases.json';

function fixture(assemble:ReturnType<typeof vi.fn>,count=2,wind=false,expert?:{prepare:NonNullable<ReturnType<typeof createCouplingWorkspacePorts>["preparePvParameters"]>;beforeRun:()=>Promise<void>}){
 const workspace=structuredClone(cases.cases[0]!.value) as any;
 Object.assign(workspace.input.common,{provinceObjectId:'20000000-0000-4000-8000-000000000001',cityObjectId:'20000000-0000-4000-8000-000000000002',annualEnergyKwh:'876000',transformerCapacityKva:'315',transformerSafetyRatio:'0.9',gridImportLimitKw:'283.5',gridExportLimitKw:'0'});
 workspace.input.models=['PV','STORAGE','CHARGING'];workspace.input.evaluation={operatingYears:25,discountRate:'0.04'};
 workspace.input.modelInputs={PV:{availableAreaM2:'1000',capacityTier:'AREA',capacityKw:'100'},STORAGE:{capacityTier:'0',capacityKwh:'233'},CHARGING:{kind:'FAST',count,ratedPowerKw:'120',dailySessionsPerPile:'3.6',dailySessions:count===1?'7.2':'14.4'}};
 workspace.input.load={origin:'GENERATED',requiresConfirmation:false,missingIndexes:{},droppedLeapRows:0,sourceRows:8760,timestamps:Array.from({length:8760},(_,i)=>new Date(Date.UTC(2025,9,1,i)).toISOString().slice(0,16)),series:{load_kw:Array(8760).fill('100')}};
 const preparation:CouplingWorkspacePreparation={regions:[],modelInputs:workspace.input.modelInputs,economicProfiles:{},physicalFields:{CHARGING:[{key:'kind',label:'设备类型',unit:'',kind:'enum',options:[{value:'FAST',label:'快充'}]},{key:'count',label:'设备台数',unit:'台',kind:'integer'},{key:'ratedPowerKw',label:'单台总功率',unit:'kW',kind:'amount'}]},referenceFields:{},references:{},physicalReferenceKeys:{},tariffOptions:{voltageLevel:[],userCategory:[],userType:[],billingMode:[]},spotNodes:[],loadPolicy:null,climate:{},readyToRun:true};
 preparation.physicalFields.CHARGING!.unshift({key:'productId',label:'充电设备',unit:'',kind:'enum',options:[{value:'charging-synthetic-120',label:'合成充电设备120'}]});
 if(wind){
  workspace.input.models.push('WIND');workspace.input.modelInputs.WIND={capacityKw:'100'};
  workspace.input.economicProfiles={WIND:{income:{mechanismEnabled:true}}};
  preparation.economicProfiles=workspace.input.economicProfiles;
  preparation.referenceFields.WIND=[{key:'eligibleRatio',label:'机制上网比例',unit:'%',kind:'ratio'},
   {key:'executionYears',label:'机制执行年限',unit:'年',kind:'integer',min:'1',max:'9999'}];
  preparation.references.WIND={eligibleRatio:null,executionYears:null,mechanismPriceCnyPerKwh:'0.36'};
  workspace.input.references=preparation.references;
 }
 workspace.adopted={preparation,catalog:{countryCode:'CN',projectType:'COMMERCIAL_INDUSTRIAL',profile:null,profileStatus:'PUBLISHED',snapshots:{},defaults:{},unavailable:[]},sources:null};
 const ports=createCouplingWorkspacePorts({formal:{cancel:vi.fn()} as never,defaults:{},readers:()=>({})});
 ports.selectPvCapacity=()=>({selected:{kind:'AREA',installedCapacityKw:'100'} as never,options:[{value:'AREA',label:'实际面积100kW',available:true}],missingRadiationHours:0});
 ports.selectStorageCapacity=()=>({selected:{tierIndex:0,capacityKwh:'233'} as never,options:[{value:'0',label:'233kWh',available:true}]} as never);
 ports.assemble=assemble as never;
 ports.chargingCountDefaults=()=>({});
 if(expert){
  ports.preparePvParameters=expert.prepare;
  ports.prepareBusinessReferences=async(_,p)=>p;
  return shallowMount(CouplingWorkspace,{props:{countryCode:'CN',countries:[],contextKey:'synthetic-expert',ports,activePage:'ASSUMPTIONS',
   project:{id:'synthetic-edit',name:'合成光储充',workspace,restoreOnly:true,beforeRun:expert.beforeRun}}});
 }
 return shallowMount(CouplingWorkspace,{props:{countryCode:'CN',countries:[],contextKey:'synthetic-ps-charging',ports,assistant:true,intakeOnly:true,intakeModels:true,project:{id:'synthetic-intake-only',name:'合成光储充',workspace,restoreOnly:true}}});
}

it('projects adopted charging fields using the expert labels and validates through original assembly before returning a creation draft',async()=>{
 let fail=true;const assemble=vi.fn(async()=>{if(fail)throw Error('COUPLING_PRODUCT_SOURCE_REQUIRED');return {} as never;});
 const w=fixture(assemble);
 try{
  await flushPromises();const status=w.vm.assistantStatus();
  expect(status.ready,JSON.stringify({status:status.status,issues:status.issues,groups:status.capacityGroups,models:status.modelCodes})).toBe(true);
  expect(status.defaultValues).toContainEqual(['充电桩·设备类型','快充']);
  expect(status.defaultValues).toContainEqual(['充电桩·设备台数','2 台']);
  expect(status.defaultValues).toContainEqual(['充电桩·单台总功率','120 kW']);
  expect(await w.vm.prepareIntakeProject({PV:'AREA',STORAGE:'0'})).toBeNull();
  fail=false;const draft=await w.vm.prepareIntakeProject({PV:'AREA',STORAGE:'0'});
  expect(draft?.workspace.input.models).toEqual(['PV','STORAGE','CHARGING']);
  expect(draft?.workspace.input.modelInputs.CHARGING).toMatchObject({count:2,ratedPowerKw:'120'});
  expect(assemble.mock.calls).toHaveLength(2);
 }finally{w.unmount();}
});

it.each(['把充电设备台数改为2台','把充电设备数量改为2台','把充电桩数量改为2台'])('resolves count rather than the overlapping product selector: %s',async message=>{
 const w=fixture(vi.fn(async()=>({} as never)),1);
 try{
  await flushPromises();const before=structuredClone(w.vm.exportProject().workspace.input);
  const review=w.vm.assistantParameterEdit(message);
  expect(review).toMatchObject({change:{key:'physical.CHARGING.count',value:2}});
  expect(w.vm.exportProject().workspace.input).toEqual(before);
  expect(await w.vm.applyAssistantParameterEdit(message,(review as any).change)).toBe(true);
  const after=w.vm.exportProject().workspace.input;
  expect(after.modelInputs.CHARGING).toMatchObject({count:2,ratedPowerKw:'120',dailySessionsPerPile:'3.6',dailySessions:'14.4'});
  expect(after.modelInputs.PV).toEqual(before.modelInputs.PV);expect(after.modelInputs.STORAGE).toEqual(before.modelInputs.STORAGE);
 }finally{w.unmount();}
});
it.each(['把充电设备台数改为2kW','充电设备单台功率改为2kW','充电设备2台还是3台？','不要把充电设备数量改为2台'])('never turns power, ambiguity or negation into an equipment count: %s',async message=>{
 const w=fixture(vi.fn(async()=>({} as never)),1);
 try{await flushPromises();const before=structuredClone(w.vm.exportProject().workspace.input);const review=w.vm.assistantParameterEdit(message);
  expect(review&&'change' in review&&review.change.key==='physical.CHARGING.count').not.toBe(true);
  expect(w.vm.exportProject().workspace.input).toEqual(before);
 }finally{w.unmount();}
});

it('keeps the adopted per-pile demand when the existing expert parameter edit changes charging to two devices',async()=>{
 const w=fixture(vi.fn(async()=>({} as never)),1);
 try{
  await flushPromises();const review=w.vm.assistantParameterEdit('充电桩设备台数改为2台');
  expect(review&&'change' in review).toBe(true);
  expect(await w.vm.applyAssistantParameterEdit('充电桩设备台数改为2台',(review as any).change)).toBe(true);
  expect(w.vm.exportProject().workspace.input.modelInputs.CHARGING).toMatchObject({count:2,dailySessionsPerPile:'3.6',dailySessions:'14.4'});
  expect(w.vm.exportProject().workspace.input.modelInputs.PV?.capacityKw).toBe('100');
 }finally{w.unmount();}
});

it('rejects delayed preflight from a different project context without yielding a creation draft',async()=>{
 let finish!:()=>void;const entered=vi.fn();const assemble=vi.fn(()=>new Promise<never>(resolve=>{entered();finish=()=>resolve({} as never);}));
 const w=fixture(assemble);
 try{
  await flushPromises();expect(w.vm.assistantStatus().ready).toBe(true);const result=w.vm.prepareIntakeProject({PV:'AREA',STORAGE:'0'});
  await vi.waitFor(()=>expect(entered).toHaveBeenCalledOnce());
  await w.setProps({contextKey:'other-material-context'});finish();expect(await result).toBeNull();
 }finally{w.unmount();}
});

it('applies both explicitly confirmed wind fields once and rejects stale or invalid answers atomically',async()=>{
 const w=fixture(vi.fn(async()=>({} as never)),1,true);
 try{
  await flushPromises();const q=w.vm.assistantStatus().requiredWindMechanism!;expect(q).toBeTruthy();
  const before=w.vm.exportProject().workspace.input;
  expect(await w.vm.applyAssistantWindMechanism({...q,signature:'old'},{eligibleRatio:'75',executionYears:'10'})).toBe(false);
  expect(await w.vm.applyAssistantWindMechanism(q,{eligibleRatio:'75',executionYears:'0'})).toBe(false);
  expect(w.vm.exportProject().workspace.input).toEqual(before);
  expect(await w.vm.applyAssistantWindMechanism(q,{eligibleRatio:'75',executionYears:'10'})).toBe(true);
  expect(w.vm.exportProject().workspace.input.references.WIND).toMatchObject({eligibleRatio:'0.75',executionYears:10});
  expect(w.vm.exportProject().workspace.input.modelInputs).toEqual(before.modelInputs);
  expect(await w.vm.applyAssistantWindMechanism(q,{eligibleRatio:'75',executionYears:'10'})).toBe(false);
 }finally{w.unmount();}
});

it('restarts an interrupted area preparation exactly once before saving, without replaying a failed save',async()=>{
 const prepare=vi.fn(async(_i:unknown,p:CouplingWorkspacePreparation)=>p)
   .mockRejectedValueOnce(Error('COUPLING_SOURCE_CHANGED'))
 const assemble=vi.fn(async()=>({} as never))
 const beforeRun=vi.fn(async()=>{throw Error('PROJECT_RUN_STALE')})
 const w=fixture(assemble,2,false,{prepare,beforeRun})
 try{
  await flushPromises()
  w.getComponent(CouplingAssumptions).vm.$emit('physical-change','PV','availableAreaM2','1100')
  await vi.waitFor(()=>expect(beforeRun).toHaveBeenCalledTimes(1),{timeout:3500})
  expect(prepare).toHaveBeenCalledTimes(2)
  expect(assemble).toHaveBeenCalledTimes(1)
  expect(w.getComponent(CouplingAssumptions).props('emptyState')).toBe('计算中断')
 }finally{w.unmount()}
})
it('does not loop on a persistent source error or apply a late response over a newer edit',async()=>{
 let reject!:(v:Error)=>void
 const prepare=vi.fn(()=>new Promise<never>((_,r)=>{reject=r}))
 const assemble=vi.fn(async()=>({} as never)),beforeRun=vi.fn(async()=>{})
 const w=fixture(assemble,2,false,{prepare,beforeRun})
 try{
  await flushPromises()
  const emit=(value:string)=>w.getComponent(CouplingAssumptions).vm.$emit('physical-change','PV','availableAreaM2',value)
  emit('1050')
  const late=reject
  emit('1200')
  late(Error('COUPLING_SOURCE_CHANGED'));await flushPromises()
  expect(prepare).toHaveBeenCalledTimes(2)
  reject(Error('COUPLING_SOURCE_CHANGED'));await flushPromises()
  reject(Error('COUPLING_SOURCE_CHANGED'));await flushPromises()
  expect(prepare).toHaveBeenCalledTimes(3)
  expect(assemble).not.toHaveBeenCalled()
  expect(beforeRun).not.toHaveBeenCalled()
  expect(w.getComponent(CouplingAssumptions).props('emptyState')).toBe('计算中断')
 }finally{w.unmount()}
})
