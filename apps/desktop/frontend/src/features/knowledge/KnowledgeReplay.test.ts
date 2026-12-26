import {mount,flushPromises} from '@vue/test-utils';
import {beforeEach,afterEach,expect,it,vi} from 'vitest';
import Replay from '../../../tests/replay/KnowledgeReplay.vue';
import {snapshot,ratio,units,visual} from '../../../tests/replay/knowledge-fixtures';
import KnowledgeWorkspace from './KnowledgeWorkspace.vue';
const invoke=vi.hoisted(()=>vi.fn());
vi.mock('../../infrastructure/desktopBridge',()=>({invokeDesktopCommand:invoke}));
beforeEach(()=>{
 HTMLDialogElement.prototype.showModal=function(){this.setAttribute('open','');};
 HTMLDialogElement.prototype.close=function(){this.removeAttribute('open');};
 invoke.mockReset().mockImplementation(async(command:string)=>{
  if(command==='read_platform_knowledge'||command==='read_public_platform_knowledge')return structuredClone(snapshot);
  if(command==='read_knowledge_image')throw Error('KNOWLEDGE_AUTHORIZATION_REQUIRED');
  throw Error('UNEXPECTED_FIXTURE_COMMAND');
 });
});
afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals();});
const button=(w:any,text:string)=>{const found=w.findAll('button').find((b:any)=>b.text()===text);expect(found,'visible button '+text).toBeTruthy();return found!;};
it('mounts the real conversation, distinct source cards, reader and return without service or account writes',async()=>{
 const w=mount(Replay);
 try{
  expect(w.text()).toContain('确定性合成回包');expect(w.text()).toContain('75%');expect(w.text()).toContain('30%');
  const cards=w.findAll('.knowledge-answer-source');expect(cards).toHaveLength(2);
  await cards[1]!.get('button').trigger('click');await flushPromises();
  expect(w.get('.knowledge-reader h2').text()).toBe(units.title);expect(w.get('.knowledge-reader').text()).toContain(units.text);
  await button(w,'返回同一聊天').trigger('click');await flushPromises();expect(w.findAll('[data-ai-knowledge-answer]')).toHaveLength(1);
  await w.findAll('.knowledge-answer-source')[0]!.get('button').trigger('click');await flushPromises();
  expect(w.get('.knowledge-reader h2').text()).toBe(ratio.title);expect(w.get('.knowledge-reader').text()).toContain(ratio.section);
  expect(invoke.mock.calls.map(c=>c[0]).every(c=>['read_platform_knowledge','read_public_platform_knowledge'].includes(c))).toBe(true);
 }finally{w.unmount();}
});
it('uses real heading links and keeps the exact source version, rejecting stale versions',async()=>{
 const w=mount(Replay);
 try{
  await button(w,'核对电量单位').trigger('click');await flushPromises();expect(w.get('.knowledge-reader h2').text()).toBe(units.title);
  await button(w,'旧引用版本').trigger('click');await flushPromises();
  expect(w.text()).toContain('这篇引用文章暂时无法查看');expect(w.find('.knowledge-reader').exists()).toBe(false);
 }finally{w.unmount();}
});
it('does not manufacture source or media controls for insufficient evidence',async()=>{
 const w=mount(Replay);
 try{await button(w,'缺依据').trigger('click');await flushPromises();expect(w.text()).toContain('当前知识库没有足够依据');expect(w.find('[data-ai-knowledge-answer]').exists()).toBe(false);expect(w.find('.knowledge-answer-media').exists()).toBe(false);expect(w.findAll('button').some(b=>b.text()==='查看原文')).toBe(false);}
 finally{w.unmount();}
});
it('forwards a denied synthetic reference to the existing login event without showing its text',async()=>{
 const denied=structuredClone(snapshot);const card=denied.cards.find(c=>c.id===units.articleId)!;card.visibility='LOGIN';card.canRead=false;card.layers=[];
 invoke.mockImplementation(async(command:string)=>{if(['read_platform_knowledge','read_public_platform_knowledge'].includes(command))return denied;throw Error('UNEXPECTED_FIXTURE_COMMAND');});
 const w=mount(Replay);
 try{await w.findAll('.knowledge-answer-source')[1]!.get('button').trigger('click');await flushPromises();
  expect(w.findComponent(KnowledgeWorkspace).emitted('login')).toHaveLength(1);expect(w.find('.knowledge-reader').exists()).toBe(false);
  expect(invoke.mock.calls.map(c=>c[0]).some(c=>/login|session|grant|purchase|charge/.test(c))).toBe(false);
 }finally{w.unmount();}
});
it('opens the real visual dialog for the bound scene and closes back to the same answer',async()=>{
 vi.stubGlobal('fetch',async()=>new Response('<script src="./typical-scenes.js"></script>'));
 const w=mount(Replay);
 try{await button(w,'3D入口路由').trigger('click');await flushPromises();await w.get('.knowledge-answer-media').trigger('click');await flushPromises();
  const d=w.get('.knowledge-visual-dialog');expect(d.attributes()).toHaveProperty('open');expect(d.get('iframe').attributes('src')).toBe(visual.path);expect(d.get('iframe').attributes('title')).toBe(visual.label);
  await d.get('[aria-label="关闭互动图解"]').trigger('click');await flushPromises();expect(w.get('.knowledge-visual-dialog').attributes()).not.toHaveProperty('open');expect(w.findAll('[data-ai-knowledge-answer]')).toHaveLength(1);
  expect(invoke).not.toHaveBeenCalled();
 }finally{w.unmount();}
});
it('retains the normal original-article action when full-image access is denied',async()=>{
 const w=mount(Replay);
 try{await button(w,'全图模拟拒绝').trigger('click');await flushPromises();await w.get('.knowledge-answer-media').trigger('click');await flushPromises();
  const dialog=w.get('dialog[aria-label="知识库横版总览图"]');expect(dialog.text()).toContain('图片暂不可用，可查看原文。');expect(dialog.get('img').attributes('src')).toBeUndefined();
  expect(w.findAll('.knowledge-answer-source button')).toHaveLength(2);expect(invoke).toHaveBeenCalledWith('read_knowledge_image',{articleId:ratio.articleId,articleVersion:ratio.version,size:'covers'});
 }finally{w.unmount();}
});

it('clears the old source for a denied reference after reading another article',async()=>{
 const denied=structuredClone(snapshot);const card=denied.cards.find(c=>c.id===units.articleId)!;card.visibility='LOGIN';card.canRead=false;card.layers=[];
 invoke.mockImplementation(async(command:string)=>{if(['read_platform_knowledge','read_public_platform_knowledge'].includes(command))return denied;throw Error('UNEXPECTED_FIXTURE_COMMAND');});
 const w=mount(KnowledgeWorkspace,{props:{category:'',connected:false,available:true,requestedCitation:ratio}});
 try{await flushPromises();expect(w.get('.knowledge-reader h2').text()).toBe(ratio.title);await w.setProps({requestedCitation:units});await flushPromises();expect(w.emitted('login')).toHaveLength(1);expect(w.find('.knowledge-reader').exists()).toBe(false);}
 finally{w.unmount();}
});

it('does not resume a superseded denied source after later login',async()=>{
 const denied=structuredClone(snapshot);const locked=denied.cards.find(c=>c.id===units.articleId)!;locked.visibility='LOGIN';locked.canRead=false;locked.layers=[];
 const {audience:_,...readable}=structuredClone(snapshot);const unlocked=readable.cards.find(c=>c.id===units.articleId)!;unlocked.visibility='LOGIN';unlocked.canRead=true;
 let signedIn=false;
 invoke.mockImplementation(async(command:string)=>{if(['read_platform_knowledge','read_public_platform_knowledge'].includes(command))return signedIn?readable:denied;throw Error('UNEXPECTED_FIXTURE_COMMAND');});
 const w=mount(KnowledgeWorkspace,{props:{category:'',connected:false,available:true,requestedCitation:units}});
 try{
  await flushPromises();expect(w.emitted('login')).toHaveLength(1);await w.setProps({requestedCitation:null});
  await w.setProps({requestedCitation:{...ratio,version:999}});await flushPromises();expect(w.text()).toContain('这篇引用文章暂时无法查看');
  await w.setProps({requestedCitation:null});signedIn=true;await w.setProps({connected:true});await flushPromises();
  expect(w.find('.knowledge-reader').exists()).toBe(false);
 }finally{w.unmount();}
});

it.each([units.version,units.version+1,'source-drift'] as const)('resumes a denied citation after login only at its exact version (published %s)',async version=>{
 const denied=structuredClone(snapshot);const locked=denied.cards.find(c=>c.id===units.articleId)!;locked.visibility='LOGIN';locked.canRead=false;locked.layers=[];
 const {audience:_,...readable}=structuredClone(snapshot);const unlocked=readable.cards.find(c=>c.id===units.articleId)!;unlocked.visibility='LOGIN';unlocked.canRead=true;unlocked.version=typeof version==='number'?version:units.version;
 if(version==='source-drift')unlocked.sourceVersion='another-release';
 let signedIn=false;
 invoke.mockImplementation(async(command:string)=>{if(['read_platform_knowledge','read_public_platform_knowledge'].includes(command))return signedIn?readable:denied;throw Error('UNEXPECTED_FIXTURE_COMMAND');});
 const w=mount(KnowledgeWorkspace,{props:{category:'',connected:false,available:true,requestedCitation:units}});
 try{
  await flushPromises();expect(w.emitted('login')).toHaveLength(1);await w.setProps({requestedCitation:null});
  signedIn=true;await w.setProps({connected:true});await flushPromises();
  expect(w.find('.knowledge-reader').exists()).toBe(version===units.version);
  if(version===units.version)expect(w.get('.knowledge-reader h2').text()).toBe(units.title);
  else expect(w.text()).toContain('这篇引用文章暂时无法查看');
 }finally{w.unmount();}
});
