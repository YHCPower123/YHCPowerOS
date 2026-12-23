import { describe, expect, it, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import KnowledgeDemo from './KnowledgeDemo.vue';
const base={path:'/knowledge-v2/demos/04-storage.html',caption:'Test',active:true};
describe('knowledge demo resource scope',()=>{
  it('uses the original public demo only for a guest article',()=>{
    const view=mount(KnowledgeDemo,{props:base});
    expect(view.get('iframe').attributes('src')).toBe(base.path);
    expect(view.get('iframe').attributes('sandbox')).toBe('allow-scripts');view.unmount();
  });
  it('binds login media to article and exact revision without same-origin sandbox permission',async()=>{
    const view=mount(KnowledgeDemo,{props:{...base,articleId:'ES-GUIDE',articleVersion:8,protectedMedia:true,clip:'intro'}});
    expect(view.get('iframe').attributes('src')).toBe('http://knowledge-basic.localhost/reader/ES-GUIDE/8/demos/04-storage.html?clip=intro');
    expect(view.get('iframe').attributes('sandbox')).toBe('allow-scripts');
    await view.setProps({articleVersion:9});expect(view.get('iframe').attributes('src')).toContain('/9/');view.unmount();
  });
  it('requires the current account epoch for member media and rejects undeclared URLs',()=>{
    const view=mount(KnowledgeDemo,{props:{...base,articleId:'ES-GUIDE',articleVersion:8,protectedMedia:true,memberMedia:true,accountEpoch:12}});
    expect(view.get('iframe').attributes('src')).toBe('http://knowledge-basic.localhost/member/12/ES-GUIDE/8/demos/04-storage.html');view.unmount();
    const invalid=mount(KnowledgeDemo,{props:{...base,path:'https://unapproved.invalid/demo.html',protectedMedia:true}});
    expect(invalid.find('iframe').exists()).toBe(false);invalid.unmount();
  });
  it('reads the released file from the site itself in the browser edition',()=>{
    vi.stubEnv('VITE_WEB_EDITION','1');
    const view=mount(KnowledgeDemo,{props:{...base,articleId:'ES-GUIDE',articleVersion:8,protectedMedia:true,clip:'intro'}});vi.unstubAllEnvs();
    expect(view.get('iframe').attributes('src')).toBe('/knowledge-v2/demos/04-storage.html?clip=intro');
    expect(view.get('iframe').attributes('sandbox')).toBe('allow-scripts allow-same-origin');view.unmount();
  });
});
