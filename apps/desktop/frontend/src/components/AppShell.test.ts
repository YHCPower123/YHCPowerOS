import { flushPromises, mount } from "@vue/test-utils";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AppShell from "./AppShell.vue";
import App from "../App.vue";

describe("approved desktop shell", () => {
  beforeEach(() => window.localStorage.clear());
  afterEach(() => window.localStorage.clear());

  it("keeps the accepted global navigation order and three workspace regions", () => {
    const wrapper = mount(AppShell, { props: { screen: "start", mode: "ai" } });

    expect(wrapper.findAll('.approved-rail-nav button[data-screen]').map((item) => item.find('span:last-child').text())).toEqual([
      "工作台", "项目库", "电价库", "知识库", "产品库", "能碳管理", "工具库",
    ]);
    expect(wrapper.find("header.approved-topbar").exists()).toBe(true);
    expect(wrapper.find("aside.approved-context-sidebar").exists()).toBe(true);
    expect(wrapper.find("main.approved-workspace").exists()).toBe(true);
  });

  it("places the price-library region list on the left between global navigation and workspace", () => {
    const style = document.createElement("style");
    style.textContent = readFileSync(resolve(process.cwd(), "src/styles.css"), "utf8");
    document.head.append(style);
    const wrapper = mount(AppShell, { attachTo: document.body, props: { screen: "price-library", mode: "ai" } });
    try {
      expect(wrapper.find(".approved-shell").classes()).toContain("price-library-shell");
      expect(getComputedStyle(wrapper.find(".approved-shell").element).gridTemplateColumns).toBe("76px var(--context-sidebar-width, 272px) minmax(0, 1fr)");
      expect(wrapper.get<HTMLElement>(".approved-shell").element.style.getPropertyValue("--context-sidebar-width")).toBe("272px");
      expect(wrapper.find("aside.approved-context-sidebar").attributes("aria-label")).toBe("地区列表侧栏");
      expect(wrapper.find("aside.approved-context-sidebar .price-region-list").exists()).toBe(true);
      expect(getComputedStyle(wrapper.find("aside.approved-context-sidebar").element).gridColumn).toBe("2");
      expect(getComputedStyle(wrapper.find("main.approved-workspace").element).gridColumn).toBe("3");
    } finally {
      wrapper.unmount();
      style.remove();
    }
  });

  it("places a country selector above the price-library province list", async () => {
    const wrapper = mount(AppShell, { props: { screen: "price-library", mode: "ai",
      priceCountries: [{ code: "CN", label: "中国" }, { code: "VN", label: "越南" }], selectedPriceCountryCode: "CN",
      priceRegions: [{ id: "gd", label: "广东省" }], selectedPriceRegionId: "gd" } });
    const selector = wrapper.get<HTMLSelectElement>('[data-price-country-select]');
    expect(selector.element.value).toBe("CN");
    expect(selector.element.compareDocumentPosition(wrapper.get('.price-region-list').element) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(wrapper.get('.price-region-list').text()).toContain("广东省");
    await selector.setValue("VN");
    expect(wrapper.emitted('select-price-country')?.[0]).toEqual(["VN"]);
    expect(selector.element.value).toBe("CN");
    await wrapper.setProps({ selectedPriceCountryCode: "VN", priceRegions: [{ id: "hn", label: "河内市" }], selectedPriceRegionId: "hn" });
    expect(wrapper.get('.price-region-list').text()).toContain("河内市");
    expect(wrapper.get('.price-region-list').text()).not.toContain("广东省");
  });

  it("offers a dedicated collapsible enterprise directory without the retired project list", async () => {
    const wrapper = mount(App);
    try {
      await wrapper.get('button[data-screen="iot-operations"]').trigger("click");
      await vi.dynamicImportSettled();
      await flushPromises();
      expect(wrapper.find('aside[aria-label="项目列表侧栏"]').exists()).toBe(false);
      const selector='aside[aria-label="园区与企业侧栏"] [data-park-directory]';
      expect(wrapper.get(selector).text()).not.toMatch(/东莞制造项目|工商业光伏|工商业光储/);
      expect(wrapper.get('.approved-sidebar-toggle').attributes('aria-expanded')).toBe('true');
      await wrapper.get('.approved-sidebar-toggle').trigger("click");
      expect(wrapper.find(selector).exists()).toBe(false);
      expect(wrapper.get('.approved-shell').classes()).toContain('sidebar-hidden');
      await wrapper.get('.approved-sidebar-toggle').trigger("click");
      expect(wrapper.find(selector).exists()).toBe(true);
      expect(wrapper.find('[data-iot-project]').exists()).toBe(false);
      const main = wrapper.get("main");
      expect(main.get("[data-park]").text()).toContain("园区能碳管理中心");
      expect(main.find('[data-factory-replay]').exists()).toBe(false);
      expect(main.find('[data-park-overview]').exists()).toBe(true);
      for(const key of [2,3,4,5,0]){
        await main.get('[data-park-link="'+key+'"]').trigger('click');
        expect(main.get('[data-park] h1').text()).toContain('运行大屏');
      }
      await main.get('[data-back-park]').trigger('click');
      expect(main.get('[data-park] h1').text()).toContain('园区能碳管理中心');
      await wrapper.get('[data-screen="start"]').trigger("click");
      await flushPromises();
      expect(wrapper.find('.approved-context-sidebar').exists()).toBe(true);
    } finally {
      wrapper.unmount();
    }
  });

  it("preserves the mode buttons and announces the selected mode", async () => {
    const wrapper = mount(AppShell, { props: { screen: "start", mode: "ai" } });
    const ai = wrapper.find('button[data-mode="ai"]');
    const expert = wrapper.find('button[data-mode="expert"]');

    expect(ai.attributes("aria-pressed")).toBe("true");
    expect(expert.attributes("aria-pressed")).toBe("false");
    await expert.trigger("click");
    expect(wrapper.emitted("mode-change")?.[0]).toEqual(["expert"]);
  });

  it("offers one fixed daily chat from workbench and project AI, even with no history", async () => {
    const wrapper = mount(AppShell, { props: { screen: "start", mode: "ai" } });
    const daily = () => wrapper.findAll("[data-daily-conversation]");
    expect(daily()).toHaveLength(1);
    expect(wrapper.get("[data-daily-conversation]").text()).toBe("日常对话");
    expect(wrapper.text()).not.toContain("暂无对话");
    await wrapper.get("[data-daily-conversation]").trigger("click");
    expect(wrapper.emitted("navigate")).toEqual([["ai-chat"]]);

    await wrapper.setProps({ screen: "ai-chat" });
    expect(daily()).toHaveLength(1);
    expect(wrapper.get("[data-daily-conversation]").attributes("aria-current")).toBe("page");
    expect(wrapper.get('[data-screen="start"]').attributes("aria-current")).toBe("page");
    await wrapper.get("[data-daily-conversation]").trigger("click");
    expect(wrapper.emitted("navigate")).toEqual([["ai-chat"]]);

    await wrapper.setProps({screen:"project-ai"});
    expect(daily()).toHaveLength(1);
    await wrapper.get("[data-daily-conversation]").trigger("click");
    expect(wrapper.emitted("navigate")?.at(-1)).toEqual(["ai-chat"]);
    for (const screen of ["library", "project-workspace"] as const) {
      await wrapper.setProps({ screen });
      expect(daily()).toHaveLength(0);
      expect(wrapper.text()).not.toContain("暂无对话");
    }
    await wrapper.get("[data-new-project]").trigger("click");
    expect(wrapper.emitted("new-project")).toEqual([[]]);
    wrapper.unmount();
  });

  it("shows the approved registration mark in the rail", () => {
    const wrapper = mount(AppShell, { props: { screen: "start", mode: "ai" } });
    expect(wrapper.find('.approved-rail-logo img[alt="源和储注册商标"]').attributes("src"))
      .toBe("/brand/源和储_注册商标_用户提供原图.png");
  });

  it("collapses and reopens the context sidebar with an accurate ARIA state", async () => {
    const wrapper = mount(AppShell, { props: { screen: "start", mode: "ai" } });
    const toggle = wrapper.find("button.approved-sidebar-toggle");

    expect(toggle.attributes("aria-expanded")).toBe("true");
    expect(toggle.attributes("aria-label")).toBe("隐藏侧栏");
    expect(toggle.attributes("title")).toBe("隐藏侧栏");
    expect(toggle.find("svg").exists()).toBe(true);
    expect(toggle.text()).toBe("");
    await toggle.trigger("click");
    expect(toggle.attributes("aria-expanded")).toBe("false");
    expect(toggle.attributes("aria-label")).toBe("展开侧栏");
    expect(toggle.attributes("title")).toBe("展开侧栏");
    expect(wrapper.find("aside.approved-context-sidebar").exists()).toBe(false);
    await toggle.trigger("click");
    expect(toggle.attributes("aria-expanded")).toBe("true");
    expect(wrapper.find("aside.approved-context-sidebar").exists()).toBe(true);
  });

  it("defaults to medium text and restores the last local font-size choice on reopening", async () => {
    const first = mount(AppShell, { props: { screen: "start", mode: "ai" } });
    expect(first.find('.approved-font-switch button[aria-pressed="true"]').text()).toBe("中");
    await first.findAll(".approved-font-switch button")[2]!.trigger("click");
    expect(first.find('.approved-font-switch button[aria-pressed="true"]').text()).toBe("大");
    first.unmount();

    const reopened = mount(AppShell, { props: { screen: "start", mode: "ai" } });
    expect(reopened.find('.approved-font-switch button[aria-pressed="true"]').text()).toBe("大");
    expect(reopened.find(".approved-shell").classes()).toContain("font-size-large");
    reopened.unmount();
  });

  it("keeps keyboard focus on the sidebar control while its region changes", async () => {
    const wrapper = mount(AppShell, { props: { screen: "start", mode: "ai" }, attachTo: document.body });
    const toggle = wrapper.find("button.approved-sidebar-toggle");
    (toggle.element as HTMLButtonElement).focus();
    expect(document.activeElement).toBe(toggle.element);
    await toggle.trigger("click");
    expect(document.activeElement).toBe(toggle.element);
    wrapper.unmount();
  });

  it("provides the accepted narrow-screen project-library entry", async () => {
    const wrapper = mount(AppShell, { props: { screen: "start", mode: "ai" } });
    const entry = wrapper.find("button.approved-mobile-projects");
    expect(entry.text()).toBe("项目库");
    await entry.trigger("click");
    expect(wrapper.emitted("navigate")?.[0]).toEqual(["library"]);
  });

  it("identifies non-wired catalog pages without claiming loaded data", () => {
    const wrapper = mount(AppShell, { props: { screen: "knowledge", mode: "ai" } });

    expect(wrapper.find('main[aria-label="知识库"]').exists()).toBe(true);
    expect(wrapper.find('main [role="status"]').text()).toContain("暂不可用");
  });
});

describe("desktop shell navigation", () => {
  it("shows the active local project in the breadcrumb instead of saying no project", () => {
    const wrapper = mount(AppShell, { props: { screen: "basic-info", mode: "expert", activeProjectName: "惠州园区" } });
    expect(wrapper.find(".approved-crumb").text()).toContain("惠州园区");
    expect(wrapper.find(".approved-crumb").text()).not.toContain("未进入项目");
  });
  it("opens the workbench and project library without fabricating project data", async () => {
    const wrapper = mount(App);
    expect(wrapper.find(".approved-start").exists()).toBe(true);
    expect(wrapper.find(".approved-composer textarea").attributes("disabled")).toBeUndefined();
    expect(wrapper.find(".approved-composer .send-action").attributes("disabled")).toBeDefined();

    await wrapper.find('button[data-screen="library"]').trigger("click");
    expect(wrapper.find(".approved-project-library").exists()).toBe(true);
    expect(wrapper.find(".approved-project-library .project-empty[role=status]").text()).toContain("本机暂无项目");

    await wrapper.find('button[data-screen="knowledge"]').trigger("click");
    expect(wrapper.find('main[aria-label="知识库"] [role=status]').text()).toContain("知识库暂时无法使用，请检查网络");
  });

  it("opens the project library when expert mode has no current project", async () => {
    const wrapper = mount(App);
    await wrapper.find('button[data-mode="expert"]').trigger("click");
    expect(wrapper.find('button[data-mode="expert"]').attributes("aria-pressed")).toBe("true");
    expect(wrapper.find(".approved-project-library").exists()).toBe(true);
    expect(wrapper.find(".approved-crumb").text()).toContain("未进入项目");
    expect(wrapper.find('nav[aria-label="专家功能分类"]').exists()).toBe(false);

    await wrapper.find('button[data-mode="ai"]').trigger("click");
    expect(wrapper.find(".approved-start").exists()).toBe(true);
  });
});

it.each([
  { screen: "project-workspace", mode: "expert", panel: "approved-project-assistant" },
  { screen: "project-ai", mode: "ai", panel: "approved-project-cards" },
] as const)("reclaims the sidebar column when the $screen panel is collapsed", async ({ screen, mode, panel }) => {
  const style = document.createElement("style");
  style.textContent = readFileSync(resolve(process.cwd(), "src/styles.css"), "utf8");
  document.head.append(style);
  const wrapper = mount(AppShell, { attachTo: document.body, props: { screen, mode } });
  try {
    const body = wrapper.get(".approved-workspace-body");
    const aside = wrapper.get(".approved-project-side-panel");
    const toggle = aside.get(`button[aria-controls="${panel}"]`);
    if (toggle.attributes("aria-expanded") === "true") await toggle.trigger("click");

    expect(getComputedStyle(body.element).gridTemplateColumns).toBe("minmax(0, 1fr)");
    expect(getComputedStyle(aside.element).position).toBe("absolute");
    expect(wrapper.find(`[role="separator"][aria-controls="${panel}"]`).exists()).toBe(false);

    await toggle.trigger("click");
    expect(toggle.attributes("aria-expanded")).toBe("true");
    expect(getComputedStyle(body.element).gridTemplateColumns).toBe("minmax(0, 1fr) var(--project-side-panel-width)");
    expect(getComputedStyle(aside.element).position).not.toBe("absolute");
  } finally {
    wrapper.unmount();
    style.remove();
  }
});

it("resizes both sides of the current expert workspace and collapses AI assistance", async () => {
  const previousWidth = window.innerWidth;
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 1800 });
  const wrapper = mount(AppShell, { props: { screen: "project-workspace", mode: "expert", activeProjectName: "广东项目样本" } });
  try {
    const left = wrapper.get('[role="separator"][aria-controls="approved-context-sidebar"]');
    expect(left.attributes("aria-valuenow")).toBe("272");
    await left.trigger("keydown", { key: "Home" });
    expect(left.attributes("aria-valuenow")).toBe("181");
    await left.trigger("keydown", { key: "End" });
    expect(left.attributes("aria-valuenow")).toBe("544");
    const ai = wrapper.get('button[aria-controls="approved-project-assistant"]');
    expect(ai.attributes("aria-expanded")).toBe("false");
    await ai.trigger("click");
    const right = wrapper.get('[role="separator"][aria-controls="approved-project-assistant"]');
    expect(right.attributes("aria-valuenow")).toBe("272");
    await right.trigger("keydown", { key: "ArrowLeft" });
    expect(right.attributes("aria-valuenow")).toBe("288");
    await ai.trigger("click");
    expect(wrapper.find('[role="separator"][aria-controls="approved-project-assistant"]').exists()).toBe(false);
    expect(ai.attributes("aria-expanded")).toBe("false");
  } finally {
    wrapper.unmount();
    Object.defineProperty(window, "innerWidth", { configurable: true, value: previousWidth });
  }
});

it("shares the workbench sidebar divider and width across desktop screens", async () => {
  const previousWidth = window.innerWidth;
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 1800 });
  const wrapper = mount(AppShell, { props: { screen: "start", mode: "ai" } });
  const divider = '[role="separator"][aria-controls="approved-context-sidebar"]';
  try {
    await wrapper.get(divider).trigger("keydown", { key: "ArrowRight" });
    for (const screen of ["knowledge", "price-library", "products", "library", "tools", "account"] as const) {
      await wrapper.setProps({ screen });
      expect(wrapper.get(divider).attributes("aria-valuenow")).toBe("288");
      expect(wrapper.get(divider).attributes("aria-valuemin")).toBe("181");
      expect(wrapper.get(divider).attributes("aria-valuemax")).toBe("544");
    }
    await wrapper.get(divider).trigger("keydown", { key: "Home" });
    await wrapper.get(".approved-sidebar-toggle").trigger("click");
    expect(wrapper.find(divider).exists()).toBe(false);
    await wrapper.get(".approved-sidebar-toggle").trigger("click");
    await wrapper.setProps({ screen: "start" });
    expect(wrapper.get(divider).attributes("aria-valuenow")).toBe("181");
  } finally {
    wrapper.unmount();
    Object.defineProperty(window, "innerWidth", { configurable: true, value: previousWidth });
  }
});

it("resizes, hides and restores project cards independently of expert AI assistance", async () => {
  const previousWidth = window.innerWidth;
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 1800 });
  const wrapper = mount(AppShell, {
    props: { screen: "project-ai", mode: "ai", activeProjectName: "广东项目样本" },
    slots: { default: "<p>广东项目对话</p>" },
  });
  const cardsButton = 'button[aria-controls="approved-project-cards"]';
  const cardsSplitter = '[role="separator"][aria-controls="approved-project-cards"]';
  try {
    expect(wrapper.get(cardsButton).attributes("aria-expanded")).toBe("true");
    expect(wrapper.get(cardsSplitter).attributes("aria-valuenow")).toBe("272");
    await wrapper.get(cardsSplitter).trigger("keydown", { key: "ArrowLeft" });
    expect(wrapper.get(cardsSplitter).attributes("aria-valuenow")).toBe("288");

    await wrapper.get(cardsButton).trigger("click");
    expect(wrapper.get(cardsButton).attributes("aria-expanded")).toBe("false");
    expect(wrapper.find(cardsSplitter).exists()).toBe(false);
    expect(wrapper.get<HTMLElement>("#approved-project-cards").element.style.display).toBe("none");
    expect(wrapper.get("main").text()).toContain("广东项目对话");

    await wrapper.setProps({ screen: "project-workspace", mode: "expert" });
    const assistant = wrapper.get('button[aria-controls="approved-project-assistant"]');
    expect(assistant.attributes("aria-expanded")).toBe("false");
    await assistant.trigger("click");
    expect(wrapper.get('[role="separator"][aria-controls="approved-project-assistant"]').attributes("aria-valuenow")).toBe("272");

    await wrapper.setProps({ screen: "project-ai", mode: "ai" });
    expect(wrapper.get(cardsButton).attributes("aria-expanded")).toBe("false");
    await wrapper.get(cardsButton).trigger("click");
    expect(wrapper.get<HTMLElement>("#approved-project-cards").element.style.display).not.toBe("none");
    expect(wrapper.get(cardsSplitter).attributes("aria-valuenow")).toBe("288");
  } finally {
    wrapper.unmount();
    Object.defineProperty(window, "innerWidth", { configurable: true, value: previousWidth });
  }
});

it('R11 keeps the project daily-history link inert while its calculation is busy',async()=>{
 const w=mount(AppShell,{props:{screen:'project-ai',mode:'ai',dailyConversationBusy:true} as any});try{
  const link=w.get<HTMLButtonElement>('[data-daily-conversation]');expect(link.element.disabled).toBe(true);
  await link.trigger('click');expect(w.emitted('navigate')).toBeUndefined();
  await w.setProps({dailyConversationBusy:false} as any);await link.trigger('click');expect(w.emitted('navigate')).toEqual([['ai-chat']]);
 }finally{w.unmount();}
});
