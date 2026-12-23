import {shallowMount,flushPromises} from '@vue/test-utils';
import {it,expect,vi} from 'vitest';
import CouplingAssumptions from './CouplingAssumptions.vue';
import CouplingWorkspace from './CouplingWorkspace.vue';
import {selectCouplingPvTier} from '../../application/couplingPvCapacity';
import {createCouplingWorkspacePorts,type CouplingWorkspacePreparation} from '../../application/couplingCatalog';
import type {ScenePvTier} from '../../infrastructure/scenePreviewBridge';
import cases from '../../../../../../contracts/project-workspace/v1/golden-cases.json';

const facts={lengthMm:'2382',widthMm:'1134',ratedPowerWp:'650',projectionFactor:'1',areaUtilizationRatio:'0.9'};
const tier=(kind:ScenePvTier['kind'],moduleCount:number,installedCapacityKw:string,requiredAreaM2:string):ScenePvTier=>({kind,status:'SUCCESS',moduleCount,
 installedCapacityKw,capacityKw:installedCapacityKw,requiredAreaM2,fitsAvailableArea:kind==='AREA',consumptionTarget:null,actualConsumptionRatio:null,generationKwh:null});
// Saved while the area was the platform's 1000 m².
const tiers=[tier('CONSUMPTION_80',1342,'872.3','4027.77'),tier('CONSUMPTION_70',1770,'1150.5','5312.34'),tier('AREA',333,'216.45','999.44')];

async function open(pv:Record<string,unknown>,edited:string[],pvManualCapacity=false){
 const workspace=structuredClone(cases.cases[0]!.value) as any;
 Object.assign(workspace.input.common,{provinceObjectId:'20000000-0000-4000-8000-000000000001',annualEnergyKwh:'876000',transformerCapacityKva:'315',transformerSafetyRatio:'0.9',gridImportLimitKw:'283.5',gridExportLimitKw:'0'});
 workspace.input.models=['PV'];workspace.input.evaluation={operatingYears:25,discountRate:'0.04'};workspace.input.modelInputs={PV:pv};
 workspace.input.load={origin:'GENERATED',requiresConfirmation:false,missingIndexes:{},droppedLeapRows:0,sourceRows:8760,timestamps:Array.from({length:8760},(_,i)=>new Date(Date.UTC(2025,9,1,i)).toISOString().slice(0,16)),series:{load_kw:Array(8760).fill('100')}};
 workspace.editor.session={models:{PV:edited},evaluation:[]};workspace.editor.pvManualCapacity=pvManualCapacity;
 const preparation:CouplingWorkspacePreparation={regions:[],modelInputs:{PV:pv},economicProfiles:{},physicalFields:{PV:[{key:'capacityTier',label:'装机容量推荐',unit:'',kind:'enum',options:[]}]},referenceFields:{},references:{},physicalReferenceKeys:{},tariffOptions:{voltageLevel:[],userCategory:[],userType:[],billingMode:[]},spotNodes:[],loadPolicy:null,climate:{},readyToRun:true};
 workspace.adopted={preparation,catalog:{countryCode:'CN',projectType:'COMMERCIAL_INDUSTRIAL',profile:null,profileStatus:'PUBLISHED',snapshots:{},defaults:{},unavailable:[]},sources:null};
 const ports=createCouplingWorkspacePorts({formal:{cancel:vi.fn()} as never,defaults:{},readers:()=>({})});
 const assemble=vi.fn(()=>new Promise<never>(()=>{})),recommend=vi.fn(async(_:unknown,p:CouplingWorkspacePreparation)=>p);
 Object.assign(ports,{assemble,preparePvParameters:recommend,prepareBusinessReferences:async(_:unknown,p:unknown)=>p,pvAreaFacts:()=>facts,
  selectPvCapacity:(_:unknown,selection:unknown,area:any)=>({...selectCouplingPvTier({tiers},selection,area),missingRadiationHours:0})});
 const w=shallowMount(CouplingWorkspace,{props:{countryCode:'CN',countries:[],contextKey:'synthetic-area',ports,activePage:'ASSUMPTIONS',
  project:{id:'synthetic-area',name:'合成光伏',workspace,restoreOnly:true}}});
 await flushPromises();
 const page=()=>w.getComponent(CouplingAssumptions);
 return {w,assemble,recommend,edit:(key:string,value:unknown)=>page().vm.$emit('physical-change','PV',key,value),
  pv:()=>w.vm.exportProject().workspace.input.modelInputs.PV!,notice:()=>page().props('pvAreaNotice') as unknown,
  areaOption:()=>(page().props('physicalFields') as any).PV.find((f:any)=>f.key==='capacityTier').options.find((o:any)=>o.value==='AREA').label as string};
}

it('updates the area choice at once and keeps an unrelated capacity, without a new recommendation',async()=>{
 const t=await open({availableAreaM2:'1000',capacityTier:'CONSUMPTION_80',capacityKw:'872.3'},['availableAreaM2','capacityTier','capacityKw']);
 try{
  expect(t.notice()).toEqual({requiredAreaM2:'4027.78',shortfallM2:'3027.78'});
  t.edit('availableAreaM2','8000');await flushPromises();
  expect(t.areaOption()).toBe('可用面积 · 1732.25 kW（当前面积 8000 m²）');
  expect(t.pv()).toMatchObject({availableAreaM2:'8000',capacityKw:'872.3'});
  expect(t.notice()).toBeNull();expect(t.recommend).not.toHaveBeenCalled();
 }finally{t.w.unmount();}
});
it('lets the capacity follow the area while the area choice is selected',async()=>{
 const t=await open({availableAreaM2:'1000',capacityTier:'AREA',capacityKw:'216.45'},['availableAreaM2','capacityTier','capacityKw']);
 try{t.edit('availableAreaM2','8000');await flushPromises();expect(t.pv().capacityKw).toBe('1732.25');}finally{t.w.unmount();}
});
it.each([['a short area','100'],['a cleared area',null]])('still calculates with %s',async(_name,area)=>{
 const t=await open({availableAreaM2:'8000',capacityTier:null,capacityKw:'872.3'},['availableAreaM2','capacityKw'],true);
 try{
  t.edit('availableAreaM2',area);
  await vi.waitFor(()=>expect(t.assemble).toHaveBeenCalledOnce(),{timeout:3500});
  expect(t.pv()).toMatchObject({availableAreaM2:area,capacityKw:'872.3'});
  expect(t.w.getComponent(CouplingAssumptions).props('emptyState')).toBeUndefined();
  if(area===null)expect(t.notice()).toBeNull();else expect(t.notice()).toMatchObject({requiredAreaM2:'4027.78'});
 }finally{t.w.unmount();}
});
it('replaces the platform area by what the first entered capacity needs, then reminds after a larger one',async()=>{
 const t=await open({availableAreaM2:'1000',capacityTier:'CONSUMPTION_80',capacityKw:'872.3'},[]);
 try{
  expect(t.notice()).toBeNull();
  for(const kw of ['6','65','650'])t.edit('capacityKw',kw);
  await flushPromises();
  expect(t.pv().availableAreaM2).toBe('3001.32');expect(t.notice()).toBeNull();
  expect(t.w.vm.exportProject().workspace.editor.session.models.PV).not.toContain('availableAreaM2');
 }finally{t.w.unmount();}
 const later=await open({availableAreaM2:'3001.32',capacityTier:null,capacityKw:'650'},['capacityKw'],true);
 try{
  later.w.vm.restoreSavedMetrics({keyMetrics:{values:new Proxy({},{get:()=>({status:'NOT_CALCULATED',value:null})}),comparisons:{}}} as never);await flushPromises();
  later.edit('capacityKw','872.3');await flushPromises();
  expect(later.pv().availableAreaM2).toBe('3001.32');
  expect(later.notice()).toEqual({requiredAreaM2:'4027.78',shortfallM2:'1026.46'});
 }finally{later.w.unmount();}
});
