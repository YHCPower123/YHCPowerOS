import {expect,it} from 'vitest';
import {mount,flushPromises} from '@vue/test-utils';
import ProjectWorkspace from '../features/projects/ProjectWorkspace.vue';
import CouplingWorkspace from '../features/coupling/CouplingWorkspace.vue';
import WorkspaceSettingsDialog from '../features/coupling/WorkspaceSettingsDialog.vue';
import {packProjectWorkspace} from './projectCouplingContract';
import {asDraftContentV4,emptyDraftContentV1} from './workingDraft';
import cases from '../../../../../contracts/project-workspace/v1/golden-cases.json';
import {couplingTariffDimensions,createCouplingWorkspacePorts} from './couplingCatalog';
import {CouplingSession} from './couplingSession';
import {emptyBill} from './couplingProjection';
import {CatalogQueryWorkflow} from './catalogQueryWorkflow';
import {createInstalledProjectTariffPort} from './installedProjectTariffs';
import {CatalogDistributionClient} from '../infrastructure/catalogDistributionClient';
import {projectionBusinessCatalog} from './priceLibraryProjectionFixtures';
import type {CatalogContentScope} from './catalogTypes';

const blank={userCategory:'',userType:'',billingMode:'',voltageLevel:''};
const single={userCategory:'工商业用电',userType:'常规代理购电',billingMode:'单一制',voltageLevel:'10千伏'};
const two={...single,billingMode:'两部制'};
const initial={newProject:true,projectType:'COMMERCIAL_INDUSTRIAL' as const};

it.each([[single,two],[two,single]])('initializes a new industrial project to an available two-part tariff regardless of collection order',(...rows)=>{
 expect(couplingTariffDimensions(rows,blank,initial).dimensions).toEqual(two);
});

it('retains an explicit single-part choice even during new project initialization',()=>{
 expect(couplingTariffDimensions([two,single],single,initial).dimensions).toEqual(single);
});

it('does not apply the new preference when reopening an existing blank or selected project',()=>{
 expect(couplingTariffDimensions([single,two],blank,{...initial,newProject:false}).dimensions).toEqual(single);
 expect(couplingTariffDimensions([two,single],single,{...initial,newProject:false}).dimensions).toEqual(single);
});

it('keeps residential and non-industrial classifications out of the industrial default',()=>{
 const residential={...single,userCategory:'居民生活用电'};
 expect(couplingTariffDimensions([residential,two],residential,initial).dimensions).toEqual(residential);
 expect(couplingTariffDimensions([single,two],blank,{...initial,projectType:'RESIDENTIAL'}).dimensions).toEqual(single);
});

it('falls back only to existing valid choices and leaves an unavailable collection empty',()=>{
 expect(couplingTariffDimensions([single],blank,initial).dimensions).toEqual(single);
 expect(couplingTariffDimensions([],blank,initial).dimensions).toEqual(blank);
});

async function tariffFixture(test:{stopped?:boolean;conflict?:string}={}){
 const local=projectionBusinessCatalog();
 local['tou-plans'].records[0]!.data.periods=Array.from({length:12},(_,i)=>({month:i+1,dayTypeCode:'ALL_DAYS',startMinute:0,endMinute:1440,tierCode:'FLAT',order:i+1}));
 const first=local['proxy-tariffs'].records[0]!;
 first.data.billingMode='单一制';first.data.rates=[{tierCode:'FLAT',energyPrice:'0.9'}];
 const second=structuredClone(first);second.release.objectId='00000000-0000-4000-8000-000000000071';
 second.release.releaseId='00000000-0000-4000-8000-000000000072';second.data.billingMode='两部制';second.data.rates=[{tierCode:'FLAT',energyPrice:'0.4'}];
 if(test.stopped)second.release.status='INACTIVE';
 local['proxy-tariffs'].records.push(second);
 if('conflict' in test){const duplicate=structuredClone(test.conflict==='single'?first:second);duplicate.release.objectId='00000000-0000-4000-8000-000000000073';duplicate.release.releaseId='00000000-0000-4000-8000-000000000074';local['proxy-tariffs'].records.push(duplicate);}
 const scope:CatalogContentScope={countryCode:'CN',scopeType:'GLOBAL',ownerOemId:null,featureCodes:['GEO_GRID','PROXY_TARIFF','TOU_PERIOD','RETAIL_TOU_TARIFF']};
 const identity={packageId:local.packageId,formalRevision:local.formalRevision,contentScope:scope,projection:'business-1' as const,queryYears:[2026]};
 const client=new CatalogDistributionClient({activeIdentity:async()=>identity,syncGlobal:async()=>identity,readActive:async()=>null,
  readSelection:async(type,_scope,selection)=>({kind:'INSTALLED_SELECTION',...identity,selection,content:local[type]})},'business-1');
 await client.openInstalledPackage(scope);
 const fallback={read:async()=>{throw Error('UNEXPECTED_NETWORK_READ');}};
 const catalog=new CatalogQueryWorkflow(createInstalledProjectTariffPort(client,async()=>({...local,contentScope:scope}),fallback));
 const ports=createCouplingWorkspacePorts({formal:null,defaults:{},readers:()=>({catalog,scope})});
 const session=new CouplingSession('CN');
 session.common={...session.common,businessMonth:'2027-01',provinceObjectId:local['geo-grid'].records.find(r=>r.data.level==='PROVINCE')!.release.objectId};
 const input={common:session.common,models:[],modelInputs:{},economicProfiles:{},references:{},bill:emptyBill('2027-01'),load:null,climate:null,evaluation:session.evaluation};
 return {ports,input};
}

it.each([
 {name:'conflicting single-part group',newProject:true,selected:false,stopped:false,manualPrice:false,conflict:'single',mode:two.billingMode,price:'0.4'},
 {name:'conflicting two-part group',newProject:true,selected:false,stopped:false,manualPrice:false,conflict:'two',mode:single.billingMode,price:'0.9'},
 {name:'new project',newProject:true,selected:false,stopped:false,manualPrice:false,mode:two.billingMode,price:'0.4'},
 {name:'explicit single-part choice',newProject:true,selected:true,stopped:false,manualPrice:false,mode:single.billingMode,price:'0.9'},
 {name:'existing blank draft',newProject:false,selected:false,stopped:false,manualPrice:false,mode:single.billingMode,price:'0.9'},
 {name:'reopened historical bill',newProject:false,selected:true,stopped:false,manualPrice:true,mode:single.billingMode,price:'0.73'},
 {name:'unavailable two-part release',newProject:true,selected:false,stopped:true,manualPrice:false,mode:single.billingMode,price:'0.9'},
])('prepares matching adopted bill prices through the installed reader: $name',async test=>{
 const {ports,input}=await tariffFixture(test);
 if(test.selected)input.bill.tariffScope={...single,taxIncluded:'true'};
 if(test.manualPrice){const row=input.bill.months[0]!;row.bandPrices[2]='0.73';row.origins={totalKwh:null,bandKwh:Array(5).fill(null),bandPrices:[null,null,'USER',null,null]};}
 const before=structuredClone(input.bill);
 const prepared=await ports.prepareBasics!(input,false,undefined,undefined,undefined,{newProject:test.newProject});
 expect(prepared.bill!.tariffScope.billingMode).toBe(test.mode);
 expect(prepared.bill!.months.find(row=>row.month==='2026-01')!.bandPrices[2]).toBe(test.price);
 expect(input.bill).toEqual(before);
});

it('retains new-project initialization through the settings save that clears the parent new flag',async()=>{
 const {ports,input}=await tariffFixture();
 const province=input.common.provinceObjectId;
 input.common.provinceObjectId=null;
 const editor=structuredClone(cases.cases[0]!.value!.editor);editor.billMonths=[];
 const draft=packProjectWorkspace(input,editor,null);
 const saved={projectId:'tariff-entry',revision:1,savedAt:'2026-11-29',content:{...asDraftContentV4(emptyDraftContentV1()),projectName:'new isolated tariff test',couplingWorkspace:draft}};
 const port={open:async()=>({draft:structuredClone(saved),archive:null,archiveSha256:null}),
  begin:async()=>({token:'t',inputFingerprint:'a'.repeat(64)}),cancel:async()=>{},
  save:async(_id:string,revision:number,content:typeof saved.content)=>{saved.content=structuredClone(content);saved.revision=revision+1;return {projectId:saved.projectId,draftRevision:saved.revision,projectVersionId:null,archiveSha256:null,savedAt:saved.savedAt};}};
 const w=mount(ProjectWorkspace,{props:{projectId:saved.projectId,contextKey:'isolated-defaults',countries:[{code:'CN',label:'China'}],newlyCreated:true,ports,port}});
 try{
  await flushPromises();
  // App clears this transient parent flag when the normal project save emits saved.
  await w.setProps({newlyCreated:false});
  const child=w.findComponent(CouplingWorkspace);
  const dialog=w.findComponent(WorkspaceSettingsDialog);
  dialog.vm.$emit('confirm',{common:{...input.common,projectName:'new isolated tariff test',provinceObjectId:province},models:[]});
  await flushPromises();await flushPromises();
  expect(w.emitted('saved')?.length).toBeGreaterThan(0);
  const actual=child.vm.exportProject().workspace.input.bill;
  expect(actual.tariffScope.billingMode).toBe(two.billingMode);
  expect(actual.months.find(row=>row.month==='2026-01')!.bandPrices[2]).toBe('0.4');
 }finally{w.unmount();}
});
