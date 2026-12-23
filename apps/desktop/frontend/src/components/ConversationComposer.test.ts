import { mount } from "@vue/test-utils";
import { expect, it, vi } from "vitest";
import ConversationComposer from "./ConversationComposer.vue";

it('a delayed ownership acceptance clears only submitted files and unchanged text',async()=>{
 const w=mount(ConversationComposer,{props:{objective:'合成资料',draftAvailable:true,draftBusy:false,billArchives:true,label:'输入',placeholder:''}});
 try{
  const first=new File(['synthetic'],'first.zip'),second=new File(['synthetic'],'later.zip');
  await w.get('textarea').trigger('paste',{clipboardData:{files:[first]}});await w.get('.send-action').trigger('click');
  const accept=w.emitted('inspectArchives')![0]![1] as ()=>void;
  await w.get('textarea').trigger('paste',{clipboardData:{files:[second]}});await w.setProps({objective:'后来输入的草稿'});
  accept();await w.vm.$nextTick();expect(w.text()).toContain('later.zip');expect(w.text()).not.toContain('first.zip');expect(w.emitted('update:objective')).toBeUndefined();
 }finally{w.unmount();}
});
it('an acceptance from an unmounted project composer cannot clear the new context text',async()=>{
 const w=mount(ConversationComposer,{props:{objective:'合成资料',draftAvailable:true,draftBusy:false,billArchives:true,label:'输入',placeholder:''}});
 await w.get('textarea').trigger('paste',{clipboardData:{files:[new File(['synthetic'],'old.zip')]}});await w.get('.send-action').trigger('click');
 const accept=w.emitted('inspectArchives')![0]![1] as ()=>void;w.unmount();accept();expect(w.emitted('update:objective')).toBeUndefined();
});

const props = { objective: "准备发送", draftAvailable: true, draftBusy: false, aiAvailable: true, label: "对话输入", placeholder: "" };

it("sends a PNG selected in the composer to site design when requested", async () => {
  const create = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:site-image");
  const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  const wrapper = mount(ConversationComposer, {
    props: { ...props, objective: "用这张底图生成 3D 效果图", billArchives: true, siteDesign: true },
  });
  try {
    const image = new File(["image"], "厂房.png", { type: "image/png" });
    await wrapper.get("textarea").trigger("paste", { clipboardData: { files: [image] } });
    await wrapper.get(".send-action").trigger("click");
    expect(wrapper.emitted("inspectSiteImage")).toEqual([[image, expect.any(Function)]]);
    expect(wrapper.emitted("inspectArchives")).toBeUndefined();
  } finally {
    wrapper.unmount();
    create.mockRestore();
    revoke.mockRestore();
  }
});

it("leaves unsupported mixed attachments for review and can send the remaining ZIP alone", async () => {
  const wrapper = mount(ConversationComposer, { props: { ...props, objective: "", billArchives: true } });
  try {
    const zip = new File(["archive"], "账单.zip");
    const input = wrapper.get("textarea");
    await input.trigger("paste", { clipboardData: { files: [zip, new File(["notes"], "附注.docx")] } });
    await input.trigger("keydown", { key: "Enter" });
    expect(wrapper.emitted("inspectArchives")).toBeUndefined();
    await wrapper.get('[aria-label="移除 附注.docx"]').trigger("click");
    await input.trigger("keydown", { key: "Enter" });
    expect(wrapper.emitted("inspectArchives")).toEqual([[[zip], expect.any(Function)]]);
    expect(wrapper.text()).toContain("账单.zip");
    const accept = wrapper.emitted("inspectArchives")![0]![1] as () => void;
    accept();
    await wrapper.vm.$nextTick();
    expect(wrapper.find('[aria-label="附件预览"]').exists()).toBe(false);
    expect(wrapper.emitted("send")).toBeUndefined();
  } finally {
    wrapper.unmount();
  }
});

it("sends on Enter, leaves Shift+Enter for newlines and ignores IME confirmation", async () => {
  const wrapper = mount(ConversationComposer, { props });
  const input = wrapper.get("textarea");
  expect(wrapper.get(".send-action").text()).toBe("发送");
  await input.trigger("keydown", { key: "Enter", isComposing: true });
  await input.trigger("keydown", { key: "Enter", shiftKey: true });
  expect(wrapper.emitted("send")).toBeUndefined();
  await input.trigger("keydown", { key: "Enter" });
  expect(wrapper.emitted("send")).toEqual([[]]);
  await wrapper.setProps({ conversationBusy: true });
  await input.trigger("keydown", { key: "Enter" });
  expect(wrapper.emitted("send")).toHaveLength(1);
  wrapper.unmount();
});

it.each([".pdf", ".xlsx", ".xls"])("sends a single %s bill directly to local inspection", async (extension) => {
  const wrapper = mount(ConversationComposer, { props: { ...props, objective: "", billArchives: true } });
  try {
    const bill = new File(["sample"], "电费单" + extension);
    await wrapper.get("textarea").trigger("paste", { clipboardData: { files: [bill] } });
    await wrapper.get(".send-action").trigger("click");
    expect(wrapper.emitted("inspectArchives")).toEqual([[[bill], expect.any(Function)]]);
    expect(wrapper.emitted("send")).toBeUndefined();
  } finally {
    wrapper.unmount();
  }
});

it("previews clipboard images and Office/PDF files above the text and removes files individually", async () => {
  const revoke = vi.fn();
  const BrowserUrl = URL;
  vi.stubGlobal("URL", Object.assign(class extends BrowserUrl {}, {
    createObjectURL: vi.fn(() => "blob:clipboard-image"),
    revokeObjectURL: revoke,
  }));
  const wrapper = mount(ConversationComposer, { props });
  try {
    const files = [
      new File(["image"], "截图.png", { type: "image/png" }),
      new File(["pdf"], "电费单.pdf"),
      new File(["docx"], "说明.docx"),
      new File(["pptx"], "方案.pptx"),
    ];
    const input = wrapper.get("textarea");
    await input.trigger("paste", { clipboardData: { files, items: [] } });
    const attachments = wrapper.get('[aria-label="附件预览"]');
    expect(attachments.element.nextElementSibling).toBe(input.element);
    expect(attachments.get("img").attributes("src")).toBe("blob:clipboard-image");
    expect(attachments.text()).toContain("电费单.pdf");
    expect(attachments.text()).toContain("说明.docx");
    expect(attachments.text()).toContain("方案.pptx");
    expect(wrapper.get(".send-action").attributes("disabled")).toBeDefined();
    await attachments.get('[aria-label="移除 截图.png"]').trigger("click");
    expect(attachments.find("img").exists()).toBe(false);
    expect(revoke).toHaveBeenCalledWith("blob:clipboard-image");
  } finally {
    wrapper.unmount();
    vi.unstubAllGlobals();
  }
});

it('keeps guest attachments on login but clears them when the signed-in owner changes',async()=>{
 const w=mount(ConversationComposer,{props:{objective:'合成草稿',draftAvailable:true,draftBusy:false,label:'输入',placeholder:'',billArchives:true,attachmentOwner:null}});
 try{
  const picker=w.get('input[type=file]');Object.defineProperty(picker.element,'files',{configurable:true,value:[new File(['synthetic'],'合成.pdf',{type:'application/pdf'})]});await picker.trigger('change');
  await w.setProps({attachmentOwner:'synthetic-A'});expect(w.find('[aria-label="附件预览"]').exists()).toBe(true);
  await w.setProps({attachmentOwner:null});expect(w.find('[aria-label="附件预览"]').exists()).toBe(true);
  await w.setProps({attachmentOwner:'synthetic-A'});expect(w.find('[aria-label="附件预览"]').exists()).toBe(true);
  await w.setProps({attachmentOwner:'synthetic-B'});expect(w.find('[aria-label="附件预览"]').exists()).toBe(false);
  expect(w.emitted('send')).toBeUndefined();expect(w.emitted('inspectArchives')).toBeUndefined();
 }finally{w.unmount();}
});

it.each(['accept','failure','reset','switch'] as const)('shows a single transient receipt for pending attachments on %s',async outcome=>{
 const original='广东中山，按附件里三个计量点分别做光储方案';
 const w=mount(ConversationComposer,{props:{...props,objective:original,attachmentOwner:'synthetic',billArchives:true}});
 try{
  const file=new File(['synthetic'],'Mixed.zip');
  await w.get('textarea').trigger('paste',{clipboardData:{files:[file]}});
  const send=w.get('.send-action').element as HTMLButtonElement;
  send.click();send.click();
  await w.setProps({conversationBusy:true});
  expect(w.emitted('inspectArchives')).toHaveLength(1);
  expect(w.get('[data-pending-attachment]').text()).toContain(original);
  expect(w.text().split(original)).toHaveLength(2);
  expect(w.get('.send-action').text()).toContain('处理中');
  expect(w.get('.send-action').attributes('disabled')).toBeDefined();
  expect(w.emitted('update:objective')).toBeUndefined();
  const accept=w.emitted('inspectArchives')![0]![1] as ()=>void;
  if(outcome==='accept'){
   accept();await w.vm.$nextTick();
   expect(w.emitted('update:objective')).toEqual([['']]);
   expect(w.text()).not.toContain(file.name);
  }else if(outcome==='failure'){
   await w.setProps({conversationBusy:false});
   expect((w.get('textarea').element as HTMLTextAreaElement).value).toBe(original);
   expect(w.text()).toContain(file.name);
   expect(w.find('[data-pending-attachment]').exists()).toBe(false);
   expect(w.emitted('inspectArchives')).toHaveLength(1);
   send.click();await w.setProps({conversationBusy:true});
   expect(w.emitted('inspectArchives')).toHaveLength(2);
   accept();await w.vm.$nextTick();
   expect(w.emitted('update:objective')).toBeUndefined();
   expect(w.get('[data-pending-attachment]').text()).toContain(original);
   (w.emitted('inspectArchives')![1]![1] as ()=>void)();await w.vm.$nextTick();
   expect(w.emitted('update:objective')).toEqual([['']]);
  }else{
   if(outcome==='switch')await w.setProps({attachmentOwner:'other'});
   else await w.setProps({attachmentReset:1});
   accept();await w.vm.$nextTick();
   expect(w.emitted('update:objective')).toBeUndefined();
   expect(w.text()).not.toContain(file.name);
  }
  expect(w.find('[data-pending-attachment]').exists()).toBe(false);
 }finally{w.unmount();}
});
