import {existsSync,readFileSync} from 'node:fs';
import {flushPromises, mount} from '@vue/test-utils';
import {afterAll,beforeAll,expect,it,vi} from 'vitest';
import {scenePage,shippedScenes,shownScenes} from '../../../../../../packages/ui-components/src/model3d/scenes';
import {models3d} from '../../infrastructure/models3dBridge';
import {contentArrivals} from '../../infrastructure/siteContent';
import ProductModelView from '../products/ProductModelView.vue';
import ModelLibraryPage from './ModelLibraryPage.vue';
import SceneFrame from './SceneFrame.vue';
import ScenesPage from './ScenesPage.vue';

const library=readFileSync('public/models3d/library.json','utf8'),count=(JSON.parse(library) as {models:object[]}).models.length;
const startPage='<!doctype html><div id="app"></div>';
let present=true;
beforeAll(async()=>{
 vi.stubGlobal('fetch',async(path:string)=>path==='/models3d/library.json'?new Response(library)
  :new Response(present&&path.startsWith('/visual-v62/typical-scenes.html')?readFileSync('public/visual-v62/typical-scenes.html','utf8'):startPage,{headers:{'content-type':'text/html'}}));
 await models3d.start();
});
afterAll(()=>vi.unstubAllGlobals());

it('lists every model, finds one by its name or product and opens it',async()=>{
 const page=mount(ModelLibraryPage);await flushPromises();
 expect(page.get('.groups button').text()).toBe('全部 '+count);
 expect(page.findAll('[data-model]')).toHaveLength(24);
 await page.get('input').setValue('ess-c-233');
 expect(page.findAll('[data-model]').map(card=>card.attributes('data-model'))).toContain('ESS-C-233');
 await page.get('[data-model=ESS-C-233]').trigger('click');
 expect(page.getComponent(ProductModelView).props('model').id).toBe('ESS-C-233');
 await page.get('header button').trigger('click');
 await page.get('input').setValue('没有这个');
 expect(page.text()).toContain('没有找到');page.unmount();
});
it('has a picture and a page for every scene, and follows what the admin published',()=>{
 const page=readFileSync('public/visual-v62/typical-scenes.js','utf8')+readFileSync('public/visual-v62/scene-plans.js','utf8')+readFileSync('public/visual-v62/assets/typical-scenes/scenes.json','utf8');
 for(const {id,page:name} of shippedScenes){
  // The pictures are not part of the public source.
  if(existsSync('public/visual-v62/previews'))expect(existsSync(`public/visual-v62/previews/${id}.webp`),id).toBe(true);
  expect(page.includes(name),name).toBe(true);
 }
 expect(shownScenes([{id:'wind-farm',name:'山地风电',hidden:false},{id:'pv-assets',name:'电站',hidden:true},{id:'later',name:'以后的场景',hidden:false}])).toEqual([{id:'wind-farm',name:'山地风电'}]);
 expect(shownScenes()).toHaveLength(shippedScenes.length);
});
it('opens a scene, and says so when it is not on this computer',async()=>{
 const page=mount(ScenesPage);await flushPromises();
 await page.get('[data-scene=typical-house]').trigger('click');await flushPromises();
 expect(page.get('iframe').attributes('src')).toBe(scenePage('typical-house'));page.unmount();
 present=false;
 const frame=mount(SceneFrame,{props:{path:scenePage('wind-farm'),label:'风电场'}});await flushPromises();
 expect(frame.find('iframe').exists()).toBe(false);expect(frame.text()).toContain('还没有下载');
 await frame.get('button').trigger('click');await flushPromises();expect(frame.find('iframe').exists()).toBe(false);
 // The files arrive while the page is open.
 present=true;contentArrivals.value++;await flushPromises();
 expect(frame.find('iframe').exists()).toBe(true);frame.unmount();
});
