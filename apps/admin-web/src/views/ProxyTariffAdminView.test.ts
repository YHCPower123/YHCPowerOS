import { flushPromises, mount } from "@vue/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import ProxyTariffAdminView from "./ProxyTariffAdminView.vue";
afterEach(()=>vi.unstubAllGlobals());
it("shows exact TOU reference and tariff unit", () => {
  const wrapper=mount(ProxyTariffAdminView); const text=wrapper.text();
  expect(text).toContain("代理购电价"); expect(text).toContain("精确 TOU Release ID"); expect(text).toContain("CNY/kWh");
  expect(text).not.toContain("全国基础数据审查区");
  expect((wrapper.find("input").element as HTMLInputElement).value).toBe("");
  expect(wrapper.find("textarea").exists()).toBe(false); expect(text).toContain("新增价格档");
});

it("preserves lifecycle metadata when editing the exact tariff detail",async()=>{
  const actor="00000000-0000-4000-8000-000000000009",releaseId="00000000-0000-4000-8000-000000000012";
  const sourceRefs=[{sourceId:"00000000-0000-4000-8000-000000000008",sourceTypeCode:"SYNTHETIC_SOURCE",locator:"synthetic://tariff",sha256:"a".repeat(64)}];
  const record={release:{categoryCode:"PROXY_TARIFF",objectId:"00000000-0000-4000-8000-000000000011",releaseId,version:1,scopeType:"GLOBAL",ownerOemId:null,status:"DRAFT",validFrom:"2026-01-01T00:00:00Z",validTo:"2026-02-01T00:00:00Z",sourceRefs},data:{regionReleaseId:"00000000-0000-4000-8000-000000000010",gridAreaReleaseId:null,touPlanReleaseId:"00000000-0000-4000-8000-000000000002",billingPeriod:"2026-01",userCategoryCode:"INDUSTRIAL_GENERAL",voltageLevelCode:"VOLTAGE_SYNTHETIC",currency:"CNY",energyUnit:"CNY/kWh",taxIncluded:true,rates:[{tierCode:"FLAT",energyPrice:0.2}]}};
  const fetchMock=vi.fn(async(input:RequestInfo|URL,init?:RequestInit)=>{const url=String(input),method=init?.method??"GET";if(method==="PUT")return new Response(JSON.stringify(record),{status:200});if(url.endsWith(`/proxy-tariffs/${releaseId}`))return new Response(JSON.stringify(record),{status:200});return new Response(JSON.stringify({items:[record]}),{status:200});});vi.stubGlobal("fetch",fetchMock);
  const wrapper=mount(ProxyTariffAdminView);await wrapper.find("input").setValue(actor);await wrapper.findAll("button").find(b=>b.text()==="读取版本")!.trigger("click");await flushPromises();await wrapper.findAll("button").find(b=>b.text()==="编辑")!.trigger("click");await flushPromises();await wrapper.find('input[placeholder="来源定位"]').setValue("synthetic://tariff-changed");await wrapper.find("form").trigger("submit");await flushPromises();
  const put=fetchMock.mock.calls.find(([,init])=>init?.method==="PUT");const body=JSON.parse(String(put?.[1]?.body));expect(body.validTo).toBe("2026-02-01T00:00:00Z");expect(body.sourceRefs).toEqual([{...sourceRefs[0],locator:"synthetic://tariff-changed"}]);
});

it("shows complete published detail and sources without offering draft edit",async()=>{
  const actor="00000000-0000-4000-8000-000000000009",releaseId="00000000-0000-4000-8000-000000000022";
  const record={release:{categoryCode:"PROXY_TARIFF",releaseId,status:"PUBLISHED",validFrom:"2026-01-01T00:00:00Z",validTo:null,sourceRefs:[{sourceId:"00000000-0000-4000-8000-000000000008",sourceTypeCode:"SYNTHETIC_SOURCE",locator:"synthetic://published",version:"v2"}]},data:{billingPeriod:"2026-01",userCategoryCode:"INDUSTRIAL_GENERAL",rates:[{tierCode:"FLAT",energyPrice:0.2}]}};
  vi.stubGlobal("fetch",vi.fn(async(input:RequestInfo|URL)=>String(input).endsWith(releaseId)?new Response(JSON.stringify(record),{status:200}):new Response(JSON.stringify({items:[record]}),{status:200})));
  const wrapper=mount(ProxyTariffAdminView);await wrapper.find("input").setValue(actor);await wrapper.findAll("button").find(b=>b.text()==="读取版本")!.trigger("click");await flushPromises();await wrapper.findAll("button").find(b=>b.text()==="查看详情")!.trigger("click");await flushPromises();
  expect(wrapper.text()).toContain("synthetic://published");expect(wrapper.text()).toContain('"tierCode":"FLAT"');expect(wrapper.findAll("button").some(b=>b.text()==="编辑")).toBe(false);
});
