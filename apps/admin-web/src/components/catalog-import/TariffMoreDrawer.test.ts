import { flushPromises, mount } from "@vue/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { reactive } from "vue";

const api = vi.hoisted(() => ({ preview: vi.fn(), save: vi.fn(), create: vi.fn(), previewPublish: vi.fn(), publish: vi.fn(), abandon: vi.fn(), confirm: vi.fn() }));
vi.mock("../../api/catalog", async importOriginal => ({ ...await importOriginal<typeof import("../../api/catalog")>(),
  previewCatalogRange: api.preview, saveCatalogRangeGroup: api.save, createCatalogRangeGroup: api.create, previewCatalogRangePublication: api.previewPublish,
  publishCatalogRangeGroup: api.publish, abandonCatalogRangeGroup: api.abandon, confirmCatalogRange: api.confirm }));
import { CatalogApiError } from "../../api/catalog";
import { configureAcceptance } from "../../lib/acceptanceSession";
import { projectPublishedTariffRow } from "../../lib/publishedTariffProjection";
import StoppedTariffList from "./StoppedTariffList.vue";
import TariffMoreDrawer from "./TariffMoreDrawer.vue";

const sourceId = "11111111-1111-4111-8111-111111111111", draftId = "44444444-4444-4444-8444-444444444444";
const areaId = "22222222-2222-4222-8222-222222222222", actorId = "33333333-3333-4333-8333-333333333333";
const data = { sourceWorkbookSha256: "a".repeat(64), sourceSheetRow: 42, sourceLocator: "sheet!42", priceAreaObjectId: areaId, billingPeriod: "2026-01",
  sourcePriceAreaName: "深圳", provinceCode: "CN_P_44", userCategory: "工商业用电", userType: "常规代理购电", billingMode: "单一制", voltageLevel: "不满1千伏",
  agencyPurchasePriceCnyPerKwh: "0.300", taxIncluded: true, rates: [{ tierCode: "FLAT", energyPrice: "0.600" }, { tierCode: "VALLEY", energyPrice: "0.2" }],
  components: [], pendingComponentCodes: ["LINE_LOSS_FEE"], pendingAgencyPriceText: null, otherAreaMonthCategoryText: null,
  demandPriceCnyPerKwMonth: null, capacityPriceCnyPerKvaMonth: null };
const range = { countryCode: "CN", month: "2026-01", scopeType: "GLOBAL", ownerOemId: null, priceAreaObjectIds: [areaId],
  dimensions: { userCategory: ["工商业用电"], userType: ["常规代理购电"], billingMode: ["单一制"], voltageLevel: ["不满1千伏"], taxIncluded: [true] } };
const row = () => projectPublishedTariffRow({ release: { releaseId: sourceId, publishedAt: "2026-01-02T03:04:05Z" }, data });
const group = (fingerprint: string, value: Record<string, unknown> = data, sourceReleaseId: string | null = sourceId) => ({ groupId: "group", fingerprint, catalogType: "proxy-tariffs",
  operation: "UPDATE", range, members: [{ sourceReleaseId, record: { release: { releaseId: draftId }, data: value } }] });
function open(mode: "VIEW" | "EDIT" | "STOP" = "VIEW", props: Record<string, unknown> = {}) {
  const value = row();
  return mount(TariffMoreDrawer, { props: { month: "2026-01", groups: [{ row: value, sources: [value] }], mode, countryCode: "CN", actorId, ...props } });
}
async function click(wrapper: ReturnType<typeof open>, action: string) { await wrapper.get(`[data-action="${action}"]`).trigger("click"); await flushPromises(); }

beforeEach(() => {
  api.preview.mockReset().mockResolvedValue({ fingerprint: "p1", targetCount: 1, changeCount: 0, impactedPriceAreaObjectIds: [areaId] });
  api.save.mockReset().mockResolvedValueOnce(group("g1")).mockResolvedValueOnce(group("g2", { ...data, rates: [{ tierCode: "FLAT", energyPrice: "0.6100" }] }));
  api.create.mockReset(); api.publish.mockReset().mockResolvedValue(undefined); api.abandon.mockReset().mockResolvedValue(undefined); api.confirm.mockReset().mockResolvedValue(undefined);
  api.previewPublish.mockReset().mockResolvedValue({ fingerprint: "p2", targetCount: 1, changeCount: 1, impactedPriceAreaObjectIds: [areaId] });
});
afterEach(() => configureAcceptance(null));

it("targets exactly one row, sends only changed fields and publishes after a before/after review", async () => {
  const wrapper = open("EDIT");
  expect(wrapper.get<HTMLButtonElement>('[data-action="review"]').element.disabled).toBe(true);
  await wrapper.get('[data-edit-field="FLAT"] input').setValue(" 0.6100 ");
  await wrapper.get('[data-edit-field="VALLEY"] input').setValue("");
  await wrapper.get('[data-edit-field="LINE_LOSS_FEE"] input').setValue("0");
  await click(wrapper, "review");
  expect(api.preview).toHaveBeenCalledWith("proxy-tariffs", range, "UPDATE", actorId);
  expect(api.save).toHaveBeenLastCalledWith("proxy-tariffs", range, "g1", actorId, "group", { [draftId]: {
    rates: [{ tierCode: "FLAT", energyPrice: "0.6100" }, { tierCode: "VALLEY", energyPrice: null }],
    components: [{ componentCode: "LINE_LOSS_FEE", energyPrice: "0" }], pendingComponentCodes: [] } });
  // The list shows what the server saved, not what the form hoped to save.
  expect(wrapper.findAll("[data-tariff-changes] tbody tr").map(item => item.text())).toEqual(["平价0.6000.6100", "谷价0.2空"]);
  expect(api.publish).not.toHaveBeenCalled();
  await click(wrapper, "publish");
  expect(api.publish).toHaveBeenCalledWith("proxy-tariffs", "group", "p2", actorId);
  expect(wrapper.emitted("published")).toHaveLength(1);
});

it("stops before any request when a price is not a number or both agency forms are filled", async () => {
  const wrapper = open("EDIT");
  await wrapper.get('[data-edit-field="FLAT"] input').setValue("0.6元"); await click(wrapper, "review");
  expect(wrapper.get("[role=alert]").text()).toContain("不是数字");
  await wrapper.get('[data-edit-field="FLAT"] input').setValue("0.6");
  await wrapper.get('[data-edit-field="pendingAgencyPriceText"] textarea').setValue("0.3 或 0.4"); await click(wrapper, "review");
  expect(wrapper.get("[role=alert]").text()).toContain("两者只能保留一个");
  expect(api.preview).not.toHaveBeenCalled();
});

it("abandons the draft and explains it when the row changed after the page was read", async () => {
  api.save.mockReset().mockResolvedValue(group("g1", data, draftId));
  const wrapper = open("EDIT");
  await wrapper.get('[data-edit-field="FLAT"] input').setValue("0.7"); await click(wrapper, "review");
  expect(api.save).toHaveBeenCalledTimes(1);
  expect(api.abandon).toHaveBeenCalledWith("proxy-tariffs", "group", "g1", actorId);
  expect(wrapper.get("[role=alert]").text()).toContain("刚被更新过");
  expect(wrapper.get<HTMLInputElement>('[data-edit-field="FLAT"] input').element.value).toBe("0.7");
});

it("keeps the drawer open for unsaved or unpublished work and removes the draft on return", async () => {
  const wrapper = open("EDIT");
  await wrapper.get('[data-edit-field="FLAT"] input').setValue("0.61");
  await wrapper.get('[aria-label="关闭电价明细"]').trigger("click");
  expect(wrapper.text()).toContain("有未保存的修改"); expect(wrapper.emitted("close")).toBeUndefined();
  await click(wrapper, "review");
  await wrapper.get('[aria-label="关闭电价明细"]').trigger("click");
  expect(wrapper.text()).toContain("改动还没有发布"); expect(wrapper.emitted("close")).toBeUndefined();
  await click(wrapper, "back");
  expect(api.abandon).toHaveBeenCalledWith("proxy-tariffs", "group", "g2", actorId);
  expect(wrapper.get<HTMLInputElement>('[data-edit-field="FLAT"] input').element.value).toBe("0.61");
});

it("creates an empty month with the classification only and requires a source", async () => {
  api.create.mockImplementation(async (_type, _range, rows) => group("c1", rows[0].draft.data, null));
  const wrapper = open("VIEW", { mode: "CREATE", groups: [], createSeed: row(),
    createTarget: { month: "2026-01", areas: [{ objectId: areaId, releaseId: sourceId, label: "深圳" }] } });
  expect(wrapper.get<HTMLSelectElement>('[data-edit-field="userCategory"] select').element.value).toBe("工商业用电");
  expect(wrapper.get<HTMLInputElement>('[data-edit-field="FLAT"] input').element.value).toBe("");
  await wrapper.get('[data-edit-field="FLAT"] input').setValue("0.65");
  await wrapper.get('[data-edit-field="agencyPurchasePriceCnyPerKwh"] input').setValue("0.41");
  await click(wrapper, "review"); expect(wrapper.get("[role=alert]").text()).toContain("请填写依据");
  await wrapper.get("[data-edit-source]").setValue("公告一"); await click(wrapper, "review");
  const [, createdRange, rows] = api.create.mock.calls[0]!;
  expect(createdRange).toEqual(range);
  expect(rows[0].draft).toMatchObject({ businessMonth: "2026-01", sourceRefs: [{ sourceTypeCode: "ADMIN_CONFIRMED", locator: "公告一" }],
    data: { rates: [{ tierCode: "FLAT", energyPrice: "0.65" }], components: [{ componentCode: "AGENCY_PURCHASE_PRICE", energyPrice: "0.41" }], capacityPriceCnyPerKvaMonth: null } });
  expect(wrapper.get("[data-tariff-changes]").text()).toContain("0.41");
});

it("says that an occupied classification must be edited instead of duplicated", async () => {
  api.save.mockReset().mockRejectedValue(new CatalogApiError("CURRENT_FORMAL_VALUE_CONFLICT", "The edited dimensions overlap another formal value.", []));
  const wrapper = open("EDIT");
  await wrapper.get('[data-edit-field="billingMode"] select').setValue("两部制"); await click(wrapper, "review");
  expect(wrapper.get("[role=alert]").text()).toContain("已经有一条电价");
});

it("stops only the selected row after a separate confirmation in a signed-in session", async () => {
  configureAcceptance({ mode: "PLATFORM_ADMIN", environment: "staging", origin: "https://admin.example", clientId: "platform-admin", signIn: { wechat: true, password: false, setup: false } });
  api.preview.mockResolvedValue({ fingerprint: "p1", targetCount: 1, changeCount: 1, impactedPriceAreaObjectIds: [areaId] });
  const wrapper = open("STOP");
  expect(api.confirm).not.toHaveBeenCalled();
  await click(wrapper, "confirm-stop");
  expect(api.preview).toHaveBeenCalledWith("proxy-tariffs", range, "STOP", actorId);
  expect(api.confirm).toHaveBeenCalledWith("proxy-tariffs", range, "STOP", "p1", actorId);
  expect(wrapper.emitted("stopped")).toHaveLength(1);
});

it("restores a stopped price only after confirmation", async () => {
  api.preview.mockResolvedValue({ fingerprint: "p2", targetCount: 1, changeCount: 1, impactedPriceAreaObjectIds: [areaId] });
  const wrapper = mount(StoppedTariffList, { props: { rows: reactive([row()]), actorId, countryCode: "CN" } });
  await wrapper.get("[data-tariff-restore]").trigger("click");
  expect(api.confirm).not.toHaveBeenCalled();
  await wrapper.get("[data-tariff-restore-confirm]").trigger("click"); await flushPromises();
  expect(api.confirm).toHaveBeenCalledWith("proxy-tariffs", range, "RESTORE", "p2", actorId);
  expect(wrapper.emitted("restored")).toHaveLength(1);
});

it("keeps source evidence readable without write actions when no administrator is present", () => {
  const value = { ...row(), draftRevision: 2, dataStatus: "V22_ADMIN_CORRECTION" };
  const wrapper = mount(TariffMoreDrawer, { props: { month: "2026-01", groups: [{ row: value, sources: [value] }] } });
  expect(wrapper.text()).toContain("sheet!42"); expect(wrapper.text()).toContain("在后台修改过");
  expect(wrapper.find('[data-action="edit"]').exists()).toBe(false); expect(wrapper.find('[data-action="stop"]').exists()).toBe(false);
});

it("never guesses the area of a new price when several could apply", async () => {
  const wrapper = open("VIEW", { mode: "CREATE", groups: [], createSeed: row(), createTarget: { month: "2027-01", areas: [
    { objectId: areaId, releaseId: sourceId, label: "深圳" }, { objectId: draftId, releaseId: sourceId, label: "珠三角" }] } });
  await wrapper.get("[data-edit-source]").setValue("公告一"); await wrapper.get('[data-edit-field="FLAT"] input').setValue("0.65");
  await click(wrapper, "review");
  expect(wrapper.get("[role=alert]").text()).toBe("请选择实际电价区域。"); expect(api.create).not.toHaveBeenCalled();
});

it("says that a price without time-of-use prices cannot be used in calculations yet", async () => {
  api.create.mockImplementation(async (_type, _range, rows) => group("c1", rows[0].draft.data, null));
  const wrapper = open("VIEW", { mode: "CREATE", groups: [], createSeed: row(),
    createTarget: { month: "2026-01", areas: [{ objectId: areaId, releaseId: sourceId, label: "深圳" }] } });
  await wrapper.get('[data-edit-field="agencyPurchasePriceCnyPerKwh"] input').setValue("0.41");
  await wrapper.get("[data-edit-source]").setValue("公告一"); await click(wrapper, "review");
  expect(wrapper.get("[data-tariff-incomplete]").text()).toContain("暂时不能用于测算");
});
