import assert from 'node:assert/strict';
import test from 'node:test';
import * as T from '../public/visual-v62/vendor/three.module.js';
import {createSite, validateSite, computeLayout} from '../public/visual-v62/site-workbench-core.js';
import {buildSiteVisual} from '../public/visual-v62/site-workbench-geometry.js';
import {validateCanvasDraft} from '../public/visual-v62/site-canvas-draft.js';
import {productVisual} from '../../../../services/platform-api/src/yhcpower_platform/identity_oem/product_visual.js';
const row=(productId,category,dimensions)=>({productId,configurationVersion:'source-v1',status:'PUBLISHED',
  ownership:'PLATFORM',draft:{category,dimensions,parameters:{kind:category}}});
const pv=row('M-1','PV_MODULE',{widthMm:'1134',lengthMm:'2382',heightMm:'30'});
const inv=row('I-2','PV_INVERTER',{widthMm:'1051',heightMm:'660',depthMm:'362.5'});
const ess=row('S-3','STORAGE',{widthMm:'1387',heightMm:'2050',lengthMm:'1020'});
const bounds=o=>new T.Box3().setFromObject(o);
const measured=o=>bounds(o).getSize(new T.Vector3()).toArray().map(n=>Math.round(n*1e6)/1e6);
const device=(record,kind)=>({id:'sample',name:'设备',kind,x:2,z:3,productId:record.productId,visual:productVisual(record)});
const reopen=scene=>validateCanvasDraft(JSON.parse(JSON.stringify({schema:'yhc.site.canvas.v1',scene,guides:[]}))).scene;
test('Missing axes and unverified data keep the existing fallback',()=>{
 for(const sample of [{...pv,status:'STOPPED'},{...pv,ownership:'PERSONAL'},{...pv,configurationVersion:''},
  row('A','PV_INVERTER',{text:'120×200×300 mm'}),row('B','STORAGE',{widthMm:'10',heightMm:'0',lengthMm:'20'}),
  row('C','PV_MODULE',{widthMm:'1e9',lengthMm:'20',heightMm:'1'})])assert.equal(productVisual(sample),null);
});
test('Reopen pins exact cabinet and inverter shells without a new lookup',()=>{
 for(const [r,kind,size] of [[inv,'inverter',[1.051,.66,.3625]],[ess,'storage',[1.387,2.05,1.02]]]){
  const scene=createSite();scene.devices.push(device(r,kind));const old=structuredClone(scene);
  const saved=reopen(scene);assert.deepEqual(saved.devices[0].visual,old.devices[0].visual);
  assert.equal(saved.devices[0].visual?.version,1);
  const changed=productVisual({...r,configurationVersion:'source-v2'});assert.notDeepEqual(saved.devices[0].visual,changed);
  for(const yaw of [0,90]){
   saved.devices[0].yaw=yaw;
   const visual=buildSiteVisual(T,saved,computeLayout(saved),{editor:true});
   const o=visual.root.getObjectByName('device:sample');
   assert.deepEqual(measured(o),yaw?[size[2],size[1],size[0]]:size);
   assert.ok(Math.abs(bounds(o).min.y)<1e-7);
   assert.equal(o.userData.configurationVersion,'source-v1');
   assert.deepEqual(o.userData.modelVersion,1);
   visual.dispose();
  }
 }
});
test('PV portrait and landscape share real dimensions; the visual never sets capacity',()=>{
 const scene=createSite({sample:true});Object.assign(scene.settings,{moduleW:1.134,moduleD:2.382,moduleWatt:650});
 const before=computeLayout(scene);scene.settings.moduleVisual=productVisual(pv);
 const saved=reopen(scene);assert.equal(saved.settings.moduleVisual?.productId,'M-1');assert.deepEqual(computeLayout(saved),before);
 for(const [w,d] of [[1.134,2.382],[2.382,1.134]]){
  const v=buildSiteVisual(T,saved,{modules:[{id:'p',zoneId:'test',w,d,x:0,y:0,z:0}]});
  const o=v.root.getObjectByName('module:p');assert.deepEqual(measured(o),[w,.03,d]);
  assert.equal(o.userData.productId,'M-1');v.dispose();
 }
});
test('No backfill for an old project, no cross-SKU or unbounded visual',()=>{
 const s=createSite();s.devices=[{id:'old',name:'旧设备',kind:'storage',x:0,z:0,productId:'S-3'}];
 assert.deepEqual(reopen(s).devices,s.devices);
 s.devices[0].visual=productVisual(inv);assert.throws(()=>validateSite(s),/MODEL_SNAPSHOT_INVALID/);
 s.devices[0].visual={...productVisual(ess),quads:[[1,Infinity]]};
 assert.throws(()=>validateSite(s),/MODEL_SNAPSHOT_INVALID/);
});

import {validateElectrical} from '../public/visual-v62/site-workbench-exchange.js';
const archived=(id,category,cfg,text)=>({...row(id,category,{text}),configurationVersion:cfg});
const floor=archived('INV-OFF-050','PV_INVERTER','d34fc6c4323f4dcdae9bb7f70c271e22','800×800×1900 mm');
const home=archived('ESS-H-005','STORAGE','099cbb65-23f5-4da3-ab4a-029bd2c0f112','552×620×350 mm');
const approx=archived('INV-H-003','PV_INVERTER','76eedbe9-8636-4a7d-8bac-7e0f62379478','525×470×约166 mm');
const dual=archived('INV-OFF-250','PV_INVERTER','2374aa9862e345eeae6fa8b8251f28b3','600×720×2050附加柜＋1200×800×2050主柜 mm');
const dg=archived('DG-300-B','DIESEL','e07bdd4e-27af-4e85-bb55-6cc9cddac2f3','3,400 × 1,345 × 2,350 mm');
Object.assign(dg.draft.dimensions,{widthMm:'1345',lengthMm:'3400',heightMm:'2350'});
test('Source axes apply to one published product configuration and exact text only',()=>{
 assert.deepEqual(productVisual(floor)?.sizeMm,[800,1900,800]);
 assert.deepEqual(productVisual(home)?.sizeMm,[620,552,350]);
 for(const r of [floor,home,approx,dual,dg]){
  assert.equal(productVisual({...r,configurationVersion:'new-version'}),null);
  assert.equal(productVisual({...r,productId:'another-sku'}),null);
  const changed=structuredClone(r);changed.draft.dimensions.text+=' revised';assert.equal(productVisual(changed),null);
  const mismatch=structuredClone(r);mismatch.draft.dimensions.heightMm='500';assert.equal(productVisual(mismatch),null);
  assert.equal(productVisual({...r,ownership:'PERSONAL'}),null);
 }
});
test('Depth remains explicitly approximate in the draft and exported scene metadata',()=>{
 const s=createSite();s.devices=[device(approx,'inverter')];const restored=reopen(s);
 const m=restored.devices[0].visual;assert.equal(m?.approximateDepth,true);assert.deepEqual(m.sizeMm,[525,470,166]);
 const v=buildSiteVisual(T,restored,computeLayout(restored));assert.equal(v.root.getObjectByName('device:sample').userData.approximateDepth,true);v.dispose();
});
test('Diesel envelope and separate auxiliary cabinet do not create wiring or rated power',()=>{
 const main=productVisual(dual),aux=main?.auxiliary,engine=productVisual(dg);
 assert.deepEqual(main?.sizeMm,[1200,2050,800]);assert.deepEqual(aux?.sizeMm,[600,2050,720]);
 assert.deepEqual(engine?.sizeMm,[1345,2350,3400]);
 const s=createSite(),before=computeLayout(s).summary;
 s.devices=[engine,aux].map(m=>({id:m.kind,kind:m.kind,productId:m.productId,name:m.productId,x:0,z:0,visual:m}));
 const restored=reopen(s),layout=computeLayout(restored),validation=validateElectrical(restored,layout);
 assert.deepEqual(restored.devices,s.devices);assert.deepEqual(layout.summary,before);
 assert.equal(validation.errors.length,0);assert.equal(validation.nodes.length,0);
 const v=buildSiteVisual(T,restored,layout);for(const item of restored.devices)assert.deepEqual(measured(v.root.getObjectByName('device:'+item.id)),item.visual.sizeMm.map(n=>n/1000));
 v.dispose();
});

test('Legacy shapes stay v1. Persisted models must be unreadable to the destructive v1 normalizer',async()=>{
 const {serializeSite}=await import('../public/visual-v62/site-workbench-core.js');
 const legacy=createSite();
 legacy.devices.push({id:'no-model',name:'unbound',kind:'storage',productId:'S-3',x:1,z:2});
 assert.deepEqual(serializeSite(legacy),legacy);
 const scene=structuredClone(legacy);scene.devices.push(device(ess,'storage'));
 const saved=serializeSite(scene);
 assert.equal(saved.schema,'yhc.site.v2');assert.equal(scene.schema,'yhc.site.v1');
 assert.deepEqual(validateSite(saved),scene);assert.deepEqual(serializeSite(validateSite(saved)),saved);
 for(const change of [s=>delete s.devices[1].visual,s=>s.devices.pop(),s=>s.devices[1].visual.version++,
    s=>s.devices[1].visual.configurationVersion='other',s=>s.devices[1].visual.sizeMm[0]++,
    s=>delete s.visualIndex,s=>s.schema='yhc.site.v3',s=>s.devices[1].visual.quads=[]]){
   const altered=structuredClone(saved);change(altered);const initial=structuredClone(altered);
   assert.throws(()=>validateSite(altered));assert.deepEqual(initial,altered);
 }
 Object.assign(scene.settings,{moduleW:1.134,moduleD:2.382,moduleVisual:productVisual(pv)});
 const pvScene=serializeSite(scene);delete pvScene.settings.moduleVisual;assert.throws(()=>validateSite(pvScene));
});

test('Supplemental models use pinned LWH, typical envelopes and a separate rotor, never change the catalog',async()=>{
 const {serializeSite}=await import('../public/visual-v62/site-workbench-core.js');
 const control=[
   archived('DG-1000-B','DIESEL','208b0d41b023435f9f8fb59ff0e96172','4,800 × 2,200 × 2,450 mm'),
   archived('AC-B-001','CHARGING','4e31c53f18fd4242be8521e0e8f088a0','205×310×92 mm'),
   archived('DC-L-G-030','CHARGING','3c2ddb8b7a834bc0b75280ba2fa2a940','600×256.5×620 mm'),
   archived('INV-HY-003','PV_INVERTER','30db11bd-6c30-4ba8-820a-c2420ba8fb6c','335×560×253 mm'),
   archived('ESS-L-2032','STORAGE','4a3197d8-b496-490c-b971-64109f1d506f','6058×2896×2438 mm'),
   archived('SC-A-001','CHARGING','2b0e72afce2148cfb9c320f66edeab19','按受控产品档案'),
   archived('WT-L-6000','WIND','9ab9b4d15591455494eba63ba5593c57','按受控产品档案'),
 ];
 Object.assign(control[6].draft.parameters,{rotorDiameterM:'165',ratedPowerKw:'6000'});
 const before=structuredClone(control);
 const ms=control.map(productVisual);
 assert.ok(ms.every(m=>m?.version===2&&m.basis));
 assert.deepEqual(ms.slice(0,5).map(m=>m.sizeMm),[[2200,2450,4800],[310,92,205],[256.5,620,600],[560,253,335],[2896,2438,6058]]);
 assert.equal(ms[5].auxiliary.kind,'terminal');
 assert.equal(ms[6].rotorMm,165000);assert.equal(ms[6].hubMm,100000);
 for(const r of control){
  assert.equal(productVisual({...r,configurationVersion:'new-revision'}),null);
  const changed=structuredClone(r);changed.draft.dimensions.text+=' changed';assert.equal(productVisual(changed),null);
 }
 const scene=createSite();const baseline=computeLayout(scene).summary;
 const {auxiliary:terminal,...host}=ms[5]; // The placement commits two distinct devices atomically.
 scene.devices=[ms[1],host,terminal,ms[6]].map((visual,n)=>({id:'test'+n,name:'示意模型',productId:visual.productId,visual,kind:visual.kind,x:n,z:0}));
 const stored=serializeSite(scene),r=validateSite(stored);
 assert.deepEqual(r.devices,scene.devices);assert.deepEqual(computeLayout(r).summary,baseline);
 assert.equal(validateElectrical(r,computeLayout(r)).nodes.length,0);
 for(const k of ['basis','rotorMm','hubMm']){const bad=structuredClone(stored); delete bad.devices[3].visual[k];assert.throws(()=>validateSite(bad));}
 assert.deepEqual(control,before);
});
