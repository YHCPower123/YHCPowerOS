import { mount } from "@vue/test-utils";
import { expect, it } from "vitest";
import type { KnowledgeFigure as Figure, KnowledgeScene as Scene } from "../../../../../../../packages/domain/src/platformKnowledge";
import KnowledgeFigure from "./KnowledgeFigure.vue";
import KnowledgeScene from "./KnowledgeScene.vue";
import { drawings, skies } from "./drawings";

it("draws the words as text, keeps outside text out of the markup and skips an unknown drawing", () => {
  const scene: Scene = { sky: "day", items: [{ art: "not-made-yet", x: 1, y: 1 }, { art: "constructor", x: 1, y: 1 }, { art: "sun", x: 5, y: 5 }],
    labels: [{ text: "<b>价格</b>", x: 1, y: 1 }] };
  const figure: Figure = { title: "标题", answer: { name: "<img>", text: "说明" }, key: "一句话",
    panels: [{ title: "比多少", kind: "bars", items: [{ name: "甲", value: 5, text: "5" }, { name: "乙", value: 10, text: "10" }] },
      { title: "走势", kind: "curve", items: [{ name: "早", value: 1 }, { name: "晚", value: 0 }] }] };
  const view = mount(KnowledgeFigure, { props: { scene, figure } });
  expect(view.findAll(".figure-bars i").map(item => item.attributes("style"))).toEqual(["width: 50%;", "width: 100%;"]);
  expect(view.find("img").exists()).toBe(false);
  expect(view.text()).toContain("<b>价格</b>");
  expect(view.html()).not.toContain("NaN");
  view.unmount();
  const cover = mount(KnowledgeScene, { props: { scene, cover: true } });
  expect(cover.text()).toBe("");
  cover.unmount();
});
