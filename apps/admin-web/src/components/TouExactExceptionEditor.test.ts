import { flushPromises, mount } from "@vue/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import TouReviewMatrix from "./catalog-import/TouReviewMatrix.vue";
import TouExactExceptionEditor from "./TouExactExceptionEditor.vue";

const actorId = "00000000-0000-4000-8000-000000000009";
const areaId = "00000000-0000-4000-8000-000000000101";
const areaReleaseId = "00000000-0000-4000-8000-000000000102";
const releaseId = "00000000-0000-4000-8000-000000000201";
const area = { release: { categoryCode: "PRICE_AREA", status: "PUBLISHED", objectId: areaId, releaseId: areaReleaseId, version: 1 }, data: { displayName: "测试电价区域" } };
const geo = [area,
  { release: { categoryCode: "ADMIN_REGION", status: "PUBLISHED", objectId: "country", releaseId: "country-r", version: 1 }, data: { regionCode: "CN", level: "COUNTRY", active: true, parentRegionReleaseId: null } },
  { release: { categoryCode: "ADMIN_REGION", status: "PUBLISHED", objectId: "province", releaseId: "province-r", version: 1 }, data: { regionCode: "CN_P_44", level: "PROVINCE", active: true, parentRegionReleaseId: "country-r" } },
  { release: { categoryCode: "REGION_PRICE_AREA_BINDING", status: "PUBLISHED", objectId: "binding", releaseId: "binding-r", version: 1 }, data: { regionObjectId: "province", priceAreaObjectId: areaId } },
];
const exception = {
  release: { categoryCode: "TOU_PLAN", schemaVersion: "4.0.0", status: "PUBLISHED", objectId: "00000000-0000-4000-8000-000000000202", releaseId, version: 1, validFrom: "2026-07-01T00:00:00+08:00", sourceRefs: [] },
  data: { priceAreaObjectId: areaId, priceAreaReleaseId: areaReleaseId, displayName: "测试例外", userCategory: "工商业用电", userType: "常规代理购电", billingMode: "单一制", voltageLevel: "1-10千伏", periods: [] },
};

afterEach(() => vi.unstubAllGlobals());

it("reads a VN exception's formal status with its GEO country rather than the page default", async () => {
  const vnGeo = geo.map(item => item.release.objectId === "country"
    ? { ...item, data: { ...item.data, regionCode: "VN" } } : item);
  const fetcher = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/effective-year?")) return new Response(JSON.stringify({ priceAreaObjectId: areaId, year: 2026,
      months: Array.from({ length: 12 }, (_, index) => ({ simulationMonth: `2026-${String(index + 1).padStart(2, "0")}`, status: "MISSING", releaseId: null, sourceVersion: null, effectiveMonth: null, validFrom: null, publishedAt: null, periods: [] })) }), { status: 200 });
    if (url.endsWith(`/tou-plans/${releaseId}`)) return new Response(JSON.stringify(exception), { status: 200 });
    return new Response(JSON.stringify({ items: url.endsWith("/geo-grid") ? vnGeo : [exception] }), { status: 200 });
  });
  vi.stubGlobal("fetch", fetcher);
  const wrapper = mount(TouExactExceptionEditor, { props: { actorId } });
  await wrapper.get("button").trigger("click"); await flushPromises();
  await wrapper.get('[data-action="view-v4-detail"]').trigger("click"); await flushPromises();
  expect(fetcher.mock.calls.some(([url]) => String(url).includes("/effective-year?") && String(url).includes("countryCode=VN"))).toBe(true);
});

it("offers month-stop and exact delete for a published classification exception", async () => {
  const fetcher = vi.fn(async (input: RequestInfo | URL) => new Response(JSON.stringify({ items: String(input).endsWith("/geo-grid") ? geo : [exception] }), { status: 200 }));
  vi.stubGlobal("fetch", fetcher);
  const wrapper = mount(TouExactExceptionEditor, { props: { actorId } });
  await wrapper.get("button").trigger("click");
  await flushPromises();
  expect(wrapper.text()).toContain("测试例外");
  expect(wrapper.findAll("button").some(button => button.text() === "按月停用")).toBe(true);
  expect(wrapper.findAll("button").some(button => button.text() === "永久删除")).toBe(true);
  await wrapper.get('[data-action="open-v4-stop"]').trigger("click");
  expect(wrapper.get('[aria-label="分类组合例外操作"]').text()).toContain("停用月份");
});

it("requires exact preview and acknowledgement before a monthly stop", async () => {
  let stopped = false;
  const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("/effective-year?")) return new Response(JSON.stringify({ priceAreaObjectId: areaId, year: 2026,
      months: Array.from({ length: 12 }, (_, index) => ({ simulationMonth: `2026-${String(index + 1).padStart(2, "0")}`, status: stopped && index === 6 ? "STOPPED" : "MISSING", releaseId: null, sourceVersion: null, effectiveMonth: null, validFrom: null, publishedAt: null, periods: [] }))
    }), { status: 200 });
    if (url.endsWith(`/tou-plans/${releaseId}`) && !init?.method) return new Response(JSON.stringify(exception), { status: 200 });
    if (url.includes("/monthly-stop/preview")) return new Response(JSON.stringify({
      targetReleaseId: releaseId, targetPriceAreaObjectId: areaId,
      userCategory: "工商业用电", userType: "常规代理购电", billingMode: "单一制", voltageLevel: "1-10千伏",
      effectiveMonth: "2026-07", nextFormalValidFrom: null, blocked: false, fingerprint: "a".repeat(32),
    }), { status: 200 });
    if (url.endsWith("/monthly-stop") && init?.method === "POST") { stopped = true; return new Response(JSON.stringify({ status: "STOPPED", targetReleaseId: releaseId, effectiveMonth: "2026-07" }), { status: 200 }); }
    return new Response(JSON.stringify({ items: url.endsWith("/geo-grid") ? geo : [exception] }), { status: 200 });
  });
  vi.stubGlobal("fetch", fetcher);
  const wrapper = mount(TouExactExceptionEditor, { props: { actorId } });
  await wrapper.get("button").trigger("click"); await flushPromises();
  await wrapper.get('[data-action="open-v4-stop"]').trigger("click");
  await wrapper.get('input[type="password"]').setValue("local-test-secret");
  await wrapper.findAll("button").find(button => button.text() === "查看影响")!.trigger("click"); await flushPromises();
  expect(wrapper.findAll("button").find(button => button.text() === "确认停用")!.attributes("disabled")).toBeDefined();
  await wrapper.get('input[type="checkbox"]').setValue(true);
  await wrapper.findAll("button").find(button => button.text() === "确认停用")!.trigger("click"); await flushPromises();
  const call = fetcher.mock.calls.find(([url, init]) => String(url).endsWith("/monthly-stop") && init?.method === "POST");
  expect(JSON.parse(String(call?.[1]?.body))).toEqual({ effectiveMonth: "2026-07", expectedFingerprint: "a".repeat(32) });
  expect(wrapper.text()).toContain("已按月停用");
  expect(wrapper.find('[aria-label="分类组合例外操作"]').exists()).toBe(false);
  await wrapper.get('[data-action="view-v4-detail"]').trigger("click"); await flushPromises();
  expect(wrapper.get('[aria-label="分类组合例外详情"]').text()).toContain("2026-07 · 已停用，不回退区域通用");
  expect(fetcher.mock.calls.some(([url]) => String(url).includes("userCategory=%E5%B7%A5%E5%95%86%E4%B8%9A%E7%94%A8%E7%94%B5"))).toBe(true);
  wrapper.unmount();
  const reopened = mount(TouExactExceptionEditor, { props: { actorId } });
  await reopened.get("button").trigger("click"); await flushPromises();
  await reopened.get('[data-action="view-v4-detail"]').trigger("click"); await flushPromises();
  expect(reopened.get('[aria-label="分类组合例外详情"]').text()).toContain("2026-07 · 已停用，不回退区域通用");
});

it("shows exact delete dependencies and prevents a blocked deletion", async () => {
  const fetcher = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
    const url = String(input);
    if (url.includes("/current-delete/preview")) return new Response(JSON.stringify({
      targetReleaseId: releaseId, targetObjectId: exception.release.objectId, targetPriceAreaObjectId: areaId,
      userCategory: "工商业用电", userType: "常规代理购电", billingMode: "单一制", voltageLevel: "1-10千伏",
      validFrom: exception.release.validFrom, nextFormalValidFrom: null,
      dependencies: [{ releaseId: "dependent-price" }], reviewReleases: [], reviewCandidates: [], v5Memberships: [],
      blockedReasons: ["CROSS_PRICE_AREA_DEPENDENCY"], blocked: true, fingerprint: "b".repeat(32),
    }), { status: 200 });
    return new Response(JSON.stringify({ items: url.endsWith("/geo-grid") ? geo : [exception] }), { status: 200 });
  });
  vi.stubGlobal("fetch", fetcher);
  const wrapper = mount(TouExactExceptionEditor, { props: { actorId } });
  await wrapper.get("button").trigger("click"); await flushPromises();
  await wrapper.get('[data-action="open-v4-delete"]').trigger("click");
  await wrapper.get('input[type="password"]').setValue("local-test-secret");
  await wrapper.findAll("button").find(button => button.text() === "查看影响")!.trigger("click"); await flushPromises();
  expect(wrapper.text()).toContain("关联正式价格 1 条");
  expect(wrapper.text()).toContain("dependent-price");
  expect(wrapper.text()).toContain("CROSS_PRICE_AREA_DEPENDENCY");
  expect(wrapper.findAll("button").find(button => button.text() === "确认永久删除")!.attributes("disabled")).toBeDefined();
  expect(fetcher.mock.calls.some(([url, init]) => String(url).endsWith("/current-delete") && init?.method === "DELETE")).toBe(false);
});

it("deletes only the previewed published exception and refreshes the formal list", async () => {
  let listed: readonly object[] = [exception];
  const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("/current-delete/preview")) return new Response(JSON.stringify({
      targetReleaseId: releaseId, targetObjectId: exception.release.objectId, targetPriceAreaObjectId: areaId,
      userCategory: "工商业用电", userType: "常规代理购电", billingMode: "单一制", voltageLevel: "1-10千伏",
      validFrom: exception.release.validFrom, nextFormalValidFrom: null,
      dependencies: [{ releaseId: "dependent-price", priceAreaObjectId: areaId, billingPeriod: "2026-07", userCategory: "工商业用电", userType: "常规代理购电", billingMode: "单一制", voltageLevel: "1-10千伏" }],
      reviewReleases: [], reviewCandidates: [], v5Memberships: [], blockedReasons: [], blocked: false, fingerprint: "c".repeat(32),
    }), { status: 200 });
    if (url.endsWith("/current-delete") && init?.method === "DELETE") { listed = []; return new Response(JSON.stringify({ status: "DELETED", targetReleaseId: releaseId }), { status: 200 }); }
    return new Response(JSON.stringify({ items: url.endsWith("/geo-grid") ? geo : listed }), { status: 200 });
  });
  vi.stubGlobal("fetch", fetcher);
  const wrapper = mount(TouExactExceptionEditor, { props: { actorId } });
  await wrapper.get("button").trigger("click"); await flushPromises();
  await wrapper.get('[data-action="open-v4-delete"]').trigger("click");
  await wrapper.get('input[type="password"]').setValue("local-test-secret");
  await wrapper.findAll("button").find(button => button.text() === "查看影响")!.trigger("click"); await flushPromises();
  expect(wrapper.get('[aria-label="分类组合例外操作"]').text()).toContain("dependent-price");
  expect(wrapper.get('[aria-label="分类组合例外操作"]').text()).toContain("2026-07");
  await wrapper.get('input[type="checkbox"]').setValue(true);
  await wrapper.findAll("button").find(button => button.text() === "确认永久删除")!.trigger("click"); await flushPromises();
  const remove = fetcher.mock.calls.find(([url, init]) => String(url).endsWith("/current-delete") && init?.method === "DELETE");
  expect(JSON.parse(String(remove?.[1]?.body))).toEqual({ expectedFingerprint: "c".repeat(32) });
  expect(wrapper.text()).toContain("已永久删除");
  expect(wrapper.text()).not.toContain("测试例外 · 工商业用电");
});

it("opens the exact published source and period detail for review", async () => {
  const detail = {
    ...exception,
    release: { ...exception.release, sourceRefs: [{ sourceId: "00000000-0000-4000-8000-000000000203", sourceTypeCode: "MANUAL", locator: "公告://测试来源", version: "v2", sha256: "a".repeat(64) }] },
    data: { ...exception.data, periods: [{ month: 7, dayTypeCode: "ALL_DAYS", startMinute: 0, endMinute: 1440, tierCode: "PEAK", order: 1 }] },
  };
  const fetcher = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith(`/tou-plans/${releaseId}`)) return new Response(JSON.stringify(detail), { status: 200 });
    return new Response(JSON.stringify({ items: url.endsWith("/geo-grid") ? geo : [exception] }), { status: 200 });
  });
  vi.stubGlobal("fetch", fetcher);
  const wrapper = mount(TouExactExceptionEditor, { props: { actorId } });
  await wrapper.get("button").trigger("click"); await flushPromises();
  await wrapper.get('[data-action="view-v4-detail"]').trigger("click"); await flushPromises();
  expect(wrapper.get('[aria-label="分类组合例外详情"]').text()).toContain("公告://测试来源");
  expect(wrapper.get('[aria-label="分类组合例外详情"]').text()).toContain("PEAK");
  expect(wrapper.get('[aria-label="分类组合例外详情"]').text()).toContain("v2");
  expect(wrapper.get('[aria-label="分类组合例外详情"]').text()).toContain("a".repeat(64));
  expect(wrapper.get('[aria-label="分类组合例外详情"]').find("table").text()).toContain("顺序");
});

it("saves and publishes a new exact exception with all four dimensions", async () => {
  const draft = { ...exception, release: { ...exception.release, status: "DRAFT" } };
  let listed: readonly object[] = [];
  const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/geo-grid")) return new Response(JSON.stringify({ items: geo }), { status: 200 });
    if (url.endsWith("/tou-plans") && !init?.method) return new Response(JSON.stringify({ items: listed }), { status: 200 });
    if (url.includes("?schemaVersion=4.0.0") && init?.method === "POST") { listed = [draft]; return new Response(JSON.stringify(draft), { status: 200 }); }
    if (url.endsWith("/validation")) return new Response(JSON.stringify({ issues: [] }), { status: 200 });
    if (url.endsWith("/publish") && init?.method === "POST") { listed = [exception]; return new Response(JSON.stringify(exception), { status: 200 }); }
    throw new Error(`unexpected request ${url}`);
  });
  vi.stubGlobal("fetch", fetcher);
  vi.stubGlobal("confirm", vi.fn(() => true));
  const wrapper = mount(TouExactExceptionEditor, { props: { actorId } });
  await wrapper.get("button").trigger("click"); await flushPromises();
  await wrapper.get("select").setValue(areaId);
  await wrapper.get('input[type="month"]').setValue("2026-07");
  const inputFor = (label: string) => wrapper.findAll("label").find(item => item.text().startsWith(label))!.get("input");
  await inputFor("显示名称").setValue("测试例外");
  await inputFor("用电分类").setValue("工商业用电");
  await inputFor("购电类型").setValue("常规代理购电");
  await inputFor("计价方式").setValue("单一制");
  await inputFor("电压等级").setValue("1-10千伏");
  await inputFor("来源定位").setValue("公告://测试来源");
  expect(wrapper.findAll("button").find(button => button.text() === "保存例外草稿")!.attributes("disabled")).toBeUndefined();
  wrapper.findComponent(TouReviewMatrix).vm.$emit("update:periods", [{ month: 7, dayTypeCode: "ALL_DAYS", startMinute: 0, endMinute: 1440, tierCode: "PEAK", order: 1 }]);
  await wrapper.get("form").trigger("submit"); await flushPromises();
  const create = fetcher.mock.calls.find(([url, init]) => String(url).includes("?schemaVersion=4.0.0") && init?.method === "POST");
  expect(create).toBeDefined();
  expect(JSON.parse(String(create?.[1]?.body)).data).toMatchObject({ priceAreaObjectId: areaId, userCategory: "工商业用电", userType: "常规代理购电", billingMode: "单一制", voltageLevel: "1-10千伏" });
  await wrapper.findAll("button").find(button => button.text() === "发布")!.trigger("click"); await flushPromises();
  expect(fetcher.mock.calls.some(([url, init]) => String(url).endsWith(`/tou-plans/${releaseId}/publish`) && init?.method === "POST")).toBe(true);
  expect(wrapper.text()).toContain("分类组合例外已发布");
  expect(wrapper.findAll("button").some(button => button.text() === "保存例外草稿")).toBe(true);
  expect((wrapper.get('input[placeholder="工商业用电"]').element as HTMLInputElement).value).toBe("");
});

it("edits only a draft exception, preserving its exact object identity", async () => {
  const draft = { ...exception,
    release: { ...exception.release, status: "DRAFT", sourceRefs: [
      { sourceId: "00000000-0000-4000-8000-000000000203", sourceTypeCode: "MANUAL", locator: "公告://原来源", version: "v1" },
      { sourceId: "00000000-0000-4000-8000-000000000204", sourceTypeCode: "MANUAL", locator: "公告://另一来源" },
    ] },
    data: { ...exception.data, periods: [{ month: 7, dayTypeCode: "ALL_DAYS", startMinute: 0, endMinute: 1440, tierCode: "PEAK", order: 1 }] },
  };
  const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/geo-grid")) return new Response(JSON.stringify({ items: geo }), { status: 200 });
    if (url.endsWith("/tou-plans") && !init?.method) return new Response(JSON.stringify({ items: [draft] }), { status: 200 });
    if (url.endsWith(`/tou-plans/${releaseId}`) && init?.method === "PUT") return new Response(JSON.stringify(draft), { status: 200 });
    throw new Error(`unexpected request ${url}`);
  });
  vi.stubGlobal("fetch", fetcher);
  const wrapper = mount(TouExactExceptionEditor, { props: { actorId } });
  await wrapper.get("button").trigger("click"); await flushPromises();
  await wrapper.findAll("button").find(button => button.text() === "编辑")!.trigger("click");
  expect((wrapper.get('input[placeholder="工商业用电"]').element as HTMLInputElement).value).toBe("工商业用电");
  await wrapper.get('input[placeholder="公告或人工核定资料位置"]').setValue("公告://修正来源");
  await wrapper.get("form").trigger("submit"); await flushPromises();
  const update = fetcher.mock.calls.find(([url, init]) => String(url).endsWith(`/tou-plans/${releaseId}`) && init?.method === "PUT");
  const payload = JSON.parse(String(update?.[1]?.body));
  expect(payload).toMatchObject({ objectId: draft.release.objectId, data: { userCategory: "工商业用电", voltageLevel: "1-10千伏" } });
  expect(payload.sourceRefs).toEqual([{ ...draft.release.sourceRefs[0], locator: "公告://修正来源" }, draft.release.sourceRefs[1]]);
});
