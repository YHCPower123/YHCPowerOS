import { flushPromises, mount } from "@vue/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import TouPeriodAdminView from "./TouPeriodAdminView.vue";
afterEach(()=>vi.unstubAllGlobals());
it("shows explicit TOU applicability and minute-window guidance", () => {
  const wrapper=mount(TouPeriodAdminView); const text=wrapper.text();
  expect(text).toContain("分时时段"); expect(text).toContain("跨午夜"); expect(text).toContain("12 个月");
  expect(text).not.toContain("全国基础数据审查区");
  expect((wrapper.find("input").element as HTMLInputElement).value).toBe("");
  expect(wrapper.find("textarea").exists()).toBe(false); expect(text).toContain("分类组合例外");
});

it("keeps legacy draft details and sources readable without offering a dead-end edit", async () => {
  const actor="00000000-0000-4000-8000-000000000009";
  const releaseId="00000000-0000-4000-8000-000000000002";
  const record={release:{categoryCode:"TOU_PLAN",schemaVersion:"1.0.0",objectId:"00000000-0000-4000-8000-000000000001",releaseId,version:1,scopeType:"GLOBAL",ownerOemId:null,status:"DRAFT",validFrom:"2026-01-01T00:00:00Z",validTo:"2026-12-31T00:00:00Z",sourceRefs:[{sourceId:"00000000-0000-4000-8000-000000000008",sourceTypeCode:"SYNTHETIC_SOURCE",locator:"synthetic://one",version:"v1"},{sourceId:"00000000-0000-4000-8000-000000000007",sourceTypeCode:"SYNTHETIC_SOURCE",locator:"synthetic://two"}]},data:{regionReleaseId:"00000000-0000-4000-8000-000000000010",gridAreaReleaseId:null,displayName:"Synthetic",userCategoryCode:"INDUSTRIAL_GENERAL",voltageLevelCode:"VOLTAGE_SYNTHETIC",periods:[{month:1,dayTypeCode:"ALL_DAYS",startMinute:0,endMinute:1440,tierCode:"FLAT",order:1}]}};
  const fetchMock=vi.fn(async (input:RequestInfo|URL,init?:RequestInit)=>{
    const url=String(input);const method=init?.method??"GET";
    if(method==="PUT")return new Response(JSON.stringify(record),{status:200});
    if(url.endsWith(`/tou-plans/${releaseId}`))return new Response(JSON.stringify(record),{status:200});
    return new Response(JSON.stringify({items:[record]}),{status:200});
  });
  vi.stubGlobal("fetch",fetchMock);
  const wrapper=mount(TouPeriodAdminView);
  await wrapper.find("input").setValue(actor);
  await wrapper.findAll("button").find(button=>button.text()==="读取版本")!.trigger("click");await flushPromises();
  expect(wrapper.find(".records").findAll("button").some(button=>button.text()==="编辑"||button.text()==="发布")).toBe(false);
  await wrapper.findAll("button").find(button=>button.text()==="查看详情")!.trigger("click");await flushPromises();
  expect(fetchMock).toHaveBeenCalledWith(`/api/v1/admin/catalog/tou-plans/${releaseId}`,expect.anything());
  expect(wrapper.text()).toContain("2026-12-31T00:00:00Z");
  expect(wrapper.text()).toContain("synthetic://one");
  expect(wrapper.text()).toContain("synthetic://two");
  expect(fetchMock.mock.calls.some(([,init])=>init?.method==="PUT")).toBe(false);
});

it("directs current v3 TOU monthly stop to the formal month impact view instead of legacy inactivation", async () => {
  const record={release:{categoryCode:"TOU_PLAN",schemaVersion:"3.0.0",objectId:"00000000-0000-4000-8000-000000000001",releaseId:"00000000-0000-4000-8000-000000000002",version:1,status:"PUBLISHED"},data:{displayName:"Synthetic"}};
  vi.stubGlobal("fetch",vi.fn().mockResolvedValue(new Response(JSON.stringify({items:[record]}),{status:200})));
  const wrapper=mount(TouPeriodAdminView);
  await wrapper.find(".toolbar input").setValue("00000000-0000-4000-8000-000000000009");
  await wrapper.findAll("button").find(button=>button.text()==="读取版本")!.trigger("click");await flushPromises();
  expect(wrapper.text()).toContain("按月停用：返回基础数据页选择正式月份并查看影响");
  expect(wrapper.findAll("button").some(button=>button.text()==="停用")).toBe(false);
});

it("keeps v4 classification exceptions out of legacy inactivation actions", async () => {
  const record={release:{categoryCode:"TOU_PLAN",schemaVersion:"4.0.0",objectId:"00000000-0000-4000-8000-000000000001",releaseId:"00000000-0000-4000-8000-000000000002",version:1,status:"PUBLISHED"},data:{displayName:"分类例外"}};
  vi.stubGlobal("fetch",vi.fn().mockResolvedValue(new Response(JSON.stringify({items:[record]}),{status:200})));
  const wrapper=mount(TouPeriodAdminView);
  await wrapper.find(".toolbar input").setValue("00000000-0000-4000-8000-000000000009");
  await wrapper.findAll("button").find(button=>button.text()==="读取版本")!.trigger("click");await flushPromises();
  expect(wrapper.find(".records").text()).not.toContain("分类例外");
  expect(wrapper.find(".records").findAll("button").some(button=>button.text()==="停用")).toBe(false);
});

it("does not offer a current-data publish action for legacy v1 drafts", async () => {
  const record={release:{categoryCode:"TOU_PLAN",schemaVersion:"1.0.0",objectId:"00000000-0000-4000-8000-000000000001",releaseId:"00000000-0000-4000-8000-000000000002",version:1,status:"DRAFT"},data:{displayName:"旧版草稿"}};
  vi.stubGlobal("fetch",vi.fn().mockResolvedValue(new Response(JSON.stringify({items:[record]}),{status:200})));
  const wrapper=mount(TouPeriodAdminView);
  await wrapper.find(".toolbar input").setValue("00000000-0000-4000-8000-000000000009");
  await wrapper.findAll("button").find(button=>button.text()==="读取版本")!.trigger("click");await flushPromises();
  expect(wrapper.find(".records").text()).toContain("旧版草稿");
  expect(wrapper.find(".records").findAll("button").some(button=>button.text()==="发布")).toBe(false);
  expect(wrapper.text()).toContain("旧版记录不作为当前正式分时时段");
});

it("keeps published v1 historical records free of write actions", async () => {
  const record={release:{categoryCode:"TOU_PLAN",schemaVersion:"1.0.0",objectId:"00000000-0000-4000-8000-000000000001",releaseId:"00000000-0000-4000-8000-000000000002",version:1,status:"PUBLISHED"},data:{displayName:"旧版正式记录"}};
  vi.stubGlobal("fetch",vi.fn().mockResolvedValue(new Response(JSON.stringify({items:[record]}),{status:200})));
  const wrapper=mount(TouPeriodAdminView);
  await wrapper.find(".toolbar input").setValue("00000000-0000-4000-8000-000000000009");
  await wrapper.findAll("button").find(button=>button.text()==="读取版本")!.trigger("click");await flushPromises();
  expect(wrapper.find(".records").text()).toContain("旧版正式记录");
  expect(wrapper.find(".records").findAll("button").map(button=>button.text())).toEqual(["查看详情","查看校验"]);
});

it("does not expose dead edit or publish controls for v3 drafts in the read-only list", async () => {
  const record={release:{categoryCode:"TOU_PLAN",schemaVersion:"3.0.0",objectId:"00000000-0000-4000-8000-000000000001",releaseId:"00000000-0000-4000-8000-000000000002",version:1,status:"DRAFT"},data:{displayName:"V3 草稿"}};
  vi.stubGlobal("fetch",vi.fn().mockResolvedValue(new Response(JSON.stringify({items:[record]}),{status:200})));
  const wrapper=mount(TouPeriodAdminView);
  await wrapper.find(".toolbar input").setValue("00000000-0000-4000-8000-000000000009");
  await wrapper.findAll("button").find(button=>button.text()==="读取版本")!.trigger("click");await flushPromises();
  expect(wrapper.find(".records").findAll("button").map(button=>button.text())).toEqual(["查看详情","查看校验"]);
  expect(wrapper.text()).toContain("V3 正式维护请使用基础数据页");
});
