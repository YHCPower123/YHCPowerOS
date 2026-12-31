import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import { computed } from "vue";
import App from "../App.vue";
import { accountAccessKey } from "../application/accountAccess";
import AppShell from "./AppShell.vue";
import { desktopModules } from "../../../../../packages/ui-components/src/desktopModules";
import { availableNavigation, normalizeOrder, preferenceKey, fontPreferenceKey } from "../app/desktopNavigation";

const shell = (provide = {}) => mount(AppShell, { props: { screen: "start", mode: "ai" }, global: { provide } });
/** An account that the owner has opened the project hall for. */
const withHall = (more = {}) => shell({ [accountAccessKey as symbol]: computed(() => ({ revision: 1, tier: "REGISTERED", modules: { "project-hall": "USE", ...more }, need: {}, projects: null })) });
beforeEach(() => localStorage.clear());
afterEach(() => { localStorage.clear(); vi.restoreAllMocks(); });

it("uses only registry destinations; migrates aliases and denies foreign or unavailable screens", () => {
  const available = availableNavigation(desktopModules.filter(m => m.id !== "price" && m.id !== "pv"));
  expect(normalizeOrder(["price","price-library","pv-simulation-tool","admin","basic-info","iot","start","iot-operations"], available))
    .toEqual(["iot-operations"]);
  expect(normalizeOrder(["tools","price","price-library","start","iot","recognition"], availableNavigation()))
    .toEqual(["tools","price-library","iot-operations","data-recognition"]);
  expect(normalizeOrder({version: 999, visible: []}, availableNavigation())).toEqual(
    ["library","price-library","energy-map","knowledge","products","iot-operations","project-hall","tools"]);
  expect(normalizeOrder({version:1, visible:[]}, availableNavigation())).toEqual([]);
});

it("keeps default layout, supports pin, hide, reorder, cancel, restart, expert and reset", async () => {
  localStorage.setItem(preferenceKey, "broken");
  const w=shell();
  expect(w.get(".admin-entry").text()).toBe("配置管理");
  expect(w.find('[data-screen="tools"]').exists()).toBe(true);
  await w.get(".admin-entry").trigger("click");
  expect(w.get("[data-settings-page]").text()).toContain("桌面导航");
  expect(w.find(".approved-global-rail,.approved-context-sidebar,.approved-topbar,.navigation-dialog").exists()).toBe(false);
  expect(w.findAll("[data-nav-item]")).toHaveLength(6);
  await w.get('[data-category="regular"]').trigger("click");
  expect(w.findAll("[data-nav-item]")).toHaveLength(6);
  await w.get('[data-category="plugins"]').trigger("click");
  expect(w.findAll("[data-nav-item]")).toHaveLength(20);
  await w.get('[data-category="order"]').trigger("click");
  expect(w.findAll('[data-nav-item="price-library"]')).toHaveLength(1);
  expect(w.find('[data-nav-item="start"],[data-nav-item="account"]').exists()).toBe(false);
  expect(w.get('[data-nav-item="library"] [data-up]').attributes("disabled")).toBeDefined();
  await w.get('[data-nav-item="price-library"] [data-up]').trigger("click");
  for(const id of ["tools","ai-rules","data-recognition","proposal-companies"]) {
    await w.get(id==="tools"?'[data-category="regular"]':'[data-category="plugins"]').trigger("click");
    await w.get('[data-nav-item="'+id+'"] input').setValue(id!=="tools");
  }
  await w.get("[data-save-nav]").trigger("click");
  await w.get("[data-return-desktop]").trigger("click");
  await w.setProps({mode:"expert"});
  expect(w.findAll(".approved-global-rail [data-screen]").map(b=>b.attributes("data-screen"))).toEqual(
    ["start","price-library","library","knowledge","products","iot-operations","ai-rules","data-recognition","proposal-companies","account"]);
  w.unmount();
  const r=shell();
  expect(r.find('[data-screen="tools"]').exists()).toBe(false);
  await r.get(".admin-entry").trigger("click");
  await r.get("[data-reset-nav]").trigger("click");
  await r.get("[data-cancel-nav]").trigger("click");
  await r.get("[data-return-desktop]").trigger("click");
  expect(r.find('[data-screen="tools"]').exists()).toBe(false);
  await r.get(".admin-entry").trigger("click");
  await r.get('[data-category="regular"]').trigger("click");
  await r.get('[data-open-nav="tools"]').trigger("click");
  await flushPromises();
  expect(r.emitted("navigate")).toEqual([["tools"]]);
  await r.get(".admin-entry").trigger("click");
  await r.get("[data-reset-nav]").trigger("click");
  await r.get("[data-save-nav]").trigger("click");
  await r.get("[data-return-desktop]").trigger("click");
  expect(r.find('[data-screen="tools"]').exists()).toBe(true);
  expect(r.find('[data-screen="ai-rules"]').exists()).toBe(false);
  r.unmount();
});

it("uses real tool panels and original price route with no new privilege",async()=>{
  localStorage.setItem(preferenceKey,JSON.stringify(["ai-rules","data-recognition","proposal-templates","tools","price"]));
  const w=mount(App);
  try {
    const go=async(id:string)=>{await w.get('[data-screen="'+id+'"]').trigger("click");await vi.dynamicImportSettled();await flushPromises();};
    await go("ai-rules");
    expect(w.get("main .ai-rule-detail").text()).toContain("AI 问答规则");
    await go("data-recognition");
    expect(w.get("main .recognition-tools").text()).toContain("请先登录并保持联网");
    await go("proposal-templates");
    expect(w.get("main").text()).toContain("模板");
    await go("tools");
    await w.get('button[data-tool="price"]').trigger("click");
    expect(w.get('[data-screen="price-library"]').attributes("aria-current")).toBe("page");
    expect(w.find('[data-screen="admin"]').exists()).toBe(false);
  }finally{w.unmount();}
});

it("opens energy analysis without links to archived IoT demos", async()=>{
  const w=mount(App);
  try{
    await w.get('[data-screen="iot-operations"]').trigger("click");await vi.dynamicImportSettled();await flushPromises();
    const board=w.get("[data-energy-desk]");
    expect(board.find('[data-screen]').exists()||board.find('.page-body').exists()||board.find('.wait').exists()).toBe(true);
    expect(board.find('[data-view-system]').exists()).toBe(false);
    expect(w.find('[data-iot-project]').exists()).toBe(false);
    expect(w.text()).not.toMatch(/东莞制造项目（演示）|工商业光伏（演示）|工商业光储（演示）/);
  }finally{w.unmount();}
});


it("cannot persist a privileged route or change a mode by loading a legacy list",async()=>{
  localStorage.setItem(preferenceKey,JSON.stringify(["admin","project-ai","export","local","recognition","ai-rules"]));
  const w=shell();
  expect(w.findAll(".approved-global-rail [data-screen]").map(b=>b.attributes("data-screen")))
    .toEqual(["start","data-recognition","ai-rules","account"]);
  await w.get(".admin-entry").trigger("click");
  expect(w.find('[data-open-nav="admin"]').exists()).toBe(false);
  expect(w.emitted("mode-change")).toBeUndefined();
  w.unmount();
});

it("keeps the previous layout and explains a failed preference write", async()=>{
  const w=shell();
  await w.get(".admin-entry").trigger("click");
  await w.get('[data-nav-item="tools"] input').setValue(false);
  vi.spyOn(Storage.prototype,"setItem").mockImplementation(()=>{throw new Error("unavailable");});
  await w.get("[data-save-nav]").trigger("click");
  expect(w.get("[data-settings-page] [role=alert]").text()).toContain("没有保存成功");
  await w.get("[data-return-desktop]").trigger("click");
  await w.get("[data-discard-settings]").trigger("click");
  expect(w.find('[data-screen="tools"]').exists()).toBe(true);
  w.unmount();
});

it("returns to the same project editor with unsent input and no business navigation", async()=>{
  const w=mount(AppShell,{props:{screen:"project-ai",mode:"ai",activeProjectId:"SYNTH",activeProjectName:"合成项目"},slots:{default:'<textarea data-document></textarea>'}});
  const editor=w.get("textarea");
  await editor.setValue("尚未发送的内容");
  await w.get(".admin-entry").trigger("click");
  expect(w.get("[data-settings-page]").element.closest(".product-shell")).toBeNull();
  expect(w.get(".product-shell").attributes("inert")).toBeDefined();
  expect(w.find(".approved-global-rail,.approved-context-sidebar").exists()).toBe(false);
  await w.get('[data-nav-item="tools"] input').setValue(false);
  await w.get('[data-category="display"]').trigger("click");
  await w.get('[data-setting-size="large"]').trigger("click");
  await w.get("[data-return-desktop]").trigger("click");
  expect(w.get("[role=alertdialog]").text()).toContain("未保存");
  await w.get("[data-continue-settings]").trigger("click");
  expect(localStorage.getItem(preferenceKey)).toBeNull();
  await w.get("[data-save-nav]").trigger("click");
  expect(w.get("[role=status]").text()).toContain("已保存");
  await w.get("[data-return-desktop]").trigger("click");
  expect(w.find("[data-settings-page]").exists()).toBe(false);
  expect(w.get("textarea").element).toBe(editor.element);
  expect((w.get("textarea").element as HTMLTextAreaElement).value).toBe("尚未发送的内容");
  expect(w.get(".approved-crumb").text()).toContain("合成项目");
  expect(w.emitted("navigate")).toBeUndefined();
  expect(w.find(".approved-shell").classes()).toContain("font-size-large");
  expect(w.find('[data-screen="tools"]').exists()).toBe(false);
  w.unmount();
  const r=shell();
  expect(r.find(".approved-shell").classes()).toContain("font-size-large");
  expect(r.find('[data-screen="tools"]').exists()).toBe(false);
  r.unmount();
});

it("uses one tariff identity across categories; explicit discard does not persist",async()=>{
  const w=shell();
  await w.get(".admin-entry").trigger("click");
  await w.get('[data-category="plugins"]').trigger("click");
  await w.get('[data-nav-item="price-library"] input').setValue(false);
  await w.get('[data-category="regular"]').trigger("click");
  expect((w.get('[data-nav-item="price-library"] input').element as HTMLInputElement).checked).toBe(false);
  await w.get('[data-open-nav="tools"]').trigger("click");
  expect(w.emitted("navigate")).toBeUndefined();
  await w.get("[data-discard-settings]").trigger("click");
  await flushPromises();
  expect(w.emitted("navigate")).toEqual([["tools"]]);
  expect(localStorage.getItem(preferenceKey)).toBeNull();
  w.unmount();
});

it("rolls back the navigation value if persisting the second preference fails",async()=>{
  const original=JSON.stringify(["tools","price","library"]);
  localStorage.setItem(preferenceKey,original);
  const w=shell();
  await w.get(".admin-entry").trigger("click");
  await w.get('[data-nav-item="tools"] input').setValue(false);
  await w.get('[data-category="display"]').trigger("click");
  await w.get('[data-setting-size="large"]').trigger("click");
  const write=Storage.prototype.setItem;
  vi.spyOn(Storage.prototype,"setItem").mockImplementation(function(this:Storage,key,value){
    if(key===fontPreferenceKey) throw new Error("unavailable");
    write.call(this,key,value);
  });
  await w.get("[data-save-nav]").trigger("click");
  expect(w.get("[role=alert]").text()).toContain("没有保存成功");
  expect(localStorage.getItem(preferenceKey)).toBe(original);
  expect(localStorage.getItem(fontPreferenceKey)).toBeNull();
  w.unmount();
});

it("ignores fixed entries in old preferences, keeps the remaining order and saves shortcuts only",async()=>{
  const legacy=JSON.stringify({version:1,visible:["price","account","start","tools","account","price-library","library","start"]});
  localStorage.setItem(preferenceKey,legacy);
  const w=withHall();
  const rail=()=>w.findAll(".approved-global-rail [data-screen]").map(item=>item.attributes("data-screen"));
  expect(rail()).toEqual(["start","price-library","project-hall","tools","library","account"]);
  expect(localStorage.getItem(preferenceKey)).toBe(legacy);
  await w.get(".admin-entry").trigger("click");
  for(const category of ["regular","plugins","order"]){
    await w.get('[data-category="'+category+'"]').trigger("click");
    expect(w.get("[data-settings-page]").text()).not.toMatch(/工作台|账户|固定首位|锁定|不可配置/);
    expect(w.find('[data-nav-item="start"],[data-nav-item="account"]').exists()).toBe(false);
  }
  expect(w.findAll("[data-nav-item]").map(item=>item.attributes("data-nav-item"))).toEqual(["price-library","project-hall","tools","library"]);
  expect(w.get('[data-nav-item="project-hall"] input').attributes("disabled")).toBeDefined();
  await w.get('[data-nav-item="price-library"] [data-down]').trigger("click");
  await w.get("[data-save-nav]").trigger("click");
  expect(JSON.parse(localStorage.getItem(preferenceKey)!)).toEqual({version:1,visible:["project-hall","price-library","tools","library"]});
  await w.get("[data-return-desktop]").trigger("click");
  expect(rail()).toEqual(["start","project-hall","price-library","tools","library","account"]);
  w.unmount();
});

it("shows the project hall only to accounts it is open for, also after an order was saved without it",async()=>{
  const rail=(w:ReturnType<typeof shell>)=>w.findAll(".approved-global-rail [data-screen]").map(item=>item.attributes("data-screen"));
  const w=shell();
  expect(rail(w)).not.toContain("project-hall");
  await w.get(".admin-entry").trigger("click");
  expect(w.find('[data-nav-item="project-hall"]').exists()).toBe(false);
  await w.get('[data-nav-item="price-library"] [data-up]').trigger("click");
  await w.get("[data-save-nav]").trigger("click");
  w.unmount();
  expect(rail(shell())).not.toContain("project-hall");
  expect(rail(withHall())).toContain("project-hall");
  localStorage.setItem(preferenceKey,JSON.stringify({version:1,visible:["tools","library"]}));
  expect(rail(withHall({"energy-map":"USE"}))).toEqual(["start","energy-map","project-hall","tools","library","account"]);
  localStorage.setItem(preferenceKey,JSON.stringify({version:1,visible:[]}));
  expect(rail(withHall())).toEqual(["start","project-hall","account"]);
});

it("always renders workbench and account outside the shortcut scroller, even with no shortcuts",async()=>{
  localStorage.setItem(preferenceKey,JSON.stringify({version:1,visible:[]}));
  const w=shell();
  for(const mode of ["ai","expert"] as const){
    await w.setProps({mode});
    expect(w.findAll(".approved-global-rail [data-screen]").map(item=>item.attributes("data-screen"))).toEqual(["start","account"]);
    expect(w.find(".approved-rail-shortcuts [data-screen]").exists()).toBe(false);
  }
  await w.get('.approved-account-entry[data-screen="account"]').trigger("click");
  await w.get('[data-screen="start"]').trigger("click");
  expect(w.emitted("navigate")).toEqual([["account"],["start"]]);
  await w.get(".admin-entry").trigger("click");
  expect(w.findAll("[data-nav-item]")).toHaveLength(0);
  await w.get("[data-reset-nav]").trigger("click");
  expect(w.findAll("[data-nav-item]")).toHaveLength(6);
  await w.get("[data-save-nav]").trigger("click");
  await w.get("[data-return-desktop]").trigger("click");
  expect(w.findAll(".approved-rail-shortcuts [data-screen]").map(i=>i.attributes("data-screen"))).toEqual(["library","price-library","knowledge","products","iot-operations","tools"]);
  expect(w.findAll(".approved-account-entry")).toHaveLength(1);
  w.unmount();
});
