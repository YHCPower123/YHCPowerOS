import { mount } from "@vue/test-utils";
import { nextTick } from "vue";
import { describe, expect, it } from "vitest";

import ReviewDetailDrawer from "./ReviewDetailDrawer.vue";

const candidate = {
  sourceRecordKey: "广东省维护范围",
  classification: "PENDING_REVIEW",
  scopeLabel: "广东省维护范围",
  sourceVersion: "2026.09",
  sourceLocator: "policy.pdf#page=3",
  issues: [],
  rawPayload: {},
  projectedPayload: {},
};

describe("ReviewDetailDrawer", () => {
  it("exposes dialog semantics and an accessible close action", async () => {
    const wrapper = mount(ReviewDetailDrawer, {
      props: { candidate: candidate as never, draft: null },
    });

    const drawer = wrapper.get("[role='dialog']");
    expect(drawer.attributes("aria-modal")).toBe("true");
    expect(drawer.attributes("aria-labelledby")).toBe("review-detail-title");
    expect(wrapper.get("#review-detail-title").text()).toBe("广东省维护范围");

    await wrapper.get("button[aria-label='关闭详情']").trigger("click");
    expect(wrapper.emitted("close")).toHaveLength(1);
  });

  it("moves focus into the dialog and supports Escape and trapped Tab navigation", async () => {
    const wrapper = mount(ReviewDetailDrawer, {
      attachTo: document.body,
      props: { candidate: candidate as never, draft: null },
    });
    await nextTick();

    const drawer = wrapper.get<HTMLElement>("[role='dialog']");
    const close = wrapper.get<HTMLButtonElement>("button[aria-label='关闭详情']");
    expect(document.activeElement).toBe(drawer.element);

    const lastSummary = wrapper.findAll<HTMLElement>("summary").at(-1)!;
    lastSummary.element.focus();
    await lastSummary.trigger("keydown", { key: "Tab" });
    expect(document.activeElement).toBe(close.element);

    await close.trigger("keydown", { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(lastSummary.element);

    await drawer.trigger("keydown", { key: "Escape" });
    expect(wrapper.emitted("close")).toHaveLength(1);
    wrapper.unmount();
  });
});
