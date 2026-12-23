import { mount } from "@vue/test-utils";
import { describe, expect, it } from "vitest";

import BaseDataManagementView from "./BaseDataManagementView.vue";

describe("BaseDataManagementView", () => {
  it("presents five base-data categories with truthful availability states", () => {
    const wrapper = mount(BaseDataManagementView);
    const cards = wrapper.findAll("[data-base-data-card]");

    expect(cards).toHaveLength(5);
    expect(cards.map((card) => card.text())).toEqual([
      expect.stringContaining("行政区与电网"),
      expect.stringContaining("分时时段"),
      expect.stringContaining("代理购电价"),
      expect.stringContaining("实时电价"),
      expect.stringContaining("风光资源"),
    ]);
    expect(cards.slice(0, 3).every((card) => card.text().includes("进入审查"))).toBe(true);
    expect(cards.slice(3).every((card) => card.text().includes("待接入"))).toBe(true);
    expect(cards.every((card) => card.element.tagName === "BUTTON")).toBe(true);
  });

  it("opens an available category and keeps the unavailable category honest", async () => {
    const wrapper = mount(BaseDataManagementView);
    const cards = wrapper.findAll("[data-base-data-card]");

    await cards[0]!.trigger("click");
    expect(wrapper.emitted("select")?.[0]).toEqual(["geo-grid"]);

    await cards[3]!.trigger("click");
    expect(wrapper.emitted("select")).toHaveLength(1);
    expect(wrapper.get("[role='status']").text()).toContain("实时电价尚未接入全国审查区");
    expect(wrapper.get("[role='status']").text()).toContain("不会展示样例数据");
  });

  it("keeps card focus visible in the document flow", async () => {
    const wrapper = mount(BaseDataManagementView, { attachTo: document.body });
    const firstCard = wrapper.get<HTMLButtonElement>("[data-base-data-card]");

    firstCard.element.focus();
    expect(document.activeElement).toBe(firstCard.element);
    wrapper.unmount();
  });
});
