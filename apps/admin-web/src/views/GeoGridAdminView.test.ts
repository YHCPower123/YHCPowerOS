import { flushPromises, mount } from "@vue/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import GeoGridAdminView from "./GeoGridAdminView.vue";
import GeoBindingCurrentDeletePanel from "../components/catalog-import/GeoBindingCurrentDeletePanel.vue";
afterEach(()=>vi.unstubAllGlobals());
it("explains GEO release maintenance and audit boundary", () => {
  const wrapper=mount(GeoGridAdminView); const text=wrapper.text();
  expect(text).toContain("行政区与电网区域"); expect(text).toContain("审计引用"); expect(text).toContain("草稿");
  expect(text).not.toContain("全国基础数据审查区"); expect(text).toContain("正式目录严格分开");
  expect((wrapper.find("input").element as HTMLInputElement).value).toBe("");
  expect(wrapper.findAll("option").map(option=>option.text())).toEqual(expect.arrayContaining(["ADMIN_REGION","GRID_AREA","REGION_RESOURCE_BINDING"]));
});

it("keeps an explicitly empty administrative-region display name editable", async () => {
  const wrapper=mount(GeoGridAdminView);
  await wrapper.find("form.editor select").setValue("ADMIN_REGION");
  const label=wrapper.findAll("form.editor label").find(item=>item.text().includes("显示名称"))!;
  const input=label.get("input");
  expect(input.attributes("required")).toBeUndefined();
  await input.setValue(" ");
  expect((input.element as HTMLInputElement).value).toBe(" ");
});

it("creates a COUNTRY v2 draft with the entered IANA time zone", async () => {
  const actor="00000000-0000-4000-8000-000000000009";
  const fetchMock=vi.fn(async(input:RequestInfo|URL,init?:RequestInit)=>{
    if(String(input).includes("catalog-import/region-groups"))return new Response(JSON.stringify({items:[]}),{status:200});
    if(init?.method==="POST")return new Response(JSON.stringify({release:{releaseId:"00000000-0000-4000-8000-000000000201",categoryCode:"ADMIN_REGION",schemaVersion:"2.0.0",status:"DRAFT"},data:JSON.parse(String(init.body)).data}),{status:201});
    return new Response(JSON.stringify({items:[]}),{status:200});
  });
  vi.stubGlobal("fetch",fetchMock);
  const wrapper=mount(GeoGridAdminView);
  await wrapper.find(".toolbar input").setValue(actor);
  await wrapper.find("form.editor select").setValue("ADMIN_REGION");
  await wrapper.findAll("form.editor label").find(item=>item.text().includes("作用域"))!.get("select").setValue("GLOBAL");
  await wrapper.findAll("form.editor label").find(item=>item.text().includes("生效时间"))!.get("input").setValue("2026-01-01T00:00:00Z");
  await wrapper.find('input[placeholder="来源类型"]').setValue("MINISTRY");
  await wrapper.find('input[placeholder="来源定位"]').setValue("https://example.test/country");
  await wrapper.findAll("form.editor label").find(item=>item.text().includes("区域代码"))!.get("input").setValue("VN");
  await wrapper.findAll("form.editor label").find(item=>item.text().includes("显示名称"))!.get("input").setValue("越南");
  await wrapper.findAll("form.editor label").find(item=>item.text().includes("层级代码"))!.get("input").setValue("COUNTRY");
  await wrapper.findAll("form.editor label").find(item=>item.text().includes("启用"))!.get("select").setValue("true");
  await wrapper.get("[data-country-time-zone]").setValue("Asia/Ho_Chi_Minh");
  await wrapper.find("form.editor").trigger("submit");await flushPromises();
  const call=fetchMock.mock.calls.find(([url,init])=>String(url).includes("/api/v2/admin/catalog/geo-grid?schemaVersion=2.0.0")&&init?.method==="POST");
  expect(call).toBeDefined();
  expect(JSON.parse(String(call?.[1]?.body)).data).toEqual({regionCode:"VN",displayName:"越南",level:"COUNTRY",parentRegionReleaseId:null,active:true,timeZone:"Asia/Ho_Chi_Minh"});
});

it("uses exact detail and keeps validTo plus all sources on draft update",async()=>{
  const actor="00000000-0000-4000-8000-000000000009",releaseId="00000000-0000-4000-8000-000000000101";
  const sourceRefs=[{sourceId:"00000000-0000-4000-8000-000000000108",sourceTypeCode:"SYNTHETIC_SOURCE",locator:"synthetic://geo"},{sourceId:"00000000-0000-4000-8000-000000000109",sourceTypeCode:"SYNTHETIC_SOURCE",locator:"synthetic://geo-2"}];
  const record={release:{categoryCode:"ADMIN_REGION",objectId:"00000000-0000-4000-8000-000000000001",releaseId,version:1,scopeType:"GLOBAL",ownerOemId:null,status:"DRAFT",validFrom:"2026-01-01T00:00:00Z",validTo:"2027-01-01T00:00:00Z",sourceRefs},data:{regionCode:"REGION_SYNTHETIC",displayName:"Synthetic",level:"COUNTRY",parentRegionReleaseId:null,active:true}};
  const fetchMock=vi.fn(async(input:RequestInfo|URL,init?:RequestInit)=>{const url=String(input),method=init?.method??"GET";if(url.includes("catalog-import/region-groups"))return new Response(JSON.stringify({items:[]}),{status:200});if(method==="PUT")return new Response(JSON.stringify(record),{status:200});if(url.endsWith(`/geo-grid/${releaseId}`))return new Response(JSON.stringify(record),{status:200});return new Response(JSON.stringify({items:[record]}),{status:200});});vi.stubGlobal("fetch",fetchMock);
  const wrapper=mount(GeoGridAdminView);await wrapper.find(".toolbar input").setValue(actor);await wrapper.findAll("button").find(b=>b.text()==="读取版本")!.trigger("click");await flushPromises();await wrapper.findAll("button").find(b=>b.text()==="编辑")!.trigger("click");await flushPromises();await wrapper.find('input[placeholder="来源定位"]').setValue("synthetic://geo-changed");await wrapper.find("form.editor").trigger("submit");await flushPromises();
  const put=fetchMock.mock.calls.find(([,init])=>init?.method==="PUT");const body=JSON.parse(String(put?.[1]?.body));expect(body.validTo).toBe("2027-01-01T00:00:00Z");expect(body.sourceRefs).toEqual([{...sourceRefs[0],locator:"synthetic://geo-changed"},sourceRefs[1]]);
});

it("saves a business region combination and its linked cities as formal geo-grid drafts",async()=>{
  const actor="00000000-0000-4000-8000-000000000009";
  const records=[
    {release:{releaseId:"00000000-0000-4000-8000-000000000013",categoryCode:"ADMIN_REGION",status:"PUBLISHED",version:1},data:{regionCode:"CN_P_13",displayName:"河北省",level:"PROVINCE"}},
    {release:{releaseId:"00000000-0000-4000-8000-000000001301",categoryCode:"ADMIN_REGION",status:"PUBLISHED",version:1},data:{regionCode:"CN_C_1301",displayName:"石家庄市",level:"CITY"}},
    {release:{releaseId:"00000000-0000-4000-8000-000000001304",categoryCode:"ADMIN_REGION",status:"PUBLISHED",version:1},data:{regionCode:"CN_C_1304",displayName:"邯郸市",level:"CITY"}},
  ];
  const groups=[{groupCode:"CN_RG_13_SOUTH",displayName:"河北南部",aliases:[],provinceCode:"13",provinceRegionCode:"CN_P_13",cityRegionCodes:["CN_C_1301","CN_C_1304"],cityNames:["石家庄市","邯郸市"],mappingStatus:"USER_CONFIRMED_REVIEW_ASSOCIATION"}];
  let bindingIndex=0;
  const fetchMock=vi.fn(async(input:RequestInfo|URL,init?:RequestInit)=>{
    const url=String(input),method=init?.method??"GET";
    if(url.includes("catalog-import/region-groups"))return new Response(JSON.stringify({items:groups}),{status:200});
    if(method==="POST"&&url.endsWith("/geo-grid")){
      const body=JSON.parse(String(init?.body));
      if(body.categoryCode==="GRID_AREA")return new Response(JSON.stringify({release:{...body,releaseId:"00000000-0000-4000-8000-000000009999",categoryCode:"GRID_AREA",status:"DRAFT",version:1},data:body.data}),{status:201});
      bindingIndex+=1;return new Response(JSON.stringify({release:{...body,releaseId:`00000000-0000-4000-8000-00000000800${bindingIndex}`,categoryCode:"REGION_GRID_BINDING",status:"DRAFT",version:1},data:body.data}),{status:201});
    }
    return new Response(JSON.stringify({items:records}),{status:200});
  });
  vi.stubGlobal("fetch",fetchMock);
  const wrapper=mount(GeoGridAdminView);await wrapper.find(".toolbar input").setValue(actor);await wrapper.findAll("button").find(button=>button.text()==="读取版本")!.trigger("click");await flushPromises();
  expect(wrapper.text()).toContain("区域组合与关联城市");
  expect(wrapper.get("[data-grid-only-notice]").text()).toContain("不参与实际电价区域匹配");
  await wrapper.get("[data-region-group-manager] form").trigger("submit");await flushPromises();
  const postBodies=fetchMock.mock.calls.filter(([url,init])=>String(url).endsWith("/geo-grid")&&init?.method==="POST").map(([,init])=>JSON.parse(String(init?.body)));
  expect(postBodies.map(body=>body.categoryCode)).toEqual(["GRID_AREA","REGION_GRID_BINDING","REGION_GRID_BINDING"]);
  expect(postBodies[0].data).toEqual({gridAreaCode:"CN_RG_13_SOUTH",displayName:"河北南部"});
  expect(postBodies.slice(1).map(body=>body.data.regionReleaseId)).toEqual(["00000000-0000-4000-8000-000000001301","00000000-0000-4000-8000-000000001304"]);
  expect(postBodies.slice(1).every(body=>body.data.gridAreaReleaseId==="00000000-0000-4000-8000-000000009999")).toBe(true);
});

it("creates a new grid-area draft version when linked cities are removed",async()=>{
  const actor="00000000-0000-4000-8000-000000000009",grid1="00000000-0000-4000-8000-000000009991",grid2="00000000-0000-4000-8000-000000009992";
  const records=[
    {release:{releaseId:"00000000-0000-4000-8000-000000000013",objectId:"00000000-0000-4000-8000-000000000113",categoryCode:"ADMIN_REGION",status:"PUBLISHED",version:1},data:{regionCode:"CN_P_13",displayName:"河北省",level:"PROVINCE"}},
    {release:{releaseId:"00000000-0000-4000-8000-000000001301",objectId:"00000000-0000-4000-8000-000000001201",categoryCode:"ADMIN_REGION",status:"PUBLISHED",version:1},data:{regionCode:"CN_C_1301",displayName:"石家庄市",level:"CITY"}},
    {release:{releaseId:"00000000-0000-4000-8000-000000001304",objectId:"00000000-0000-4000-8000-000000001204",categoryCode:"ADMIN_REGION",status:"PUBLISHED",version:1},data:{regionCode:"CN_C_1304",displayName:"邯郸市",level:"CITY"}},
    {release:{releaseId:grid1,objectId:"00000000-0000-4000-8000-000000009900",categoryCode:"GRID_AREA",status:"DRAFT",version:1,scopeType:"GLOBAL",ownerOemId:null,validFrom:"2026-01-01T00:00:00Z",validTo:null,sourceRefs:[{sourceId:"00000000-0000-4000-8000-000000007001",sourceTypeCode:"ADMIN_CONFIRMED",locator:"admin://group"}]},data:{gridAreaCode:"CN_RG_13_SOUTH",displayName:"河北南部"}},
    {release:{releaseId:"00000000-0000-4000-8000-000000008001",objectId:"00000000-0000-4000-8000-000000008101",categoryCode:"REGION_GRID_BINDING",status:"DRAFT",version:1},data:{regionReleaseId:"00000000-0000-4000-8000-000000001301",gridAreaReleaseId:grid1,isDefault:false}},
    {release:{releaseId:"00000000-0000-4000-8000-000000008002",objectId:"00000000-0000-4000-8000-000000008102",categoryCode:"REGION_GRID_BINDING",status:"DRAFT",version:1},data:{regionReleaseId:"00000000-0000-4000-8000-000000001304",gridAreaReleaseId:grid1,isDefault:false}},
  ];
  const groups=[{groupCode:"CN_RG_13_SOUTH",displayName:"河北南部",aliases:[],provinceCode:"13",provinceRegionCode:"CN_P_13",cityRegionCodes:["CN_C_1301","CN_C_1304"],cityNames:["石家庄市","邯郸市"],mappingStatus:"USER_CONFIRMED_REVIEW_ASSOCIATION"}];
  const fetchMock=vi.fn(async(input:RequestInfo|URL,init?:RequestInit)=>{const url=String(input),method=init?.method??"GET";
    if(url.includes("catalog-import/region-groups"))return new Response(JSON.stringify({items:groups}),{status:200});
    if(method==="POST"&&url.endsWith(`/${grid1}/copy`))return new Response(JSON.stringify({release:{...records[3]!.release,releaseId:grid2,version:2},data:records[3]!.data}),{status:201});
    if(method==="PUT")return new Response(JSON.stringify({release:{...records[3]!.release,releaseId:grid2,version:2},data:JSON.parse(String(init?.body)).data}),{status:200});
    if(method==="POST"&&url.endsWith("/geo-grid")){const body=JSON.parse(String(init?.body));return new Response(JSON.stringify({release:{releaseId:"00000000-0000-4000-8000-000000008099",categoryCode:body.categoryCode,status:"DRAFT",version:1},data:body.data}),{status:201});}
    return new Response(JSON.stringify({items:records}),{status:200});});
  vi.stubGlobal("fetch",fetchMock);
  const wrapper=mount(GeoGridAdminView);await wrapper.find(".toolbar input").setValue(actor);await wrapper.findAll("button").find(button=>button.text()==="读取版本")!.trigger("click");await flushPromises();
  const cityInputs=wrapper.findAll<HTMLInputElement>("[data-region-group-manager] [data-city-option] input");expect(cityInputs).toHaveLength(2);await cityInputs[1]!.setValue(false);await wrapper.get("[data-region-group-manager] form").trigger("submit");await flushPromises();
  expect(fetchMock.mock.calls.some(([url,init])=>String(url).endsWith(`/${grid1}/copy`)&&init?.method==="POST")).toBe(true);
  const bindingBodies=fetchMock.mock.calls.filter(([url,init])=>String(url).endsWith("/geo-grid")&&init?.method==="POST").map(([,init])=>JSON.parse(String(init?.body))).filter(body=>body.categoryCode==="REGION_GRID_BINDING");
  expect(bindingBodies).toHaveLength(1);expect(bindingBodies[0].data).toEqual({regionReleaseId:"00000000-0000-4000-8000-000000001301",gridAreaReleaseId:grid2,isDefault:false});
});

it("previews provincial price-area identities before an explicit batch confirmation", async () => {
  const actor="00000000-0000-4000-8000-000000000009";
  const preview={fingerprint:"a".repeat(64),provinceCount:2,pendingCount:2,publishedCount:0,conflictCount:0,items:[
    {provinceObjectId:"p11",provinceReleaseId:"r11",provinceCode:"CN_P_11",provinceName:"北京市",priceAreaObjectId:"a11",priceAreaCode:"PA_PROVINCE_11",bindingObjectId:"b11",status:"PENDING"},
    {provinceObjectId:"p12",provinceReleaseId:"r12",provinceCode:"CN_P_12",provinceName:"天津市",priceAreaObjectId:"a12",priceAreaCode:"PA_PROVINCE_12",bindingObjectId:"b12",status:"PENDING"},
  ]};
  const fetchMock=vi.fn(async(input:RequestInfo|URL,init?:RequestInit)=>{
    const url=String(input);
    if(url.endsWith("/preview"))return new Response(JSON.stringify(preview),{status:200});
    if(url.endsWith("/publish"))return new Response(JSON.stringify({releaseCount:4,publishedProvinceCount:2}),{status:200});
    if(url.includes("catalog-import/region-groups"))return new Response(JSON.stringify({items:[]}),{status:200});
    return new Response(JSON.stringify({items:[]}),{status:200});
  });
  vi.stubGlobal("fetch",fetchMock);
  vi.stubGlobal("confirm",vi.fn(()=>true));
  const wrapper=mount(GeoGridAdminView);
  await wrapper.find(".toolbar input").setValue(actor);
  await wrapper.get("[data-baseline-preview]").trigger("click");await flushPromises();
  expect(wrapper.text()).toContain("北京市");
  expect(fetchMock.mock.calls.filter(([url])=>String(url).endsWith("/publish"))).toHaveLength(0);
  await wrapper.get("[data-baseline-publish]").trigger("click");await flushPromises();
  expect(fetchMock.mock.calls.filter(([url])=>String(url).endsWith("/publish"))).toHaveLength(1);
});

it("saves a city combination binding against the shared price-area object", async () => {
  const actor="00000000-0000-4000-8000-000000000009";
  const records=[
    {release:{releaseId:"00000000-0000-4000-8000-000000000101",objectId:"00000000-0000-4000-8000-000000000100",categoryCode:"ADMIN_REGION",status:"PUBLISHED",version:1},data:{regionCode:"CN_C_1301",displayName:"石家庄市",level:"CITY"}},
    {release:{releaseId:"00000000-0000-4000-8000-000000000201",objectId:"00000000-0000-4000-8000-000000000200",categoryCode:"PRICE_AREA",status:"PUBLISHED",version:1},data:{priceAreaCode:"PA_HEBEI_SOUTH",displayName:"河北南部"}},
  ];
  const fetchMock=vi.fn(async(input:RequestInfo|URL,init?:RequestInit)=>{
    const url=String(input);
    if(url.includes("catalog-import/region-groups"))return new Response(JSON.stringify({items:[]}),{status:200});
    if(init?.method==="POST")return new Response(JSON.stringify({release:{releaseId:"00000000-0000-4000-8000-000000000301",categoryCode:"REGION_PRICE_AREA_BINDING",schemaVersion:"2.0.0",status:"DRAFT"},data:JSON.parse(String(init.body)).data}),{status:201});
    return new Response(JSON.stringify({items:records}),{status:200});
  });
  vi.stubGlobal("fetch",fetchMock);
  const wrapper=mount(GeoGridAdminView);
  await wrapper.find(".toolbar input").setValue(actor);
  await wrapper.findAll("button").find(button=>button.text()==="读取版本")!.trigger("click");await flushPromises();
  expect(wrapper.find("[data-price-area-binding-form]").exists()).toBe(true);
  expect(wrapper.find("[data-price-area-source]").exists()).toBe(false);
  expect(wrapper.find("[data-price-area-grid]").exists()).toBe(false);
  await wrapper.get("[data-price-area-region]").setValue(records[0]!.release.objectId);
  await wrapper.get("[data-price-area-target]").setValue(records[1]!.release.objectId);
  await wrapper.get("[data-price-area-effective-month]").setValue("2023-01");
  await wrapper.get("[data-price-area-binding-form]").trigger("submit");await flushPromises();
  const call=fetchMock.mock.calls.find(([url,init])=>String(url).includes("/api/v2/admin/catalog/geo-grid?schemaVersion=2.0.0")&&init?.method==="POST");
  expect(call).toBeDefined();
  const body=JSON.parse(String(call?.[1]?.body));
  expect(body.categoryCode).toBe("REGION_PRICE_AREA_BINDING");
  expect(body.validFrom).toBe("2023-01-01T00:00:00Z");
  expect(body.businessMonth).toBe("2023-01");
  expect(body.data).toEqual({regionObjectId:records[0]!.release.objectId,gridAreaObjectId:null,priceAreaObjectId:records[1]!.release.objectId,coverageType:"COMBINATION",isDefault:false});
});

it("offers exact delete preview separately from the existing inactivate action", async () => {
  const actor="00000000-0000-4000-8000-000000000009";
  const releaseId="00000000-0000-4000-8000-000000000741";
  const record={release:{releaseId,objectId:"00000000-0000-4000-8000-000000000742",categoryCode:"REGION_PRICE_AREA_BINDING",schemaVersion:"2.0.0",status:"PUBLISHED",version:1},data:{regionObjectId:"00000000-0000-4000-8000-000000000743",priceAreaObjectId:"00000000-0000-4000-8000-000000000744",coverageType:"COMBINATION"}};
  vi.stubGlobal("fetch",vi.fn(async(input:RequestInfo|URL)=>String(input).includes("catalog-import/region-groups")
    ?new Response(JSON.stringify({items:[]}),{status:200}):new Response(JSON.stringify({items:[record]}),{status:200})));
  const wrapper=mount(GeoGridAdminView);
  await wrapper.find(".toolbar input").setValue(actor);
  await wrapper.findAll("button").find(button=>button.text()==="读取版本")!.trigger("click");await flushPromises();
  expect(wrapper.find('[data-action="open-geo-binding-delete"]').exists()).toBe(true);
  expect(wrapper.findAll("button").filter(button=>button.text().includes("停用（按月待实现）"))).toHaveLength(1);
  expect(wrapper.findAll("button").find(button=>button.text().includes("停用（按月待实现）"))?.attributes("disabled")).toBeDefined();
  await wrapper.get('[data-action="open-geo-binding-delete"]').trigger("click");
  expect(wrapper.find('[aria-label="精确删除实际电价区域关联"]').exists()).toBe(true);
});

it("does not claim formal MISSING after a failed post-delete GEO list read", async () => {
  const actor="00000000-0000-4000-8000-000000000009", releaseId="00000000-0000-4000-8000-000000000741";
  const record={release:{releaseId,objectId:"00000000-0000-4000-8000-000000000742",categoryCode:"REGION_PRICE_AREA_BINDING",schemaVersion:"2.0.0",status:"PUBLISHED",version:1},data:{regionObjectId:"00000000-0000-4000-8000-000000000743",priceAreaObjectId:"00000000-0000-4000-8000-000000000744",coverageType:"COMBINATION"}};
  let listReads=0;
  vi.stubGlobal("fetch",vi.fn(async(input:RequestInfo|URL)=>{
    if(String(input).includes("catalog-import/region-groups"))return new Response(JSON.stringify({items:[]}),{status:200});
    listReads+=1;
    return listReads===1?new Response(JSON.stringify({items:[record]}),{status:200}):new Response(JSON.stringify({code:"FAIL",message:"unavailable"}),{status:503});
  }));
  const wrapper=mount(GeoGridAdminView);
  await wrapper.find(".toolbar input").setValue(actor);
  await wrapper.findAll("button").find(button=>button.text()==="读取版本")!.trigger("click");await flushPromises();
  await wrapper.get('[data-action="open-geo-binding-delete"]').trigger("click");
  wrapper.getComponent(GeoBindingCurrentDeletePanel).vm.$emit("deleted");await flushPromises();
  expect(wrapper.text()).toContain("结果尚未核实");
  expect(wrapper.text()).not.toContain("行政区对应月份已缺失");
});

it("labels a historical binding using the formal identities effective at its month", async () => {
  const actor="00000000-0000-4000-8000-000000000009", regionId="00000000-0000-4000-8000-000000000743", areaId="00000000-0000-4000-8000-000000000744";
  const releaseId="00000000-0000-4000-8000-000000000741";
  const release=(id:string,objectId:string,categoryCode:string,version:number,validFrom:string,status="PUBLISHED")=>({releaseId:id,objectId,categoryCode,schemaVersion:categoryCode==="REGION_PRICE_AREA_BINDING"?"2.0.0":"1.0.0",scopeType:"GLOBAL",ownerOemId:null,status,version,validFrom,validTo:null});
  const records=[
    {release:release(releaseId,"00000000-0000-4000-8000-000000000742","REGION_PRICE_AREA_BINDING",1,"2025-01-01T00:00:00Z"),data:{regionObjectId:regionId,priceAreaObjectId:areaId,coverageType:"COMBINATION"}},
    {release:release("00000000-0000-4000-8000-000000000745",regionId,"ADMIN_REGION",1,"2024-01-01T00:00:00Z"),data:{displayName:"旧市名",regionCode:"CN_C_1301"}},
    {release:release("00000000-0000-4000-8000-000000000746",regionId,"ADMIN_REGION",2,"2026-01-01T00:00:00Z"),data:{displayName:"新市名",regionCode:"CN_C_1301"}},
    {release:release("00000000-0000-4000-8000-000000000747",areaId,"PRICE_AREA",1,"2024-01-01T00:00:00Z"),data:{displayName:"旧价区",priceAreaCode:"PA_OLD"}},
    {release:release("00000000-0000-4000-8000-000000000748",areaId,"PRICE_AREA",2,"2026-01-01T00:00:00Z","INACTIVE"),data:{displayName:"新价区",priceAreaCode:"PA_NEW"}},
  ];
  vi.stubGlobal("fetch",vi.fn(async(input:RequestInfo|URL)=>String(input).includes("catalog-import/region-groups")
    ?new Response(JSON.stringify({items:[]}),{status:200}):new Response(JSON.stringify({items:records}),{status:200})));
  const wrapper=mount(GeoGridAdminView);await wrapper.find(".toolbar input").setValue(actor);
  await wrapper.findAll("button").find(button=>button.text()==="读取版本")!.trigger("click");await flushPromises();
  await wrapper.get('[data-action="open-geo-binding-delete"]').trigger("click");
  const panel=wrapper.getComponent(GeoBindingCurrentDeletePanel);
  expect(panel.props("regionLabel")).toBe("旧市名（CN_C_1301）");
  expect(panel.props("areaLabel")).toBe("旧价区（PA_OLD）");
});

it("resolves a same-month identity even when its UTC start is later than the binding and was subsequently inactivated", async () => {
  const actor="00000000-0000-4000-8000-000000000009", regionId="00000000-0000-4000-8000-000000000743", areaId="00000000-0000-4000-8000-000000000744";
  const records=[
    {release:{releaseId:"00000000-0000-4000-8000-000000000741",objectId:"00000000-0000-4000-8000-000000000742",categoryCode:"REGION_PRICE_AREA_BINDING",schemaVersion:"2.0.0",scopeType:"GLOBAL",ownerOemId:null,status:"PUBLISHED",version:1,validFrom:"2024-12-31T16:00:00Z",validTo:null},data:{regionObjectId:regionId,priceAreaObjectId:areaId,coverageType:"COMBINATION"}},
    {release:{releaseId:"00000000-0000-4000-8000-000000000745",objectId:regionId,categoryCode:"ADMIN_REGION",scopeType:"GLOBAL",ownerOemId:null,status:"INACTIVE",version:1,validFrom:"2025-01-01T00:00:00Z",validTo:null},data:{displayName:"当月市名",regionCode:"CN_C_1301"}},
    {release:{releaseId:"00000000-0000-4000-8000-000000000747",objectId:areaId,categoryCode:"PRICE_AREA",scopeType:"GLOBAL",ownerOemId:null,status:"PUBLISHED",version:1,validFrom:"2025-01-01T00:00:00Z",validTo:null},data:{displayName:"当月价区",priceAreaCode:"PA_HEBEI_SOUTH"}},
  ];
  vi.stubGlobal("fetch",vi.fn(async(input:RequestInfo|URL)=>String(input).includes("catalog-import/region-groups")
    ?new Response(JSON.stringify({items:[]}),{status:200}):new Response(JSON.stringify({items:records}),{status:200})));
  const wrapper=mount(GeoGridAdminView);await wrapper.find(".toolbar input").setValue(actor);
  await wrapper.findAll("button").find(button=>button.text()==="读取版本")!.trigger("click");await flushPromises();
  await wrapper.get('[data-action="open-geo-binding-delete"]').trigger("click");
  const panel=wrapper.getComponent(GeoBindingCurrentDeletePanel);
  expect(panel.props("regionLabel")).toBe("当月市名（CN_C_1301）");
  expect(panel.props("areaLabel")).toBe("当月价区（PA_HEBEI_SOUTH）");
});

it("captures the selected formal country when creating a new price area",async()=>{
  const country={release:{releaseId:"00000000-0000-4000-8000-000000000101",objectId:"00000000-0000-4000-8000-000000000001",categoryCode:"ADMIN_REGION",status:"PUBLISHED",version:1},data:{regionCode:"VN",displayName:"越南",level:"COUNTRY"}};
  const fetchMock=vi.fn(async(input:RequestInfo|URL,init?:RequestInit)=>new Response(JSON.stringify(String(input).includes("region-groups")?{items:[]}:init?.method==="POST"?{release:{...country.release,categoryCode:"PRICE_AREA",status:"DRAFT"},data:JSON.parse(String(init.body)).data}:{items:[country]}),{status:init?.method==="POST"?201:200}));
  vi.stubGlobal("fetch",fetchMock);
  const wrapper=mount(GeoGridAdminView);
  await wrapper.find(".toolbar input").setValue("00000000-0000-4000-8000-000000000009");
  await wrapper.findAll("button").find(b=>b.text()==="读取版本")!.trigger("click");await flushPromises();
  await wrapper.find("form.editor select").setValue("PRICE_AREA");
  const label=(name:string)=>wrapper.findAll("form.editor label").find(l=>l.text().startsWith(name))!;
  await label("所属国家").get("select").setValue("VN");
  await label("作用域").get("select").setValue("GLOBAL");
  await label("生效时间").get("input").setValue("2099-08-17T12:34:00Z");
  await label("价格区代码").get("input").setValue("SYNTHETIC_VN_AREA");
  await label("显示名称").get("input").setValue("Synthetic area");
  await wrapper.find('input[placeholder="来源类型"]').setValue("SYNTHETIC_SOURCE");
  await wrapper.find('input[placeholder="来源定位"]').setValue("synthetic://country-capture");
  await wrapper.find("form.editor").trigger("submit");await flushPromises();
  const post=fetchMock.mock.calls.find(([,init])=>init?.method==="POST");
  expect(JSON.parse(String(post?.[1]?.body))).toMatchObject({countryCode:"VN",categoryCode:"PRICE_AREA",objectId:null});
});
