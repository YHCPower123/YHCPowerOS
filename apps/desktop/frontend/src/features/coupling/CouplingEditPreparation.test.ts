import {shallowMount,flushPromises} from '@vue/test-utils';
import {it,expect,vi} from 'vitest';
import CouplingAssumptions from './CouplingAssumptions.vue';
import CouplingWorkspace from './CouplingWorkspace.vue';
import {createCouplingWorkspacePorts,type CouplingWorkspacePreparation} from '../../application/couplingCatalog';
import cases from '../../../../../../contracts/project-workspace/v1/golden-cases.json';

// The order of recommendation, save, preparation and calculation after an edit.
vi.mock('../../application/couplingResident',async original=>({...await original<Record<string,unknown>>(),residentEligible:()=>true,residentPrewarmEligible:()=>true,createResidentAssembler:()=>({assemble:()=>new Promise(()=>{}),cancel:()=>{},close:()=>{}}),
 genericResident:()=>true,residentModelCapacities:()=>({PV:'1'}),residentAssetKey:async(r:any)=>'asset-'+r.models[0].input.tilt}));
vi.mock('../../application/couplingEconomics',async original=>({...await original<Record<string,unknown>>(),preflightCoupledFinance:()=>{}}));

async function open(){
 const pv={availableAreaM2:'8000',capacityTier:null,capacityKw:'872.3',tiltDeg:'20'},edited=['capacityKw','availableAreaM2'],pvManualCapacity=true;
 const workspace=structuredClone(cases.cases[0]!.value) as any;
 Object.assign(workspace.input.common,{provinceObjectId:'20000000-0000-4000-8000-000000000001',annualEnergyKwh:'876000',transformerCapacityKva:'315',transformerSafetyRatio:'0.9',gridImportLimitKw:'283.5',gridExportLimitKw:'0'});
 workspace.input.models=['PV'];workspace.input.evaluation={operatingYears:25,discountRate:'0.04'};workspace.input.modelInputs={PV:pv};
 workspace.input.load={origin:'GENERATED',requiresConfirmation:false,missingIndexes:{},droppedLeapRows:0,sourceRows:8760,timestamps:Array.from({length:8760},(_,i)=>new Date(Date.UTC(2025,9,1,i)).toISOString().slice(0,16)),series:{load_kw:Array(8760).fill('100')}};
 workspace.editor.session={models:{PV:edited},evaluation:[]};workspace.editor.pvManualCapacity=pvManualCapacity;
 const preparation:CouplingWorkspacePreparation={regions:[],modelInputs:{PV:pv},economicProfiles:{},physicalFields:{PV:[{key:'capacityTier',label:'装机容量推荐',unit:'',kind:'enum',options:[]}]},referenceFields:{},references:{},physicalReferenceKeys:{},tariffOptions:{voltageLevel:[],userCategory:[],userType:[],billingMode:[]},spotNodes:[],loadPolicy:null,climate:{},readyToRun:true};
 workspace.adopted={preparation,catalog:{countryCode:'CN',projectType:'COMMERCIAL_INDUSTRIAL',profile:null,profileStatus:'PUBLISHED',snapshots:{},defaults:{},unavailable:[]},sources:null};
 const ports=createCouplingWorkspacePorts({formal:{cancel:vi.fn()} as never,defaults:{},readers:()=>({})});
 const log:string[]=[],gates:Record<string,()=>void>={},hold=(name:string)=>new Promise<void>(resolve=>{log.push(name);gates[name]=resolve;});
 Object.assign(ports,{prepareBusinessReferences:async(_:unknown,p:unknown)=>p,pvAreaFacts:()=>null,selectPvCapacity:()=>null,
  assemble:async(input:any)=>({request:{contractVersion:'1.5.0',requestId:crypto.randomUUID(),context:{countryCode:'CN',projectType:'COMMERCIAL_INDUSTRIAL'},overrides:{},profile:null,gridImportLimitKw:'1',baseLoadKwh:[],timestamps:[],
   models:[{modelCode:'PV',input:{requestId:crypto.randomUUID(),tilt:input.modelInputs.PV.tiltDeg}},{modelCode:'STORAGE',input:{}}]},adoptions:{}}),
  preparePvParameters:async(_:unknown,p:CouplingWorkspacePreparation)=>{await hold('recommend');return {...p};},
  resident:{call:async(action:string,payload:any)=>{
   if(action==='prepare'){log.push('prepare '+payload.request.models[0].input.tilt);return {sessionId:crypto.randomUUID()};}
   if(action==='delta')log.push('calculate');return new Promise(()=>{});}}});
 const w=shallowMount(CouplingWorkspace,{props:{countryCode:'CN',countries:[],contextKey:'synthetic-area',ports,activePage:'ASSUMPTIONS',
  project:{id:'synthetic-area',name:'合成光伏',workspace,restoreOnly:true,beforeRun:()=>hold('save')}}} as any);
 await flushPromises();
 const page=()=>w.getComponent(CouplingAssumptions);
 return {w,log,gates,edit:(key:string,value:unknown)=>page().vm.$emit('physical-change','PV',key,value)};
}

it('prepares the edited calculation during the recommendation and calculates only after the save',async()=>{
 const t=await open();
 try{
  t.edit('tiltDeg','21');t.edit('tiltDeg','22');
  await vi.waitFor(()=>expect(t.log).toContain('prepare 22'),{timeout:2000});
  expect(t.log).toEqual(['recommend','recommend','prepare 22']);
  t.gates.recommend!();await vi.waitFor(()=>expect(t.log).toContain('save'),{timeout:2000});
  await new Promise(resolve=>setTimeout(resolve,60));expect(t.log.at(-1)).toBe('save');
  t.gates.save!();await vi.waitFor(()=>expect(t.log).toContain('calculate'),{timeout:2000});
  expect(t.log).toEqual(['recommend','recommend','prepare 22','save','calculate']);
 }finally{t.w.unmount();}
});
it('prepares while a plain edit is being saved',async()=>{
 const t=await open();
 try{
  t.edit('annualDegradationRatio','0.006');await vi.waitFor(()=>expect(t.log).toContain('prepare 20'),{timeout:2000});
  expect(t.log.filter(x=>x!=='save')).toEqual(['prepare 20']);
  t.gates.save!();await vi.waitFor(()=>expect(t.log.at(-1)).toBe('calculate'),{timeout:2000});
 }finally{t.w.unmount();}
});
