import {flushPromises,mount} from '@vue/test-utils';
import {expect,it,vi} from 'vitest';
import ProductManagementView from './ProductManagementView.vue';
import AccountManagementView from './AccountManagementView.vue';
import {newDraft} from '../api/products';
const api=vi.hoisted(()=>({list:vi.fn(),details:vi.fn(),save:vi.fn(),publish:vi.fn(),stop:vi.fn(),preview:vi.fn(),remove:vi.fn(),scenes:vi.fn(),saveScene:vi.fn(),publishScene:vi.fn(),provision:vi.fn(),accounts:vi.fn().mockResolvedValue({items:[],total:0})}));
it('keeps product operations but removes the account entry moved to independent navigation',async()=>{
 api.list.mockResolvedValue({items:[],total:0});const w=mount(ProductManagementView);await flushPromises();
 expect(w.findAll('nav button').some(b=>b.text()==='产品同步账号')).toBe(false);
 expect(w.find('[data-new-platform-product]').exists()).toBe(true);expect(w.find('input[name=product-brand-filter]').exists()).toBe(true);w.unmount();
});
it('submits the explicit brand to the existing query and retains it on the next page',async()=>{
 api.list.mockResolvedValue({items:[],total:100});api.list.mockClear();
 const w=mount(ProductManagementView);await flushPromises();
 expect(w.find('input[name=product-brand-filter]').exists()).toBe(true);
 await w.get('input[name=product-brand-filter]').setValue('TEST品牌');
 await w.get('.toolbar').trigger('submit');await flushPromises();
 expect(api.list).toHaveBeenLastCalledWith({category:'PV_MODULE',brand:'TEST品牌',search:'',status:'',offset:0});
 await w.findAll('button').find(b=>b.text()==='下一页')!.trigger('click');await flushPromises();
 expect(api.list).toHaveBeenLastCalledWith({category:'PV_MODULE',brand:'TEST品牌',search:'',status:'',offset:50});
 expect(w.get('input[name=product-brand-filter]').element.closest('label')?.textContent).toContain('品牌');
 w.unmount();
});
it('clears the previous brand and page when category or country changes',async()=>{
 api.list.mockResolvedValue({items:[],total:100});api.list.mockClear();
 const w=mount(ProductManagementView);await flushPromises();
 expect(w.find('input[name=product-brand-filter]').exists()).toBe(true);
 await w.get('input[name=product-brand-filter]').setValue('TEST旧分类品牌');
 await w.get('.toolbar').trigger('submit');await flushPromises();
 await w.findAll('button').find(b=>b.text()==='下一页')!.trigger('click');await flushPromises();
 await w.get('.toolbar select').setValue('CABLE');await flushPromises();
 expect((w.get('input[name=product-brand-filter]').element as HTMLInputElement).value).toBe('');
 expect(api.list).toHaveBeenLastCalledWith({category:'MATERIAL',subcategory:'CABLE',search:'',status:'',offset:0});
 await w.get('input[name=product-brand-filter]').setValue('TEST旧国家品牌');
 await w.get('.toolbar').trigger('submit');await flushPromises();
 await w.get('.country select').setValue('VN');await flushPromises();
 expect((w.get('input[name=product-brand-filter]').element as HTMLInputElement).value).toBe('');
 expect(api.list).toHaveBeenLastCalledWith({category:'MATERIAL',subcategory:'CABLE',search:'',status:'',offset:0});
 w.unmount();
});
it('offers Chinese cable and tray filters and resets stale search and pagination with exact canonical queries',async()=>{
 api.list.mockResolvedValue({items:[],total:295});api.list.mockClear();const w=mount(ProductManagementView);await flushPromises();
 const choices=w.get('.toolbar select');expect(choices.text()).toContain('线缆');expect(choices.text()).toContain('桥架');await choices.setValue('CABLE');await flushPromises();expect(api.list).toHaveBeenLastCalledWith({category:'MATERIAL',subcategory:'CABLE',search:'',status:'',offset:0});
 await w.findAll('button').find(b=>b.text()==='下一页')!.trigger('click');await flushPromises();expect(api.list.mock.calls.at(-1)![0].offset).toBe(50);await w.get('.toolbar input').setValue('旧筛选');
 await choices.setValue('TRAY');await flushPromises();expect(api.list).toHaveBeenLastCalledWith({category:'MATERIAL',subcategory:'TRAY',search:'',status:'',offset:0});await choices.setValue('STORAGE');await flushPromises();expect(api.list).toHaveBeenLastCalledWith({category:'STORAGE',search:'',status:'',offset:0});w.unmount();
});
it.each(['CABLE','TRAY'])('keeps existing MATERIAL/%s identity when adding and editing through the Chinese category entry',async subcategory=>{
 const draft=newDraft('MATERIAL');draft.name='既有物料';draft.subcategory=subcategory;draft.price.unitPrice='0';
 const row={productId:'material',revision:1,status:'PUBLISHED',draft};api.list.mockResolvedValue({items:[row],total:1});api.details.mockResolvedValue({draft:row,current:row,source:{}});api.save.mockClear();api.publish.mockClear();api.save.mockResolvedValue({});
 const w=mount(ProductManagementView);await flushPromises();await w.get('.toolbar select').setValue(subcategory);await flushPromises();
 await w.findAll('button').find(b=>b.text()==='编辑')!.trigger('click');await flushPromises();await w.get('[name=product-name]').setValue('编辑保留类别');await w.get('[data-save-platform-product]').trigger('submit');await flushPromises();expect(api.save.mock.calls.at(-1)![0]).toMatchObject({category:'MATERIAL',subcategory,parameters:{kind:'MATERIAL'},price:{unitPrice:'0'}});expect(api.save.mock.calls.at(-1)![1]).toMatchObject({productId:'material',revision:1});
 await w.get('[data-new-platform-product]').trigger('click');await w.get('[name=product-name]').setValue('新增物料');await w.get('[data-save-platform-product]').trigger('submit');await flushPromises();expect(api.save.mock.calls.at(-1)![0]).toMatchObject({category:'MATERIAL',subcategory,parameters:{kind:'MATERIAL'}});expect(api.save.mock.calls.at(-1)![1]).toBeNull();expect(api.publish).not.toHaveBeenCalled();w.unmount();api.save.mockClear();
});
it('stops the published revision while retaining a newer unpublished draft',async()=>{api.list.mockResolvedValue({items:[{productId:'p',revision:2,status:'DRAFT',currentStatus:'PUBLISHED',currentRevision:1,draft:{name:'新草稿',price:{currency:'CNY'}}}],total:1});api.stop.mockResolvedValue({});api.stop.mockClear();const w=mount(ProductManagementView);await flushPromises();const button=w.findAll('button').find(b=>b.text()==='停用')!;expect(button.attributes('disabled')).toBeUndefined();await button.trigger('click');await flushPromises();expect(api.stop).toHaveBeenCalledWith('p',1);w.unmount();});
vi.mock('../api/products',async(importOriginal)=>({...await importOriginal<object>(),productApi:()=>api}));
it('keeps product controls and saves a draft without publishing automatically',async()=>{
 api.list.mockResolvedValue({items:[],total:0});api.scenes.mockResolvedValue([]);api.save.mockResolvedValue({productId:'saved',revision:1});
 const w=mount(ProductManagementView,{attachTo:document.body});await flushPromises();expect(w.text()).not.toContain('产品同步账号');
 await w.get('[data-new-platform-product]').trigger('click');await w.get('input[name=product-name]').setValue('新组件');await w.get('[data-save-platform-product]').trigger('submit');await flushPromises();expect(api.save).toHaveBeenCalledOnce();expect(api.publish).not.toHaveBeenCalled();expect(api.save.mock.calls[0]![0].price.unitPrice).toBeNull();w.unmount();
});
it('requires the fresh delete preview confirmation rather than deleting on click',async()=>{
 const draft={name:'原组件',category:'PV_MODULE',subcategory:'',brand:'',model:'',description:'',parameters:{kind:'PV_MODULE'},dimensions:{},weight:{},price:{currency:'CNY',unitPrice:'0',totalPrice:null,basisQuantity:null,basisUnit:null,taxNote:'',scopeNote:''}};
 const row={productId:'p',revision:2,status:'PUBLISHED',draft};api.list.mockResolvedValue({items:[row],total:1});api.preview.mockResolvedValue({productId:'p',sceneIds:['PV-H-GRID'],previewDigest:'a'.repeat(64)});api.remove.mockResolvedValue({deleted:true});api.remove.mockClear();
 const w=mount(ProductManagementView);await flushPromises();await w.get('[data-delete-platform-product]').trigger('click');await flushPromises();expect(api.remove).not.toHaveBeenCalled();expect(w.get('[role=dialog]').text()).toContain('场景');await w.get('[data-confirm-platform-delete]').trigger('click');await flushPromises();expect(api.remove).toHaveBeenCalledWith('p','a'.repeat(64));w.unmount();
});
it('edits ordered scene products without publishing or changing source rules',async()=>{api.list.mockResolvedValue({items:[{productId:'one',draft:{name:'第一组件',model:'',price:{currency:'CNY'}}},{productId:'two',draft:{name:'第二组件',model:'',price:{currency:'CNY'}}}],total:2});const association={sceneId:'PV-H-GRID',name:'原户用场景',modelCode:'PV',primaryClass:'户用',order:1,sourceVersion:'V1',sourceSha256:'a'.repeat(64),pluginReleaseId:null,roles:{PV_MODULE:['one','two']},manualOnlyProductIds:[],conditions:'原适用条件'};api.scenes.mockResolvedValue([{reference:association,draft:{sceneId:association.sceneId,revision:3,status:'DRAFT',ruleVersion:'r',association},current:null}]);api.saveScene.mockResolvedValue({});api.saveScene.mockClear();api.publishScene.mockClear();const w=mount(ProductManagementView,{props:{view:'scenes'}});await flushPromises();await w.findAll('button').find(b=>b.text()==='设置匹配产品')!.trigger('click');await flushPromises();await w.get('[aria-label="下移产品"]').trigger('click');await w.findAll('[role=dialog] button').find(b=>b.text()==='保存草稿')!.trigger('click');await flushPromises();expect(api.saveScene).toHaveBeenCalledWith({...association,roles:{PV_MODULE:['two','one']}},3);expect(api.publishScene).not.toHaveBeenCalled();w.unmount();});
it('shows an activation value once and does not persist it in browser storage',async()=>{const secret='synthetic-activation-once';api.list.mockResolvedValue({items:[],total:0});api.provision.mockResolvedValue({user:{userId:'synthetic-user',loginName:'test-account',displayName:'账号'},activationToken:secret});const w=mount(AccountManagementView);await flushPromises();const form=w.get('[data-account-provision]');const fields=form.findAll('input');await fields[0]!.setValue('test-account');await fields[1]!.setValue('账号');await form.trigger('submit');await flushPromises();expect(w.get('.activation input').element.getAttribute('value')??(w.get('.activation input').element as HTMLInputElement).value).toBe(secret);expect(JSON.stringify(window.localStorage)+JSON.stringify(window.sessionStorage)).not.toContain(secret);await w.findAll('button').find(b=>b.text()==='关闭激活码')!.trigger('click');expect(w.find('.activation').exists()).toBe(false);w.unmount();});
it('contains focus and closes a delete confirmation with Escape without deleting',async()=>{api.list.mockResolvedValue({items:[{productId:'p',revision:1,status:'PUBLISHED',draft:{name:'组件',price:{currency:'CNY'}}}],total:1});api.preview.mockResolvedValue({productId:'p',sceneIds:[],previewDigest:'a'.repeat(64)});api.remove.mockClear();const w=mount(ProductManagementView,{attachTo:document.body});await flushPromises();await w.get('[data-delete-platform-product]').trigger('click');await flushPromises();const dialog=w.get('[role=dialog]');expect(dialog.element.contains(document.activeElement)).toBe(true);await dialog.trigger('keydown',{key:'Escape'});expect(w.find('[role=dialog]').exists()).toBe(false);expect(api.remove).not.toHaveBeenCalled();w.unmount();});

it('shows parameters without the retired product gallery',async()=>{
 const draft=newDraft('PV_MODULE');draft.name='中性组件';draft.model='PV-L-650';
 const row={productId:'PV-L-650',revision:1,status:'PUBLISHED',configurationVersion:'v1',draft};
 api.list.mockResolvedValue({items:[row],total:1});api.details.mockResolvedValue({draft:row,current:row});
 const w=mount(ProductManagementView,{global:{stubs:{ProductImageGallery:true}}});await flushPromises();
 await w.get('[data-platform-product-details]').trigger('click');await flushPromises();
 const dialog=w.get('[aria-label="产品详情"]');
 expect(dialog.findComponent({name:'ProductImageGallery'}).exists()).toBe(false);
 expect(dialog.find('img').exists()).toBe(false);expect(dialog.text()).toContain('暂无 3D 模型');
 expect(dialog.text()).toContain('基本资料');expect(dialog.find('form').exists()).toBe(false);
 await dialog.trigger('keydown',{key:'Escape'});expect(w.find('[aria-label="产品详情"]').exists()).toBe(false);w.unmount();
});
