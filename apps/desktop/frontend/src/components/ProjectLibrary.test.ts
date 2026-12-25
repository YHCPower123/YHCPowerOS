import { flushPromises, mount } from "@vue/test-utils";
import { describe, expect, it, vi } from "vitest";
import type { LocalProject } from "../infrastructure/desktopBridge";
import ProjectLibrary from "./ProjectLibrary.vue";

const project = (number: number, models = ["PV", "STORAGE"]): LocalProject => ({
  projectId: String(number), projectKind: "SINGLE_ENTERPRISE", displayName: `项目 ${number}`,
  createdAt: `2026-11-${String(number).padStart(2, "0")}T00:00:00Z`, workspaceKind: "COUPLED",
  proposalCount: number === 12 ? 2 : 0,
  summary: { annualEnergyKwh: "3000000", transformerKva: "1250", billing: "容量计费",
    region: "广东省 / 广州市", hasBill: true, hasLoad: true, models },
});

const temporaryRow={projectId:'synthetic-project',versionId:'synthetic-version',sha256:'a'.repeat(64),expiresAt:'2026-12-15T00:00:00Z',status:'ACTIVE' as const,visualSha256:null};
const temporaryState={limit:10,used:1,uploadedProjectIds:['synthetic-project'],temporaryRelayEnabled:true,serverTime:'2026-11-30T00:00:00Z',temporaryProjects:[temporaryRow]};

it('switches the rightmost temporary card into the lower list and returns to the same local search category and page without writes',async()=>{
 const confirmTemporary=vi.fn(),uploadCloud=vi.fn(),inspectCloud=vi.fn();
 const view=mount(ProjectLibrary,{attachTo:document.body,props:{projects:Array.from({length:12},(_,i)=>project(i+1)),filter:'PV',nativeAvailable:true,cloud:temporaryState,confirmTemporary,uploadCloud,inspectCloud}});
 try{
  await view.get('input[type="search"]').setValue('项目');await view.get('form').trigger('submit');
  await view.get('[aria-label="下一页"]').trigger('click');
  const before=view.findAll('tbody th').map(row=>row.text());
  const card=view.get('[data-temporary-projects-card]');
  expect(view.get('.project-dashboard').findAll('article')).toHaveLength(5);
  expect(view.get('.project-dashboard article:last-child').text()).toContain('云端暂存项目');
  expect(view.get('.project-dashboard').text()).toContain('项目审核');
  expect(card.attributes('type')).toBe('button');expect(card.get('strong').text()).toBe('1');
  expect(view.get('.temporary-projects').isVisible()).toBe(false);
  await card.trigger('click');await flushPromises();
  expect(card.attributes('aria-pressed')).toBe('true');
  expect(view.get('.temporary-projects').isVisible()).toBe(true);
  expect(view.get('.project-table-region').isVisible()).toBe(false);
  expect(view.get('[data-temporary-projects-view]').element.compareDocumentPosition(view.get('.project-dashboard').element)&Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
  expect(view.get('.temporary-projects').text()).toContain('北京时间');
  await view.get('[data-temporary-projects-back]').trigger('click');await flushPromises();
  expect(view.get('.project-table-region').isVisible()).toBe(true);
  expect(view.findAll('tbody th').map(row=>row.text())).toEqual(before);
  expect(view.get<HTMLInputElement>('input[type="search"]').element.value).toBe('项目');
  expect(view.get('.library-pagination').text()).toContain('第 2 / 2 页');
  expect(document.activeElement).toBe(card.element);
  expect(confirmTemporary).not.toHaveBeenCalled();expect(uploadCloud).not.toHaveBeenCalled();expect(inspectCloud).not.toHaveBeenCalled();
  expect(view.emitted('create')).toBeUndefined();expect(view.emitted('open')).toBeUndefined();
 }finally{view.unmount();}
});

it.each([
 ['idle',null,'—','尚未读取'],
 ['loading',null,'—','正在读取'],
 ['error',null,'—','读取失败'],
 ['ready',{...temporaryState,temporaryProjects:[]},'0','暂无待保存'],
 ['ready',{...temporaryState,temporaryRelayEnabled:false},'—','暂未启用'],
] as const)('distinguishes temporary %s from loaded zero (%#)',async(loadState,cloud,count,copy)=>{
 const confirmTemporary=vi.fn();const view=mount(ProjectLibrary,{props:{cloud:cloud as any,cloudLoadState:loadState,confirmTemporary}});
 try{
  await flushPromises();
  const card=view.get('[data-temporary-projects-card]');expect(card.get('strong').text()).toBe(count);
  await card.trigger('click');expect(view.get('.temporary-projects').text()).toContain(copy);
  expect(view.get('[data-temporary-projects-back]').isVisible()).toBe(true);
  expect(confirmTemporary).not.toHaveBeenCalled();
 }finally{view.unmount();}
});

it('retains an in-flight explicit confirmation when returning and reentering the temporary list',async()=>{
 let complete!:()=>void;const confirmTemporary=vi.fn(()=>new Promise<void>(resolve=>{complete=resolve;}));
 const view=mount(ProjectLibrary,{props:{cloud:temporaryState,confirmTemporary}});
 try{
  await view.get('[data-temporary-projects-card]').trigger('click');
  await view.get('[data-temporary-confirm]').trigger('click');
  expect(confirmTemporary).toHaveBeenCalledExactlyOnceWith(temporaryRow);
  await view.get('[data-temporary-projects-back]').trigger('click');
  await view.get('[data-temporary-projects-card]').trigger('click');
  expect(view.get('[data-temporary-confirm]').attributes('disabled')).toBeDefined();
  complete();await flushPromises();
  expect(confirmTemporary).toHaveBeenCalledTimes(1);
 }finally{view.unmount();}
});

it('does not report a stale loaded count after loading failure or logout, and treats invalid expiry as unknown',async()=>{
 const confirmTemporary=vi.fn();const view=mount(ProjectLibrary,{props:{cloud:temporaryState,cloudLoadState:'ready',confirmTemporary}});
 try{
  await flushPromises();expect(view.get('[data-temporary-projects-card] strong').text()).toBe('1');
  for(const state of ['loading','error'] as const){
   await view.setProps({cloudLoadState:state});await flushPromises();
   expect(view.get('[data-temporary-projects-card] strong').text()).toBe('—');
   await view.get('[data-temporary-projects-card]').trigger('click');
   expect(view.find('[data-temporary-confirm]').exists()).toBe(false);
  }
  await view.setProps({cloudLoadState:'ready',loginRequired:true});await flushPromises();
  expect(view.get('[data-temporary-projects-card] strong').text()).toBe('—');
  await view.get('[data-temporary-projects-card]').trigger('click');
  expect(view.get('.temporary-projects').text()).toContain('登录后');
  await view.setProps({loginRequired:false,cloud:{...temporaryState,temporaryProjects:[{...temporaryRow,expiresAt:'invalid'}]}});await flushPromises();
  expect(view.get('[data-temporary-projects-card] strong').text()).toBe('—');
  await view.get('[data-temporary-projects-card]').trigger('click');
  expect(view.get('[data-temporary-confirm]').attributes('disabled')).toBeDefined();
  expect(confirmTemporary).not.toHaveBeenCalled();
 }finally{view.unmount();}
});

it('counts only active unexpired temporary projects and keeps the original status-specific restrictions',async()=>{
 const confirmTemporary=vi.fn();const view=mount(ProjectLibrary,{props:{cloud:{...temporaryState,temporaryProjects:[temporaryRow,{...temporaryRow,versionId:'visual',visualSha256:'b'.repeat(64)},{...temporaryRow,versionId:'expired',status:'EXPIRED',expiresAt:temporaryState.serverTime}]},confirmTemporary}});
 try{
  await flushPromises();expect(view.get('[data-temporary-projects-card] strong').text()).toBe('2');
  await view.get('[data-temporary-projects-card]').trigger('click');
  const buttons=view.findAll('[data-temporary-confirm]');expect(buttons).toHaveLength(2);
  expect(buttons[0]!.attributes('disabled')).toBeUndefined();expect(buttons[1]!.attributes('disabled')).toBeDefined();
  expect(view.get('.temporary-projects').text()).toContain('已到期');
  expect(confirmTemporary).not.toHaveBeenCalled();
 }finally{view.unmount();}
});

describe("project library", () => {
  it("shows local storage status and unavailable cloud actions for each project", () => {
    const wrapper = mount(ProjectLibrary, { props: { projects: [project(11), project(12)] } });
    for (const row of wrapper.findAll("tbody tr")) {
      expect(row.get('[role="img"][aria-label="本地项目"]').attributes("title")).toContain("本地项目");
      const more = row.get("button[popovertarget]");
      expect(more.text()).toBe("更多");
      const actions = row.get("[popover]");
      expect(actions.attributes("id")).toBe(more.attributes("popovertarget"));
      expect(actions.findAll("button[disabled]").map(button => button.text())).toEqual([
        "文件管理", "上传云端", "分享给团队", "增加成员",
      ]);
      expect(actions.text()).toContain("3980 用户权限");
    }
    wrapper.unmount();
  });

  it("renders online state and quota from the signed-in account", () => {
    const wrapper = mount(ProjectLibrary, { props: {
      projects: [project(11), project(12)], nativeAvailable: true,
      cloud: { used: 1, limit: 100, uploadedProjectIds: ["12"] },
      inspectCloud: async () => [], uploadCloud: async () => {},
    } });
    const rows = wrapper.findAll("tbody tr");
    expect(rows[0]!.find('[aria-label="联网项目"]').exists()).toBe(true);
    expect(rows[1]!.get('[aria-label="本地项目"]').attributes("title")).toContain("仅保存在此电脑");
    expect(rows[1]!.text()).toContain("云端项目 1 / 100");
    expect(rows[1]!.findAll("button").find(button => button.text() === "上传云端")!.attributes("disabled")).toBeUndefined();
    wrapper.unmount();
  });

  it("requests park contact without creating a project or returning to a legacy draft", async () => {
    const wrapper = mount(ProjectLibrary, { props: { nativeAvailable: true, activeProjectId: "12" } });
    await wrapper.get('[data-library-park]').trigger("click");
    expect(wrapper.emitted("park-contact")).toEqual([[]]);
    expect(wrapper.emitted("create")).toBeUndefined();
    expect(wrapper.text()).not.toContain("返回未放入项目的草稿");
    wrapper.unmount();
  });

  it.each(["团队项目", "协助项目"])("shows team plan information before opening it from %s", async label => {
    const wrapper = mount(ProjectLibrary);
    const dialog = wrapper.get<HTMLDialogElement>("dialog[aria-labelledby]").element;
    // jsdom lacks the native dialog methods supplied by the desktop WebView.
    Object.assign(dialog, {
      showModal() { dialog.open = true; },
      close() { dialog.open = false; },
    });
    const entry = wrapper.findAll(".project-scope-tabs button").find(button => button.text() === label)!;
    await entry.trigger("click");
    const prompt = wrapper.get('dialog[open]');
    expect(prompt.text()).toContain("企业/团队版用户功能");
    expect(prompt.text()).toContain("可多人协助项目");
    expect(wrapper.emitted("open-team-plan")).toBeUndefined();
    await prompt.get('[data-open-team-plan]').trigger("click");
    expect(wrapper.emitted("open-team-plan")).toEqual([[]]);
    expect(wrapper.find('dialog[open]').exists()).toBe(false);
    wrapper.unmount();
  });

  it("searches, sorts and pages saved projects and reads the visible summaries", async () => {
    const readCoverage = vi.fn(async (id: string) => ({
      billMonths: id === "12" ? 4 : 3, loadMonths: 12,
      simulatedLoad: id === "12", review: id === "12" ? "1吻合" : "模拟",
    }));
    const wrapper = mount(ProjectLibrary, { props: {
      projects: Array.from({ length: 12 }, (_, index) => project(index + 1)),
      nativeAvailable: true, readCoverage,
    } });
    await flushPromises();
    expect(wrapper.get("tbody tr").text()).toContain("项目 12");
    expect(wrapper.get("tbody tr").text()).toContain("4 / 12 拟");
    expect(wrapper.get("tbody tr").text()).toContain("1吻合");
    expect(wrapper.get("tbody tr").findAll("[data-project-model]").map(badge => badge.text())).toEqual(["光", "储"]);
    expect(readCoverage).not.toHaveBeenCalledWith("1");
    await wrapper.get('[aria-label="下一页"]').trigger("click");
    await flushPromises();
    expect(wrapper.findAll("tbody tr")).toHaveLength(2);
    await wrapper.get('input[type="search"]').setValue("项目 12");
    await wrapper.get("form").trigger("submit");
    expect(wrapper.findAll("tbody tr")).toHaveLength(1);
    await wrapper.get("[data-open-project]").trigger("click");
    expect(wrapper.emitted("open")).toEqual([["12"]]);
    await wrapper.get("[data-library-create]").trigger("click");
    expect(wrapper.emitted("create")).toEqual([["SINGLE_ENTERPRISE"]]);
  });

  it("applies the model and saved-proposal filters without exposing logged-out projects", async () => {
    const readCoverage = vi.fn(async () => null);
    const wrapper = mount(ProjectLibrary, { props: {
      projects: [project(11, ["WIND"]), project(12)], nativeAvailable: true, readCoverage,
      filter: "WIND",
    } });
    await flushPromises();
    expect(wrapper.get("tbody").text()).toContain("项目 11");
    expect(wrapper.get("tbody").text()).not.toContain("项目 12");
    await wrapper.setProps({ filter: "WITH_PROPOSALS" });
    expect(wrapper.get("tbody").text()).toContain("项目 12");
    await wrapper.setProps({ loginRequired: true });
    expect(wrapper.get("tbody").text()).not.toContain("项目 12");
    expect(wrapper.get("[data-library-create]").attributes("disabled")).toBeDefined();
  });
});

it('shows on the web how long a project is kept and leaves proposals to the desktop',async()=>{
 const view=mount(ProjectLibrary,{props:{web:true,nativeAvailable:true,projects:[{...project(1),projectId:'synthetic-project'}],cloud:{...temporaryState,retentionDays:15}}});
 try{
  expect(view.find('[data-temporary-projects-card]').exists()).toBe(false);
  expect(view.get('[data-web-project-count] strong').text()).toBe('1 / 10');
  expect(view.get('[data-web-expiry]').text()).toBe('约 15 天后清除');
  expect(view.text()).not.toMatch(/本机|上传云端/);
  await view.get('[data-web-expiry-note] button').trigger('click');
  expect(view.emitted('guide')).toEqual([['长期保存项目']]);
  await view.get('[data-library-create]').trigger('click');expect(view.emitted('create')).toEqual([['SINGLE_ENTERPRISE']]);
  await view.setProps({cloud:{...temporaryState,retentionDays:null}});
  expect(view.find('[data-web-expiry-note]').exists()).toBe(false);
 }finally{view.unmount();}
});
