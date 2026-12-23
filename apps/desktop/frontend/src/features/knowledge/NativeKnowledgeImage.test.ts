import {flushPromises,mount} from '@vue/test-utils';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import NativeKnowledgeImage from './NativeKnowledgeImage.vue';
const {invoke}=vi.hoisted(()=>({invoke:vi.fn()}));
vi.mock('../../infrastructure/desktopBridge',()=>({invokeDesktopCommand:invoke}));
const makeURL=vi.fn(()=> 'blob:protected-reader'),revokeURL=vi.fn();
const props={path:'/knowledge-v2/assets/covers/es-guide-landscape.jpg',articleId:'ES-GUIDE',articleVersion:1,size:'covers' as const,available:true,connected:true};
beforeEach(()=>{const Original=globalThis.URL;vi.stubGlobal('URL',class extends Original{static createObjectURL=makeURL;static revokeObjectURL=revokeURL;});makeURL.mockClear();revokeURL.mockClear();invoke.mockReset();});
afterEach(()=>vi.unstubAllGlobals());
it('login-only bundled originals have no public URL and use the verified native reader',async()=>{
 invoke.mockResolvedValue(new Uint8Array([255,216,255,224,255,217]).buffer);
 const w=mount(NativeKnowledgeImage,{props:{...props,privateOriginal:true}});expect(w.attributes('src')).toBeUndefined();await flushPromises();
 expect(invoke).toHaveBeenCalledWith('read_knowledge_image',expect.objectContaining({articleId:'ES-GUIDE',articleVersion:1}));
 expect(w.attributes('src')).toBe('blob:protected-reader');await w.setProps({available:false});expect(w.attributes('src')).toBeUndefined();w.unmount();
});
it('member images only use the live account channel and never the bundled relative path',async()=>{
 invoke.mockResolvedValue(new Uint8Array([255,216,255,224,255,217]).buffer);
 const w=mount(NativeKnowledgeImage,{props:{...props,member:true,accountEpoch:3}});
 expect(w.attributes('src')).toBeUndefined();await flushPromises();
 expect(invoke).toHaveBeenCalledWith('read_member_knowledge_image',expect.objectContaining({accountEpoch:3,articleId:'ES-GUIDE',articleVersion:1}));
 expect(w.attributes('src')).toBe('blob:protected-reader');
 await w.setProps({connected:false});await flushPromises();expect(w.attributes('src')).toBeUndefined();expect(revokeURL).toHaveBeenCalled();w.unmount();
});
it('membership refusal never falls back to a public or cached original image',async()=>{
 invoke.mockRejectedValue('KNOWLEDGE_MEMBERSHIP_REQUIRED');const w=mount(NativeKnowledgeImage,{props:{...props,member:true,accountEpoch:3}});
 await flushPromises();expect(w.attributes('src')).toBeUndefined();expect(makeURL).not.toHaveBeenCalled();w.unmount();
});
it('leaves a working embedded image unchanged without a network fallback',async()=>{const w=mount(NativeKnowledgeImage,{props});try{await w.trigger('load');expect(w.attributes('src')).toBe(props.path);expect(invoke).not.toHaveBeenCalled();}finally{w.unmount();}});
it('does not show a late private response after sign-out',async()=>{let complete!:(value:ArrayBuffer)=>void;invoke.mockReturnValue(new Promise(resolve=>{complete=resolve;}));const w=mount(NativeKnowledgeImage,{props});try{await w.trigger('error');await w.setProps({connected:false});complete(new Uint8Array([255,216,255,224,255,217]).buffer);await flushPromises();expect(w.attributes('src')).toBe(props.path);expect(makeURL).not.toHaveBeenCalled();}finally{w.unmount();}});
it('retires private image memory when article version or identity availability changes',async()=>{invoke.mockResolvedValue(new Uint8Array([255,216,255,224,255,217]).buffer);const w=mount(NativeKnowledgeImage,{props});try{await w.trigger('error');await flushPromises();expect(w.attributes('src')).toBe('blob:protected-reader');await w.setProps({articleVersion:2});expect(w.attributes('src')).toBe(props.path);expect(revokeURL).toHaveBeenCalledWith('blob:protected-reader');}finally{w.unmount();}});
it.each([new TextEncoder().encode('<html>fallback</html>').buffer,Promise.reject])('never displays invalid or denied image bytes',async value=>{if(typeof value==='function')invoke.mockRejectedValue(Error('LOOPBACK_HTTP_401'));else invoke.mockResolvedValue(value);const w=mount(NativeKnowledgeImage,{props});try{await w.trigger('error');await flushPromises();await w.trigger('error');await flushPromises();expect(w.attributes('src')).toBe(props.path);expect(makeURL).not.toHaveBeenCalled();expect(invoke).toHaveBeenCalledTimes(1);}finally{w.unmount();}});
