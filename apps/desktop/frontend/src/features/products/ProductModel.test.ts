import {flushPromises, mount} from '@vue/test-utils';
import {it,expect} from 'vitest';
import {newProductDraft,type ProductRecord} from '../../application/productCatalog';
import type {ProductWorkflow} from '../../application/productWorkflow';
import ProductLibraryPage from './ProductLibraryPage.vue';

const record:ProductRecord={productId:'T-650',revision:2,priceVersion:'p1',configurationVersion:'rev-2',ownership:'PLATFORM',status:'PUBLISHED',
 draft:{...newProductDraft('PV_MODULE'),name:'试验组件',model:'T-650',dimensions:{widthMm:'1134',lengthMm:'2382',heightMm:'30'}}};
async function openDetails(row:ProductRecord) {
 const workflow={port:{list:async()=>({total:1,items:[row]}),read:async()=>row},selection:async()=>row} as unknown as ProductWorkflow;
 const page=mount(ProductLibraryPage,{props:{workflow,canSelect:true}});
 await flushPromises();
 await page.get('[data-product-details]').trigger('click');await flushPromises();return page;
}
it('details open on the SKU model and permit rotation, zoom without an old photo action',async()=>{
 const page=await openDetails(record);
 const svg=page.get('section[aria-label="产品详情"] svg[data-product-model]');
 expect(svg.attributes('data-product-model')).toBe('T-650@rev-2/v1');
 const before=svg.get('polygon').attributes('points');
 await svg.trigger('keydown',{key:'ArrowRight'});expect(svg.get('polygon').attributes('points')).not.toBe(before);
 const rotated=svg.get('polygon').attributes('points');
 await svg.trigger('wheel',{deltaY:-100});expect(svg.get('polygon').attributes('points')).not.toBe(rotated);
 expect(page.find('[data-original-images],img,.product-image-gallery').exists()).toBe(false);
 await page.get('[data-close-product]').trigger('click');expect(page.get('[data-product-details]').attributes('disabled')).toBeUndefined();page.unmount();
});
it('ambiguous dimensions preserve product detail and the original selection path',async()=>{
 const page=await openDetails({...record,draft:{...record.draft,dimensions:{text:'同左'}}});
 expect(page.find('svg[data-product-model]').exists()).toBe(false);expect(page.text()).toContain('同左');
 expect(page.get('[aria-label=产品详情]').text()).toContain('暂无 3D 模型');
 expect(page.find('img,.product-image-gallery').exists()).toBe(false);
 await page.get('[data-close-product]').trigger('click');
 await page.findAll('button').find(button=>button.text()==='用于项目')!.trigger('click');
 await flushPromises();expect(page.emitted('select')?.[0]?.[0]).toMatchObject({productId:'T-650'});page.unmount();
});

it('visual picker reuses normal selection, limits changes to design and excludes accounts',async()=>{
 const workflow={port:{list:async()=>({total:1,items:[record]}),read:async()=>record},selection:async()=>record} as unknown as ProductWorkflow;
 const page=mount(ProductLibraryPage,{props:{workflow,canSelect:true,forVisual:true}});
 await flushPromises();expect(page.text()).not.toContain('我的产品');
 await page.get('[data-place-model]').trigger('click');await flushPromises();
 expect(page.emitted('select')?.[0]?.[0]).toEqual(record);page.unmount();
});
