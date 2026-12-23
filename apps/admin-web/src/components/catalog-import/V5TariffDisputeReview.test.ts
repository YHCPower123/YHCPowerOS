import { flushPromises, mount } from "@vue/test-utils";
import { beforeEach, expect, it, vi } from "vitest";

import V5TariffDisputeReview from "./V5TariffDisputeReview.vue";

const api = vi.hoisted(() => ({ listV5TariffChoices: vi.fn(), publishV5TariffChoice: vi.fn() }));
vi.mock("../../api/catalogImport", async (original) => ({ ...(await original<typeof import("../../api/catalogImport")>()), ...api }));

const mainRowKey = "b".repeat(64);
const alternateRowKey = "c".repeat(64);
const mainChoice = {
  businessKey: "a".repeat(64), billingPeriod: "2025-06", priceAreaCode: "X", priceAreaName: "测试区域",
  mainPriceConflict: true, pendingComponentCodes: [], publicationRevision: 0,
  publishedRowKey: null,
  rowOptions: [
    { rowKey: mainRowKey, sourceLocator: "资料 A / 行 1", pricesCnyPerKwh: { FLAT: "0" }, capacityPriceCnyPerKvaMonth: null, demandPriceCnyPerKwMonth: null, priceComponent: null, gridZone: null },
    { rowKey: alternateRowKey, sourceLocator: "资料 B / 行 2", pricesCnyPerKwh: { FLAT: null }, capacityPriceCnyPerKvaMonth: null, demandPriceCnyPerKwMonth: null, priceComponent: null, gridZone: null },
  ],
  componentOptions: {},
};

beforeEach(() => {
  api.listV5TariffChoices.mockReset().mockResolvedValue({ candidateId: "candidate", candidateRevision: 1, page: 1, pageSize: 12, total: 1, items: [mainChoice] });
  api.publishV5TariffChoice.mockReset().mockResolvedValue({ businessKey: mainChoice.businessKey, releaseId: "release-1", publicationRevision: 1, status: "PUBLISHED", pendingComponentCodes: [] });
});

it("shows zero and null separately, and requires a source choice plus explicit confirmation", async () => {
  const wrapper = mount(V5TariffDisputeReview, { props: { candidateId: "candidate", actorId: "actor", year: "2025", month: "6" } });
  await flushPromises();
  expect(api.listV5TariffChoices).toHaveBeenCalledWith("candidate", expect.objectContaining({ year: 2025, month: 6 }), "actor", expect.any(Function), expect.any(AbortSignal));
  await wrapper.find(".choice-item").trigger("click");
  expect(wrapper.text()).toContain("平 0");
  expect(wrapper.text()).toContain("平 空");
  expect(wrapper.find("button.primary").attributes("disabled")).toBeDefined();
  await wrapper.find('input[value="' + mainRowKey + '"]').setValue();
  await wrapper.find("button.primary").trigger("click");
  expect(wrapper.find('[role="dialog"]').exists()).toBe(true);
  expect(wrapper.find('[role="dialog"]').text()).toContain("平 0");
  expect(wrapper.find('[role="dialog"]').text()).toContain("资料 A / 行 1");
  expect(api.publishV5TariffChoice).not.toHaveBeenCalled();
  await wrapper.find(".dialog-actions .primary").trigger("click");
  await flushPromises();
  expect(api.publishV5TariffChoice).toHaveBeenCalledWith("candidate", expect.objectContaining({
    businessKey: mainChoice.businessKey, selectedRowKey: mainRowKey,
    expectedPublicationRevision: 0,
  }), "actor");
  expect(wrapper.text()).toContain("已发布");
});

it("does not republish determined main price when choosing one component", async () => {
  api.listV5TariffChoices.mockResolvedValueOnce({ candidateId: "candidate", candidateRevision: 1, page: 1, pageSize: 12, total: 1,
    items: [{ ...mainChoice, mainPriceConflict: false, publishedRowKey: mainRowKey, publicationRevision: 1, pendingComponentCodes: ["FEE"], componentOptions: {
      FEE: [{ index: 0, rowKey: mainRowKey, energyPrice: "0", sourceLocator: "资料 A" },
        { index: 1, rowKey: alternateRowKey, energyPrice: "1", sourceLocator: "资料 B" }],
    } }] });
  const wrapper = mount(V5TariffDisputeReview, { props: { candidateId: "candidate", actorId: "actor", year: "2025", month: "" } });
  await flushPromises();
  await wrapper.find(".choice-item").trigger("click");
  await wrapper.find('input[name="v5-component-FEE"][value="0"]').setValue();
  await wrapper.find("button.primary").trigger("click");
  expect(wrapper.find('[role="dialog"]').text()).toContain("FEE：0");
  expect(wrapper.find('[role="dialog"]').text()).toContain("保持已发布的主价格");
  await wrapper.find(".dialog-actions .primary").trigger("click");
  await flushPromises();
  expect(api.publishV5TariffChoice).toHaveBeenCalledWith("candidate", expect.objectContaining({
    selectedRowKey: null, componentChoices: { FEE: 0 }, expectedPublicationRevision: 1,
  }), "actor");
});
