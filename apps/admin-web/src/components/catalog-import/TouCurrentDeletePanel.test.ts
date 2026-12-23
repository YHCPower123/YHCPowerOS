import { flushPromises, mount } from "@vue/test-utils";
import { beforeEach, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ preview: vi.fn(), remove: vi.fn() }));
vi.mock("../../api/catalog", () => ({ previewTouCurrentDelete: api.preview, deleteTouCurrentExact: api.remove }));
import TouCurrentDeletePanel from "./TouCurrentDeletePanel.vue";

const releaseId = "11111111-1111-4111-8111-111111111111";
const actorId = "22222222-2222-4222-8222-222222222222";
const preview = { targetReleaseId: releaseId, fingerprint: "a".repeat(32), blocked: false,
  targetObjectId: "55555555-5555-4555-8555-555555555555",
  sourcePriceAreaObjectId: "33333333-3333-4333-8333-333333333333",
  validFrom: "2026-07-01T00:00:00Z", validTo: null, gapValidTo: null,
  periodCount: 288, affectedTargetPriceAreaObjectIds: ["44444444-4444-4444-8444-444444444444"],
  monthlyStops: [],
  references: { proxyTariffV3: 0, reviewRelease: 0, reviewCandidate: 0, v22Base: 0 } };

beforeEach(() => {
  api.preview.mockReset().mockResolvedValue(preview);
  api.remove.mockReset().mockResolvedValue({ status: "DELETED", targetReleaseId: releaseId });
});

it("requires local unlock and an exact impact preview before exposing irreversible confirmation", async () => {
  const wrapper = mount(TouCurrentDeletePanel, { props: { releaseId, month: "2026-07", actorId } });
  expect(wrapper.text()).toContain("2026-07");
  expect(api.preview).not.toHaveBeenCalled();
  expect(wrapper.find('[data-action="confirm-tou-delete"]').exists()).toBe(false);
  await wrapper.get<HTMLInputElement>('[data-action="tou-delete-unlock"]').setValue("local-secret");
  await wrapper.get('[data-action="preview-tou-delete"]').trigger("click");
  await flushPromises();
  expect(api.preview).toHaveBeenCalledWith(releaseId, actorId, "local-secret");
  expect(wrapper.text()).toContain("288");
  expect(wrapper.text()).toContain("受影响的共用区域");
  expect(api.remove).not.toHaveBeenCalled();
  await wrapper.get<HTMLInputElement>('[data-action="ack-tou-delete"]').setValue(true);
  await wrapper.get('[data-action="confirm-tou-delete"]').trigger("click");
  await flushPromises();
  expect(api.remove).toHaveBeenCalledWith(releaseId, preview.fingerprint, actorId, "local-secret");
  expect(wrapper.emitted("deleted")).toHaveLength(1);
});

it("never sends DELETE when the database preview reports dependent references", async () => {
  api.preview.mockResolvedValue({ ...preview, blocked: true, references: { ...preview.references, proxyTariffV3: 1 } });
  const wrapper = mount(TouCurrentDeletePanel, { props: { releaseId, month: "2026-07", actorId } });
  await wrapper.get<HTMLInputElement>('[data-action="tou-delete-unlock"]').setValue("local-secret");
  await wrapper.get('[data-action="preview-tou-delete"]').trigger("click");
  await flushPromises();
  expect(wrapper.text()).toContain("关联记录");
  expect(wrapper.find('[data-action="confirm-tou-delete"]').exists()).toBe(false);
  expect(api.remove).not.toHaveBeenCalled();
});

it("drops the preview and secret on cancel without deleting", async () => {
  const wrapper = mount(TouCurrentDeletePanel, { props: { releaseId, month: "2026-07", actorId } });
  await wrapper.get<HTMLInputElement>('[data-action="tou-delete-unlock"]').setValue("local-secret");
  await wrapper.get('[data-action="preview-tou-delete"]').trigger("click");
  await flushPromises();
  await wrapper.get('[data-action="cancel-tou-delete"]').trigger("click");
  expect(wrapper.emitted("cancel")).toHaveLength(1);
  expect(wrapper.find('[data-action="confirm-tou-delete"]').exists()).toBe(false);
  expect(api.remove).not.toHaveBeenCalled();
});

it("clears the local secret after a failed preview or a failed exact delete", async () => {
  api.preview.mockRejectedValueOnce(new Error("preview changed"));
  const wrapper = mount(TouCurrentDeletePanel, { props: { releaseId, month: "2026-07", actorId } });
  const unlock = wrapper.get<HTMLInputElement>('[data-action="tou-delete-unlock"]');
  await unlock.setValue("local-secret");
  await wrapper.get('[data-action="preview-tou-delete"]').trigger("click");
  await flushPromises();
  expect(unlock.element.value).toBe("");
  await unlock.setValue("local-secret");
  await wrapper.get('[data-action="preview-tou-delete"]').trigger("click");
  await flushPromises();
  api.remove.mockRejectedValueOnce(new Error("selection changed"));
  await wrapper.get<HTMLInputElement>('[data-action="ack-tou-delete"]').setValue(true);
  await wrapper.get('[data-action="confirm-tou-delete"]').trigger("click");
  await flushPromises();
  expect(unlock.element.value).toBe("");
  expect(wrapper.find('[data-action="confirm-tou-delete"]').exists()).toBe(false);
});

it("does not present an expired TOU release as the end of an open-ended deletion gap", async () => {
  api.preview.mockResolvedValue({ ...preview, validTo: "2026-12-31T16:00:00Z", gapValidTo: null });
  const wrapper = mount(TouCurrentDeletePanel, { props: { releaseId, month: "2026-07", actorId } });
  await wrapper.get<HTMLInputElement>('[data-action="tou-delete-unlock"]').setValue("local-secret");
  await wrapper.get('[data-action="preview-tou-delete"]').trigger("click");
  await flushPromises();
  expect(wrapper.text()).toContain("一直到下一段时段生效");
  expect(wrapper.text()).not.toContain("至 2027");
});
