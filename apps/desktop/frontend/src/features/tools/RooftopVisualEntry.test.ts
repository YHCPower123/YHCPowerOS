import { flushPromises, mount } from "@vue/test-utils";
import { beforeEach, expect, it, vi } from "vitest";
import RooftopVisualEntry from "./RooftopVisualEntry.vue";
import type {SiteVisualFraming, SiteVisualSceneFacts} from "../../infrastructure/siteVisualAi";

const { status, render, persist, acquire, native } = vi.hoisted(() => ({
  acquire:vi.fn(async()=>()=>{}),
  native:{enabled:false,handler:null as null|((e:{preventDefault():void})=>void),close:vi.fn(async()=>{}),unlisten:vi.fn()},
  persist: vi.fn(async () => 'saved-revision'),
  status: vi.fn(async () => ({
    renderDestination: "Test renderer",
    renderGeometryReferences: true,
    renderSceneFacts: true,
    billing: { ruleRevision: 2, renderMaxPoints: 600 },
  })),
  render: vi.fn(async (_request: unknown) => ({ image: "data:image/png;base64,BA==" })),
}));

vi.mock("../../infrastructure/projectVisuals", () => ({
  readSiteDesign: async () => undefined,
  readSiteDesignVersioned: async () => ({design: undefined, revision: null}),
  saveSiteDesignIfCurrent: persist,
  saveSiteDesign: vi.fn(),
  visualScope: () => "test",
}));

vi.mock("../../infrastructure/siteVisualAi", () => ({
  createSiteVisualAiTransport: () => ({ status, render }),
}));
vi.mock('../../infrastructure/siteExitSave',async()=>{
 const module=await vi.importActual<{createExitSave:unknown}>('../../../public/visual-v62/site-exit-save.js');
 return {createSiteExitSave:module.createExitSave,acquireSiteExitLease:acquire};
});
vi.mock('../../infrastructure/desktopBridge',()=>({isNativeDesktop:()=>native.enabled}));
vi.mock('@tauri-apps/api/window',()=>({getCurrentWindow:()=>({close:native.close,onCloseRequested:async(handler:typeof native.handler)=>{native.handler=handler;return native.unlisten;}})}));

beforeEach(() => {vi.clearAllMocks();localStorage.clear();native.enabled=false;native.handler=null;});

type RenderProvider = {
  confirm: () => boolean;
  billing: { ruleRevision: number; points: number };
  geometryReferences: boolean;
  sceneFacts: boolean;
  render(request: { image: Blob; framing?: SiteVisualFraming<Blob> },
    onSubmitted?: () => void): Promise<Blob>;
};

function mountEditor() {
  const entry = mount(RooftopVisualEntry, { props: { accountEpoch: 1 }, attachTo: document.body });
  const iframe = entry.get("iframe");
  const editor = iframe.element.contentWindow as Window & typeof globalThis & {
    yhcV62Editor: { loadDesign: () => Promise<void> };
    yhcSiteRenderProvider?: RenderProvider;
  };
  editor.yhcV62Editor = { loadDesign: vi.fn(async () => {}) };
  return { entry, editor, async load() { await iframe.trigger("load"); await flushPromises(); } };
}

it("announces the desktop renderer with its geometry capability and existing quote", async () => {
  const { entry, editor, load } = mountEditor();
  try {
    const providerReady = vi.fn();
    editor.addEventListener("yhc-v62-render-provider-ready", providerReady);
    await load();

    expect(providerReady).toHaveBeenCalledWith(expect.any(editor.Event));
    expect(editor.yhcSiteRenderProvider?.geometryReferences).toBe(true);
    expect(editor.yhcSiteRenderProvider?.sceneFacts).toBe(true);
    expect(editor.yhcSiteRenderProvider?.confirm()).toBe(true);
    expect(editor.yhcSiteRenderProvider?.billing).toEqual({ ruleRevision: 2, points: 600 });
  } finally {
    entry.unmount();
  }
});

it.each([false, true])("encodes the main image and geometry references with photo sharing set to %s", async (sharePhoto) => {
  const { entry, editor, load } = mountEditor();
  try {
    await load();
    const image = new Blob(["main"], { type: "image/png" });
    const standardView = new Blob(["standard"], { type: "image/png" });
    const regions = new Blob(["regions"], { type: "image/png" });
    const photo = new Blob(["photo"], { type: "image/jpeg" });
    const sceneFacts: SiteVisualSceneFacts = {calibrated: true, arrays: [],
      buildings: [{widthM: 24, depthM: 16, eaveM: 7, roof: "gable", roofPitchDeg: 12}]};
    await editor.yhcSiteRenderProvider?.render({ image, framing: { standardView, regions, sceneFacts, ...(sharePhoto && { photo }) } });
    expect(render).toHaveBeenCalledWith({
      image: "data:image/png;base64,bWFpbg==",
      framing: {
        standardView: "data:image/png;base64,c3RhbmRhcmQ=",
        regions: "data:image/png;base64,cmVnaW9ucw==",
        sceneFacts,
        ...(sharePhoto && { photo: "data:image/jpeg;base64,cGhvdG8=" }),
      },
    });
  } finally {
    entry.unmount();
  }
});

it("does not submit or advance progress when the editor closes during image encoding", async () => {
  const { entry, editor, load } = mountEditor();
  await load();
  const image = new Blob(["main"], { type: "image/png" });
  const onSubmitted = vi.fn();
  const pending = editor.yhcSiteRenderProvider?.render({ image }, onSubmitted);
  entry.unmount();

  await expect(pending).rejects.toThrow("已切换设计。");
  expect(render).not.toHaveBeenCalled();
  expect(onSubmitted).not.toHaveBeenCalled();
});

it('removes manual save and persists one changed editor only on controlled return',async()=>{
 const {entry,editor,load}=mountEditor();
 const design={version:1,draft:{schema:'yhc.site.canvas.v1'},capacity:{pvKw:null,moduleCount:0,qualified:false}};
 Object.assign(editor.yhcV62Editor,{getDesign:vi.fn(async()=>design)});
 try{
  await load();expect(entry.text()).not.toContain('保存设计与成果');
  for(let i=0;i<5;i++)editor.dispatchEvent(new editor.Event('yhc-v62-change'));
  await flushPromises();expect(persist).not.toHaveBeenCalled();
  await entry.findAll('button').find(b=>b.text()==='返回工具库')!.trigger('click');await flushPromises();
  expect(persist).toHaveBeenCalledExactlyOnceWith('test',design,null,expect.any(Function));
  expect(entry.emitted('back')).toHaveLength(1);
 }finally{entry.unmount();}
});

it('does not write an untouched editor on return',async()=>{
 const {entry,editor,load}=mountEditor();const capture=vi.fn();Object.assign(editor.yhcV62Editor,{getDesign:capture});
 try{await load();await entry.findAll('button').find(b=>b.text()==='返回工具库')!.trigger('click');await flushPromises();
  expect(persist).not.toHaveBeenCalled();expect(capture).not.toHaveBeenCalled();expect(entry.emitted('back')).toHaveLength(1);
 }finally{entry.unmount();}
});
it('creates from the same guarded saved design then leaves without a second write',async()=>{
 const {entry,editor,load}=mountEditor();const design={version:1,draft:{schema:'yhc.site.canvas.v1'},capacity:{pvKw:null,moduleCount:0,qualified:false}};
 Object.assign(editor.yhcV62Editor,{getDesign:vi.fn(async()=>design)});
 try{await load();editor.dispatchEvent(new editor.Event('yhc-v62-change'));
  await entry.findAll('button').find(b=>b.text()==='用此设计创建项目')!.trigger('click');await flushPromises();
  expect(persist).toHaveBeenCalledExactlyOnceWith('test',design,null,expect.any(Function));expect(entry.emitted('createProject')).toEqual([[design]]);
  (entry.vm as unknown as {creationSettled(s:string):void}).creationSettled('created');
  await flushPromises();
  await entry.findAll('button').find(b=>b.text()==='返回工具库')!.trigger('click');await flushPromises();
  expect(persist).toHaveBeenCalledTimes(1);expect(entry.emitted('back')).toHaveLength(1);
 }finally{entry.unmount();}
});
it.each([true,false])('keeps a conflicting or failed durable=%s draft without trapping or writing the project',async durable=>{
 const key='yhc.site.pending-exit.v1.'+encodeURIComponent('test');
 const raw=JSON.stringify({format:1,scope:'test',sequence:1,baseRevision:durable?'old':null,durable,owner:'old'});localStorage.setItem(key,raw);
 const {entry,load}=mountEditor();
 try{expect(entry.get('iframe').attributes()).toHaveProperty('inert');await load();
  expect(entry.get('iframe').attributes()).toHaveProperty('inert');
  await entry.findAll('button').find(b=>b.text()==='恢复没有保存的设计')!.trigger('click');await flushPromises();
  expect(entry.get('iframe').attributes()).toHaveProperty('inert');
  await entry.findAll('button').find(b=>b.text()==='保留设计并返回')!.trigger('click');await flushPromises();
  expect(persist).not.toHaveBeenCalled();expect(entry.emitted('back')).toHaveLength(1);expect(localStorage.getItem(key)).toBe(raw);
 }finally{entry.unmount();}
});
it('tells the editor where the project lies, as far as its region is known',async()=>{
 const {entry,editor,load}=mountEditor();
 try{
  await entry.setProps({region:['浙江省','杭州市','余杭区']});await load();
  await vi.waitFor(()=>expect(editor.yhcV62Editor.loadDesign).toHaveBeenLastCalledWith(expect.objectContaining({place:{lon:expect.closeTo(119.5,0),lat:expect.closeTo(30,0)}})));
  await entry.setProps({region:['没有这个省']});await load();
  await vi.waitFor(()=>expect(editor.yhcV62Editor.loadDesign).toHaveBeenLastCalledWith(expect.not.objectContaining({place:expect.anything()})));
 }finally{entry.unmount();}
});
it('does not open shared canvas stores when another editor holds the write lease',async()=>{
 acquire.mockRejectedValueOnce(Error('VISUAL_EDIT_ALREADY_OPEN'));const {entry,editor,load}=mountEditor();
 try{await load();expect(editor.yhcV62Editor.loadDesign).not.toHaveBeenCalled();expect(entry.get('iframe').attributes()).toHaveProperty('inert');
  expect(entry.text()).toContain('另一编辑窗口');expect(persist).not.toHaveBeenCalled();
 }finally{entry.unmount();}
});
it('normal native close waits for the guarded scene save',async()=>{
 native.enabled=true;const {entry,editor,load}=mountEditor();let release!:(value:string)=>void;
 Object.assign(editor.yhcV62Editor,{getDesign:vi.fn(async()=>({version:1,draft:{schema:'yhc.site.canvas.v1'},capacity:{}}))});
 try{await load();persist.mockImplementationOnce(()=>new Promise<string>(resolve=>release=resolve));
  editor.dispatchEvent(new editor.Event('yhc-v62-change'));const preventDefault=vi.fn();native.handler!({preventDefault});await flushPromises();
  expect(preventDefault).toHaveBeenCalled();expect(native.close).not.toHaveBeenCalled();
  release('saved');await flushPromises();expect(native.close).toHaveBeenCalledTimes(1);
 }finally{entry.unmount();}
});
it('freezes the iframe after a definite project revision conflict and offers preserved exit',async()=>{
 const {entry,editor,load}=mountEditor();Object.assign(editor.yhcV62Editor,{getDesign:vi.fn(async()=>({version:1,draft:{schema:'yhc.site.canvas.v1'},capacity:{}}))});
 try{await load();persist.mockRejectedValueOnce(Error('VISUAL_REVISION_CONFLICT'));editor.dispatchEvent(new editor.Event('yhc-v62-change'));
  await entry.findAll('button').find(b=>b.text()==='返回工具库')!.trigger('click');await flushPromises();
  expect(entry.get('iframe').attributes()).toHaveProperty('inert');expect(entry.emitted('back')).toBeUndefined();
  await entry.findAll('button').find(b=>b.text()==='保留设计并返回')!.trigger('click');await flushPromises();
  expect(persist).toHaveBeenCalledTimes(1);expect(entry.emitted('back')).toHaveLength(1);
 }finally{entry.unmount();}
});
