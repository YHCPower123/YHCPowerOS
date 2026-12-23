import {expect,it,vi} from 'vitest';
import {createCouplingWorkspacePorts,type CouplingCatalogValue,type CouplingWorkspaceInput} from './couplingCatalog';
import type {ProductRecord} from './productCatalog';
import type {SceneConfiguration} from './sceneLibrary';
import cases from '../../../../../contracts/project-workspace/v1/golden-cases.json';
import {emptyBill} from './couplingProjection';

it.each(['same','basics','models'])('retries an incomplete model read after preparation: %s',async transfer=>{
 const input=structuredClone(cases.cases[0]!.value!.input) as unknown as CouplingWorkspaceInput;
 input.common.projectName='合成目录重试';input.models=['PV'];input.modelInputs={PV:{}};
 input.common.annualEnergyKwh=null;input.common.energyInputMode='ANNUAL_ENERGY';input.bill=emptyBill(input.common.businessMonth);input.load=null;
 const product={productId:'SYNTHETIC-PANEL',ownership:'PLATFORM',ownerUserId:null,status:'PUBLISHED',draft:{category:'PV_MODULE'}} as ProductRecord;
 const scene:SceneConfiguration={configurationId:'20000000-0000-4000-8000-000000000001',revision:1,ownership:'PLATFORM',ownerUserId:null,status:'PUBLISHED',baseSceneId:'SYNTHETIC-PV',ruleVersion:'synthetic',updatedBy:'synthetic',
  reference:{sceneId:'SYNTHETIC-PV',name:'合成工商业光伏',modelCode:'PV',primaryClass:'工商业',order:1,sourceVersion:'synthetic',sourceSha256:'a'.repeat(64),pluginReleaseId:null,roles:{PV_MODULE:['SYNTHETIC-PANEL']},manualOnlyProductIds:[],conditions:''},
  roles:{PV_MODULE:[{productId:'SYNTHETIC-PANEL',ownership:'PLATFORM',ownerUserId:null}]}};
 let unavailable=true;
 let finishRead!:()=>void;const waiting=new Promise<void>(resolve=>{finishRead=resolve;});
 const ports=createCouplingWorkspacePorts({formal:null,defaults:{},readers:()=>({
  products:{list:vi.fn(async q=>{if(q.source==='PLATFORM'&&q.category==='PV_MODULE'){await waiting;if(unavailable)throw Error('SYNTHETIC_INITIALIZATION_FAILED');return {items:[product],total:1};}return {items:[],total:0};}),read:vi.fn()},
  scenes:{list:vi.fn(async q=>({items:q.source==='PLATFORM'?[scene]:[],total:q.source==='PLATFORM'?1:0})),read:vi.fn()},
 })});
 const prepared=await ports.prepareBasics!(input,false);
 const first=ports.readPvModuleChoices!(input,prepared);
 const current:CouplingCatalogValue={countryCode:'CN',projectType:'COMMERCIAL_INDUSTRIAL',profile:null,profileStatus:'UNAVAILABLE',snapshots:{},defaults:{},unavailable:[]};
 const nextRead=transfer==='models'?ports.prepare(input,current,false,prepared):transfer==='basics'?ports.prepareBasics!(input,false,prepared):Promise.resolve(prepared);
 finishRead();expect((await first).products).toEqual([]);
 const next=await nextRead;
 unavailable=false;
 expect((await ports.readPvModuleChoices!(input,next)).products.map(row=>row.productId)).toEqual(['SYNTHETIC-PANEL']);
 expect((await ports.readPvModuleChoices!(input,next)).products.map(row=>row.productId)).toEqual(['SYNTHETIC-PANEL']);
 // A saved complete source still reads its exact snapshot while the network is unavailable.
 unavailable=true;
 ports.restoreSources!(next,{countryCode:input.common.countryCode,projectType:input.common.projectType,businessMonth:input.common.businessMonth,sessionId:'synthetic-frozen',products:[product],scenes:{PV:[scene]},weatherIndex:null,weatherReference:null,wind:{}},input.common);
 expect((await ports.readPvModuleChoices!(input,next)).products).toEqual([product]);
});
