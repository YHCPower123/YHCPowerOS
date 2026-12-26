import {readFileSync} from 'node:fs';
import {flushPromises, mount} from '@vue/test-utils';
import {afterAll,beforeAll,expect,it,vi} from 'vitest';
import {newProductDraft,type ProductRecord} from '../../application/productCatalog';
import type {ProductWorkflow} from '../../application/productWorkflow';
import {models3d} from '../../infrastructure/models3dBridge';
import ProductLibraryPage from './ProductLibraryPage.vue';
import ProductModelView from './ProductModelView.vue';

const record:ProductRecord={productId:'PV-L-650',revision:2,priceVersion:'p1',configurationVersion:'rev-2',ownership:'PLATFORM',status:'PUBLISHED',
 draft:{...newProductDraft('PV_MODULE'),name:'试验组件',model:'PV-L-650',dimensions:{widthMm:'1134',lengthMm:'2382',heightMm:'30'}}};
const unknown:ProductRecord={...record,productId:'NO-MODEL',draft:{...record.draft,model:'NO-MODEL'}};
beforeAll(async()=>{
 vi.stubGlobal('fetch',async(path:string)=>path==='/models3d/library.json'?new Response(readFileSync('public/models3d/library.json','utf8'))
  :new Response('<!doctype html>',{headers:{'content-type':'text/html'}}));
 await models3d.start();
});
afterAll(()=>vi.unstubAllGlobals());
async function open(row:ProductRecord,props:object={}) {
 const workflow={port:{list:async()=>({total:1,items:[row]}),read:async()=>row},selection:async()=>row} as unknown as ProductWorkflow;
 const page=mount(ProductLibraryPage,{props:{workflow,canSelect:true,...props}});
 await flushPromises();return page;
}
async function openDetails(row:ProductRecord) {
 const page=await open(row);
 await page.get('[data-product-details]').trigger('click');await flushPromises();return page;
}
it('shows a product only with its model from the 3D library',async()=>{
 const page=await openDetails(record),model=page.getComponent(ProductModelView).props('model');
 expect(model.id).toBe('PV-L-650');
 expect(page.get('.product-angle-thumbnail img, [data-product-details] img, tbody img').attributes('src')).toBe(`/models3d/thumbs/${model.file}.webp`);
 expect(page.find('svg[data-product-model]').exists()).toBe(false);page.unmount();
});
it('says so when a product has no model and keeps its values and the choice for a project',async()=>{
 const page=await openDetails(unknown);
 expect(page.findComponent(ProductModelView).exists()).toBe(false);
 expect(page.get('[aria-label=产品详情]').text()).toContain('没有 3D 模型');
 expect(page.get('[aria-label=产品详情]').text()).toContain('2382');
 await page.get('[data-close-product]').trigger('click');
 await page.findAll('button').find(button=>button.text()==='用于项目')!.trigger('click');
 await flushPromises();expect(page.emitted('select')?.[0]?.[0]).toMatchObject({productId:'NO-MODEL'});page.unmount();
});
it('never takes the start page of the desktop for a model file',async()=>{
 await expect(models3d.load(models3d.find(record)!)).rejects.toThrow('MODEL_3D_NOT_FOUND');
});
it('visual picker reuses normal selection, limits changes to design and excludes accounts',async()=>{
 const page=await open(record,{forVisual:true});
 expect(page.text()).not.toContain('我的产品');
 await page.get('[data-place-model]').trigger('click');await flushPromises();
 expect(page.emitted('select')?.[0]?.[0]).toEqual(record);page.unmount();
});
