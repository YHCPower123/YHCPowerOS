import { flushPromises, mount } from "@vue/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { newProductDraft, type ProductRecord } from "../../application/productCatalog";
import type { ProductWorkflow } from "../../application/productWorkflow";
import ProductLibraryPage from "./ProductLibraryPage.vue";

const images = vi.hoisted(() => ({ manifest: vi.fn(), read: vi.fn() }));
vi.mock("../../infrastructure/desktopBridge", () => ({
  desktopProductImageSource: images,
  isNativeDesktop: () => true,
}));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

function product(productId: string, configurationVersion: string): ProductRecord {
  return {
    productId, configurationVersion, ownership: "PLATFORM", revision: 1, priceVersion: "p1",
    draft: { ...newProductDraft("PV_INVERTER"), name: productId, model: productId },
  };
}

it("never reads old photos even when a legacy host and matching cache are present", async () => {
  const first=product("INV-HY-010","v1"),second=product("INV-HY-003","v2");
  const list=vi.fn(async()=>({items:[first,second],total:2}));
  const workflow={port:{list,read:async()=>first}} as unknown as ProductWorkflow;
  const wrapper=mount(ProductLibraryPage,{props:{workflow,category:"PV_INVERTER"}});
  try{
    await flushPromises();
    expect(wrapper.findAll(".product-thumbnail")).toHaveLength(2);
    await wrapper.get("[data-product-details]").trigger("click");
    await flushPromises();
    expect(images.manifest).not.toHaveBeenCalled();
    expect(images.read).not.toHaveBeenCalled();
    expect(wrapper.find("img,.product-image-gallery").exists()).toBe(false);
    expect(wrapper.get("tbody").text()).toContain("暂无 3D 模型");
    expect(wrapper.get('[aria-label="产品详情"]').text()).toContain("暂无 3D 模型");
  }finally{wrapper.unmount()}
});
