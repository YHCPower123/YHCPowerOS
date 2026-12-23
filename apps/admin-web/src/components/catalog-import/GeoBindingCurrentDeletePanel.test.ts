import { flushPromises, mount } from "@vue/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import GeoBindingCurrentDeletePanel from "./GeoBindingCurrentDeletePanel.vue";

afterEach(() => vi.unstubAllGlobals());
const release = "00000000-0000-4000-8000-000000000741";
const actor = "00000000-0000-4000-8000-000000000009";
const preview = { targetReleaseId: release, targetObjectId: "00000000-0000-4000-8000-000000000742",
  regionObjectId: "00000000-0000-4000-8000-000000000743", priceAreaObjectId: "00000000-0000-4000-8000-000000000744",
  coverageType: "COMBINATION", validFrom: "2026-07-01T00:00:00Z", validTo: null, gapValidTo: null,
  nextFormalValidFrom: null, otherObjectReleases: [], references: { reviewRelease: 0, reviewCandidate: 0, v22Base: 0 },
  blocked: false, fingerprint: "c".repeat(32) };
const props = { releaseId: release, actorId: actor, expectedRegionId: preview.regionObjectId,
  expectedAreaId: preview.priceAreaObjectId, regionLabel: "石家庄市（CN_C_1301）", areaLabel: "河北南部（PA_HEBEI_SOUTH）" };

it("requires preview and explicit acknowledgement before exact GEO binding deletion", async () => {
  const fetchMock = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify(preview), { status: 200 }))
    .mockResolvedValueOnce(new Response(JSON.stringify({ status: "DELETED", targetReleaseId: release }), { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
  const wrapper = mount(GeoBindingCurrentDeletePanel, { props });
  expect(wrapper.find('[data-action="confirm-geo-delete"]').exists()).toBe(false);
  await wrapper.get('[data-action="geo-delete-unlock"]').setValue("local-secret");
  await wrapper.get('[data-action="preview-geo-delete"]').trigger("click"); await flushPromises();
  expect(wrapper.text()).toContain(preview.regionObjectId);
  expect(wrapper.text()).toContain("石家庄市（CN_C_1301）");
  expect(wrapper.get('[data-action="confirm-geo-delete"]').attributes("disabled")).toBeDefined();
  await wrapper.get('[data-action="ack-geo-delete"]').setValue(true);
  await wrapper.get('[data-action="confirm-geo-delete"]').trigger("click"); await flushPromises();
  expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "DELETE")).toHaveLength(1);
  expect(wrapper.emitted("deleted")).toHaveLength(1);
  expect((wrapper.get('[data-action="geo-delete-unlock"]').element as HTMLInputElement).value).toBe("");
});

it("does not delete a blocked binding and clears its unlock input", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ ...preview, blocked: true, references: { ...preview.references, reviewRelease: 1 } }), { status: 200 })));
  const wrapper = mount(GeoBindingCurrentDeletePanel, { props });
  await wrapper.get('[data-action="geo-delete-unlock"]').setValue("local-secret");
  await wrapper.get('[data-action="preview-geo-delete"]').trigger("click"); await flushPromises();
  expect(wrapper.text()).toContain("暂不可删除");
  expect(wrapper.find('[data-action="confirm-geo-delete"]').exists()).toBe(false);
  expect((wrapper.get('[data-action="geo-delete-unlock"]').element as HTMLInputElement).value).toBe("");
});

it("uses exact object ids without falsely blocking a valid deletion when a display label is unavailable", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify(preview), { status: 200 })));
  const wrapper = mount(GeoBindingCurrentDeletePanel, { props: { ...props, regionLabel: null } });
  await wrapper.get('[data-action="geo-delete-unlock"]').setValue("local-secret");
  await wrapper.get('[data-action="preview-geo-delete"]').trigger("click"); await flushPromises();
  expect(wrapper.text()).toContain("名称无法从当前版本列表核实");
  expect(wrapper.text()).toContain(preview.regionObjectId);
  expect(wrapper.get('[data-action="confirm-geo-delete"]').attributes("disabled")).toBeDefined();
});

it("shows an open-ended formal gap even when the deleted release had an expiry", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ ...preview,
    validTo: "2026-12-31T16:00:00Z", gapValidTo: null }), { status: 200 })));
  const wrapper = mount(GeoBindingCurrentDeletePanel, { props });
  await wrapper.get('[data-action="geo-delete-unlock"]').setValue("local-secret");
  await wrapper.get('[data-action="preview-geo-delete"]').trigger("click"); await flushPromises();
  expect(wrapper.text()).toContain("持续到后继正式版本生效前（当前未设截止）");
  expect(wrapper.text()).toContain("原 Release 截止");
});
