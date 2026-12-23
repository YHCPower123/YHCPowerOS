import { flushPromises, mount } from "@vue/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import ProductImageGallery from "../../../../../../packages/ui-components/src/products/ProductImageGallery.vue";
import { parseProductGallery } from "../../../../../../packages/ui-components/src/products/productGallery";

const id = "PV-L-650";
const version = "c1";
const images = [{kind: "angle", sha256: "a".repeat(64), bytes: 123}, {kind: "three-view", sha256: "b".repeat(64), bytes: 321}];
const pack = {schemaVersion: 1, productId: id, configurationVersion: version, images};
afterEach(() => vi.unstubAllGlobals());

it("accepts only the matching product configuration and bounded content-addressed images", () => {
  expect(parseProductGallery(pack, id, version)).toEqual(images);
  expect(parseProductGallery(pack, id, "c2")).toEqual([]);
  expect(parseProductGallery({...pack, productId: "OTHER"}, id, version)).toEqual([]);
  expect(parseProductGallery({...pack, images: [{...images[0], sha256: "../file"}]}, id, version)).toEqual([]);
  expect(parseProductGallery({...pack, images: [{...images[0], bytes: 360001}]}, id, version)).toEqual([]);
  expect(parseProductGallery({...pack, images: [images[0], images[0]]}, id, version)).toEqual([]);
});

it("loads only the chosen image, downloads PNG, and clears the previous image on product change", async () => {
  const createObjectURL = vi.fn().mockReturnValueOnce("blob:angle").mockReturnValueOnce("blob:three");
  const revokeObjectURL = vi.fn();
  vi.stubGlobal("URL", {createObjectURL, revokeObjectURL});
  const read = vi.fn().mockResolvedValue(new Blob(["PNG"], {type:"image/png"}));
  const manifest = vi.fn().mockResolvedValue(pack);
  const wrapper = mount(ProductImageGallery, {props: {productId:id, configurationVersion:version, productName:"中性组件", source:{manifest,read}}});
  await flushPromises();
  expect(wrapper.get("img").attributes("src")).toBe("blob:angle");
  expect(wrapper.get("a[download]").attributes("download")).toBe("PV-L-650-angle.png");
  expect(read).toHaveBeenCalledTimes(1);
  await wrapper.get('[data-product-image-view="three-view"]').trigger("click");
  await flushPromises();
  expect(wrapper.get("img").attributes("src")).toBe("blob:three");
  expect(revokeObjectURL).toHaveBeenCalledWith("blob:angle");
  await wrapper.setProps({productId:"OTHER"});
  await flushPromises();
  expect(wrapper.find("img").exists()).toBe(false);
  expect(wrapper.text()).toContain("暂无已发布图片");
  expect(revokeObjectURL).toHaveBeenCalledWith("blob:three");
  wrapper.unmount();
});
