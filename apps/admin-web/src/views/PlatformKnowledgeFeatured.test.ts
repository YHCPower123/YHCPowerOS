import { flushPromises, mount } from "@vue/test-utils";
import { expect, it, vi } from "vitest";
import PlatformKnowledgeView from "./PlatformKnowledgeView.vue";

const { load, saveFeatured } = vi.hoisted(() => ({ load: vi.fn(), saveFeatured: vi.fn() }));
vi.mock("../api/platformKnowledge", () => ({ knowledgeAdmin: { load, saveFeatured } }));

const article = (id: string, desktop = true) => ({ id, revision: 1, publishedVersion: 1, lastVersion: 1, desktop, ai: true, draftChanged: false,
  publishedVisibility: "LOGIN", draft: { title: `文章${id}`, categoryId: "PV", kind: "KNOWLEDGE", excerpts: [], externalSource: null } });

it("puts articles on the first page, orders them and saves the list", async () => {
  load.mockResolvedValue({ featured: { articles: ["A", "B"], revision: 7 }, categories: [{ id: "PV", label: "光伏", position: 1, revision: 1 }],
    articles: [article("A"), article("B"), article("C"), article("D", false)] });
  const view = mount(PlatformKnowledgeView);
  await flushPromises();
  const press = (text: string, index = 0) => view.findAll("button").filter(item => item.text() === text)[index]!.trigger("click");
  await press("首页推荐");
  expect(view.text()).not.toContain("文章D");
  await press("推荐");
  await press("上移", 2);
  await press("移除", 0);
  expect(view.findAll("ol li b").map(item => item.text())).toEqual(["1. 文章C", "2. 文章B"]);
  await press("保存推荐");
  await flushPromises();
  expect(saveFeatured).toHaveBeenCalledWith({ articles: ["C", "B"], revision: 7 });
  expect(view.text()).toContain("推荐文章已更新");
  view.unmount();
});
