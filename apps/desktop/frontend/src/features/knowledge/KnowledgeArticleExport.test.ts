import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import KnowledgeArticleExport from './KnowledgeArticleExport.vue';
const { invoke, word }=vi.hoisted(()=>({invoke:vi.fn(),word:vi.fn()}));
vi.mock('../../infrastructure/desktopBridge',()=>({invokeDesktopCommand:invoke}));
vi.mock('./knowledgeExport',()=>({knowledgeWord:word}));
const source={article:{id:'TEST-READ',title:'合成文章',version:1},sourceSha256:'a'.repeat(64),points:300};
beforeEach(()=>{
  vi.clearAllMocks();
  HTMLDialogElement.prototype.showModal=function(){this.open=true;};
  HTMLDialogElement.prototype.close=function(){this.open=false;};
  invoke.mockImplementation(async(name:string)=>name==='read_knowledge_export_source'?source:null);
  word.mockResolvedValue(new ArrayBuffer(1));
});
describe('knowledge export confirmation',()=>{
  it('refuses a server revision different from the article being read',async()=>{
    invoke.mockImplementation(async(name:string)=>name==='read_knowledge_export_source'?{...source,article:{...source.article,version:2}}:null);
    const view=mount(KnowledgeArticleExport,{props:{articleId:'TEST-READ',articleVersion:1,accountEpoch:1,brandName:'Test',connected:true}});
    await flushPromises();await view.get('button').trigger('click');await flushPromises();
    expect((view.get('dialog').element as HTMLDialogElement).open).toBe(false);
    expect(word).not.toHaveBeenCalled();
    expect(invoke.mock.calls.some(([name])=>name==='save_knowledge_export')).toBe(false);
    view.unmount();
  });
  it('refuses a source version different from the article being read',async()=>{
    invoke.mockImplementation(async(name:string)=>name==='read_knowledge_export_source'?{...source,article:{...source.article,sourceVersion:'release-04'}}:null);
    const view=mount(KnowledgeArticleExport,{props:{articleId:'TEST-READ',articleVersion:1,sourceVersion:'release-03',accountEpoch:1,brandName:'Test',connected:true}});
    await flushPromises();await view.get('button').trigger('click');await flushPromises();
    expect((view.get('dialog').element as HTMLDialogElement).open).toBe(false);
    expect(word).not.toHaveBeenCalled();
    expect(invoke.mock.calls.some(([name])=>name==='save_knowledge_export')).toBe(false);
    view.unmount();
  });
  it('refuses a source fingerprint different from the article being read',async()=>{
    invoke.mockImplementation(async(name:string)=>name==='read_knowledge_export_source'?{...source,article:{...source.article,sourceVersion:'release-03'}}:null);
    const view=mount(KnowledgeArticleExport,{props:{articleId:'TEST-READ',articleVersion:1,sourceVersion:'release-03',article:{...source.article,sourceVersion:'release-03',summary:'改变的正文'},accountEpoch:1,brandName:'Test',connected:true}});
    await flushPromises();await view.get('button').trigger('click');await flushPromises();
    expect((view.get('dialog').element as HTMLDialogElement).open).toBe(false);
    expect(word).not.toHaveBeenCalled();
    expect(invoke.mock.calls.some(([name])=>name==='save_knowledge_export')).toBe(false);
    view.unmount();
  });
  it('shows the authoritative 300 point quote, cancel never saves',async()=>{
    const view=mount(KnowledgeArticleExport,{props:{articleId:'TEST-READ',articleVersion:1,accountEpoch:1,brandName:'合成',connected:true}});
    await flushPromises();await view.get('button').trigger('click');await flushPromises();
    expect(view.text()).toContain('本次使用 300 源力点');
    await view.findAll('dialog button')[0]!.trigger('click');
    expect(word).not.toHaveBeenCalled();
    expect(invoke.mock.calls.some(([name])=>name==='save_knowledge_export')).toBe(false);
    view.unmount();
  });
  it('discards a quote that completes after switching article or account',async()=>{
    let resolve!:(value:unknown)=>void;
    invoke.mockImplementation((name:string)=>name==='read_knowledge_export_source'?new Promise(r=>resolve=r):Promise.resolve(null));
    const view=mount(KnowledgeArticleExport,{props:{articleId:'TEST-READ',articleVersion:1,accountEpoch:1,brandName:'合成',connected:true}});
    await flushPromises();await view.get('button').trigger('click');
    await view.setProps({articleId:'OTHER',accountEpoch:2});resolve(source);await flushPromises();
    expect((view.get('dialog').element as HTMLDialogElement).open).toBe(false);
    expect(word).not.toHaveBeenCalled();
    expect((view.get('button').element as HTMLButtonElement).disabled).toBe(false);
    const next={...source,article:{...source.article,id:'OTHER'}};
    invoke.mockImplementation(async(name:string)=>name==='read_knowledge_export_source'?next:null);
    await view.get('button').trigger('click');await flushPromises();
    expect((view.get('dialog').element as HTMLDialogElement).open).toBe(true);
    await view.findAll('dialog button')[1]!.trigger('click');await flushPromises();
    expect(invoke.mock.calls.some(([name])=>name==='save_knowledge_export')).toBe(true);
    view.unmount();
  });
  it('confirmed save keeps version/hash/price and treats canceled file dialog as no settlement',async()=>{
    const view=mount(KnowledgeArticleExport,{props:{articleId:'TEST-READ',articleVersion:1,accountEpoch:7,brandName:'合成',connected:true}});
    await flushPromises();await view.get('button').trigger('click');await flushPromises();
    await view.findAll('dialog button')[1]!.trigger('click');await flushPromises();
    const call=invoke.mock.calls.find(([name])=>name==='save_knowledge_export')!;
    expect(call[2].headers).toMatchObject({'x-yhc-account-epoch':'7','x-yhc-export-max-points':'300','x-yhc-article-version':'1','x-yhc-source-sha256':'a'.repeat(64)});
    expect(view.text()).toContain('未发起本次结算');view.unmount();
  });
});
