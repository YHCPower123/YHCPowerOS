import { mount, flushPromises } from "@vue/test-utils";
import { beforeEach, expect, it, vi } from "vitest";
import CatalogRangeMaintenancePanel from "./CatalogRangeMaintenancePanel.vue";
import * as api from "../../api/catalog";
vi.mock("../../api/catalog", async importOriginal => ({ ...await importOriginal<typeof api>(),
  previewCatalogRange: vi.fn(), saveCatalogRangeGroup: vi.fn(), createCatalogRangeGroup: vi.fn(),
  previewCatalogRangePublication: vi.fn(), publishCatalogRangeGroup: vi.fn(), confirmCatalogRange: vi.fn(),
  getCatalogRangeGroup: vi.fn(), abandonCatalogRangeGroup: vi.fn(),
}));
const range={countryCode:"CN",month:"2031-07",scopeType:"GLOBAL" as const,ownerOemId:null,priceAreaObjectIds:["area"],dimensions:{}};
const group={groupId:"group",fingerprint:"saved",catalogType:"proxy-tariffs",operation:"UPDATE" as const,range,
  members:[{sourceReleaseId:"old",record:{release:{releaseId:"draft"},data:{rates:[{tierCode:"FLAT",energyPrice:"0.123456789123456789"}],capacityPriceCnyPerKvaMonth:null,demandPriceCnyPerKwMonth:"0"}}}]};
beforeEach(()=>{vi.clearAllMocks();vi.mocked(api.previewCatalogRange).mockResolvedValue({fingerprint:"located",targetCount:1,changeCount:1,impactedPriceAreaObjectIds:["area"]});vi.mocked(api.saveCatalogRangeGroup).mockResolvedValue(group);vi.mocked(api.previewCatalogRangePublication).mockResolvedValue({fingerprint:"publication",targetCount:1,changeCount:1,impactedPriceAreaObjectIds:["area"]});});
function mountPanel(){return mount(CatalogRangeMaintenancePanel,{props:{catalogType:"proxy-tariffs",countryCode:"CN",month:"2031-07",actorId:"actor",selectedPriceAreaId:"area",priceAreas:[{objectId:"area",releaseId:"area-release",label:"区域甲"}]}});}
it("keeps exact text and submits one member-patch transaction, without null-to-zero",async()=>{
  const wrapper=mountPanel();await wrapper.get('[data-range-edit]').trigger('click');await flushPromises();
  expect(wrapper.get<HTMLInputElement>('[data-rate-price]').element.value).toBe('0.123456789123456789');
  await wrapper.get('[data-range-save]').trigger('click');await flushPromises();
  expect(api.saveCatalogRangeGroup).toHaveBeenLastCalledWith('proxy-tariffs',range,'saved','actor','group',{});
  await wrapper.get('[data-rate-price]').setValue('0');await wrapper.get('[data-range-save]').trigger('click');await flushPromises();
  expect(api.saveCatalogRangeGroup).toHaveBeenLastCalledWith('proxy-tariffs',range,'saved','actor','group',{draft:{rates:[{tierCode:'FLAT',energyPrice:'0'}]}});
});
it("requires an impact preview and separate confirmation before range deletion",async()=>{
  const wrapper=mountPanel();await wrapper.get('[data-range-delete-preview]').trigger('click');await flushPromises();
  expect(api.confirmCatalogRange).not.toHaveBeenCalled();expect(wrapper.text()).toContain('区域甲');
  await wrapper.get('[data-range-cancel]').trigger('click');expect(api.confirmCatalogRange).not.toHaveBeenCalled();
  await wrapper.get('[data-range-delete-preview]').trigger('click');await flushPromises();
  await wrapper.get('[data-range-unlock]').setValue('synthetic-secret');await wrapper.get('[data-range-confirm]').trigger('click');await flushPromises();
  expect(api.confirmCatalogRange).toHaveBeenCalledWith('proxy-tariffs',range,'DELETE','located','actor','synthetic-secret');
});
it("clears an existing exact price to null without coercing it to zero",async()=>{
  const wrapper=mountPanel();await wrapper.get('[data-range-edit]').trigger('click');await flushPromises();
  await wrapper.get('[data-rate-price]').setValue('');await wrapper.get('[data-range-save]').trigger('click');await flushPromises();
  expect(api.saveCatalogRangeGroup).toHaveBeenLastCalledWith('proxy-tariffs',range,'saved','actor','group',{draft:{rates:[{tierCode:'FLAT',energyPrice:null}]}});
});
it("drops a previous scope preview when the country or month changes",async()=>{
  const wrapper=mountPanel();await wrapper.get('[data-range-delete-preview]').trigger('click');await flushPromises();
  await wrapper.setProps({countryCode:'VN'});
  expect(wrapper.find('[data-range-confirm]').exists()).toBe(false);
});
it("publishes the captured group once after its own impact preview",async()=>{
  const wrapper=mountPanel();await wrapper.get('[data-range-edit]').trigger('click');await flushPromises();
  await wrapper.findAll('button').find(b=>b.text()==='预览发布影响')!.trigger('click');await flushPromises();
  expect(api.publishCatalogRangeGroup).not.toHaveBeenCalled();
  await wrapper.get('[data-range-confirm]').trigger('click');await flushPromises();
  expect(api.publishCatalogRangeGroup).toHaveBeenCalledExactlyOnceWith('proxy-tariffs','group','publication','actor');
  expect(wrapper.emitted('changed')).toHaveLength(1);
});
it("creates only supplied rows in one group with an explicit month",async()=>{
  vi.mocked(api.createCatalogRangeGroup).mockResolvedValue({...group,operation:'CREATE'});
  const wrapper=mountPanel();await wrapper.findAll('button').find(b=>b.text()==='新增一条')!.trigger('click');
  await wrapper.get('input[placeholder]').setValue('synthetic://explicit-input');
  await wrapper.get('[data-range-save]').trigger('click');await flushPromises();
  expect(api.createCatalogRangeGroup).toHaveBeenCalledTimes(1);
  const [type,selection,rows]=vi.mocked(api.createCatalogRangeGroup).mock.calls[0]!;
  expect(type).toBe('proxy-tariffs');expect(selection).toEqual(range);expect(rows).toHaveLength(1);
  expect(rows[0]!.draft.businessMonth).toBe('2031-07');
  expect((rows[0]!.draft.data as Record<string,unknown>).rates).toEqual([]);
});
it("rejects reload whose captured dimensions differ from the selected range",async()=>{
  vi.mocked(api.getCatalogRangeGroup).mockResolvedValue({...group,range:{...range,dimensions:{voltageLevel:['TEST']}}});
  const wrapper=mountPanel();await wrapper.get('input').setValue('group');
  await wrapper.findAll('button').find(b=>b.text()==='重载草稿')!.trigger('click');await flushPromises();
  expect(wrapper.find('[role=alert]').exists()).toBe(true);
  expect(wrapper.find('[data-range-save]').exists()).toBe(false);
});
