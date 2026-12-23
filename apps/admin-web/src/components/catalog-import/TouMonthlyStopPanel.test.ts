import { flushPromises, mount } from "@vue/test-utils";
import { beforeEach, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ preview: vi.fn(), stop: vi.fn() }));
vi.mock("../../api/catalog", () => ({ previewTouMonthlyStop: api.preview, stopTouMonthly: api.stop }));
import TouMonthlyStopPanel from "./TouMonthlyStopPanel.vue";

const releaseId = "11111111-1111-4111-8111-111111111111";
const actorId = "22222222-2222-4222-8222-222222222222";

beforeEach(() => {
  api.preview.mockReset().mockResolvedValue({ targetReleaseId: releaseId, effectiveMonth: "2026-07",
    sourcePriceAreaObjectId: "33333333-3333-4333-8333-333333333333",
    affectedTargetPriceAreaObjectIds: ["44444444-4444-4444-8444-444444444444"],
    targetValidFrom: "2026-01-01T00:00:00Z", targetValidTo: null,
    blocked: false, fingerprint: "a".repeat(32) });
  api.stop.mockReset().mockResolvedValue({ status: "STOPPED", targetReleaseId: releaseId, effectiveMonth: "2026-07" });
});

it("separates monthly stop from permanent delete and requires an explicit month, unlock and confirmation", async () => {
  const wrapper = mount(TouMonthlyStopPanel, { props: { releaseId, month: "2026-07", actorId } });
  expect(wrapper.text()).toContain("以前的月份不变");
  expect(wrapper.find('[data-action="confirm-tou-stop"]').exists()).toBe(false);
  await wrapper.get<HTMLInputElement>('[data-action="tou-stop-unlock"]').setValue("local-secret");
  await wrapper.get('[data-action="preview-tou-stop"]').trigger("click");
  await flushPromises();
  expect(api.preview).toHaveBeenCalledWith(releaseId, "2026-07", actorId, "local-secret");
  expect(wrapper.text()).toContain("共用这份时段的区域会一起停用");
  const confirm = wrapper.get<HTMLButtonElement>('[data-action="confirm-tou-stop"]');
  expect(confirm.element.disabled).toBe(true);
  await wrapper.get<HTMLInputElement>('[data-action="ack-tou-stop"]').setValue(true);
  expect(confirm.element.disabled).toBe(false);
  await confirm.trigger("click");
  await flushPromises();
  expect(api.stop).toHaveBeenCalledWith(releaseId, "2026-07", "a".repeat(32), actorId, "local-secret");
  expect(wrapper.emitted("stopped")?.[0]).toEqual(["2026-07"]);
  expect(wrapper.get<HTMLInputElement>('[data-action="tou-stop-unlock"]').element.value).toBe("");
});

it("does not confirm or retain the unlock after a failed stop", async () => {
  api.stop.mockRejectedValueOnce(new Error("selection changed"));
  const wrapper = mount(TouMonthlyStopPanel, { props: { releaseId, month: "2026-07", actorId } });
  await wrapper.get<HTMLInputElement>('[data-action="tou-stop-unlock"]').setValue("local-secret");
  await wrapper.get('[data-action="preview-tou-stop"]').trigger("click");
  await flushPromises();
  await wrapper.get<HTMLInputElement>('[data-action="ack-tou-stop"]').setValue(true);
  await wrapper.get('[data-action="confirm-tou-stop"]').trigger("click");
  await flushPromises();
  expect(wrapper.get('[role="alert"]').text()).toContain("selection changed");
  expect(wrapper.emitted("stopped")).toBeUndefined();
  expect(wrapper.get<HTMLInputElement>('[data-action="tou-stop-unlock"]').element.value).toBe("");
});
