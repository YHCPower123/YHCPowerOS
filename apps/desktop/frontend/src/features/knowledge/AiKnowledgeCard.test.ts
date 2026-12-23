import { mount, flushPromises } from '@vue/test-utils';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import AiKnowledgeCard from './AiKnowledgeCard.vue';
import type { HomeAiAnswer } from '../../application/homeConversation';
const invoke=vi.hoisted(()=>vi.fn());
vi.mock('../../infrastructure/desktopBridge',()=>({invokeDesktopCommand:invoke}));
const citation={articleId:'SYNTHETIC-ARTICLE',title:'合成逆变器说明',version:2,sourceVersion:'test',excerptId:'part-1',section:'作用',text:'合成摘录：直流转交流。',sources:[]};
const answer:HomeAiAnswer={kind:'KNOWLEDGE',text:'逆变器把直流电转换为交流电。',citations:[citation],knowledgeMedia:[{articleId:citation.articleId,version:2,excerptId:'part-1',thumbnail:'/knowledge-v2/assets/thumbs/test-landscape.jpg',image:'/knowledge-v2/assets/covers/test-landscape.jpg'}]};
beforeEach(()=>{
 invoke.mockReset();invoke.mockResolvedValue(new Uint8Array([255,216,255,224,255,217]).buffer);
 vi.stubGlobal('URL',Object.assign(URL,{createObjectURL:vi.fn(()=> 'blob:controlled-knowledge-image'),revokeObjectURL:vi.fn()}));
 HTMLDialogElement.prototype.showModal=function(){this.setAttribute('open','');};
 HTMLDialogElement.prototype.close=function(){this.removeAttribute('open');};
});
afterEach(()=>vi.restoreAllMocks());
it('puts the answer first and exposes one original-article action per exact source version',async()=>{
 const w=mount(AiKnowledgeCard,{props:{answer:{...answer,citations:[citation,{...citation,excerptId:'part-2',section:'适用边界'}]},brandName:'源和储',visuals:[],available:true,connected:true}});
 try{
  const buttons=w.findAll('button').filter(b=>b.text()==='查看原文');
  expect(buttons).toHaveLength(1);expect(buttons[0]!.element.closest('details')).toBeNull();
  expect(w.get('section').text().indexOf(answer.text)).toBeLessThan(w.get('section').text().indexOf('合成逆变器说明'));
  await buttons[0]!.trigger('click');expect(w.emitted('openReference')?.[0]).toEqual([citation]);
  await w.get('details button').trigger('click');
  expect(w.emitted('openReference')?.[1]).toEqual([expect.objectContaining({excerptId:'part-2'})]);
 }finally{w.unmount();}
});
it('recovers a failed WebView thumbnail through the native article-bound reader',async()=>{
 const w=mount(AiKnowledgeCard,{props:{answer,brandName:'源和储',visuals:[],available:true,connected:true}});
 try{
  await w.get('aside img').trigger('error');await flushPromises();
  expect(invoke).toHaveBeenCalledWith('read_knowledge_image',{articleId:citation.articleId,articleVersion:2,size:'thumbs'});
  expect(w.get('aside img').attributes('src')).toBe('blob:controlled-knowledge-image');
 }finally{w.unmount();}
});
it('keeps the original image protected when native permission is denied',async()=>{
 invoke.mockRejectedValue(Error('KNOWLEDGE_AUTHORIZATION_REQUIRED'));
 const w=mount(AiKnowledgeCard,{props:{answer,brandName:'源和储',visuals:[],available:true,connected:true}});
 try{
  await w.get('aside button').trigger('click');await flushPromises();
  expect(invoke).toHaveBeenCalledWith('read_knowledge_image',{articleId:citation.articleId,articleVersion:2,size:'covers'});
  expect(w.find('dialog img[src="/knowledge-v2/assets/covers/test-landscape.jpg"]').exists()).toBe(false);
  expect(w.text()).toContain('图片暂不可用');
 }finally{w.unmount();}
});
