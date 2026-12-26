import {readFileSync} from 'node:fs';
import {afterEach,describe,expect,it} from 'vitest';
import type {ProductModel} from './models3d';
import {newProductDraft,type ProductCategory,type ProductRecord} from './productCatalog';
import {productPlacement} from './productPlacement';

const page=(name:string):Promise<any>=>import(/* @vite-ignore */`../../public/visual-v62/${name}.js`);
const T=await page('vendor/three.module');
const {models}=JSON.parse(readFileSync('public/models3d/library.json','utf8')) as {models:(ProductModel&{products:string[]})[]};
const modelOf=(id:string)=>models.find(model=>model.products.includes(id))??null;
const product=(productId:string,category:ProductCategory,more:object={},parameters:object={}):ProductRecord=>{
 const draft=newProductDraft(category);
 return {productId,revision:1,priceVersion:'p',configurationVersion:'rev-1',ownership:'PLATFORM',status:'PUBLISHED',
  draft:{...draft,name:productId,model:productId,...more,parameters:{...draft.parameters,...parameters} as typeof draft.parameters}};
};
const place=(record:ProductRecord)=>productPlacement(record,modelOf(record.productId));
const reopen=async(scene:object)=>(await page('site-canvas-draft')).validateCanvasDraft(JSON.parse(JSON.stringify({schema:'yhc.site.canvas.v1',scene,guides:[]}))).scene;
const measured=(object:any)=>new T.Box3().setFromObject(object).getSize(new T.Vector3()).toArray().map((value:number)=>Math.round(value*1e4)/1e4);

describe('a product in a site design',()=>{
 it('has the size of its model, and a module the size of the catalogue',()=>{
  expect(place(product('ESS-C-233','STORAGE'))).toMatchObject({version:1,kind:'storage',productId:'ESS-C-233',sizeMm:[1387,2050,1020]});
  expect(place(product('DC-F-H-120','CHARGING'))).toMatchObject({version:2,basis:'lwh',sizeMm:[1290,1800,815]});
  expect(place(product('WT-M-100','WIND',{},{rotorDiameterM:'25'}))).toMatchObject({version:2,basis:'rotor',rotorMm:25000,hubMm:31000});
  expect(place(product('PV-L-650','PV_MODULE',{dimensions:{widthMm:'1100',lengthMm:'2300',heightMm:'35'}}))?.sizeMm).toEqual([1100,35,2300]);
 });
 it('needs a model, and is not for cables or transformers',()=>{
  expect(place(product('NO-MODEL','STORAGE'))).toBeNull();
  expect(productPlacement(product('ESS-C-233','MATERIAL'),modelOf('ESS-C-233'))).toBeNull();
 });
 it('is found by the name of the original when it was copied',()=>{
  const copy={...product('my-copy','STORAGE'),ownership:'PERSONAL' as const};copy.draft.model='ESS-C-233';
  expect(productPlacement(copy,modelOf('ESS-C-233'))?.productId).toBe('ESS-C-233');
 });
 it('is accepted, saved and reopened by the site editor, which draws a plain box until the model is there',async()=>{
  const core=await page('site-workbench-core'),{buildSiteVisual}=await page('site-workbench-geometry');
  const scene=core.createSite();
  scene.devices=[place(product('ESS-C-233','STORAGE'))!,place(product('INV-C-110','PV_INVERTER'))!,place(product('DC-F-H-120','CHARGING'))!,place(product('WT-M-100','WIND',{},{rotorDiameterM:'25'}))!]
   .map((visual,at)=>({id:`d${at}`,name:'设备',kind:visual.kind,x:at*30,z:0,productId:visual.productId,visual}));
  const saved=await reopen(core.validateSite(core.serializeSite(scene)));
  expect(saved.devices).toEqual(scene.devices);
  const drawn=buildSiteVisual(T,saved,core.computeLayout(saved),{editor:true});
  expect(measured(drawn.root.getObjectByName('device:d0'))).toEqual([1.387,2.05,1.02]);
  drawn.dispose();
 });
});
describe('a design saved before the library',()=>{
 const old={version:1,productId:'ESS-C-233',configurationVersion:'old',kind:'storage',sizeMm:[1387,2050,1020],
  quads:[...place(product('ESS-C-233','STORAGE'))!.quads,[0x333333,.2,.2,1,.8,.2,1,.8,.8,1,.2,.8,1]]};
 it('still opens, without its old shape',async()=>{
  const core=await page('site-workbench-core'),{buildSiteVisual}=await page('site-workbench-geometry');
  const scene=core.createSite();scene.devices=[{id:'a',name:'储能柜',kind:'storage',x:0,z:0,productId:'ESS-C-233',visual:old}];
  const saved=await reopen(scene);expect(saved.devices).toEqual(scene.devices);
  const drawn=buildSiteVisual(T,saved,core.computeLayout(saved),{editor:true});
  let faces=0;drawn.root.getObjectByName('device:a').traverse((mesh:any)=>{if(mesh.isMesh&&mesh.geometry.type==='BoxGeometry')faces++;});
  expect(faces).toBeGreaterThan(0);expect(measured(drawn.root.getObjectByName('device:a'))).toEqual([1.387,2.05,1.02]);drawn.dispose();
 });
});
describe('devices without a product',()=>{
 afterEach(()=>{delete (globalThis as any).yhcModels3d;});
 it('look like a usual one of the library',async()=>{
  const {usualDevices}=await page('site-workbench-geometry');
  for(const {model,size} of Object.values<{model:string;size:number[]}>(usualDevices)){
   const found=modelOf(model);expect(found,model).not.toBeNull();expect((found!.body??[found!.size[0]!,found!.size[1]!+Math.min(0,found!.floor),found!.size[2]!]).map((value,at)=>Math.abs(value-size[at]!)<.02),model).toEqual([true,true,true]);
  }
 });
});
