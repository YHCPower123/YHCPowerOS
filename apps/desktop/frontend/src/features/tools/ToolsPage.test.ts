import { mount } from "@vue/test-utils";
import { expect, it } from "vitest";
import ToolsPage from "./ToolsPage.vue";

it("shows tool cards without version numbers and keeps existing tool entry points", async () => {
  const wrapper = mount(ToolsPage);
  const cards = wrapper.findAll('button[data-tool]:not([data-tool="ai-rules"])');
  expect(cards).toHaveLength(19);
  expect(wrapper.get('[data-tool="proposal"]').text()).toContain("方案输出模板");
  expect(wrapper.get('[data-tool="company"]').text()).toContain("企业信息及名片管理");
  for (const card of cards) {
    expect(card.find("[data-module-icon]").exists()).toBe(true);
    expect(card.find("[data-module-version]").exists()).toBe(false);
  }
  await wrapper.get('[data-tool="coupling"]').trigger("click");
  expect(wrapper.emitted("navigate")).toEqual([["coupling-workspace"]]);
  await wrapper.get('[data-tool="data-recognition"]').trigger("click");
  expect(wrapper.findComponent({ name: "DataRecognitionPluginPanel" }).exists()).toBe(true);
});

it("opens the rooftop editor from the standalone capability card", async () => {
  const wrapper = mount(ToolsPage);
  const card = wrapper.get('[data-tool="rooftop-visual"]');
  expect(card.text()).toContain("AI效果图");
  await card.trigger("click");
  expect(wrapper.emitted("navigate")).toEqual([["rooftop-visual"]]);
});

it("opens the desktop operation IoT tool from the tools library", async () => {
  const wrapper = mount(ToolsPage);
  const card = wrapper.get('[data-tool="iot"]');
  expect(card.text()).toContain("能碳管理");
  await card.trigger("click");
  expect(wrapper.emitted("navigate")).toEqual([["iot-operations"]]);
});

it("uses a standard rule card and puts the single update action in its details", async () => {
  const current = {
    version: 2, releaseId: "rule-v2", contentSha256: "a".repeat(64),
    config: { name: "应用规则", notes: "补充基础信息问法", project: [{
      id: "capacity", page: "ASSUMPTIONS" as const, label: "光伏容量", aliases: ["装机容量"],
      related: [
        { question: "查看已保存的收益？", requires: "SAVED_RESULT" as const },
        { question: "如何查看电价？", targetId: "project-tariff" },
        { question: "如何查看容量设置？" },
      ],
    }] },
  };
  const wrapper = mount(ToolsPage, { props: { aiRuleCurrent: current } });
  const card = wrapper.get('button[data-tool="ai-rules"]');
  expect(card.text()).toContain("AI 问答规则");
  expect(card.text()).not.toMatch(/v2|版本|补充基础信息问法|后台版本|检查更新|试问示例/);

  await card.trigger("click");
  const detail = wrapper.get('[aria-labelledby="ai-rule-detail-title"]');
  const button = (text: string) => detail.findAll("button").find(item => item.text() === text)!;
  expect(detail.text()).toContain("补充基础信息问法");
  await button("试问示例").trigger("click");
  expect(wrapper.emitted("tryAiRuleQuestion")).toEqual([["如何查看容量设置？"]]);

  await button("检查更新").trigger("click");
  expect(wrapper.emitted("checkAiRules")).toEqual([[]]);
  expect(button("应用正式版")).toBeUndefined();
  await wrapper.setProps({ aiRuleBusy: true });
  expect(button("检查更新").element.disabled).toBe(true);
  await wrapper.findAll("button").find(item => item.text() === "返回工具库")!.trigger("click");
  expect(wrapper.get('button[data-tool="ai-rules"]').text()).toContain("AI 问答规则");
});
