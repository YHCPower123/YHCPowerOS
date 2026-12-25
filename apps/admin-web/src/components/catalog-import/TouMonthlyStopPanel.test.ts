import { flushPromises, mount } from "@vue/test-utils";
import { beforeEach, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ shared: vi.fn(), stop: vi.fn(), restore: vi.fn() }));
vi.mock("../../api/catalog", async importOriginal => ({ ...await importOriginal<typeof import("../../api/catalog")>(),
  fetchTouSharedAreas: api.shared, stopCatalogRecord: api.stop, restoreCatalogRecord: api.restore }));
import { CatalogApiError } from "../../api/catalog";
import TouMonthlyStopPanel from "./TouMonthlyStopPanel.vue";

const releaseId = "11111111-1111-4111-8111-111111111111", actorId = "22222222-2222-4222-8222-222222222222", areaId = "44444444-4444-4444-8444-444444444444";
const open = async (stoppedFrom: string | null) => {
  const wrapper = mount(TouMonthlyStopPanel, { props: { releaseId, stoppedFrom, actorId, areaLabels: [{ objectId: areaId, displayName: "深圳" }] } });
  await flushPromises(); return wrapper;
};

beforeEach(() => { api.shared.mockReset().mockResolvedValue([areaId]); api.stop.mockReset().mockResolvedValue(undefined); api.restore.mockReset().mockResolvedValue(undefined); });

it("names the areas that stop together and stops only after a month is chosen and confirmed", async () => {
  const wrapper = await open(null);
  expect(wrapper.get("[data-tou-shared]").text()).toContain("深圳"); expect(wrapper.find("[type=password]").exists()).toBe(false);
  const confirm = wrapper.get<HTMLButtonElement>('[data-action="confirm-tou-stop"]'); expect(confirm.element.disabled).toBe(true);
  await wrapper.get('[data-action="tou-stop-month"]').setValue("2026-07"); await confirm.trigger("click"); await flushPromises();
  expect(api.stop).toHaveBeenCalledWith("tou-plans", releaseId, "2026-07", actorId); expect(wrapper.emitted("changed")).toEqual([["2026-07"]]);
});

it("restores a stopped policy and explains a rejected month in plain words", async () => {
  const stopped = await open("2026-07"); await stopped.get('[data-action="confirm-tou-stop"]').trigger("click"); await flushPromises();
  expect(api.restore).toHaveBeenCalledWith("tou-plans", releaseId, actorId); expect(stopped.emitted("changed")).toEqual([[null]]);
  api.stop.mockRejectedValueOnce(new CatalogApiError("CATALOG_STOP_INVALID_MONTH", "x", []));
  const wrapper = await open(null); await wrapper.get('[data-action="tou-stop-month"]').setValue("2020-01");
  await wrapper.get('[data-action="confirm-tou-stop"]').trigger("click"); await flushPromises();
  expect(wrapper.get("[role=alert]").text()).toContain("有效时间内"); expect(wrapper.emitted("changed")).toBeUndefined();
});
